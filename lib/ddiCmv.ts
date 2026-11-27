/**
 * CESSDA Metadata Validator (CMV) client.
 *
 * Validates a generated DDI Codebook document against the CESSDA Data
 * Catalogue profile through the public CMV REST API. The validator is
 * intentionally limited to the Codebook versions for which CESSDA publishes a
 * profile: DDI 2.6 and DDI 2.5. There is no CMV profile for DDI 2.1.
 *
 * The API returns one entry per constraint violation and an empty list when
 * the document satisfies the profile. Validation is a profile conformance
 * check, not only an XML Schema check: the STANDARD gate also reports missing
 * recommended nodes and missing language attributes.
 */

export type CmvCodebookVersion = '2.6' | '2.5';

export interface CmvProfile {
  version: CmvCodebookVersion;
  label: string;
  uri: string;
}

export interface CmvViolation {
  message: string;
  line?: number;
  column?: number;
}

export interface CmvValidationResult {
  valid: boolean;
  version: CmvCodebookVersion;
  gate: string;
  profile: CmvProfile;
  checkedAt: string;
  violationCount: number;
  violations: CmvViolation[];
}

export const CMV_GATE = 'STANDARD';

const DEFAULT_API_URL = 'https://cmv.cessda.eu/api/V0/Validation';
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_VIOLATIONS = 500;

const PROFILES: Record<CmvCodebookVersion, CmvProfile> = {
  '2.6': {
    version: '2.6',
    label: 'CESSDA Data Catalogue — DDI 2.6',
    uri: 'https://cmv.cessda.eu/profiles/cdc/ddi-2.6/2.1.0/profile.xml',
  },
  '2.5': {
    version: '2.5',
    label: 'CESSDA Data Catalogue — DDI 2.5',
    uri: 'https://cmv.cessda.eu/profiles/cdc/ddi-2.5/3.1.0/profile.xml',
  },
};

export class CmvError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = 'CmvError';
    this.status = status;
  }
}

export function isCmvCodebookVersion(
  value: string | null | undefined
): value is CmvCodebookVersion {
  return value === '2.6' || value === '2.5';
}

export function cmvProfile(version: CmvCodebookVersion): CmvProfile {
  return PROFILES[version];
}

function timeoutMs(): number {
  const parsed = Number(process.env.CMV_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

function apiUrl(): string {
  return process.env.CMV_API_URL?.trim() || DEFAULT_API_URL;
}

function apiViolationToCmv(value: unknown): CmvViolation | null {
  if (typeof value !== 'object' || value === null) return null;

  const record = value as Record<string, unknown>;
  const message = record.message ?? record.Message;
  if (typeof message !== 'string' || !message.trim()) return null;

  const location =
    typeof record.LocationInfo === 'object' && record.LocationInfo !== null
      ? (record.LocationInfo as Record<string, unknown>)
      : typeof record.locationInfo === 'object' && record.locationInfo !== null
        ? (record.locationInfo as Record<string, unknown>)
        : undefined;

  const line = location?.lineNumber ?? location?.LineNumber;
  const column = location?.columnNumber ?? location?.ColumnNumber;

  return {
    message: message.trim(),
    ...(typeof line === 'number' ? { line } : {}),
    ...(typeof column === 'number' ? { column } : {}),
  };
}

/**
 * Validate one DDI Codebook document with the CMV REST API.
 *
 * The XML is sent inline, so the application does not need to expose the
 * document on a public URL. The profile is referenced by its stable CMV URL.
 */
export async function validateCodebookWithCmv(
  xml: string,
  version: CmvCodebookVersion
): Promise<CmvValidationResult> {
  const profile = cmvProfile(version);
  const body = JSON.stringify({
    document: { content: xml },
    profile: { uri: profile.uri },
    validationGateName: CMV_GATE,
  });

  let response: Response;

  try {
    response = await fetch(apiUrl(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new CmvError(
        "Le service CMV n'a pas répondu dans le délai imparti.",
        504
      );
    }

    throw new CmvError('Impossible de contacter le service CMV.', 502);
  }

  if (!response.ok) {
    throw new CmvError(
      `Le service CMV a refusé la validation (HTTP ${response.status}).`,
      response.status === 429 ? 429 : 502
    );
  }

  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new CmvError('Le service CMV a renvoyé une réponse illisible.', 502);
  }

  if (typeof payload !== 'object' || payload === null) {
    throw new CmvError('Le service CMV a renvoyé une réponse inattendue.', 502);
  }

  const record = payload as Record<string, unknown>;
  const rawViolations = record.ConstraintViolation ?? record.constraintViolation;

  if (!Array.isArray(rawViolations)) {
    throw new CmvError('Le service CMV a renvoyé une réponse inattendue.', 502);
  }

  const violations = rawViolations
    .map(apiViolationToCmv)
    .filter((entry): entry is CmvViolation => entry !== null)
    .slice(0, MAX_VIOLATIONS);

  return {
    valid: rawViolations.length === 0,
    version,
    gate: CMV_GATE,
    profile,
    checkedAt: new Date().toISOString(),
    violationCount: rawViolations.length,
    violations,
  };
}
