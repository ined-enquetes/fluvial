/**
 * CESSDA controlled-vocabulary resolution for DDI exports.
 *
 * The questionnaires load several questions from the CESSDA Vocabulary API
 * (`choicesByUrl`). Depending on the question, the stored answer is a numeric
 * identifier (`id`), a stable `notation`, or a language-specific `title`. None
 * of the numeric identifiers is meaningful to a human reader, and the
 * identifiers are not stable across languages or versions: `AnalysisUnit`
 * French 2.0.2 and English 2.0.0, for example, use different numeric ids for
 * the same `Individual` notation.
 *
 * This module fetches the vocabularies pinned by the questionnaires, indexes
 * each one by id, notation and title, and resolves a stored value to its
 * French and English labels. The stable `notation` is the cross-language key:
 * a value is resolved in whichever language index recognises it, then the same
 * notation is looked up in the other language index.
 *
 * Resolution is best-effort. The export must keep working offline, so a value
 * that cannot be resolved is returned as `undefined` and the generators fall
 * back to the raw stored code. Results are cached for the lifetime of the
 * server process.
 */

import type { XmlAttrs, XmlNode } from './ddiXml';
import {
  branch,
  cleanText,
  compact,
  leaf,
  valueList,
} from './ddiXml';
import { countryCode } from './ddiCountryCodes';

/** Languages in which controlled-vocabulary labels are emitted. */
export type DdiVocabularyLanguage = 'fr' | 'en';

export const DDI_VOCABULARY_LANGUAGES: readonly DdiVocabularyLanguage[] = [
  'fr',
  'en',
];

/** Source keys whose values come from a CESSDA controlled vocabulary. */
export type DdiControlledVocabularySource =
  | 'analyUnit'
  | 'timeMeth'
  | 'sampProcVC'
  | 'collModeCV'
  | 'resInstruCV'
  | 'topcClas@Cessda';

interface VocabularyDefinition {
  /** CESSDA vocabulary slug, used in the API URL. */
  slug: string;
  /** Version pinned by the questionnaires, per language. */
  versions: Record<DdiVocabularyLanguage, string>;
  /** Name written in the Codebook `vocab` attribute. */
  vocab: string;
  /** Vocabulary page (without a language query parameter). */
  vocabURI: string;
}

/**
 * Vocabularies and versions used by the questionnaires.
 *
 * The versions matter: ids change between releases, so resolving against the
 * latest published version can return a different concept. Keep these in sync
 * with `data/questionnaires/*.json`.
 */
export const DDI_CONTROLLED_VOCABULARIES: Record<
  DdiControlledVocabularySource,
  VocabularyDefinition
> = {
  analyUnit: {
    slug: 'AnalysisUnit',
    versions: { fr: '2.0.2', en: '2.0.0' },
    vocab: 'DDI Analysis Unit',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/AnalysisUnit',
  },
  timeMeth: {
    slug: 'TimeMethod',
    versions: { fr: '1.2.3', en: '1.2.3' },
    vocab: 'DDI Time Method',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/TimeMethod',
  },
  sampProcVC: {
    slug: 'SamplingProcedure',
    versions: { fr: '2.0.0', en: '2.0.0' },
    vocab: 'DDI Sampling Procedure',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/SamplingProcedure',
  },
  collModeCV: {
    slug: 'ModeOfCollection',
    versions: { fr: '5.0.0', en: '5.0.0' },
    vocab: 'DDI Mode Of Collection',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/ModeOfCollection',
  },
  resInstruCV: {
    slug: 'TypeOfInstrument',
    versions: { fr: '1.1.2', en: '1.1.2' },
    vocab: 'DDI Type of Instrument',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/TypeOfInstrument',
  },
  'topcClas@Cessda': {
    slug: 'TopicClassification',
    versions: { fr: '4.2.2', en: '4.2.2' },
    vocab: 'CESSDA Topic Classification',
    vocabURI: 'https://vocabularies.cessda.eu/vocabulary/TopicClassification',
  },
};

/** Keys to try when a stored value is an object instead of a scalar. */
const SOURCE_ITEM_KEYS: Record<DdiControlledVocabularySource, string[]> = {
  analyUnit: ['analyUnit', 'anlyUnit', 'id', 'notation', 'value', 'title', 'label'],
  timeMeth: ['timeMeth', 'id', 'notation', 'value', 'title', 'label'],
  sampProcVC: ['sampProcVC', 'id', 'notation', 'value', 'title', 'label'],
  collModeCV: ['collModeCV', 'id', 'notation', 'value', 'title', 'label'],
  resInstruCV: ['resInstruCV', 'id', 'notation', 'value', 'title', 'label'],
  'topcClas@Cessda': [
    'topcClas',
    'id',
    'notation',
    'value',
    'label',
    'name',
    'title',
  ],
};

/** A resolved vocabulary term, with both language labels when available. */
export interface DdiVocabularyTerm {
  source: DdiControlledVocabularySource;
  /** CESSDA numeric identifier. */
  id?: string;
  /** Stable notation, used as the cross-language key and Codebook `ID`. */
  notation?: string;
  /** Term URI published by CESSDA. */
  uri?: string;
  titles: Partial<Record<DdiVocabularyLanguage, string>>;
  /** Codebook `vocab` attribute value. */
  vocab: string;
  /** Vocabulary page, without a language query parameter. */
  vocabURI: string;
  versions: Record<DdiVocabularyLanguage, string>;
}

/** Lookup object built once per export, after the asynchronous API calls. */
export interface DdiVocabularyEnrichment {
  resolve(
    source: DdiControlledVocabularySource,
    value: unknown
  ): DdiVocabularyTerm | undefined;
}

interface ApiTerm {
  id: string;
  notation: string;
  title: string;
  uri?: string;
}

interface VocabularyIndex {
  byId: Map<string, ApiTerm>;
  byNotation: Map<string, ApiTerm>;
  byNotationLower: Map<string, ApiTerm>;
  byTitle: Map<string, ApiTerm>;
}

const API_BASE = 'https://vocabularies.cessda.eu/v2/codes';
const FETCH_TIMEOUT_MS = 8000;

/** Cache one promise per vocabulary version and language. */
const INDEX_CACHE = new Map<string, Promise<VocabularyIndex | null>>();

function normalizeTitle(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildIndex(payload: unknown): VocabularyIndex {
  const index: VocabularyIndex = {
    byId: new Map(),
    byNotation: new Map(),
    byNotationLower: new Map(),
    byTitle: new Map(),
  };

  if (!Array.isArray(payload)) return index;

  for (const item of payload) {
    if (typeof item !== 'object' || item === null) continue;

    const record = item as Record<string, unknown>;
    const id = cleanText(record.id);
    const notation = cleanText(record.notation);
    const title = cleanText(record.title);
    if (!title) continue;

    const term: ApiTerm = {
      id: id || notation,
      notation,
      title,
      uri: cleanText(record.uri) || undefined,
    };

    if (id) index.byId.set(id, term);
    if (notation) {
      index.byNotation.set(notation, term);
      index.byNotationLower.set(notation.toLowerCase(), term);
    }
    index.byTitle.set(normalizeTitle(title), term);
  }

  return index;
}

async function requestIndex(
  slug: string,
  version: string,
  language: DdiVocabularyLanguage
): Promise<VocabularyIndex | null> {
  const url = `${API_BASE}/${slug}/${version}/${language}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });

    if (!response.ok) return null;
    return buildIndex(await response.json());
  } catch {
    // The export must still work when the API is unreachable.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Small delay used between retries (the API rate-limits bursts). */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Limit how many vocabulary requests run at once.
 *
 * A single export needs up to twelve requests (six vocabularies, two
 * languages). Sending them all at once triggers intermittent failures from the
 * CESSDA API, so requests are queued two at a time.
 */
const MAX_CONCURRENT_REQUESTS = 2;
let activeRequests = 0;
const requestQueue: Array<() => void> = [];

async function withRequestSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    await new Promise<void>((resolve) => requestQueue.push(resolve));
  }

  activeRequests += 1;

  try {
    return await task();
  } finally {
    activeRequests -= 1;
    requestQueue.shift()?.();
  }
}

async function fetchIndex(
  slug: string,
  version: string,
  language: DdiVocabularyLanguage
): Promise<VocabularyIndex | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const index = await withRequestSlot(() =>
      requestIndex(slug, version, language)
    );

    if (index) return index;

    if (attempt < 2) await delay(400 * (attempt + 1));
  }

  return null;
}

function loadIndex(
  slug: string,
  version: string,
  language: DdiVocabularyLanguage
): Promise<VocabularyIndex | null> {
  const key = `${slug}/${version}/${language}`;
  const cached = INDEX_CACHE.get(key);
  if (cached) return cached;

  const promise = fetchIndex(slug, version, language).then((index) => {
    // Never cache a failure: a later export should be able to retry.
    if (!index) INDEX_CACHE.delete(key);
    return index;
  });
  INDEX_CACHE.set(key, promise);
  return promise;
}

function findTerm(
  index: VocabularyIndex,
  value: string
): ApiTerm | undefined {
  return (
    index.byId.get(value) ??
    index.byNotation.get(value) ??
    index.byNotationLower.get(value.toLowerCase()) ??
    index.byTitle.get(normalizeTitle(value))
  );
}

async function resolveTerm(
  source: DdiControlledVocabularySource,
  raw: string
): Promise<DdiVocabularyTerm | undefined> {
  const definition = DDI_CONTROLLED_VOCABULARIES[source];
  const value = cleanText(raw);
  if (!value) return undefined;

  const indexes = await Promise.all(
    DDI_VOCABULARY_LANGUAGES.map(async (language) => ({
      language,
      index: await loadIndex(
        definition.slug,
        definition.versions[language],
        language
      ),
    }))
  );

  let match: { language: DdiVocabularyLanguage; term: ApiTerm } | undefined;

  for (const entry of indexes) {
    if (!entry.index) continue;
    const term = findTerm(entry.index, value);
    if (term) {
      match = { language: entry.language, term };
      break;
    }
  }

  if (!match) return undefined;

  const titles: Partial<Record<DdiVocabularyLanguage, string>> = {
    [match.language]: match.term.title,
  };

  for (const entry of indexes) {
    if (entry.language === match.language || !entry.index) continue;

    // The numeric id is language-specific; the notation is the stable key.
    const other =
      entry.index.byNotation.get(match.term.notation) ??
      findTerm(entry.index, match.term.title);

    if (other) titles[entry.language] = other.title;
  }

  return {
    source,
    id: match.term.id || undefined,
    notation: match.term.notation || undefined,
    uri: match.term.uri,
    titles,
    vocab: definition.vocab,
    vocabURI: definition.vocabURI,
    versions: definition.versions,
  };
}

/** Extract the stored strings for one source key, in stored order. */
export function controlledVocabularyValues(
  source: DdiControlledVocabularySource,
  value: unknown
): string[] {
  return valueList(value, SOURCE_ITEM_KEYS[source]);
}

function firstPresent(
  data: Record<string, unknown>,
  keys: string[]
): unknown {
  for (const key of keys) {
    const value = data[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function sourceValue(
  data: Record<string, unknown>,
  source: DdiControlledVocabularySource
): unknown {
  switch (source) {
    case 'analyUnit':
      return firstPresent(data, ['analyUnit', 'anlyUnit']);
    case 'timeMeth':
      return data.timeMeth;
    case 'sampProcVC':
      return data.sampProcVC;
    case 'collModeCV':
      return data.collModeCV;
    case 'resInstruCV':
      return data.resInstruCV;
    case 'topcClas@Cessda':
      return data['topcClas@Cessda'];
  }
}

/**
 * Resolve every controlled-vocabulary value present in one survey response.
 *
 * The returned object is synchronous: all API calls have completed (or failed
 * and fallen back to the raw value) before it is returned.
 */
export async function enrichDdiData(
  data: Record<string, unknown>
): Promise<DdiVocabularyEnrichment> {
  const resolved = new Map<
    DdiControlledVocabularySource,
    Map<string, DdiVocabularyTerm>
  >();

  const requests = (
    Object.keys(DDI_CONTROLLED_VOCABULARIES) as DdiControlledVocabularySource[]
  ).map(async (source) => {
    const values = controlledVocabularyValues(source, sourceValue(data, source));
    if (values.length === 0) return;

    const terms = new Map<string, DdiVocabularyTerm>();
    for (const value of values) {
      const term = await resolveTerm(source, value);
      if (term) terms.set(value, term);
    }
    resolved.set(source, terms);
  });

  await Promise.allSettled(requests);

  return {
    resolve(source, value) {
      const key = cleanText(value);
      if (!key) return undefined;
      return resolved.get(source)?.get(key);
    },
  };
}

function languageOrder(lang: string): DdiVocabularyLanguage[] {
  return cleanText(lang).toLowerCase().startsWith('en')
    ? ['en', 'fr']
    : ['fr', 'en'];
}

function preferredLanguage(lang: string): DdiVocabularyLanguage {
  return cleanText(lang).toLowerCase().startsWith('en') ? 'en' : 'fr';
}

/** Vocabulary page with an explicit language, as in the MFV reference. */
export function vocabularyLanguageUri(
  term: DdiVocabularyTerm,
  language: DdiVocabularyLanguage
): string {
  const separator = term.vocabURI.includes('?') ? '&' : '?';
  return `${term.vocabURI}${separator}lang=${language}`;
}

/** Label in the requested language, with a raw-value fallback. */
export function vocabularyTermLabel(
  term: DdiVocabularyTerm | undefined,
  raw: string,
  language: string
): string {
  if (!term) return raw;

  const preferred: DdiVocabularyLanguage = cleanText(language)
    .toLowerCase()
    .startsWith('en')
    ? 'en'
    : 'fr';

  return (
    term.titles[preferred] ??
    term.titles.fr ??
    term.titles.en ??
    raw
  );
}

/** Vocabulary URI in the requested language, with an optional fallback. */
export function vocabularyTermUri(
  term: DdiVocabularyTerm | undefined,
  language: string,
  fallback?: string
): string | undefined {
  if (!term) return fallback;

  const preferred: DdiVocabularyLanguage = cleanText(language)
    .toLowerCase()
    .startsWith('en')
    ? 'en'
    : 'fr';

  return vocabularyLanguageUri(term, preferred);
}

export interface DdiControlledNodeOptions {
  lang: string;
  vocabulary?: DdiVocabularyEnrichment;
}

/**
 * Build a `conceptualTextType` element (`anlyUnit`, `timeMeth`, `sampProc`,
 * `collMode`, `resInstru`) with one `concept` child per language.
 *
 * The CESSDA profile requires `@xml:lang` and a non-blank parent, and the MFV
 * reference keeps the preferred-language label as the parent text next to the
 * `concept` children. The parent therefore carries both: the label in the
 * document language, and repeated `concept` children with both labels. An
 * unresolved value is emitted as plain text, exactly as it is stored.
 */
export function controlledConceptNodes(
  name: string,
  value: unknown,
  source: DdiControlledVocabularySource,
  options: DdiControlledNodeOptions
): XmlNode[] {
  const nodes: XmlNode[] = [];
  const preferred = preferredLanguage(options.lang);

  for (const raw of controlledVocabularyValues(source, value)) {
    const term = options.vocabulary?.resolve(source, raw);

    if (!term) {
      const fallback = leaf(name, raw, { 'xml:lang': preferred });
      if (fallback) nodes.push(fallback);
      continue;
    }

    const concepts = compact(
      languageOrder(options.lang).map((language) => {
        const title = term.titles[language];
        if (!title) return null;

        return leaf('concept', title, {
          'xml:lang': language,
          vocab: term.vocab,
          vocabURI: vocabularyLanguageUri(term, language),
        });
      })
    );

    const parentLabel =
      term.titles[preferred] ?? term.titles.fr ?? term.titles.en;

    if (concepts.length === 0 || !parentLabel) {
      const fallback = leaf(name, raw, { 'xml:lang': preferred });
      if (fallback) nodes.push(fallback);
      continue;
    }

    const parent = branch(name, concepts, { 'xml:lang': preferred });
    if (parent) {
      parent.text = parentLabel;
      nodes.push(parent);
    }
  }

  return nodes;
}

let regionDisplayNames: Partial<
  Record<DdiVocabularyLanguage, Intl.DisplayNames>
> = {};

function regionLabel(
  code: string,
  language: DdiVocabularyLanguage
): string | undefined {
  try {
    regionDisplayNames[language] ??= new Intl.DisplayNames([language], {
      type: 'region',
    });
    const label = regionDisplayNames[language]?.of(code);
    return label && label !== code ? label : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Build bilingual `nation` nodes from the stored country labels.
 *
 * The questionnaire stores a `CountryNamesAndCodes` title, and the profile
 * recommends the ISO 3166-1 alpha-2 code in `@abbr`. `Intl.DisplayNames`
 * supplies the French and English labels from that code without another API
 * call. Identical labels are emitted once, in the document language.
 */
export function nationNodes(value: unknown, lang: string): XmlNode[] {
  const nodes: XmlNode[] = [];
  const seen = new Set<string>();

  for (const raw of valueList(value, [
    'nation',
    'value',
    'title',
    'label',
    'abbr',
  ])) {
    const code = countryCode(raw);

    if (!code) {
      const fallback = leaf('nation', raw, {
        'xml:lang': preferredLanguage(lang),
      });
      if (fallback) nodes.push(fallback);
      continue;
    }

    if (seen.has(code)) continue;
    seen.add(code);

    const labels = languageOrder(lang)
      .map((language) => ({
        language,
        label: regionLabel(code, language) ?? raw,
      }))
      .filter(
        (entry, index, all) =>
          all.findIndex((other) => other.label === entry.label) === index
      );

    for (const { language, label } of labels) {
      const node = leaf('nation', label, {
        'xml:lang': language,
        abbr: code,
      });
      if (node) nodes.push(node);
    }
  }

  return nodes;
}

const XML_ID = /^[A-Za-z_][A-Za-z0-9._-]*$/;

/**
 * Build `topcClas` nodes for the CESSDA topic classification.
 *
 * `topcClas` is a leaf (`conceptType`), so a bilingual label needs one element
 * per language. `@ID` is an `xs:ID`: it must be unique in the document, so it
 * is written once per notation, on the first emitted language, and only when
 * the notation is a valid XML name.
 */
export function cessdaTopicClassNodes(
  value: unknown,
  options: DdiControlledNodeOptions
): XmlNode[] {
  const nodes: XmlNode[] = [];
  const seen = new Set<string>();
  const usedIds = new Set<string>();

  for (const raw of controlledVocabularyValues('topcClas@Cessda', value)) {
    const term = options.vocabulary?.resolve('topcClas@Cessda', raw);

    if (!term) {
      const fallback = leaf('topcClas', raw, {
        'xml:lang': preferredLanguage(options.lang),
        vocab: DDI_CONTROLLED_VOCABULARIES['topcClas@Cessda'].vocab,
        vocabURI: DDI_CONTROLLED_VOCABULARIES['topcClas@Cessda'].vocabURI,
      });
      if (fallback) nodes.push(fallback);
      continue;
    }

    const key = term.notation || term.id || raw;
    if (seen.has(key)) continue;
    seen.add(key);

    for (const language of languageOrder(options.lang)) {
      const title = term.titles[language];
      if (!title) continue;

      const attrs: XmlAttrs = {
        'xml:lang': language,
        vocab: term.vocab,
        vocabURI: term.vocabURI,
      };

      if (
        term.notation &&
        XML_ID.test(term.notation) &&
        !usedIds.has(term.notation)
      ) {
        attrs.ID = term.notation;
        usedIds.add(term.notation);
      }

      const node = leaf('topcClas', title, attrs);
      if (node) nodes.push(node);
    }
  }

  return nodes;
}
