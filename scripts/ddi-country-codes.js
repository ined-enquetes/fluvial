/**
 * Regenerate `lib/ddiCountryCodes.ts` from the CESSDA country vocabulary.
 *
 * The `nation` question stores the vocabulary title ("France", "Mayotte"), but
 * the CESSDA Data Catalogue profile recommends the ISO 3166-1 alpha-2 code as
 * `nation/@abbr`. This script downloads the vocabulary in English and French
 * and writes the label -> code table used by the generator.
 *
 * Usage: node scripts/ddi-country-codes.js
 */

const { writeFileSync } = require('fs');
const { join } = require('path');

const BASE =
  'https://vocabularies.cessda.eu/v2/codes/CountryNamesAndCodes/1.0.0';
const OUTPUT = join(__dirname, '..', 'lib', 'ddiCountryCodes.ts');

async function fetchCodes(lang) {
  const response = await fetch(`${BASE}/${lang}/`);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${lang}`);
  }

  return response.json();
}

async function main() {
  const [en, fr] = await Promise.all([fetchCodes('en'), fetchCodes('fr')]);
  const codes = new Map();

  for (const entry of [...en, ...fr]) {
    if (!entry || entry.deprecated) continue;

    const title = String(entry.title ?? '').trim();
    const notation = String(entry.notation ?? '').trim();
    if (!title || !notation) continue;

    if (!codes.has(title)) codes.set(title, notation);
  }

  const entries = [...codes.entries()].sort((a, b) =>
    a[0].localeCompare(b[0], 'en')
  );

  const lines = [
    '/**',
    ' * ISO 3166-1 alpha-2 codes for the country labels used by the `nation`',
    ' * question.',
    ' *',
    ' * The questionnaire stores the CESSDA `CountryNamesAndCodes` title, not the',
    ' * notation, so the generator needs a label -> code map to emit the optional',
    ' * `nation@abbr` attribute. The table below is generated from the same',
    ' * vocabulary the question loads (`CountryNamesAndCodes` 1.0.0), in English',
    ' * and French, so a label imported from either language resolves.',
    ' *',
    ' * Regenerate with `node scripts/ddi-country-codes.js` when CESSDA publishes a',
    ' * new version of the vocabulary.',
    ' */',
    '',
    'export const DDI_COUNTRY_CODES: Record<string, string> = {',
    ...entries.map(
      ([title, code]) => `  ${JSON.stringify(title)}: ${JSON.stringify(code)},`
    ),
    '};',
    '',
    '/** Resolve a country label or an existing two-letter code. */',
    'export function countryCode(label: string): string | undefined {',
    '  const value = label.trim();',
    '  if (/^[A-Z]{2}$/.test(value)) return value;',
    '  return DDI_COUNTRY_CODES[value];',
    '}',
    '',
  ];

  writeFileSync(OUTPUT, lines.join('\n'), 'utf8');
  console.log(`${entries.length} country codes written to ${OUTPUT}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
