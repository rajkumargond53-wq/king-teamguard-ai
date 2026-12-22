/**
 * The passport verifier. It runs outside Jira and Forge, with no network.
 *
 * It answers one question at a time and keeps the answers apart:
 *   - Which calculations were recomputed, and did they match?
 *   - Is the evidence intact (digests, hash chain)?
 *   - Which formal proofs are only referenced, not re-checked here?
 *   - What is missing?
 *   - Authenticity: never established. A passport is unsigned.
 *   - Execution authorization: never established. A passport records history.
 *
 * Independent paths (where there are two ways to get the same answer, both are used):
 *   - Digests: the passport's own canonical JSON and SHA-256 (no node:crypto), compared
 *     with the hashes the app wrote.
 *   - Policy rules: the production evaluator and the reference evaluator that the test
 *     suite uses (symbolic.reference), plus a second reading of the KDPL source.
 *   - Not independent: Monte Carlo and critical path. They are recomputed by the same
 *     engine that made them. That catches changed input and results, not an engine flaw.
 *
 * It never trusts a field because the file says it is true. A theorem list is compared
 * with the manifest that was bundled with the verifier, and it is still reported as
 * referenced unless the Lean kernel was actually replayed on this machine.
 */
import { verifyMathReceipt, type MathReceiptV1 } from '../quant/phase3b';
import { MANDATORY_POLICY, SYMBOLIC_VERSION, enforceRules, evaluateFacts, type Policy, type RulesInForce } from '../quant/symbolic.js';
import { compileKdpl } from '../quant/kdpl.js';
import { referenceOutcome } from '../../static/main-custom-ui/src/lib/symbolic.reference';
import { referenceRun } from '../../static/main-custom-ui/src/lib/kdpl.reference';
import { verifyWithEvidence, type BoundRecord } from '../governance/evidence';
import { isAdministrativeEvent } from '../governance/temporal';
import type { AuditEvent } from '../governance/contracts';
import { canonical, CanonicalError, CANONICAL_ID } from './canonical';
import { sha256Hex } from './sha256';
import { PASSPORT_LIMITS, PASSPORT_SCHEMA, VERIFICATION_SCHEMA, TEMPORAL_ASSUMPTIONS, pickExploration, pickFormal, type FormalManifest, type Passport } from './spec';
import { deriveAuthorization, digestOfValue, independentTools } from './tools';
import { forecastOf } from './build';
import { runIntelligence } from '../quant/intelligence';
import { LEGACY_INTELLIGENCE_VERSION, isIntelligenceVersion } from '../quant/intel-kernel';
import { checkEvidence, shapeProblem } from '../solver/check';
import { checkSignature, type SignaturePolicy, type SignatureResult } from '../pqc/verify';
import { withoutSignature } from '../pqc/payload';
import type { MlDsaEngine, TrustStore } from '../pqc/spec';
import { lifecycleForAudit, scheduleFromReceipt } from '../solver/adapt';
import type { SolverEvidence, SolverInput } from '../solver/spec';

export type Status = 'VERIFIED' | 'KERNEL_REPLAYED' | 'INTEGRITY_ONLY' | 'REFERENCED' | 'NOT_VERIFIED' | 'MISSING' | 'VIOLATION' | 'FAILED' | 'NOT_ESTABLISHED';
export type ComponentId = 'structure' | 'digests' | 'mathematics' | 'forecast' | 'recovery' | 'policy' | 'formal' | 'temporal' | 'audit' | 'approvals' | 'solver' | 'intelligence' | 'signature';
export interface Problem { code: string; explanation: string }
export interface Component { id: ComponentId; title: string; status: Status; basis: string; checked: string[]; problems: Problem[]; notes: string[] }

export interface VerifyOptions {
  /** The proof manifest bundled with this verifier. Formal claims are compared with it. */
  manifest?: FormalManifest | null;
  /** A root digest obtained some other way, such as by message or phone. */
  expectRoot?: string;
  /** A head hash of the audit ledger obtained from a trusted source. */
  expectHead?: string;
  expectTenant?: string;
  /** The digest of the policy text that should have been in force, obtained from a source you trust. */
  expectPolicyDigest?: string;
  /** For the age check. */
  now?: string;
  maxAgeHours?: number;
  /** Result of a Lean kernel replay run on this machine, if one was run. */
  kernelReplay?: { passed: boolean; detail: string; manifestMatches: boolean } | null;
  /**
   * Signature checking. Without `engine` a signed passport is checked for everything except the signature, which stays unchecked.
   * Without `trust`, a valid signature does not establish a signer: the key in the file is never trusted for being in the file.
   */
  signature?: { engine: MlDsaEngine | null; trust: TrustStore | null; policy?: SignaturePolicy };
}

export interface Verification {
  schema: typeof VERIFICATION_SCHEMA;
  passportRoot: string | null;
  components: Component[];
  summary: {
    verdict: 'ACCEPTED_WITH_LIMITS' | 'INCOMPLETE' | 'FINDINGS' | 'REJECTED';
    verdictMeaning: string;
    calculationsRecomputed: ComponentId[];
    evidenceIntegrity: 'INTACT' | 'PARTIAL' | 'BROKEN' | 'NOT_CHECKED';
    referencedProofs: { policyAuthorizationTheorems: number; temporalModelTheorems: number; kernelReplayedHere: boolean };
    missingEvidence: string[];
    pinnedRoot: 'MATCHES' | 'DIFFERS' | 'NOT_PROVIDED';
    authenticity: 'NOT_ESTABLISHED' | 'SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED' | 'TRUSTED_SIGNER_VERIFIED';
    signer: { algorithm: string; fingerprint: string; label: string | null; signedAt: string; keyStatus: string | null } | null;
    executionAuthorization: 'NOT_ESTABLISHED';
    asOf: { createdAt: string | null; auditSequence: number | null };
  };
  limitations: string[];
}

const HASH = /^[a-f0-9]{64}$/;
const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const sameValue = (a: unknown, b: unknown): boolean => { try { return canonical(a) === canonical(b); } catch { return false; } };
const component = (id: ComponentId, title: string): Component => ({ id, title, status: 'NOT_VERIFIED', basis: 'none', checked: [], problems: [], notes: [] });
const fail = (c: Component, code: string, explanation: string) => { c.problems.push({ code, explanation }); c.status = 'FAILED'; };
const SECTION_NAMES = ['mathematics', 'recovery', 'policy', 'formal', 'temporal', 'audit', 'authorization', 'solver', 'intelligence'];
const TOP_KEYS = ['schema', 'createdAt', 'generator', 'authenticity', 'sections', 'limitations', 'digests', 'signature'];
const GENESIS = '0'.repeat(64);

/** Reads text that claims to be a passport. The size limit is checked before anything is parsed. */
export async function verifyPassportText(text: string, options: VerifyOptions = {}): Promise<Verification> {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > PASSPORT_LIMITS.bytes) return rejected(`The file is ${bytes} bytes. The limit is ${PASSPORT_LIMITS.bytes}.`, 'TOO_LARGE');
  let value: unknown;
  try { value = JSON.parse(text); } catch { return rejected('The file is not valid JSON.', 'NOT_JSON'); }
  return verifyPassport(value, options);
}

function rejected(explanation: string, code: string): Verification {
  const structure = component('structure', 'File structure'); fail(structure, code, explanation);
  return finish([structure], null, null, options0, null);
}
const options0: VerifyOptions = {};

export async function verifyPassport(value: unknown, options: VerifyOptions = {}): Promise<Verification> {
  const components: Component[] = [];
  const structure = component('structure', 'File structure'); components.push(structure);
  if (!isObject(value)) { fail(structure, 'NOT_AN_OBJECT', 'A passport is a JSON object.'); return finish(components, null, null, options, null); }
  const passport = value as Partial<Passport> & Record<string, any>;
  if (passport.schema !== PASSPORT_SCHEMA) { fail(structure, 'UNKNOWN_SCHEMA', `The schema is "${String(passport.schema)}". This verifier reads ${PASSPORT_SCHEMA}.`); return finish(components, null, null, options, null); }
  for (const key of Object.keys(passport)) if (!TOP_KEYS.includes(key)) fail(structure, 'UNEXPECTED_FIELD', `The field "${key.slice(0, 40)}" is not part of the format.`);
  if (!isObject(passport.sections)) { fail(structure, 'NO_SECTIONS', 'The file has no sections object.'); return finish(components, null, null, options, null); }
  for (const key of Object.keys(passport.sections)) if (!SECTION_NAMES.includes(key)) fail(structure, 'UNEXPECTED_SECTION', `The section "${key.slice(0, 40)}" is not part of the format.`);
  const sections = passport.sections as Record<string, any>;
  const bounds: Array<[string, unknown, number]> = [['audit events', sections.audit?.events, PASSPORT_LIMITS.events], ['decision records', sections.audit?.records, PASSPORT_LIMITS.records], ['policy plans', sections.policy?.plans, PASSPORT_LIMITS.plans], ['policies', sections.policy?.policies, PASSPORT_LIMITS.policies], ['candidates', sections.recovery?.candidates, PASSPORT_LIMITS.plans]];
  for (const [label, list, max] of bounds) if (list !== undefined && (!Array.isArray(list) || list.length > max)) fail(structure, 'BOUND_EXCEEDED', `The ${label} are not a list of at most ${max}.`);
  if (typeof sections.policy?.kdplSource === 'string' && sections.policy.kdplSource.length > PASSPORT_LIMITS.kdplCharacters) fail(structure, 'BOUND_EXCEEDED', 'The policy text is longer than the limit.');
  if (typeof passport.createdAt !== 'string' || !Number.isFinite(Date.parse(passport.createdAt))) fail(structure, 'BAD_TIME', 'createdAt is not a readable time.');
  if (passport.authenticity?.signed !== false) fail(structure, 'SIGNATURE_CLAIM', 'The file claims to be signed. This format has no signatures, so the claim cannot be honored.');
  if (structure.problems.length) return finish(components, null, passport.createdAt ?? null, options, null);
  structure.checked.push('The schema, the field names, the section names and the size bounds are as expected.');
  structure.status = 'VERIFIED'; structure.basis = 'recomputed';

  // Age. Only checked when the caller asks, because the verifier has no trusted clock of its own.
  if (options.maxAgeHours !== undefined && options.now) {
    const age = (Date.parse(options.now) - Date.parse(passport.createdAt!)) / 3_600_000;
    if (Number.isFinite(age) && age < -0.0833) fail(structure, 'FROM_THE_FUTURE', 'The passport says it was made later than the time used for this check, by more than five minutes. Either a clock is wrong or the file was made up.');
    else if (!Number.isFinite(age) || age > options.maxAgeHours) fail(structure, 'STALE', `The passport is older than the ${options.maxAgeHours} hours allowed. An old passport shows history up to its own time, not the present.`);
    else structure.checked.push(`The passport is ${Math.max(0, Math.round(age))} hours old, within the ${options.maxAgeHours} allowed.`);
  }

  // The signature envelope is outside the digests: it signs them. The digest check therefore sees the passport without it.
  components.push(checkDigests(withoutSignature(passport) as unknown as Passport, options));
  const root = HASH.test(passport.digests?.root ?? '') ? passport.digests!.root : null;
  let events: AuditEvent[] = []; let records: BoundRecord[] = []; let auditSequence: number | null = null; let signature: SignatureResult | undefined;
  try {
    components.push(await checkMathematics(sections.mathematics));
    components.push(checkForecast(sections.mathematics, components[components.length - 1]));
    components.push(checkPolicy(sections.policy, options));
    components.push(checkRecovery(sections.recovery, sections.policy));
    components.push(checkFormal(sections.formal, options));
    const audit = checkAudit(sections.audit, options); components.push(audit.component); events = audit.events; records = audit.records; auditSequence = audit.sequence;
    components.push(checkTemporal(sections.temporal, sections.audit, events, records, audit.component, options));
    components.push(checkApprovals(sections.authorization, sections.audit, events, records, audit.component));
    // Optional. A passport made before the solver existed has no such section, and its result does not change.
    if (sections.solver !== undefined) components.push(checkSolver(sections.solver, sections, events, records));
    // Optional. A passport made before decision intelligence existed has no such section, and its result does not change.
    if (sections.intelligence !== undefined) components.push(await checkIntelligence(sections.intelligence, sections));
    // Optional. An unsigned passport has no signature component and its result does not change.
    if (passport.signature !== undefined || options.signature?.policy?.requireSignature) { const checked = checkSignatureComponent(passport, options); components.push(checked.component); signature = checked.result; }
  } catch (error) {
    const crash = component('structure', 'Internal check'); fail(crash, error instanceof CanonicalError ? 'UNREADABLE_VALUE' : 'CHECK_ABORTED', error instanceof CanonicalError ? `A value cannot be written in canonical form: ${error.message}` : 'A check stopped because the content is malformed. Nothing is concluded from it.'); components.push(crash);
  }
  return finish(components, root, passport.createdAt!, options, auditSequence, passport as Passport, signature);
}

/* ---------- digests ---------- */
function checkDigests(passport: Passport, options: VerifyOptions): Component {
  const c = component('digests', 'Digests'); c.basis = 'independent SHA-256 and canonical JSON';
  const d = passport.digests;
  if (!isObject(d) || d.algorithm !== 'sha256' || d.canonicalization !== CANONICAL_ID || !isObject(d.sections) || !HASH.test(d.root ?? '')) { fail(c, 'BAD_DIGEST_BLOCK', 'The digest block is missing or not in the form this verifier reads.'); return c; }
  try {
    const present = Object.keys(passport.sections);
    for (const name of present) {
      const actual = digestOfValue((passport.sections as Record<string, unknown>)[name]);
      if (d.sections[name] !== actual) fail(c, 'SECTION_DIGEST_DIFFERS', `The "${name}" section does not match its recorded digest. It was changed after the passport was made.`);
      else c.checked.push(`The "${name}" section matches its digest.`);
    }
    for (const name of Object.keys(d.sections)) if (!present.includes(name)) fail(c, 'DIGEST_FOR_ABSENT_SECTION', `A digest is listed for "${name}", but that section is not in the file.`);
    const { digests: _omit, ...rest } = passport;
    const root = digestOfValue({ ...rest, digests: { algorithm: d.algorithm, canonicalization: d.canonicalization, sections: d.sections } });
    if (root !== d.root) fail(c, 'ROOT_DIGEST_DIFFERS', 'The root digest does not match the content. Something outside the sections (the header, the limits or the generator) was changed, or the file was assembled by hand.');
    else c.checked.push('The root digest matches the whole file.');
  } catch (error) { fail(c, 'UNREADABLE_VALUE', error instanceof CanonicalError ? error.message : 'The content cannot be digested.'); }
  if (options.expectRoot) {
    if (options.expectRoot.toLowerCase() === d.root) c.notes.push('The root digest equals the digest you supplied. If you obtained that digest from a source you trust, the file is the one that source meant.');
    else fail(c, 'PINNED_ROOT_DIFFERS', 'The root digest is not the digest you supplied. This is not the file you expected.');
  }
  if (!c.problems.length) { c.status = 'INTEGRITY_ONLY'; c.notes.push('A matching digest shows the file is unchanged. Nobody signed it, so it does not show who made it.'); }
  return c;
}

/* ---------- mathematics and forecast ---------- */
async function checkMathematics(section: any): Promise<Component> {
  const c = component('mathematics', 'Mathematical receipt'); c.basis = 'recomputed (CPM and Monte Carlo by the same engine; hashes independently)';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no mathematical section.'); return c; }
  const receipt = section.receipt as MathReceiptV1;
  const issueCount = Array.isArray(receipt?.normalizedInput?.issueKeys) ? receipt.normalizedInput.issueKeys.length : 0;
  const result = await verifyMathReceipt(receipt, { state: 'complete', issueCount, pageCount: 1, warning: null });
  if (result.status === 'verified') { c.checked.push('The receipt was recomputed from its inputs and gave the same results and hashes.'); c.status = 'VERIFIED'; }
  else if (result.status === 'tampered') fail(c, 'RECEIPT_TAMPERED', `The receipt does not recompute: ${result.reason}`);
  else if (result.status === 'invalid') fail(c, 'RECEIPT_MALFORMED', result.reason);
  else { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'RECEIPT_UNSUPPORTED', explanation: result.reason }); }
  if (c.status === 'VERIFIED') {
    // Second path: the hashes again, with the passport's own canonical JSON and SHA-256.
    const input = receipt.normalizedInput;
    const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
    const graph = sha256Hex(canonical({ issueKeys: [...input.issueKeys].sort(), dependencies: [...input.dependencies].sort((a, b) => lexical(canonical(a), canonical(b))) }));
    const math = sha256Hex(canonical({ schemaVersion: receipt.schemaVersion, algorithmVersion: receipt.engineVersion, normalizedInput: input, graphSnapshotSha256: graph, result: receipt.result }));
    if (graph !== receipt.graphSnapshotSha256 || math !== receipt.mathematicalResultHash) fail(c, 'INDEPENDENT_HASH_DIFFERS', 'The engine accepted the receipt, but the independent hash path gives a different digest.');
    else c.checked.push('The graph hash and the result hash also match when computed again with the passport\'s own canonical JSON and SHA-256.');
  }
  if (!Array.isArray(section.assumptions)) fail(c, 'ASSUMPTIONS_MISSING', 'The assumptions are not a list.');
  c.notes.push('A verified receipt shows the numbers follow from the inputs. It does not show the inputs came from Jira, and it says nothing about real-world accuracy.');
  return c;
}

function checkForecast(section: any, math: Component): Component {
  const c = component('forecast', 'Forecast claims'); c.basis = 'derived from the verified receipt';
  if (!section) { c.status = 'MISSING'; return c; }
  if (math.status !== 'VERIFIED') { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'RECEIPT_NOT_VERIFIED', explanation: 'The forecast cannot be checked because the receipt did not verify.' }); return c; }
  const expected = forecastOf(section.receipt); const claimed = section.forecast ?? {};
  for (const key of Object.keys(expected) as Array<keyof typeof expected>) {
    if (!Object.is(expected[key], claimed[key]) && expected[key] !== claimed[key]) fail(c, 'FORECAST_DIFFERS', `The forecast says ${key} is ${JSON.stringify(claimed[key])}, but the receipt gives ${JSON.stringify(expected[key])}.`);
  }
  if (!c.problems.length) { c.status = 'VERIFIED'; c.checked.push('Every forecast value equals the value in the verified receipt.'); }
  return c;
}

/* ---------- policy ---------- */
function checkPolicy(section: any, options: VerifyOptions): Component {
  const c = component('policy', 'Policy and symbolic trace'); c.basis = 'recomputed, with a reference evaluator as a second path';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no policy section.'); return c; }
  const policies = section.policies as Policy[]; const plans = section.plans as any[];
  if (!Array.isArray(policies) || !Array.isArray(plans) || !isObject(section.report) || !Array.isArray(section.problems)) { fail(c, 'POLICY_MALFORMED', 'The policy section is not in the expected form.'); return c; }
  if (!sameValue(policies[0], MANDATORY_POLICY)) fail(c, 'MANDATORY_RULES_SUBSTITUTED', 'The mandatory rules in the file are not the mandatory rules of this verifier. They were replaced or edited.');
  // The language text, if any, must compile to the digest it claims.
  if (section.kdplSource !== null && section.kdplSource !== undefined) {
    const compiled = compileKdpl(section.kdplSource);
    if (!compiled.ok) fail(c, 'KDPL_DOES_NOT_COMPILE', 'The policy text does not compile.');
    else {
      if (compiled.canonical !== section.kdplCanonical) fail(c, 'KDPL_CANONICAL_DIFFERS', 'The policy text compiles to a different canonical form than the one recorded.');
      else if (sha256Hex(compiled.canonical) !== section.kdplDigest) fail(c, 'KDPL_DIGEST_DIFFERS', 'The recorded policy digest is not the digest of the canonical policy.');
      else c.checked.push('The policy text compiles to the recorded canonical form and digest.');
      if (!policies.some((policy) => sameValue(policy, compiled.policy))) fail(c, 'KDPL_NOT_IN_FORCE', 'The compiled policy is not among the policies that were applied.');
    }
  }
  if (options.expectPolicyDigest) {
    if (section.kdplDigest !== options.expectPolicyDigest.toLowerCase()) fail(c, 'POLICY_NOT_EXPECTED', 'The policy text in the file is not the policy you expected. The digests differ.');
    else c.checked.push('The policy text is the one whose digest you supplied.');
  }
  // Rebuild the rules in force from the policies the file lists, then evaluate every plan again.
  const limits = policies.find((policy) => policy?.id === 'limits.search') ?? null;
  const others = policies.filter((policy, index) => index > 0 && policy?.id !== 'limits.search');
  const rules: RulesInForce = enforceRules(limits, others);
  if (!sameValue(rules.policies, policies)) fail(c, 'RULES_DIFFER', 'The rules in force, rebuilt from the listed policies, differ from the rules the file reports.');
  if (!sameValue(rules.problems, section.problems) || !sameValue(rules.report, section.report)) fail(c, 'RULE_REPORT_DIFFERS', 'The policy problems or the conflict report differ from what the rules produce.');
  const inForce = sha256Hex(canonical({ algorithmVersion: section.algorithmVersion, ...rules }));
  if (section.algorithmVersion !== SYMBOLIC_VERSION) c.notes.push(`The policy was evaluated by ${String(section.algorithmVersion)}; this verifier implements ${SYMBOLIC_VERSION}.`);
  const clashing = new Set(rules.report.conflicts.flatMap((item) => item.ruleIds));
  const seen = new Set<string>(); let compared = 0;
  for (const plan of plans) {
    if (!isObject(plan) || typeof plan.id !== 'string' || seen.has(plan.id) || !isObject(plan.facts)) { fail(c, 'PLAN_MALFORMED', 'A plan entry is malformed or repeated.'); continue; }
    seen.add(plan.id);
    const evaluation = evaluateFacts(rules, plan.facts);
    const claimed = { outcome: plan.outcome, eligibility: plan.eligibility, withheldBy: plan.withheldBy, authorization: plan.authorization, trace: plan.trace };
    if (!sameValue(evaluation, claimed)) { fail(c, 'TRACE_DIFFERS', `Plan ${plan.id.slice(0, 40)}: the policy trace in the file is not what the rules give for these facts.`); continue; }
    const digest = sha256Hex(canonical({ rules: inForce, id: plan.id, facts: plan.facts, ...evaluation }));
    if (digest !== plan.digest) fail(c, 'PLAN_DIGEST_DIFFERS', `Plan ${plan.id.slice(0, 40)}: the recorded plan digest is not the digest of its facts and trace.`);
    // The second path: the reference evaluator, rule by rule.
    for (const [index, row] of evaluation.trace.entries()) {
      if (!row.applies || clashing.has(row.ruleId)) continue;
      const rule = policies.flatMap((policy) => policy.rules).find((candidate) => candidate.id === row.ruleId);
      const reference = rule ? referenceOutcome(rule, plan.facts) : undefined;
      if (rule && reference !== undefined && reference !== row.outcome && !(reference === null && row.outcome === null)) fail(c, 'REFERENCE_DISAGREES', `Rule ${row.ruleId} for plan ${plan.id.slice(0, 40)}: the reference evaluator says ${String(reference)} and the main evaluator says ${String(row.outcome)} (row ${index + 1}).`);
    }
    if (typeof section.kdplSource === 'string' && compileKdpl(section.kdplSource).ok) {
      const second = referenceRun(section.kdplSource, plan.facts);
      for (const [ruleId, answer] of Object.entries(second)) {
        const row = evaluation.trace.find((entry) => entry.ruleId === ruleId);
        if (row && !clashing.has(ruleId) && (answer.outcome ?? null) !== (row.applies === false ? null : row.outcome)) fail(c, 'KDPL_READING_DISAGREES', `Rule ${ruleId} for plan ${plan.id.slice(0, 40)}: the second reading of the policy text says ${String(answer.outcome)}, the compiled policy says ${String(row.outcome)}.`);
      }
    }
    compared++;
  }
  const reviewDigests = plans.filter((plan) => typeof plan?.id === 'string').map((plan) => ({ id: plan.id, digest: plan.digest })).sort((a, b) => a.id < b.id ? -1 : 1);
  if (sha256Hex(canonical({ rules: inForce, plans: reviewDigests })) !== section.reviewDigest) fail(c, 'REVIEW_DIGEST_DIFFERS', 'The review digest is not the digest of the rules and the plan digests.');
  if (!c.problems.length) { c.status = 'VERIFIED'; c.checked.push(`${compared} plan trace${compared === 1 ? '' : 's'} recomputed from the facts and the rules, with the reference evaluator agreeing.`); }
  c.notes.push('Eligibility under a policy is not approval and not authorization to execute. A plan that passes is not promoted by this check.');
  return c;
}

function checkRecovery(section: any, policy: any): Component {
  const c = component('recovery', 'Recovery candidate evidence'); c.basis = 'agreement with the policy facts; the optimizer is not re-run';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport carries no recovery candidates.'); return c; }
  if (!policy || !Array.isArray(policy.plans)) { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'NO_POLICY_FACTS', explanation: 'Candidates cannot be compared with policy facts because the policy section is absent.' }); return c; }
  for (const candidate of section.candidates ?? []) {
    const { p50Days: a, p80Days: b, p95Days: d, deadlineProbability: p } = candidate.outcome ?? {};
    if (![a, b, d].every(Number.isFinite) || !(a <= b && b <= d)) fail(c, 'PERCENTILES_NOT_ORDERED', `Candidate ${String(candidate.id).slice(0, 40)}: the percentiles are missing or not in order.`);
    if (p !== null && !(Number.isFinite(p) && p >= 0 && p <= 1)) fail(c, 'PROBABILITY_OUT_OF_RANGE', `Candidate ${String(candidate.id).slice(0, 40)}: a probability must be between 0 and 1. This one is ${String(p)}.`);
    const plan = policy.plans.find((entry: any) => entry.id === candidate.id);
    if (!plan) { fail(c, 'NO_MATCHING_PLAN', `Candidate ${String(candidate.id).slice(0, 40)} has no policy review.`); continue; }
    const fact = plan.facts?.chanceOnPlanDate;
    if (fact === undefined || fact === null) c.notes.push(`Candidate ${String(candidate.id).slice(0, 40)}: the policy facts hold no chance to compare with.`);
    else if (typeof fact === 'object') c.notes.push(`Candidate ${String(candidate.id).slice(0, 40)}: the sources for its chance disagree, so the policy treats it as a conflict.`);
    else if (fact !== p) fail(c, 'PROBABILITY_DISAGREES_WITH_POLICY', `Candidate ${String(candidate.id).slice(0, 40)}: the candidate says the chance is ${String(p)}, the policy was evaluated with ${String(fact)}.`);
  }
  if (!c.problems.length) { c.status = 'INTEGRITY_ONLY'; c.checked.push('Each candidate agrees with the policy review of the same plan, with ordered percentiles and probabilities between 0 and 1.'); c.notes.push('The optimizer was not re-run, so the candidate outcomes themselves are claims.'); }
  return c;
}

/* ---------- formal proofs ---------- */
function checkFormal(section: any, options: VerifyOptions): Component {
  const c = component('formal', 'Formal proof references'); c.basis = 'compared with the manifest bundled in this verifier';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no formal section.'); return c; }
  if (!options.manifest) { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'NO_BUNDLED_MANIFEST', explanation: 'This verifier has no manifest to compare the theorem list with, so the claims stay unchecked.' }); return c; }
  const expected = pickFormal(options.manifest);
  const policyCount = Array.isArray(section.policyTheorems) ? section.policyTheorems.length : -1; const temporalCount = Array.isArray(section.temporalTheorems) ? section.temporalTheorems.length : -1;
  if (policyCount !== expected.policyTheorems.length || temporalCount !== expected.temporalTheorems.length) fail(c, 'THEOREM_COUNT_DIFFERS', `The file lists ${policyCount} policy theorems and ${temporalCount} temporal theorems. The bundled manifest has ${expected.policyTheorems.length} and ${expected.temporalTheorems.length}.`);
  const diff = (name: 'policyTheorems' | 'temporalTheorems') => expected[name].filter((theorem, index) => !sameValue(theorem, section[name]?.[index])).map((theorem) => theorem.id);
  const changed = [...diff('policyTheorems'), ...diff('temporalTheorems')];
  if (changed.length) fail(c, 'THEOREM_CLAIM_DIFFERS', `These theorem claims differ from the bundled manifest: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', …' : ''}. A manifest that says something else has been substituted.`);
  for (const key of ['toolchain', 'leanCommit', 'digests', 'assumptions', 'evidence', 'provenance', 'kernelReplayClaimed'] as const) if (!sameValue(expected[key], section[key])) fail(c, 'FORMAL_FIELD_DIFFERS', `The formal field "${key}" differs from the bundled manifest.`);
  if (c.problems.length) return c;
  c.checked.push(`${expected.policyTheorems.length} policy and authorization theorems and ${expected.temporalTheorems.length} temporal model theorems match the manifest bundled in this verifier.`);
  if (options.kernelReplay?.passed && options.kernelReplay.manifestMatches) { c.status = 'KERNEL_REPLAYED'; c.checked.push('The Lean kernel was replayed on this machine, and the manifest it checked matches these claims.'); c.basis = 'Lean kernel replay on this machine'; }
  else {
    c.status = 'REFERENCED';
    c.notes.push(options.kernelReplay ? `A kernel replay was attempted and did not confirm these claims: ${options.kernelReplay.detail}` : 'The Lean kernel was not run here. These theorems are referenced, not re-proved. A manifest that says "kernel-checked" is a claim, not a result of this verifier. Re-check with --lean.');
  }
  c.notes.push('The theorems are about a model of the workflow and of policy evaluation. They do not cover Jira, the network, the clock or the implementation itself.');
  return c;
}

/* ---------- audit ---------- */
function checkAudit(section: any, options: VerifyOptions): { component: Component; events: AuditEvent[]; records: BoundRecord[]; sequence: number | null } {
  const c = component('audit', 'Audit chain'); c.basis = 'independent SHA-256 over every recorded event';
  const none = { component: c, events: [] as AuditEvent[], records: [] as BoundRecord[], sequence: null };
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no audit section.'); return none; }
  const { tenantId, events, records, head } = section;
  if (typeof tenantId !== 'string' || !tenantId || !Array.isArray(events) || !Array.isArray(records)) { fail(c, 'AUDIT_MALFORMED', 'The audit section is not in the expected form.'); return none; }
  if (options.expectTenant && options.expectTenant !== tenantId) fail(c, 'WRONG_TENANT', 'The audit evidence belongs to a different tenant than the one you expected.');
  const list = events as AuditEvent[];
  const sequences = new Set<number>(); let contiguous = true; let previous: AuditEvent | null = null;
  const ordered = [...list].sort((a, b) => a.sequence - b.sequence);
  for (const event of ordered) {
    if (!isObject(event) || !Number.isSafeInteger(event.sequence) || !HASH.test(event.eventHash ?? '') || !HASH.test(event.previousHash ?? '')) { fail(c, 'EVENT_MALFORMED', 'An audit event is malformed.'); continue; }
    if (sequences.has(event.sequence)) { fail(c, 'DUPLICATE_SEQUENCE', `Sequence ${event.sequence} appears twice.`); continue; }
    sequences.add(event.sequence);
    if (event.tenantId !== tenantId) fail(c, 'CROSS_TENANT_EVENT', `Event ${event.sequence} belongs to another tenant.`);
    const { eventHash, ...payload } = event;
    if (sha256Hex(canonical(payload)) !== eventHash) fail(c, 'EVENT_HASH_DIFFERS', `Event ${event.sequence} does not match its own hash. It was edited.`);
    if (previous) {
      if (event.sequence === previous.sequence + 1) { if (event.previousHash !== previous.eventHash) fail(c, 'CHAIN_BROKEN', `Event ${event.sequence} does not link to the event before it.`); }
      else contiguous = false;
    } else if (event.sequence === 1 && event.previousHash !== GENESIS) fail(c, 'CHAIN_BROKEN', 'The first event does not start from the genesis hash.');
    previous = event;
  }
  const first = ordered[0]?.sequence ?? 0; const last = ordered[ordered.length - 1]?.sequence ?? 0;
  if (head !== null && head !== undefined) {
    if (!isObject(head) || !HASH.test(head.headHash ?? '') || !Number.isSafeInteger(head.sequence)) fail(c, 'HEAD_MALFORMED', 'The recorded head is malformed.');
    else if (ordered.length && last === head.sequence && ordered[ordered.length - 1].eventHash !== head.headHash) fail(c, 'HEAD_DIFFERS', 'The last event does not match the recorded head hash.');
    else if (ordered.length && last !== head.sequence) c.notes.push(`The events end at sequence ${last}, but the recorded head is ${head.sequence}. The tail is not included.`);
  }
  if (options.expectHead) {
    const tip = ordered[ordered.length - 1]?.eventHash;
    if (tip && tip === options.expectHead.toLowerCase()) c.checked.push('The last event is the head hash you supplied. A cut-off tail is ruled out for this history.');
    else fail(c, 'EXPECTED_HEAD_DIFFERS', 'The last event is not the head hash you supplied. The history may be cut short, or it is not the history you expected.');
  }
  if (!c.problems.length) {
    const whole = ordered.length > 0 && first === 1 && contiguous && (head ? last === head.sequence : true);
    c.checked.push(`${ordered.length} event${ordered.length === 1 ? '' : 's'}: every hash recomputed and every link between neighbours checked.`);
    if (whole) { c.status = 'VERIFIED'; c.checked.push('The chain runs from the first event to the last without a gap.'); }
    else { c.status = 'INTEGRITY_ONLY'; c.notes.push('The events are intact, but they are not a complete chain from the start, so linkage to the ledger head is not shown.'); }
    if (!options.expectHead) c.notes.push('Without a head hash from a trusted source, cutting events off the end cannot be detected. The head in the file is part of the file.');
    if (ordered.length === 0) { c.status = 'NOT_VERIFIED'; c.notes.push('The audit section holds no events.'); }
  }
  return { component: c, events: ordered, records: records as BoundRecord[], sequence: ordered.length ? last : null };
}

function recordsByDecision(records: BoundRecord[]): Map<string, BoundRecord | null> | null {
  const map = new Map<string, BoundRecord | null>();
  for (const record of records) { const id = record?.envelope?.decisionId; if (typeof id !== 'string' || map.has(id)) return null; map.set(id, record); }
  return map;
}

function checkTemporal(section: any, auditSection: any, events: AuditEvent[], records: BoundRecord[], audit: Component, options: VerifyOptions): Component {
  const c = component('temporal', 'Temporal verification'); c.basis = 'recomputed from the audit events and the decision records';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no temporal section.'); return c; }
  if (!auditSection || audit.status !== 'VERIFIED') { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'NO_SOUND_AUDIT', explanation: 'The audit chain is missing, incomplete or failed, so no claim about order can be made.' }); return c; }
  const map = recordsByDecision(records);
  if (!map) { fail(c, 'RECORDS_MALFORMED', 'A decision record is malformed or appears twice.'); return c; }
  const { report, evidence } = verifyWithEvidence(events, map, auditSection.tenantId, independentTools);
  if (!sameValue(report, section.report)) fail(c, 'TEMPORAL_REPORT_DIFFERS', 'The temporal result in the file is not what the events and records give. For example, a violation may have been removed, or a verdict upgraded.');
  if (!sameValue(evidence, section.evidence)) fail(c, 'EVIDENCE_DIFFERS', 'The record evidence in the file is not what the events and records give.');
  if (options.manifest) {
    if (!sameValue(pickExploration(options.manifest), section.exploration)) fail(c, 'EXPLORATION_DIFFERS', 'The exploration bounds, counterexamples or mutation results differ from the manifest bundled in this verifier.');
    if (!sameValue(TEMPORAL_ASSUMPTIONS, section.assumptions)) fail(c, 'ASSUMPTIONS_DIFFER', 'The stated assumptions were changed.');
  } else c.notes.push('No bundled manifest: the exploration bounds are carried by the file and were not compared.');
  if (c.problems.length) return c;
  c.checked.push(`${events.length} events checked against the lifecycle rules; verdict ${report.verdict}.`);
  if (report.verdict === 'PASS') c.status = 'VERIFIED';
  else if (report.verdict === 'VIOLATION') { c.status = 'VIOLATION'; for (const violation of report.violations) c.problems.push({ code: `VIOLATION_${violation.property.code}`, explanation: `Decision ${violation.decisionId.slice(0, 40)}: ${violation.explanation}` }); }
  else { c.status = 'NOT_VERIFIED'; for (const item of report.notVerified) c.problems.push({ code: `NOT_VERIFIED_${item.check}`, explanation: item.reason }); }
  c.notes.push('The exploration results (bounds, counterexamples, mutation kills) were produced when the app was built. They are carried and compared with the manifest, not re-run.');
  return c;
}

function checkApprovals(section: any, auditSection: any, events: AuditEvent[], records: BoundRecord[], audit: Component): Component {
  const c = component('approvals', 'Recorded approvals'); c.basis = 'recomputed from the events and the bound records';
  if (!section) { c.status = 'MISSING'; c.notes.push('The passport has no authorization evidence.'); return c; }
  if (!auditSection || audit.status !== 'VERIFIED') { c.status = 'NOT_VERIFIED'; c.problems.push({ code: 'NO_SOUND_AUDIT', explanation: 'Approvals cannot be checked without a complete, sound audit chain.' }); return c; }
  const map = recordsByDecision(records);
  if (!map) { fail(c, 'RECORDS_MALFORMED', 'A decision record is malformed or appears twice.'); return c; }
  const { evidence } = verifyWithEvidence(events, map, auditSection.tenantId, independentTools);
  const derived = deriveAuthorization(events, records, evidence);
  if (section.executionAuthorization !== 'NOT_ESTABLISHED') fail(c, 'AUTHORIZATION_OVERCLAIM', 'The file claims execution authorization. A passport cannot establish that.');
  if (!sameValue(derived, section.decisions)) fail(c, 'APPROVALS_DIFFER', 'The approval evidence in the file is not what the events and records give. Approvers or counts were changed.');
  if (c.problems.length) return c;
  const bound = derived.filter((item) => item.status === 'BOUND').length;
  c.checked.push(`${derived.length} decision${derived.length === 1 ? '' : 's'}: approvers, approval counts and expiry recomputed; ${bound} bound to a saved record.`);
  if (derived.length && bound === derived.length) c.status = 'VERIFIED';
  else { c.status = 'NOT_VERIFIED'; for (const item of derived.filter((entry) => entry.status !== 'BOUND')) c.problems.push({ code: 'RECORD_NOT_BOUND', explanation: `Decision ${item.decisionId.slice(0, 40)}: the saved record could not be bound to the ledger, so its approval count and expiry were not decided.` }); }
  c.notes.push('These are recorded approvals: history. Whether anything may be executed is decided live by the server.');
  return c;
}

/* ---------- constraint solver ---------- */
/**
 * The solver section holds Z3's answers and the exact input they answer. Nothing is trusted because
 * the file says so: the questions are rebuilt from the input, witnesses are evaluated again with
 * exact arithmetic, and the input is compared with the other sections of the same passport.
 */
function checkSolver(section: any, sections: Record<string, any>, events: AuditEvent[], records: BoundRecord[]): Component {
  const c = component('solver', 'Constraint solver evidence'); c.basis = 'questions rebuilt, witnesses and optima re-evaluated exactly; contradictions cross-checked where the engine reaches them';
  if (!isObject(section) || !isObject(section.input) || !isObject(section.evidence)) { fail(c, 'SOLVER_MALFORMED', 'The solver section is not in the expected form.'); return c; }
  const shape = shapeProblem(section.evidence); if (shape) { fail(c, 'SOLVER_MALFORMED', shape); return c; }
  const input = section.input as SolverInput;
  if (!Array.isArray(input.policies) || !Array.isArray(input.plans) || !Array.isArray(input.lifecycle) || typeof input.policyProblems !== 'number') { fail(c, 'SOLVER_INPUT_MALFORMED', 'The solver input is not in the expected form.'); return c; }
  // The input must be the passport's own policy, plans, graph and timelines, not a convenient substitute.
  const policy = sections.policy;
  if (policy) {
    if (!sameValue(input.policies, policy.policies)) fail(c, 'SOLVER_POLICY_DIFFERS', 'The solver was asked about different policies than the ones in the policy section.');
    const claimed = (policy.plans as any[]).map((plan) => ({ id: plan.id, facts: plan.facts, eligibility: plan.eligibility }));
    if (!sameValue(input.plans, claimed)) fail(c, 'SOLVER_PLANS_DIFFER', 'The plans the solver was asked about differ from the plans in the policy section.');
  } else if (input.policies.length || input.plans.length) c.problems.push({ code: 'SOLVER_POLICY_UNBOUND', explanation: 'The solver input has policies or plans, but the passport has no policy section to compare them with.' });
  if (sections.mathematics?.receipt) {
    try { if (input.schedule !== null && !sameValue(input.schedule, scheduleFromReceipt(sections.mathematics.receipt))) fail(c, 'SOLVER_GRAPH_DIFFERS', 'The dependency graph the solver was asked about differs from the graph in the mathematical receipt.'); } catch { fail(c, 'SOLVER_GRAPH_DIFFERS', 'The dependency graph could not be compared with the receipt.'); }
  } else if (input.schedule) c.problems.push({ code: 'SOLVER_GRAPH_UNBOUND', explanation: 'The solver input has a dependency graph, but the passport has no receipt to compare it with.' });
  if (sections.audit && input.lifecycle.length) {
    for (const timeline of input.lifecycle) {
      let expected: unknown = null;
      try { expected = lifecycleForAudit({ tenantId: sections.audit.tenantId, events, records }, timeline.asOf).find((item) => item.decisionId === timeline.decisionId) ?? null; } catch { expected = null; }
      if (!sameValue(expected, timeline)) fail(c, 'SOLVER_TIMELINE_DIFFERS', `The timeline of decision ${String(timeline.decisionId).slice(0, 40)} differs from the audit ledger and its saved record.`);
    }
  } else if (input.lifecycle.length) c.problems.push({ code: 'SOLVER_TIMELINE_UNBOUND', explanation: 'The solver input has decision timelines, but the passport has no audit section to compare them with.' });
  if ((c.status as Status) === 'FAILED') return c;
  let report; try { report = checkEvidence(section.evidence as SolverEvidence, input); } catch (error) { fail(c, 'SOLVER_CHECK_ABORTED', `The solver evidence could not be checked: ${(error as Error).message.slice(0, 120)}`); return c; }
  for (const item of report.items) { if (item.state === 'FAIL') fail(c, `SOLVER_${item.id.toUpperCase()}`, `${item.label}: ${item.detail}`); else if (item.state === 'PASS') c.checked.push(`${item.label}. ${item.detail}`); }
  if ((c.status as Status) === 'FAILED') return c;
  const counts = report.statuses; const open = counts.UNKNOWN + counts.TIMEOUT + counts.ERROR; const solverOnly = report.claims.filter((claim) => claim.trust === 'solver-only').length;
  c.notes.push(`${counts.SAT} satisfiable, ${counts.UNSAT} unsatisfiable, ${counts.UNKNOWN} unknown, ${counts.TIMEOUT} timed out, ${counts.UNSUPPORTED} unsupported, ${counts.ERROR} errors.`);
  if (open) c.notes.push('Some questions have no answer. They are neither passes nor failures.');
  if (solverOnly) c.notes.push(solverOnly === 1 ? '1 claim rests on the solver alone and is not cross-checked.' : `${solverOnly} claims rest on the solver alone and are not cross-checked.`);
  c.notes.push('Solver answers are not Lean proofs. They do not authorize anything.');
  // An input that cannot be tied to the rest of the passport is evidence about something else. It stays unverified.
  c.status = c.problems.length ? 'NOT_VERIFIED' : solverOnly || report.items.some((item) => item.state === 'NOT_CHECKED') ? 'REFERENCED' : 'VERIFIED';
  return c;
}

/* ---------- decision intelligence ---------- */
/**
 * The section holds the exact input of a decision intelligence run and what it concluded. Nothing is trusted because the
 * file says so: the whole run is repeated from the input, and every field of the stored result must match. The input is
 * also compared with the mathematical receipt of the same passport, so the run cannot be about a different graph.
 */
async function checkIntelligence(section: any, sections: Record<string, any>): Promise<Component> {
  const c = component('intelligence', 'Decision intelligence'); c.basis = 'the whole run repeated from its input; every field of the stored result compared';
  if (!isObject(section) || !isObject(section.input) || !isObject(section.result)) { fail(c, 'INTELLIGENCE_MALFORMED', 'The decision intelligence section is not in the expected form.'); return c; }
  const input = section.input as any; const stored = section.result as any;
  // An older result is repeated with the version it names. The mathematics is the same in every version listed there.
  const version = stored.algorithmVersion;
  if (!isIntelligenceVersion(version)) { fail(c, 'INTELLIGENCE_VERSION_UNKNOWN', 'This verifier does not know the decision intelligence version named in the file, so the run was not repeated.'); return c; }
  let again;
  try { again = await runIntelligence(input, { version }); } catch (error) { fail(c, 'INTELLIGENCE_CHECK_ABORTED', `The run could not be repeated: ${(error as Error).message.slice(0, 120)}`); return c; }
  if (again.state !== 'complete') { fail(c, 'INTELLIGENCE_INPUT_UNUSABLE', `The input cannot be run: ${again.reason ?? 'unknown reason'}`); return c; }
  if (!sameValue(again, stored)) {
    for (const field of ['decision', 'certificate', 'delivery', 'evidence', 'baseline', 'recommended', 'eligible', 'robustness', 'counterfactual', 'information', 'review', 'statements'] as const) if (!sameValue((again as any)[field], stored[field])) fail(c, `INTELLIGENCE_${field.toUpperCase()}_DIFFERS`, `The stored "${field}" differs from the result of running the input again.`);
    if (!c.problems.length) fail(c, 'INTELLIGENCE_RESULT_DIFFERS', 'The stored result differs from the result of running the input again.');
    return c;
  }
  if (stored.decision?.executes !== false || stored.decision?.requiresHumanApproval !== true) { fail(c, 'INTELLIGENCE_CLAIMS_EXECUTION', 'The result claims to execute or to need no approval.'); return c; }
  c.checked.push(`The run was repeated from its input and every field of the result matches (${again.certificate.plansEvaluated} plans, ${again.robustness.summary?.scenarios ?? 0} stress scenarios).`);
  c.checked.push(`The decision is ${again.decision.kind}. A recommendation is eligible under every limit named in the input.`);
  const receipt = sections.mathematics?.receipt?.normalizedInput;
  if (isObject(receipt)) {
    const edges = (list: any[]) => (Array.isArray(list) ? list : []).filter((edge) => edge?.relation === 'blocks').map((edge) => `${edge.predecessor}>${edge.successor}`).sort();
    const g = input.graph;
    const durations = (map: any) => Object.fromEntries(Object.keys(map ?? {}).sort().map((key) => [key, [map[key].optimisticDays, map[key].mostLikelyDays, map[key].pessimisticDays]]));
    const bound = sameValue([...g.issueKeys].sort(), [...(receipt.issueKeys ?? [])].sort()) && sameValue(edges(g.dependencies), edges(receipt.dependencies)) && sameValue(durations(g.durationsByIssue), durations(receipt.durationsByIssue))
      && g.deadline === receipt.deadline && g.capturedAt === receipt.capturedAt && input.seed === receipt.seed;
    if (!bound) fail(c, 'INTELLIGENCE_GRAPH_DIFFERS', 'The graph, deadline, time or seed of the run differs from the mathematical receipt in the same passport.');
    else c.checked.push('The graph, durations, deadline, time and seed of the run are the ones in the mathematical receipt.');
  } else c.problems.push({ code: 'INTELLIGENCE_GRAPH_UNBOUND', explanation: 'The passport has no mathematical receipt, so the run is not tied to a receipt in this file.' });
  if (version === LEGACY_INTELLIGENCE_VERSION) c.notes.push('The run was made with an earlier version (king-intelligence.1.0.0). Its evidence rating did not account for estimates that are a single value.');
  c.notes.push('Repeating the run shows the result follows from the input. It does not show the input matches Jira, that the estimates are right, or that the work can be done. Execution is not authorized.');
  if (!c.problems.length) { c.status = 'VERIFIED'; c.basis = 'recomputed'; }
  else if (!c.problems.some((problem) => problem.code !== 'INTELLIGENCE_GRAPH_UNBOUND')) { c.status = 'REFERENCED'; c.basis = 'the run repeated; not bound to a receipt'; }
  return c;
}

/* ---------- summary ---------- */
function checkSignatureComponent(passport: Record<string, any>, options: VerifyOptions): { component: Component; result: SignatureResult } {
  const c = component('signature', 'Signature (ML-DSA)'); c.basis = 'FIPS 204 signature check by a pinned library';
  const result = checkSignature(passport, options.signature?.engine ?? null, options.signature?.trust ?? null, { now: options.now, ...options.signature?.policy });
  for (const problem of result.problems) fail(c, problem.code, problem.explanation);
  c.notes.push(...result.notes);
  if (result.trust === 'TRUSTED') { c.status = 'VERIFIED'; c.checked.push(`The ${result.signer!.algorithm} signature is valid for this exact passport and the key is trusted by the trust store.`); }
  else if (result.trust === 'KEY_NOT_TRUSTED') { c.status = 'NOT_ESTABLISHED'; c.checked.push(`The ${result.signer!.algorithm} signature is valid for this exact passport and the included key.`); c.notes.push('The signer is not established: a key is not trusted because it came with the file.'); }
  else if (result.trust === 'NOT_CHECKED') c.status = 'NOT_VERIFIED';
  return { component: c, result };
}

function finish(components: Component[], root: string | null, createdAt: string | null, options: VerifyOptions, auditSequence: number | null, passport?: Passport, signature?: SignatureResult): Verification {
  const status = (id: ComponentId) => components.find((item) => item.id === id)?.status;
  const failed = components.some((item) => item.status === 'FAILED');
  const findings = components.some((item) => item.status === 'VIOLATION');
  const missing = components.filter((item) => item.status === 'MISSING' || item.status === 'NOT_VERIFIED' || (item.id === 'audit' && item.status === 'INTEGRITY_ONLY')).map((item) => item.title);
  const digests = components.find((item) => item.id === 'digests');
  const auditStatus = status('audit');
  const integrity: Verification['summary']['evidenceIntegrity'] = failed && components.some((item) => (item.id === 'digests' || item.id === 'audit' || item.id === 'structure') && item.status === 'FAILED') ? 'BROKEN'
    : digests?.status === 'INTEGRITY_ONLY' && auditStatus === 'VERIFIED' ? 'INTACT' : digests?.status === 'INTEGRITY_ONLY' ? 'PARTIAL' : 'NOT_CHECKED';
  const verdict: Verification['summary']['verdict'] = failed ? 'REJECTED' : findings ? 'FINDINGS' : missing.length ? 'INCOMPLETE' : 'ACCEPTED_WITH_LIMITS';
  const meaning = { REJECTED: 'A check failed. The file was altered, is malformed, or does not hold up. Do not rely on it.', FINDINGS: 'The file is intact and its calculations hold, but the verified history breaks a rule. Read the findings.', INCOMPLETE: 'Nothing failed, but some evidence is missing or could not be decided. This is not a pass.', ACCEPTED_WITH_LIMITS: signature?.trust === 'TRUSTED' ? 'Every present component checked out and the signer is a key you trust. Execution authorization is still not established.' : 'Every present component checked out. Authenticity and execution authorization are still not established.' }[verdict];
  const formal = passport?.sections?.formal;
  return {
    schema: VERIFICATION_SCHEMA, passportRoot: root, components,
    summary: {
      verdict, verdictMeaning: meaning,
      calculationsRecomputed: components.filter((item) => item.status === 'VERIFIED' && ['mathematics', 'forecast', 'policy', 'temporal', 'approvals', 'intelligence'].includes(item.id)).map((item) => item.id),
      evidenceIntegrity: integrity,
      referencedProofs: { policyAuthorizationTheorems: Array.isArray(formal?.policyTheorems) ? formal!.policyTheorems.length : 0, temporalModelTheorems: Array.isArray(formal?.temporalTheorems) ? formal!.temporalTheorems.length : 0, kernelReplayedHere: status('formal') === 'KERNEL_REPLAYED' },
      missingEvidence: missing,
      pinnedRoot: options.expectRoot ? (components.some((item) => item.problems.some((problem) => problem.code === 'PINNED_ROOT_DIFFERS')) ? 'DIFFERS' : 'MATCHES') : 'NOT_PROVIDED',
      // A rejected passport never shows a trusted signer: a trusted key can sign bad content, and the label must not soften a rejection.
      authenticity: signature?.trust === 'TRUSTED' && !failed ? 'TRUSTED_SIGNER_VERIFIED' : signature?.cryptographicallyValid && !failed ? 'SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED' : 'NOT_ESTABLISHED',
      signer: signature?.cryptographicallyValid && !failed && signature.signer ? { algorithm: signature.signer.algorithm, fingerprint: signature.signer.fingerprint, label: signature.signer.label, signedAt: signature.signer.signedAt, keyStatus: signature.signer.status } : null,
      executionAuthorization: 'NOT_ESTABLISHED',
      asOf: { createdAt, auditSequence },
    },
    limitations: passport?.limitations && Array.isArray(passport.limitations) ? [...new Set([...(signature ? SIGNED_REPEAT : STANDARD_REPEAT), ...passport.limitations.filter((item) => typeof item === 'string').slice(0, PASSPORT_LIMITS.list).map((item) => item.slice(0, PASSPORT_LIMITS.text))])] : [...STANDARD_REPEAT],
  };
}
/** For a signed passport. The wording follows what the signature check found, and nothing more. */
const SIGNED_REPEAT = [
  'A signature shows which key approved these exact bytes. The signer is established only when that key is in a trust store you chose. It does not show the contents are true.',
  'Execution authorization is not established. A passport records history; the server decides live.',
  'Proofs are about a model and are referenced unless the Lean kernel is replayed with --lean.',
  'A signature made today is claimed to resist known quantum attacks on its algorithm. It is not a promise of permanent or absolute security.',
];
const STANDARD_REPEAT = [
  'Authenticity is not established. The passport is unsigned.',
  'Execution authorization is not established. A passport records history; the server decides live.',
  'Proofs are about a model and are referenced unless the Lean kernel is replayed with --lean.',
];
