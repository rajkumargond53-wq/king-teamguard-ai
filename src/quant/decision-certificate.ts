/** Optional portable sidecar. Legacy Passports, receipts and signatures retain their original formats. */
import { businessDaysRemaining, canonicalJson, sha256 } from './engine.js';
import { validateIntelligenceInput, type IntelligenceInput } from './intel-kernel.js';
import { ADDED_IN_1_2_1, analyzeDecisionAssurance, DECISION_ASSURANCE_VERSION, DEFAULT_ACCEPTANCE_POLICY, LEGACY_DECISION_ASSURANCE_VERSION, type DecisionAssuranceResult } from './decision-assurance.js';

export const DECISION_CERTIFICATE_SCHEMA = 'king-decision-assurance-certificate-1';
export const DECISION_CERTIFICATE_LIMIT_BYTES = 256 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const STATEMENT = 'Unsigned integrity and mathematical recomputation evidence. Jira authenticity, signer identity, formal proof and execution authorization are not established by this certificate.';
export interface DecisionCertificate {
  schema: typeof DECISION_CERTIFICATE_SCHEMA;
  /** New certificates use the current version; 1.2.0 certificates exported earlier remain verifiable. */
  algorithmVersion: typeof DECISION_ASSURANCE_VERSION | typeof LEGACY_DECISION_ASSURANCE_VERSION;
  statement: string;
  passportRoot: string | null;
  input: IntelligenceInput;
  result: DecisionAssuranceResult;
  inputSha256: string;
  resultSha256: string;
  certificateSha256: string;
}
export interface CertificateVerification {
  status: 'verified' | 'tampered' | 'invalid' | 'unsupported-version' | 'incomplete';
  reason: string;
}
const INPUT_FIELDS = ['graph', 'seed', 'scope', 'candidates', 'maxSetSize', 'objective', 'constraints', 'evidenceSources', 'criticalKeys', 'retrievalState', 'live', 'utility'];
const CERTIFICATE_FIELDS = ['schema', 'algorithmVersion', 'statement', 'passportRoot', 'input', 'result', 'inputSha256', 'resultSha256', 'certificateSha256'];
function exactFields(value: unknown, fields: string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

/** Reject non-JSON values before serialization can silently coerce them; bound depth and allocation. */
function safeJson(value: unknown): boolean {
  let count = 0;
  function visit(item: unknown, depth: number): boolean {
    count++;
    if (count > 40_000 || depth > 24) return false;
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'string') return item.length <= DECISION_CERTIFICATE_LIMIT_BYTES;
    if (typeof item !== 'object') return false;
    if (Array.isArray(item)) return item.length <= 20_000 && item.every(child => visit(child, depth + 1));
    if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
    return Object.entries(item).every(([key, child]) => !['__proto__', 'constructor', 'prototype'].includes(key) && visit(child, depth + 1));
  }
  return visit(value, 0);
}
function supportedInput(value: unknown): value is IntelligenceInput {
  if (!safeJson(value) || !exactFields(value, INPUT_FIELDS)) return false;
  try { return validateIntelligenceInput(value) === null; } catch { return false; }
}
function snapshot<T>(value: T): T {
  if (!safeJson(value)) throw new Error('Certificate input must be bounded finite JSON.');
  const serialized = canonicalJson(value);
  if (new TextEncoder().encode(serialized).length > DECISION_CERTIFICATE_LIMIT_BYTES) throw new Error('Certificate exceeds its byte limit.');
  return JSON.parse(serialized) as T;
}
/** Certificates cover the shipped all-mandatory acceptance policy only; any other policy is unsupported here. */
const defaultPolicy = (result: unknown) => !!result && typeof result === 'object'
  && canonicalJson((result as DecisionAssuranceResult).acceptancePolicy ?? null) === canonicalJson({ id: DEFAULT_ACCEPTANCE_POLICY.id, diagnostic: [] });
const SUPPORTED = new Set<string>([DECISION_ASSURANCE_VERSION, LEGACY_DECISION_ASSURANCE_VERSION]);
/** Express a current result in an older version's exact shape: remove only the fields added since, and relabel it. */
function asVersion(result: DecisionAssuranceResult, version: string): unknown {
  if (version === DECISION_ASSURANCE_VERSION) return result;
  const copy = JSON.parse(canonicalJson(result)) as Record<string, any>;
  copy.algorithmVersion = version;
  for (const plan of copy.plans) for (const key of ADDED_IN_1_2_1.plan) delete plan[key];
  for (const scenario of copy.testedScenarios) for (const key of ADDED_IN_1_2_1.scenario) delete scenario[key];
  return copy;
}
function unsigned(certificate: DecisionCertificate) {
  const { certificateSha256: _digest, ...content } = certificate;
  return content;
}

/** Recompute before exporting. A client result alone can never establish mathematical verification. */
export async function createDecisionCertificate(input: IntelligenceInput, result: DecisionAssuranceResult, passportRoot: string | null = null): Promise<DecisionCertificate> {
  const frozenInput = snapshot(input);
  const frozenResult = snapshot(result);
  if (!supportedInput(frozenInput) || frozenInput.graph.issueKeys.length > 100 || frozenResult.state !== 'complete'
    || frozenResult.algorithmVersion !== DECISION_ASSURANCE_VERSION || !defaultPolicy(frozenResult) || (passportRoot !== null && !HASH.test(passportRoot))) {
    throw new Error('A complete supported analysis and an optional valid Passport root are required.');
  }
  const recomputed = await analyzeDecisionAssurance(frozenInput);
  if (recomputed.state !== 'complete' || canonicalJson(recomputed) !== canonicalJson(frozenResult)) throw new Error('The exported analysis did not match independent recomputation.');
  const certificate: DecisionCertificate = {
    schema: DECISION_CERTIFICATE_SCHEMA, algorithmVersion: DECISION_ASSURANCE_VERSION, statement: STATEMENT,
    passportRoot, input: frozenInput, result: frozenResult,
    inputSha256: await sha256(canonicalJson(frozenInput)), resultSha256: await sha256(canonicalJson(frozenResult)), certificateSha256: '',
  };
  certificate.certificateSha256 = await sha256(canonicalJson(unsigned(certificate)));
  return snapshot(certificate);
}

/** Offline verification checks digests and reruns the actual bounded engine. No network or storage writes. */
export async function verifyDecisionCertificate(serialized: string): Promise<CertificateVerification> {
  const invalid = (reason: string): CertificateVerification => ({ status: 'invalid', reason });
  if (typeof serialized !== 'string' || new TextEncoder().encode(serialized).length > DECISION_CERTIFICATE_LIMIT_BYTES) return invalid('Certificate exceeds its byte limit.');
  let value: unknown;
  try { value = JSON.parse(serialized); } catch { return invalid('Certificate is not JSON.'); }
  if (!safeJson(value) || !exactFields(value, CERTIFICATE_FIELDS)) return invalid('Certificate fields are invalid.');
  const certificate = value as DecisionCertificate;
  if (certificate.schema !== DECISION_CERTIFICATE_SCHEMA || !SUPPORTED.has(certificate.algorithmVersion)) return { status: 'unsupported-version', reason: 'The certificate or algorithm version is unsupported.' };
  if (certificate.statement !== STATEMENT || !supportedInput(certificate.input) || certificate.input.graph.issueKeys.length > 100
    || !safeJson(certificate.result) || !certificate.result || typeof certificate.result !== 'object'
    || certificate.result.algorithmVersion !== certificate.algorithmVersion
    || (certificate.passportRoot !== null && (typeof certificate.passportRoot !== 'string' || !HASH.test(certificate.passportRoot)))
    || ![certificate.inputSha256, certificate.resultSha256, certificate.certificateSha256].every(hash => typeof hash === 'string' && HASH.test(hash))) return invalid('The input, result or integrity fields are unsupported.');
  if (!defaultPolicy(certificate.result)) return { status: 'unsupported-version', reason: 'Only the shipped all-mandatory acceptance policy is supported.' };
  if (certificate.result.state !== 'complete') return { status: 'incomplete', reason: 'Incomplete analysis cannot establish a complete certificate.' };
  if (await sha256(canonicalJson(certificate.input)) !== certificate.inputSha256
    || await sha256(canonicalJson(certificate.result)) !== certificate.resultSha256
    || await sha256(canonicalJson(unsigned(certificate))) !== certificate.certificateSha256) return { status: 'tampered', reason: 'An input, result or certificate SHA-256 does not match.' };
  try {
    const recomputed = await analyzeDecisionAssurance(certificate.input);
    if (recomputed.state !== 'complete') return { status: 'incomplete', reason: 'Independent bounded recomputation did not complete. No verification success is established.' };
    if (canonicalJson(asVersion(recomputed, certificate.algorithmVersion)) !== canonicalJson(certificate.result)) return { status: 'tampered', reason: 'The mathematical result does not match independent recomputation.' };
    return { status: 'verified', reason: STATEMENT };
  } catch { return invalid('The certificate could not be independently recomputed.'); }
}

/** Pure comparison only. The caller must obtain the fresh input through an authorized read-only path. */
export function compareDecisionFreshness(original: IntelligenceInput, fresh: IntelligenceInput): { state: 'current' | 'requires-recomputation' | 'policy-changed' | 'insufficient-evidence'; changedFields: string[]; note: string } {
  const note = 'Input comparison only. This function does not establish Jira permissions, signature authenticity or execution authorization.';
  if (!supportedInput(original) || !supportedInput(fresh) || fresh.retrievalState !== 'complete') return { state: 'insufficient-evidence', changedFields: [], note };
  const changedFields = INPUT_FIELDS.filter(key => {
    if (key === 'graph') {
      const { capturedAt: _originalTime, ...a } = original.graph;
      const { capturedAt: _freshTime, ...b } = fresh.graph;
      const capacityChanged = businessDaysRemaining(original.graph.capturedAt, original.graph.deadline)
        !== businessDaysRemaining(fresh.graph.capturedAt, fresh.graph.deadline);
      return capacityChanged || canonicalJson(a) !== canonicalJson(b);
    }
    return canonicalJson(original[key as keyof IntelligenceInput]) !== canonicalJson(fresh[key as keyof IntelligenceInput]);
  });
  const policyChanged = canonicalJson(original.constraints.policy) !== canonicalJson(fresh.constraints.policy);
  return { state: policyChanged ? 'policy-changed' : changedFields.length ? 'requires-recomputation' : 'current', changedFields, note };
}
