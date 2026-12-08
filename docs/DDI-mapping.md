# DDI conversion choices

**English** — [Français](DDI-mapping.fr.md)

This document records *why* the JSON → DDI conversion is built the way it is.
The field-by-field correspondence is in [`DDI.md`](DDI.md); this file covers the
decisions behind it: what is emitted, what is folded into another element, what
is deliberately dropped, and which alternatives were rejected.

The application stores one flat JSON object per instance
(`data/responses/<token>/responses.json`) whose keys are the SurveyJS question
names. Three generators produce five DDI versions:

| Output | Serialisation | Code | Mapping input |
| --- | --- | --- | --- |
| DDI Codebook 2.6 / 2.5 / 2.1 | XML | `lib/ddi.ts` + `lib/ddiMapping.ts` | registry in code |
| DDI Lifecycle 3.3 | XML | `lib/ddiLifecycle33.ts` | `data/ddi-lifecycle-mapping.json` |
| DDI Lifecycle 4.0 | JSON | `lib/ddiLifecycle40.ts` | `data/ddi-lifecycle-mapping.json` |

## Summary of the main decisions

| Decision | Alternative rejected | Why |
| --- | --- | --- |
| Emit only elements that exist in the official schemas | Use extension elements or free-form `notes` for everything | Exports must validate against the XSD/JSON Schema; CI enforces it |
| Keep information by folding it into descriptive text | Drop fields without a direct DDI counterpart | Silent data loss is worse than a slightly verbose description |
| Derive URNs and local IDs from the study identifier | Random UUIDs | Reproducible exports, readable diffs, stable references between items |
| Normalise once, then serialise twice (Lifecycle) | Two independent mappers | 3.3 and 4.0 describe the same study; one model keeps them consistent |
| Declarative leaf registry for Codebook | Registry for every structure | People, dates, funding and files need computed or interleaved nodes |
| Parametric table for Lifecycle | Hard-coded element names | A curator can rename an element or reorder sources without touching code |
| Keep both French and English source keys (`dataAppr`, `analyUnit`/`anlyUnit`…) | One canonical key | Existing instances must keep exporting unchanged |
| Lifecycle is export-only | Import both models | The stored JSON is flat; the Codebook importer is the established round-trip |
| Split `dataKind` into several Lifecycle values | Keep one string | `KindOfData` is repeatable and vocabulary-backed |
| Validate Codebook 2.6/2.5 against the CESSDA profile with the `STANDARD` gate | Treat schema validity as sufficient | The profile encodes CESSDA requirements the XSD cannot express |
| Keep CMV advisory until the source fields exist | Fail CI on every profile violation | Filling missing nodes with constants would make the metadata untrue |

## 1. Source model and text handling

The XML exporters share `lib/ddiXml.ts` (4.0 is JSON and uses its own
serialisation):

- **Empty values**: `null`, `undefined`, `''`, `[]` and `{}` are treated as
  absent. An element is never emitted empty, and an attribute is skipped when
  its value is blank. Empty branches disappear entirely (`branch()` returns
  `null`), so a document only contains sections that carry data.
- **XML 1.0 safety**: `cleanText()` removes control characters that XML 1.0
  cannot represent and trims the result. This is why an export can differ from
  the stored string by surrounding whitespace.
- **Lists**: arrays, scalars and objects are all accepted (`asList`,
  `valueList`). Duplicate values are removed while preserving the first
  occurrence, because several SurveyJS fields can produce the same label.
- **Escaping**: `renderNode()` escapes `&`, `<`, `>`, `"` and `'` in text and
  attributes. Escaping quotes everywhere avoids a second code path for
  attribute values.
- **Aliases**: each logical field has a priority list of source keys. Lifecycle
  keys live in the mapping file; Codebook keys live in the registry
  (`sourceKeys`) or in the builder. Aliases exist for historical spellings
  (`analyUnit`/`anlyUnit`), for accented question labels
  (`Évaluation de la qualité des données`) and for SurveyJS quirk names
  (`IDNo@DOI`, `topcClas@Cessda`, `madProgedo`).

The mapping never interprets the meaning of a free-text answer: HTML coming
from a rich-text question is exported as text, not converted to XHTML, because
the flattened metadata is not guaranteed to be valid XHTML 1.1.

## 2. Two conversion pipelines

### Codebook: registry plus builders

`lib/ddiMapping.ts` declares leaves: one JSON key → one DDI element under a
fixed parent path (`stdyDscr/citation/titlStmt`, `stdyDscr/stdyInfo/sumDscr`,
`stdyDscr/method`, `stdyDscr/method/anlyInfo`). A leaf is either one element
(`text`) or one element per list value (`list`). Entries are emitted in
declaration order, which must match the XSD `xs:sequence`.

Everything that cannot be expressed as a leaf stays in `lib/ddi.ts`:

- people and roles, whose DDI shape differs per role and per section;
- dates, which need attributes, range assembly and version-specific notes;
- funding, where one JSON record produces both `fundAg` and `grantNo`;
- file descriptions, where DDI 2.1 accepts only the first name, type and
  version while 2.5/2.6 repeat them;
- sections whose children must be interleaved with computed nodes (for example
  the title statement: title, registry fields, then `IDNo`).

DDI 2.6 is handled by the 2.5 code path. The two only diverge in
`versionStatementNode()` (date in `notes` vs `date` attribute) and in
`buildFileDescriptions()` (repeating elements). The namespace and
`codeBook/@version` attribute select the version.

### Lifecycle: one model, two serialisers

3.3 (XML) and 4.0 (JSON) use different structures for the same information:
3.3 embeds modules and uses `<r:URN>` strings, 4.0 keeps a flat `items` array
and points at items with `Reference` objects. Mapping JSON directly to both
would duplicate every rule. Instead:

1. `lib/ddiLifecycle.ts` reads the flat object once, through the mapping file,
   and produces a typed `LifecycleStudy`.
2. `lib/ddiLifecycle33.ts` arranges it in XML schema order.
3. `lib/ddiLifecycle40.ts` arranges it as JSON items and references.

The shared model also hosts the decisions that must be identical in both
versions: identifier normalisation, date-range assembly, COGS date conversion
and material construction.

The mapping file is the place that knows source keys and the element names a
curator may rename: `sources` (flat keys), `itemFields` (keys inside repeated
objects), `elements` (3.3 element names and 4.0 property names), `labels`
(generated French text), `vocabularies` (CESSDA URIs), `listSeparators` and
per-version `format`/`mediaType`/`extension`/`namespace`/`schemaLocation`/
`prefixes`. A few structural literals stay in code (the `r:Cycle` element,
material type values such as `Document`), because they belong to the document
shape rather than to a configurable field.
Renaming an element or changing a source key is a data edit, not a code change.
A missing element name fails loudly with
`Correspondance DDI Lifecycle 3.3 manquante pour « <name> ».` rather than
producing a half-valid document.

## 3. Identity, versions and URNs

- The study identifier comes from `idno` (fallback: `study`). It is normalised
  by `lifecycleId()`: Unicode decomposition, diacritics removed, everything
  outside `A-Z a-z 0-9 * @ $ _ -` replaced by `-`, leading/trailing dashes
  trimmed. This removes the characters DDI identifiers do not accept while
  keeping the result recognisable.
- Every object gets a deterministic local ID derived from the study ID:
  `<id>.instance`, `<id>.studyunit`, `<id>.datacollection`, `<id>.event1`,
  `<id>.mode1_1`, `<id>.material2`, `<id>.studytopic`… Repeated objects append
  a **1-based** index, so the first event is `event1`. Deterministic IDs make
  exports diff-friendly and let the 4.0 `Reference` objects resolve without a
  lookup table.
- The URN is `urn:ddi:<agency>:<localId>:<version>`, with `agency` and the
  default `version` taken from the mapping file (`fr.ined`, `1`).
- The DDI object version is the ID of the first version statement, when that
  ID looks numeric (`1`, `2.0`, `1.2.3`); a free-text version label is not
  valid there, so the default version (`1`) is used instead. In Lifecycle the
  other version statements are not serialised: their change text and date
  exist only in Codebook. This keeps the Lifecycle `Version` usable inside a
  URN.
- The DOI is **not** part of the URN. It becomes
  `InternationalIdentifier` with managing agency `DOI`, because a DOI is an
  external identifier, not the DDI object identity.
- Codebook keeps `IDNo` and adds a second `IDNo` with `agency="DOI"`. The
  distributor `ID` attribute is only emitted when the value is a valid NCName
  (`xs:ID`); an invalid ID is moved to `abbr` when no abbreviation is already
  present.
- The metadata language comes from the `lang` answer, then from the
  questionnaire language (`fr.json` → `fr`), then from the mapping file. It is
  used for `xml:lang`, the 4.0 `Lang` property and every generated label.
  `parTitl` is the exception: it always carries the other language, because a
  parallel title is written in another language. `altTitl` is a short or
  alternate name (an acronym, for example), so it carries no `xml:lang` and
  no 4.0 `@language`. Generated role labels and the holdings labels are still
  French, so an English instance mixes languages; that is a known limit of
  the current templates.

## 4. Titles, people and citation

- Title priority: `titl`, then `title`, then the instance name (passed as
  `fallbackTitle`), then `Étude sans titre`. An export always has a title.
- `subTitl`, `altTitl` and `parTitl` are distinct in Codebook. Lifecycle has a
  single `AlternateTitle` list, so the alternate and parallel titles are both
  emitted there, alternate first. The parallel title carries a language other
  than the study title; the alternate title is language-neutral.
- Authors become `Creator` (Codebook `AuthEnty`). Referents and the metadata
  team are also exported as people: in Codebook, referents are `othId` with
  `role="Ingénieur référent"` (which is exactly what the importer recognises),
  while the metadata team is the `docDscr/rspStmt/AuthEnty` responsible party.
  In Lifecycle 4.0 both become `Contributor` entries with the role codes
  `Ingénieur référent` and `Équipe de production des métadonnées`. Lifecycle
  3.3 has no role slot on `Creator`, so there they are `Creator` entries
  without a role; the distinction survives only through the source field. This
  asymmetry is accepted rather than inventing an extension.
- Producers and distributors become `Publisher` with a role code. For
  distributors the role is the abbreviation, then the local ID, then the label
  `Diffuseur`, because the abbreviation is the identifying part of the
  organisation.
- Contributors keep their own role; no default is invented.
- `citLONG` is exported as `biblCit` in Codebook. Lifecycle has no free-text
  citation element, so its `Citation` is assembled from the individual parts
  (titles, creators, publishers, date, language, DOI) and `citLONG` is not
  exported at all. `citCOURT` would otherwise be lost, so it is kept as a note
  (`notes` in Codebook, an `OtherMaterial` of type `Note` in Lifecycle).
- Multiple affiliations are joined with `; ` in the single Codebook attribute.
  Lifecycle keeps only the first value because `Affiliation`/`affiliation` are
  single-valued there; the remaining values are not exported. DDI 2.x
  affiliations are qualified attributes, not repeated elements, hence the
  joining choice.
- `prodDate` and `distDate` map to their Codebook statements. Lifecycle has one
  publication date, so `distDate` wins, then `prodDate`; the other is not
  exported in Lifecycle.

## 5. Coverage: topics, geography, universe

- Keywords accept objects (`keyword`, `keyword@vocabURI`) and plain strings.
  The vocabulary URI is preserved: `vocabURI` in Codebook,
  `controlledVocabularyURN`/`ControlledVocabularyURN` in Lifecycle.
- INED and CESSDA topics are two facets of one concept. Codebook keeps two
  facets with `vocab="Ined"` and `vocab="CESSDA Topic Classification"`, which the importer uses to
  restore the right key. Lifecycle has one `Subject` list, so both facets are
  merged, INED first, and the original order is preserved. Merging is
  deliberate: inventing a vocabulary URI for the INED facet would assert a
  controlled vocabulary that does not exist.
- Countries are stored as labels (`France`), not codes, because the `nation`
  question loads the CESSDA `CountryNamesAndCodes` vocabulary.
  `lib/ddiCountryCodes.ts` is generated from that same vocabulary and resolves
  the label to its ISO 3166-1 code, which Codebook writes as `nation/@abbr`
  and Lifecycle as `CountryCode`/`countryCode`. Values that are already codes
  pass through; unknown labels are left without a code, never guessed. Codebook
  repeats `nation` once per language, with `xml:lang` and the same `@abbr`, and
  derives the labels from `Intl.DisplayNames`; identical labels are emitted
  once. The descriptive spatial coverage (`geogCover`, plus `Pays : …`) always
  keeps the label.
- The universe is always emitted in Lifecycle, even when `universe` is empty.
  The universe is where Lifecycle expects the population, geography and time
  periods to live, and the 3.3 study unit is expected to reference one;
  emitting it unconditionally keeps that reference meaningful. Its
  `description` carries the `universe` answer and its
  `GeographyOfUniverse` repeats the coverage information, so spatial context
  survives on both the coverage and the universe.
- `dataKind` is a free-text field that may contain several values separated by
  `,` or `;`. Lifecycle splits it, because `KindOfData` is repeatable and
  vocabulary-backed. Codebook keeps the original string, because
  `dataKind` there is one descriptive element and splitting would lose the
  author's phrasing.

## 6. Dates

Dates are the most heavily transformed data, because the stored format is a
SurveyJS group with attributes (`timePrd@start`, `collDate@event`…).

- **Range assembly** (`dateRanges()`): a record with a direct value becomes a
  simple date. `@start` + `@end` become one range. A record with
  `@event: "start"` opens a range and the next `@event: "end"` closes it,
  taking the end value from `@end` or, when the value was stored in `@start`,
  from `@start`. A trailing open range is still emitted. This supports both
  conventions found in existing responses.
- **Cycle propagation**: when a range is closed, the cycle of the opening
  record wins, then the cycle of the closing record.
- **Cycle typing**: DDI 3.3 `r:Cycle` and DDI 4.0 `Cycle` are integers. A cycle
  that is not an integer (for example "Questionnaire test") is dropped in
  Lifecycle; Codebook keeps it, because `@cycle` is a string there. This is the
  one place where the same input yields different information in the two
  families, and it is deliberate: writing text in an integer field produces an
  invalid document.
- **COGS conversion**: values are recognised as `Duration` (`P…`), `DateTime`
  (`YYYY-MM-DDTHH:MM…`), `Date`, `GYearMonth` (`YYYY-MM`) or `GYear`
  (`YYYY`), in that order. Anything else is parsed with JavaScript `Date` and
  reduced to a `Date` (calendar day); unparseable values are dropped rather
  than written as invalid dates. DDI 3.3 receives the ISO spelling of the same
  value, so both versions carry the same date.
- **Codebook** keeps human-readable dates and adds the attributes the CESSDA
  profile asks for. `timePrd` carries `event` and `cycle` and keeps a range as
  `start — end`. `collDate` is different: a range becomes two nodes,
  `event="start"` and `event="end"`, a single date gets `event="single"`, and
  `@date` is added when the value is a YYYY, YYYY-MM or YYYY-MM-DD date.
  `prodDate` and `distDate` also carry `@date`. The importer still splits a
  textual range on `-`, `–` and `—`, and reads `@date` and `@event` back.

## 7. Method and collection events

- Vocabulary-backed answers (`collModeCV`, `timeMeth`, `sampProcVC`,
  `analyUnit`, `dataKind`) are stored as CESSDA ids or notations. Before
  generation, `lib/ddiControlledVocabularies.ts` resolves them to French and
  English labels. Codebook writes the labels as repeated `concept` children
  (with `vocab` and `vocabURI`) for `anlyUnit`, `timeMeth`, `sampProc`,
  `collMode` and `resInstru`; Lifecycle writes the study-language label and
  attaches the matching CESSDA vocabulary URI (`vocabularies` in the mapping
  file). An unresolved value falls back to the raw stored code. `resInstruCV`
  is not written in Lifecycle because an instrument code needs an instrument
  scheme (see below).
- Free-text detail (`collMode`, `resInstru`, `sampProc`) is attached to the
  first corresponding repeated element in Lifecycle: the `Description` of the
  first collection mode and of the first sampling procedure. Instrument text
  goes to the event description (see below), because instruments have no
  repeated element there. Repeating the same paragraph on every mode would
  misstate that each mode has that description.
- `weight`, `cleanOps` and `dataAppr` have no dedicated Lifecycle property in
  the exported subset. They are merged into one
  `DataCollectionMethodology` description with explicit prefixes
  (`Pondérations :`, `Apurement :`, `Qualité des données :`), which is valid
  DDI and keeps the text searchable.
- `frequenc`, `respRate`, `collSitu`, `instrumentDetail` and the names of the
  data collectors have no element at the chosen level either. They are merged
  into the collection event `Description`
  (`Responsable(s) de la collecte :`, `Situation de collecte :`, `Fréquence :`,
  `Instrument :`, `Taux de réponse :`). Merging into the event, rather than the
  study, reflects where the information belongs.
- **One collection event per date range.** When there are no dates, a single
  event is still created so modes, situation and losses are not lost. The
  event name gains an index only when there is more than one event. Every
  collection mode is repeated on every event: a mode describes the collection
  as a whole, and repeating it keeps each event self-contained.
- `collectionSituation` is written both as an event property
  (`CollectionSituation`) and inside the event description, so it stays visible
  when only the description is read. `cleaning` is written as
  `ActionToMinimizeLosses` at event level and also merged into the methodology
  description, because it applies to the whole data collection as much as to
  one event.
- `instruments` (`resInstruCV`) are not emitted as an instrument scheme in
  Lifecycle. Only the free-text `resInstru` is kept, in the event description.
  Building an `Instrument` scheme would require a questionnaire reference that
  the stored metadata does not contain; a code without a scheme would be
  ambiguous.

## 8. Files, materials and access

`responses.json` has no DDI file-description equivalent in Lifecycle. The
export therefore uses `OtherMaterialScheme` as the single place for
"everything else", with an explicit type on each material:

| Source | Lifecycle `TypeOfMaterial` | Codebook placement |
| --- | --- | --- |
| `relMats` | `Document` | `othrStdyMat/relMat` with `label` |
| `relStdies` | `Étude reliée` | `othrStdyMat/relStdy` |
| `website` | `Site web` | `holdings` (text `Site web de l'enquête`) |
| `url` (DataIned) | `Site web` (used as a fallback source for `website`) | `holdings` (text `DataIned`) |
| `relCit@arch` | `Bibliographie` | `othRefs` with `Bibliographie Archined :` |
| `relCit@ged` | `Bibliographie` | `othRefs` with `Bibliographie Zotero :` |
| `citCOURT` | `Note` | `notes` with `Citation courte :` |
| `madProgedo` | `Accès` | `dataAccs/setAvail/notes` |
| `fileDscrs` | `Fichier de données` | one `fileDscr` per file |

- **Files become `OtherMaterial` entries** whose description is composed as
  `name — content — n observations — n variables — Type : …`. The exported
  Lifecycle subset has no file-description object, and file metadata is
  important enough not to drop; the description keeps every field, including
  the file types, which have no separate property there.
- **The Progedo flag** is a boolean. Codebook emits a human-readable access
  note only when it is true. Lifecycle emits an access material with a fixed
  description from the mapping labels. Absence of the flag means "not
  documented", not "no access", so nothing is emitted for false.
- **Labels are generated in French** and come from the mapping file, not from
  the response. They are stable and can be translated without touching code.
- `relMat` uses the `label` attribute for the name and puts description and URL
  in the text. That shape is valid in all three Codebook versions; the importer
  also accepts a `URI` attribute written by other tools and the
  ` — <url>` convention used here splits back into description and URL.
- `othRefs` texts start with a fixed prefix (`Bibliographie Archined :`,
  `Bibliographie Zotero :`) exactly so the importer can restore
  `relCit@arch`/`relCit@ged`; this is a documented round-trip convention, not
  decoration.

## 9. Output shape

- **Codebook XML**: one XML declaration, `UTF-8`, two-space indentation, one
  root `<codeBook>` with the namespace, `xmlns:xsi`, an `xsi:schemaLocation`
  built from the mapping of namespaces to official XSD URLs, and
  `version="<version>"`. Sections are emitted in schema order and empty
  sections are omitted.
- **Lifecycle 3.3 XML**: prefixes `ddi`, `r`, `s`, `d`, `c`, `xhtml`, `xsi`
  and `xsi:schemaLocation`, all from the mapping file. The instance contains
  its citation, its coverage, and the study unit; modules are embedded where
  3.3 expects them. `xml:lang` is set on every `r:String`, `r:Subject` and
  `r:Keyword`.
- **Lifecycle 4.0 JSON**: a `topLevelReferences` list with the root instance
  identifier, and an `items` list ordered root, study unit, data collection,
  methodology, universe, materials scheme, then each material. Objects point
  at each other with `$type` + `URN`/`Agency`/`ID`/`Version` reference objects
  instead of embedding. Language is carried by `Lang` on the instance and study
  unit and by `{"@language", "@value"}` pairs for every string.
- The 4.0 document has **no `$schema` property**: the publication URL for the
  schema is not reliably resolvable, and the schema uses a COGS extension
  vocabulary. Validation is done with the vendored schema in CI
  (`ajv --strict=false -c ajv-formats`), which avoids asserting a URL that may
  return 404.
- Output is deterministic: same input, same bytes (fixed key order, fixed
  indentation, trailing newline). That is what makes the CI fixtures and diff
  reviews meaningful.

## 10. Version dispatch and filenames

`GET /api/survey/<token>/export/ddi?version=…` accepts `2.6`, `2.5`, `2.1`,
`3.3` and `4.0`. An unknown or missing version falls back to `2.6`, which
preserves the behaviour of existing bookmarks. Media type and extension come
from the Lifecycle mapping file for 3.3/4.0 and are fixed to
`application/xml`/`xml` for Codebook. The filename is
`<name>-ddi-<version>.<ext>`, ASCII-folded from the instance name; the download
is not cached. Missing/invalid admin token → 403, unknown instance or empty
responses → 404, generation failure → 500.

## 11. Import and round-trip (Codebook only)

The importer is the inverse of the Codebook decisions, with tolerance for files
produced by other tools:

- 10 MB limit, DTDs refused (no entity expansion), XML syntax checked before
  parsing, version detected from `codeBook/@version` then from the namespace.
- Elements without attributes are normalised to records, so mappers can treat
  every node uniformly.
- `stdyDscr` is preferred over `docDscr`; the ` — Documentation DDI` suffix is
  removed from the title so re-importing an export does not accumulate it.
- Referents are detected by role text (`ingénieur référent`); a role-less
  `othId` stays a contributor. Unknown `topcClas` vocabularies are imported as
  INED topics with a warning instead of being dropped.
- Repeated `sampProc`, `collMode` and `resInstru` values are partitioned into
  controlled-vocabulary concepts (`sampProcVC`, `collModeCV`, `resInstruCV`)
  and free text (`sampProc`, `collMode`, `resInstru`). A value is a concept
  when it has a `concept` child or is purely numeric (an unenriched export).
  The importer keeps the preferred-language label; numeric types are no longer
  recovered from the XML.
- Bilingual exports are imported in the document language: `concept` children
  and repeated `topcClas`/`nation` elements are filtered by `xml:lang`, then
  `nation` is deduplicated by `@abbr` and `topcClas` by `@ID` or notation.
- `timePrd`, `collDate`, `relMat` and `relStdy` are split back on the
  `—`/`-` separators used at export.
- `dataAccs` present → `madProgedo = true`. The reverse is not exact: a `false`
  flag is not exported, so it comes back absent.
- What cannot round-trip: Lifecycle exports (not importable), structured
  information folded into descriptions (methodology treatment, event
  descriptions, file summaries), numeric codes that were textual in the source,
  and any element not in the registry or the hand-written mappers. Import
  replaces the instance metadata (except `logoFile`); it does not merge.

## 12. Extending the conversion

**Lifecycle** — most changes are data-only:

1. Add or reorder source keys in `sources` (flat fields) or `itemFields`
   (repeated objects).
2. Add new DDI names to `elements` for **both** versions; add a `label` or
   `vocabulary` entry if the element is generated.
3. Handle it in `lib/ddiLifecycle.ts` if it is a new structure; the 3.3/4.0
   builders only need changes when the new element must appear at a specific
   place in the schema sequence.
4. Add the key to `tests/ddi/fixtures/full.json`; the workflow validates all
   five exports.

**Codebook** — position matters:

1. Add a registry entry at the exact position required by the XSD, or extend
   the matching builder for structures.
2. Restrict it with `versions` if the element does not exist in 2.1.
3. Validate: `xmllint --nonet --schema tests/ddi/schemas/codebook-<version>/…`
   for every supported version.

A well-formed document is not enough: `xs:sequence` and required attributes
make schema validation the only reliable check. That is why the workflow
(`.github/workflows/ddi-validation.yml`) validates every export on every change
instead of relying on manual spot checks.

## 13. Known gaps and deliberate limits

| Gap | Consequence | Reason |
| --- | --- | --- |
| No Lifecycle import | Lifecycle files cannot be re-imported | The stored model is flat; a lossless inverse would need a richer model |
| `Cycle` must be numeric | Free-text cycles disappear in Lifecycle | The schema types it as an integer |
| Instruments are not modelled in Lifecycle | Instrument codes are not exported there | No questionnaire reference to attach them to |
| Referent and metadata-team roles are absent from Lifecycle 3.3 | The role cannot be recovered from a 3.3 file | `Creator` has no role slot in the chosen shape |
| Only the first affiliation is exported in Lifecycle | Additional affiliations are lost there | `Affiliation` is single-valued |
| Version statements other than the numeric ID are not serialised in Lifecycle | Version dates and change notes appear only in Codebook | The object `Version` must stay usable in a URN |
| Only one of `distDate`/`prodDate` is exported in Lifecycle | The second publication date is lost there | A citation has one publication date |
| Unknown country labels have no code | No `CountryCode`/`abbr` is written for them | The label is kept, but a code cannot be invented |
| `dataKind` differs between families | Codebook keeps one string, Lifecycle splits it | Codebook has one descriptive element |
| File metadata is summarised in Lifecycle | File details and file version statements are textual or absent | No file object in the exported subset |
| Unparseable dates are dropped in Lifecycle | Some values disappear from Lifecycle exports | Writing a non-date is worse; Codebook keeps the raw text |
| No `$schema` in 4.0 JSON | Consumers must know the schema | The published URL is not reliable; CI uses a vendored copy |
| Bilingual labels cannot be represented in Lifecycle | Lifecycle exports one label in the study language | `CodeValueType` has no language attribute |

These limits are preferable to inventing identifiers, vocabularies or
structures that the source data cannot support: an export that is valid,
deterministic and honest about its provenance is easier to consume and to
maintain than one that guesses.

## 14. Validation and CESSDA profile conformance

Two different questions are asked of an export, and they are kept separate.

**Is the file well-formed and schema-valid?** The generators target the
official DDI schemas, and CI proves it: `xmllint` for Codebook 2.6, 2.5, 2.1 and
Lifecycle 3.3, `ajv-cli` for Lifecycle 4.0. A schema-valid document can still be
semantically thin, but it cannot break a consumer's parser.

**Does the document satisfy the CESSDA Data Catalogue profile?** That profile
is a set of XPath constraints on top of the schema: `IDNo` must carry an
`agency`, `holdings` needs a `URI`, a `distrbtr` is mandatory, an `abstract`
is mandatory, text nodes need `xml:lang`, date nodes need `@date` and
`@event`. CESSDA publishes the profile as a CMV profile and runs it at
<https://cmv.cessda.eu> with gates from `BASIC` to `STRICT`.

The application validates with the **`STANDARD` gate**, which is the first gate
that also reports recommended nodes. Two choices follow from that:

- **Validate in the application, not only in CI.** Export is an administrative
  action, so the person exporting should see the verdict next to the instance
  rather than discover it in a build log. The XML is generated in memory and
  posted to CMV, so nothing is written to disk and no public URL is needed.
- **Only 2.6 and 2.5 are offered.** CESSDA publishes no profile for DDI 2.1 and
  none for Lifecycle 3.3/4.0. Inventing a local profile would measure our own
  choices, not CESSDA conformance, so the button is hidden for those versions
  and the schema check remains the only gate there.

The CI job is deliberately **advisory**: it fails when the API is unreachable,
but publishes profile violations in the job summary instead of failing the
build. The reason is honest scope. The generated documents are schema-valid,
and the technical attributes the profile asks for are now derived from the
answers. What remains is source data, not a generator bug:

| Remaining profile node | Why it is not fabricated |
| --- | --- |
| `AuthEnty/ExtLink` | The questionnaire has no author identifier (for example an ORCID) |
| `serStmt` | A study is not attached to a series |
| `useStmt/restrctn` | The access conditions are a per-study legal statement |

The mandatory nodes (`IDNo` with `agency`, `holdings@URI`, `distrbtr`,
`abstract`) are emitted whenever the corresponding field is filled; the
minimal fixture leaves them empty on purpose, which is why it still fails the
profile.

Filling these with constants would make the indicator green while making the
metadata less true. The fields that can be derived from the answers are now
generated (`xml:lang`, `@date`, `@event`, `nation@abbr`, vocabulary names and
URIs, bilingual `concept` labels), and the questionnaires now carry `lang`,
`IDNo@agency` and a default `dataKind`. The remaining nodes need new questions or real answers. Until
then, a red indicator that names the exact missing nodes is more useful than
a green one that hides them. `scripts/cmv-validate.ts --strict` and the
workflow's `strict` input provide the blocking gate for the day those fields
exist.
