/**
 * Validate the generated DDI Codebook exports with the CESSDA Metadata
 * Validator (CMV), using its public REST API and the STANDARD validation gate.
 *
 * CMV checks a document against a CESSDA profile (an XPath constraint set),
 * not only against the XML Schema. There are profiles for DDI 2.6 and DDI 2.5
 * only, so those are the two versions validated here. DDI 2.1 and the two
 * Lifecycle versions are still covered by the XSD/JSON Schema checks in
 * `ddi-validation.yml`.
 *
 * Usage:
 *
 *   npx --yes tsx@4.23.15 scripts/cmv-validate.ts
 *   npx --yes tsx@4.23.15 scripts/cmv-validate.ts --strict
 *
 * Without `--strict`, profile violations are reported but the process exits 0:
 * they describe metadata quality (missing recommended nodes, language tags),
 * not a broken generator. With `--strict`, any violation fails the run.
 *
 * The API is reachable at https://cmv.cessda.eu/api/V0/Validation. Override the
 * endpoint with CMV_API_URL and the timeout with CMV_TIMEOUT_MS.
 */

import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { generateDdiCodebook } from '../lib/ddi';
import { enrichDdiData } from '../lib/ddiControlledVocabularies';
import {
  CMV_GATE,
  CmvError,
  cmvProfile,
  validateCodebookWithCmv,
} from '../lib/ddiCmv';
import type { CmvCodebookVersion, CmvValidationResult } from '../lib/ddiCmv';

const strict = process.argv.includes('--strict');
const fixturesDir = join(process.cwd(), 'tests/ddi/fixtures');
const versions: CmvCodebookVersion[] = ['2.6', '2.5'];

interface Outcome {
  fixture: string;
  version: CmvCodebookVersion;
  result?: CmvValidationResult;
  error?: string;
}

function buildReport(outcomes: Outcome[]): string {
  const failures = outcomes.filter((outcome) => outcome.error);
  const lines: string[] = [];

  lines.push('## CESSDA Metadata Validator');
  lines.push('');
  lines.push(
    `Gate **${CMV_GATE}** · ${outcomes.length - failures.length}/${outcomes.length} document(s) validated`
  );
  lines.push('');
  lines.push('| Fixture | DDI | Result | Violations |');
  lines.push('| --- | --- | --- | --- |');

  for (const outcome of outcomes) {
    if (outcome.error) {
      lines.push(
        `| ${outcome.fixture} | ${outcome.version} | erreur | ${outcome.error.replace(/\|/g, '\\|')} |`
      );
      continue;
    }

    const result = outcome.result as CmvValidationResult;
    lines.push(
      `| ${outcome.fixture} | ${outcome.version} | ${
        result.valid ? 'conforme' : 'non conforme'
      } | ${result.violationCount} |`
    );
  }

  for (const outcome of outcomes) {
    const result = outcome.result;

    if (!result || result.valid) continue;

    lines.push('');
    lines.push(`### ${outcome.fixture} — DDI ${outcome.version}`);
    lines.push('');

    for (const violation of result.violations.slice(0, 25)) {
      const where =
        violation.line !== undefined ? `L${violation.line}: ` : '';
      lines.push(`- ${where}${violation.message}`);
    }

    if (result.violations.length > 25) {
      lines.push(`- … ${result.violations.length - 25} de plus`);
    }
  }

  return lines.join('\n');
}

async function main(): Promise<void> {
  const outcomes: Outcome[] = [];

  for (const file of readdirSync(fixturesDir)
    .filter((entry) => entry.endsWith('.json'))
    .sort()) {
    const fixture = basename(file, '.json');
    const data = JSON.parse(
      readFileSync(join(fixturesDir, file), 'utf8')
    ) as Record<string, unknown>;
    const vocabulary = await enrichDdiData(data);

    for (const version of versions) {
      const xml = generateDdiCodebook(data, {
        version,
        fallbackTitle: fixture,
        vocabulary,
      });

      try {
        const result = await validateCodebookWithCmv(xml, version);
        outcomes.push({ fixture, version, result });

        console.log(
          `${fixture} DDI ${version} (${cmvProfile(version).label}, ${
            result.gate
          }): ${
            result.valid
              ? 'conforme'
              : `${result.violationCount} violation(s)`
          }`
        );
      } catch (error) {
        const message =
          error instanceof CmvError ? error.message : String(error);
        outcomes.push({ fixture, version, error: message });
        console.error(
          `${fixture} DDI ${version}: validation failed — ${message}`
        );
      }
    }
  }

  const report = buildReport(outcomes);
  console.log(`\n${report}`);

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    appendFileSync(summaryFile, `${report}\n`, 'utf8');
  }

  const failures = outcomes.filter((outcome) => outcome.error);
  const invalid = outcomes.filter(
    (outcome) => outcome.result && !outcome.result.valid
  );

  if (failures.length > 0) {
    console.error(`\n${failures.length} document(s) could not be validated.`);
    process.exitCode = 1;
    return;
  }

  if (strict && invalid.length > 0) {
    console.error(
      `\n${invalid.length} document(s) violate the CESSDA profile (--strict).`
    );
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
