/**
 * Unified Decision Digital Twin, version 1.0.0.
 *
 * One timeline of one decision, built only from evidence files that a person opens:
 * math receipts (forecasts), Decision Passports (decision records with approvals) and
 * decision assurance certificates (robust challenges). Nothing is stored and nothing
 * is read from Jira here. An optional observed outcome comes from the existing,
 * server-checked outcome lookup and is passed in by the caller.
 *
 * Rules that keep the twin honest:
 *   - Every file is verified by the verifier that already exists for its format.
 *     A file that is not accepted is listed with its reason and is never used for
 *     a conclusion.
 *   - Files are linked only by digests they carry (a Passport that contains a
 *     receipt, a certificate that names a Passport root). Nothing is linked by name
 *     or by guess.
 *   - Files about different projects are never mixed into one twin.
 *   - Two forecasts are compared with the existing replay comparison. Chances are
 *     marked as not comparable across a change of deadline or issues.
 *   - It is a model of the plan built from saved evidence. It is not a live copy of
 *     the team, and it says nothing about who made a file.
 */
import { verifyMathReceipt, type MathReceiptV1 } from './phase3b.js';
import { compareReceipts, type Replay } from './replay.js';
import { DECISION_CERTIFICATE_SCHEMA, verifyDecisionCertificate, type DecisionCertificate } from './decision-certificate.js';
import type { ObservedOutcome } from './outcome';
import type { Verification } from '../passport/verify';

export const DECISION_TWIN_VERSION = 'king-decision-twin.1.0.0';
/** Bounds for one twin. More files than this are refused as a whole, never cut silently. */
export const TWIN_LIMITS = { files: 12, bytesPerFile: 4 * 1024 * 1024, totalBytes: 16 * 1024 * 1024 } as const;

export const TWIN_STATEMENTS = [
  'Each file was checked here, offline: its digests and calculations were recomputed. This does not show who made the file.',
  'Whether you may still see the Jira issues in a file is not checked here. Live checks stay in Decision replay.',
  'Files are linked only by the digests they carry.',
  'The twin is a model of the plan built from saved evidence. It is not a live copy of the team and it does not authorize any change.',
];

export type TwinKind = 'receipt' | 'passport' | 'certificate' | 'unknown';
export interface TwinFile { name: string; text: string }

/** What one opened file is, whether it was accepted, and what it says. */
export interface TwinSnapshot {
  file: string; kind: TwinKind; accepted: boolean; status: string; reason: string;
  /** The file's own digest: receipt result hash, Passport root or certificate digest. */
  id: string | null;
  /** When the Jira evidence in the file was captured. */
  capturedAt: string | null;
  /** When a Passport was made. Other files carry no such time. */
  madeAt: string | null;
  projectKeys: string[]; issueCount: number | null;
  deadline: string | null; deadlineProbability: number | null; p80Days: number | null;
  decision: { kind: string; label: string } | null;
  approvals: { decisions: number; bound: number } | null;
  authenticity: string;
  /** Digests that link this file to others. */
  receiptHash: string | null; passportRoot: string | null;
}

export interface TwinEvent {
  at: string; kind: 'forecast' | 'decision-record' | 'challenge' | 'outcome';
  snapshot: string | null; title: string; detail: string;
}
export interface TwinLink { from: string; to: string; relation: 'contains-receipt' | 'names-passport' | 'observes-receipt' }
export interface TwinPoint {
  at: string; receiptHash: string; deadline: string | null; deadlineProbability: number | null; p80Days: number | null;
  /** False when the deadline or the issues differ from the point before, so the chances measure different things. */
  comparable: boolean; note: string | null;
}
export interface TwinTransition { from: string; to: string; replay: Replay }
export interface TwinCurrency { decision: string; state: 'current' | 'stale' | 'newer-evidence'; detail: string }

export interface DecisionTwin {
  algorithmVersion: typeof DECISION_TWIN_VERSION;
  state: 'empty' | 'too-many-files' | 'nothing-accepted' | 'mixed-scope' | 'ready';
  reason: string;
  projectKeys: string[] | null;
  snapshots: TwinSnapshot[];
  duplicates: number;
  timeline: TwinEvent[];
  links: TwinLink[];
  trajectory: TwinPoint[];
  transitions: TwinTransition[];
  /** For the latest decision record or challenge: does it rest on the latest forecast? */
  currency: TwinCurrency | null;
  outcome: ObservedOutcome | null;
  statements: string[];
}

/** A Passport check supplied by the caller, so the page can apply its manifest and signature settings. */
export type PassportCheck = (text: string) => Promise<Verification | null>;
export interface TwinOptions { passport: PassportCheck; outcome?: { receiptHash: string; observed: ObservedOutcome } | null }

const object = (value: unknown): value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value);
const KIND_ORDER: Record<TwinKind, number> = { receipt: 0, passport: 1, certificate: 2, unknown: 3 };
const projectsOf = (keys: string[]) => [...new Set(keys.map((key) => key.slice(0, key.lastIndexOf('-'))))].sort();
const empty = (file: string, kind: TwinKind, status: string, reason: string): TwinSnapshot => ({
  file, kind, accepted: false, status, reason, id: null, capturedAt: null, madeAt: null, projectKeys: [], issueCount: null,
  deadline: null, deadlineProbability: null, p80Days: null, decision: null, approvals: null, authenticity: 'Not established', receiptHash: null, passportRoot: null,
});

/** Decide what a parsed file is from its declared schema. Anything else is unknown and refused. */
function kindOf(value: unknown): TwinKind {
  if (!object(value)) return 'unknown';
  if (value.schema === 'king-passport-1') return 'passport';
  if (value.schema === DECISION_CERTIFICATE_SCHEMA) return 'certificate';
  if (value.schemaVersion === '1.0.0' && object(value.normalizedInput)) return 'receipt';
  return 'unknown';
}

/** The forecast fields of a receipt, read only after the receipt was verified. */
function forecastFields(receipt: MathReceiptV1) {
  const n = receipt.normalizedInput; const mc = (receipt.result as any)?.monteCarlo;
  return { capturedAt: n.capturedAt, projectKeys: [...n.projectKeys], issueCount: n.issueKeys.length, deadline: n.deadline,
    deadlineProbability: typeof mc?.deadlineSuccessProbability === 'number' ? mc.deadlineSuccessProbability : null,
    p80Days: typeof mc?.completionDays?.p80Days === 'number' ? mc.completionDays.p80Days : null, receiptHash: receipt.mathematicalResultHash };
}

async function checkReceipt(file: TwinFile, value: MathReceiptV1): Promise<TwinSnapshot> {
  const keys = Array.isArray(value.normalizedInput?.issueKeys) ? value.normalizedInput.issueKeys : [];
  // Offline: no current Jira snapshot to authorize against, so only the file itself is checked.
  const check = await verifyMathReceipt(value, { state: 'complete', issueCount: keys.length, pageCount: 1, warning: null });
  if (check.status !== 'verified') return empty(file.name, 'receipt', check.status, check.reason);
  return { ...empty(file.name, 'receipt', 'verified', check.reason), accepted: true, id: value.mathematicalResultHash, ...forecastFields(value) };
}

async function checkPassport(file: TwinFile, value: Record<string, any>, verify: PassportCheck): Promise<TwinSnapshot> {
  const result = await verify(file.text);
  if (!result) return empty(file.name, 'passport', 'not-checked', 'The Passport could not be checked with the settings given.');
  const { verdict, verdictMeaning, evidenceIntegrity, authenticity } = result.summary;
  if (verdict !== 'ACCEPTED_WITH_LIMITS' || evidenceIntegrity !== 'INTACT') return { ...empty(file.name, 'passport', verdict, verdictMeaning), id: result.passportRoot };
  const sections = value.sections ?? {};
  // The embedded forecast is used only if the verifier recomputed the mathematics.
  const math = result.components.find((component) => component.id === 'mathematics');
  const receipt: MathReceiptV1 | null = math?.status === 'VERIFIED' && object(sections.mathematics?.receipt) ? sections.mathematics.receipt : null;
  // Without a recomputed forecast the Passport has no project scope or evidence time, so it cannot be placed safely.
  if (!receipt) return { ...empty(file.name, 'passport', 'not-placed', 'The Passport was accepted, but it holds no recomputed forecast, so it cannot be placed on a timeline.'), id: result.passportRoot };
  const decisions: any[] = Array.isArray(sections.authorization?.decisions) ? sections.authorization.decisions : [];
  const decision = object(sections.intelligence?.result?.decision) ? { kind: String(sections.intelligence.result.decision.kind), label: String(sections.intelligence.result.decision.label) } : null;
  return {
    ...empty(file.name, 'passport', verdict, verdictMeaning), accepted: true, id: result.passportRoot, passportRoot: result.passportRoot,
    madeAt: typeof value.createdAt === 'string' ? value.createdAt : null,
    ...forecastFields(receipt),
    decision, approvals: { decisions: decisions.length, bound: decisions.filter((item) => item?.status === 'BOUND').length },
    authenticity: authenticity === 'TRUSTED_SIGNER_VERIFIED' ? 'Signed by a key in your trust store' : authenticity === 'SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED' ? 'Signature valid, signer not established' : 'Not established',
  };
}

async function checkCertificate(file: TwinFile, value: DecisionCertificate): Promise<TwinSnapshot> {
  const check = await verifyDecisionCertificate(file.text);
  if (check.status !== 'verified') return empty(file.name, 'certificate', check.status, check.reason);
  const graph = value.input.graph; const result = value.result as any;
  const recommended = Array.isArray(result.plans) ? result.plans.find((plan: any) => plan.id === result.recommendedId) : null;
  return {
    ...empty(file.name, 'certificate', 'verified', check.reason), accepted: true, id: value.certificateSha256, passportRoot: value.passportRoot,
    capturedAt: graph.capturedAt, projectKeys: projectsOf(graph.issueKeys), issueCount: graph.issueKeys.length, deadline: graph.deadline,
    decision: { kind: String(result.decision), label: recommended?.label ? String(recommended.label) : 'No recommendation' },
  };
}

const sameScope = (a: MathReceiptV1, b: MathReceiptV1) => a.normalizedInput.deadline === b.normalizedInput.deadline
  && a.normalizedInput.issueKeys.length === b.normalizedInput.issueKeys.length && a.normalizedInput.issueKeys.every((key, index) => key === b.normalizedInput.issueKeys[index]);
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : 'none');
const pct = (value: number | null) => (value === null ? 'unknown' : `${(value * 100).toFixed(1)}%`);

/**
 * Build the twin. Files are verified one after another; their order does not change
 * the result. The function never writes anything and never reads the network.
 */
export async function buildDecisionTwin(files: TwinFile[], options: TwinOptions): Promise<DecisionTwin> {
  const base = { algorithmVersion: DECISION_TWIN_VERSION as typeof DECISION_TWIN_VERSION, projectKeys: null, snapshots: [] as TwinSnapshot[], duplicates: 0, timeline: [] as TwinEvent[], links: [] as TwinLink[], trajectory: [] as TwinPoint[], transitions: [] as TwinTransition[], currency: null, outcome: null, statements: [...TWIN_STATEMENTS] };
  if (!files.length) return { ...base, snapshots: [], state: 'empty', reason: 'Open at least one receipt, Passport or certificate.' };
  const total = files.reduce((sum, file) => sum + new TextEncoder().encode(file.text).length, 0);
  if (files.length > TWIN_LIMITS.files || total > TWIN_LIMITS.totalBytes) {
    return { ...base, snapshots: [], state: 'too-many-files', reason: `A twin takes at most ${TWIN_LIMITS.files} files and 16 MiB in all. You opened ${files.length} files (${total} bytes). Nothing was checked.` };
  }

  // 1. Verify each file with its own existing verifier. Receipts are kept for comparison.
  const snapshots: TwinSnapshot[] = []; const receipts = new Map<string, MathReceiptV1>();
  for (const file of files) {
    if (new TextEncoder().encode(file.text).length > TWIN_LIMITS.bytesPerFile) { snapshots.push(empty(file.name, 'unknown', 'invalid', 'The file is larger than 4 MiB.')); continue; }
    let value: unknown;
    try { value = JSON.parse(file.text); } catch { snapshots.push(empty(file.name, 'unknown', 'invalid', 'The file is not JSON.')); continue; }
    const kind = kindOf(value);
    let snapshot: TwinSnapshot;
    try {
      snapshot = kind === 'receipt' ? await checkReceipt(file, value as MathReceiptV1)
        : kind === 'passport' ? await checkPassport(file, value as Record<string, any>, options.passport)
          : kind === 'certificate' ? await checkCertificate(file, value as DecisionCertificate)
            : empty(file.name, 'unknown', 'unsupported', 'This is not a math receipt, Decision Passport or decision assurance certificate.');
    } catch { snapshot = empty(file.name, kind, 'invalid', 'The file could not be checked safely.'); }
    if (snapshot.accepted && snapshot.receiptHash) {
      const receipt = kind === 'receipt' ? value as MathReceiptV1 : (value as any).sections.mathematics.receipt as MathReceiptV1;
      receipts.set(snapshot.receiptHash, receipt);
    }
    snapshots.push(snapshot);
  }

  // 2. The same file opened twice counts once.
  const seen = new Set<string>(); let duplicates = 0;
  const accepted = snapshots.filter((snapshot) => {
    if (!snapshot.accepted) return false;
    const key = `${snapshot.kind}:${snapshot.id}`;
    if (seen.has(key)) { duplicates += 1; return false; }
    seen.add(key); return true;
  });
  if (!accepted.length) return { ...base, snapshots, duplicates, state: 'nothing-accepted', reason: 'No file was accepted, so there is no twin. Each file shows why.' };

  // 3. One twin covers one set of projects. Different scopes are not merged.
  const scopes = [...new Set(accepted.map((snapshot) => snapshot.projectKeys.join(',')))];
  if (scopes.length > 1) {
    return { ...base, snapshots, duplicates, state: 'mixed-scope', reason: `The accepted files cover different projects (${scopes.map((scope) => scope || 'unknown').join('; ')}). Open files about one decision only.` };
  }
  const projectKeys = accepted[0].projectKeys;

  // 4. Order by when the evidence was captured; ties follow forecast, record, challenge, then digest.
  const ordered = [...accepted].sort((a, b) => (a.capturedAt ?? '').localeCompare(b.capturedAt ?? '') || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.id ?? '').localeCompare(b.id ?? ''));

  // 5. Links come only from digests the files carry.
  const links: TwinLink[] = [];
  for (const snapshot of ordered) {
    if (snapshot.kind === 'passport' && snapshot.receiptHash && ordered.some((other) => other.kind === 'receipt' && other.id === snapshot.receiptHash)) links.push({ from: snapshot.id!, to: snapshot.receiptHash, relation: 'contains-receipt' });
    if (snapshot.kind === 'certificate' && snapshot.passportRoot && ordered.some((other) => other.kind === 'passport' && other.id === snapshot.passportRoot)) links.push({ from: snapshot.id!, to: snapshot.passportRoot, relation: 'names-passport' });
  }

  // 6. The forecast trajectory: each distinct verified forecast once, in time order.
  const forecastHashes: string[] = [];
  for (const snapshot of ordered) if (snapshot.receiptHash && !forecastHashes.includes(snapshot.receiptHash)) forecastHashes.push(snapshot.receiptHash);
  forecastHashes.sort((a, b) => receipts.get(a)!.normalizedInput.capturedAt.localeCompare(receipts.get(b)!.normalizedInput.capturedAt) || a.localeCompare(b));
  const trajectory: TwinPoint[] = []; const transitions: TwinTransition[] = [];
  forecastHashes.forEach((hash, index) => {
    const receipt = receipts.get(hash)!; const fields = forecastFields(receipt); const previous = index ? receipts.get(forecastHashes[index - 1])! : null;
    const comparable = !previous || sameScope(previous, receipt);
    trajectory.push({ at: fields.capturedAt, receiptHash: hash, deadline: fields.deadline, deadlineProbability: fields.deadlineProbability, p80Days: fields.p80Days, comparable,
      note: comparable ? null : 'The deadline or the issues changed, so this chance answers a different question from the one before.' });
    if (previous) transitions.push({ from: forecastHashes[index - 1], to: hash, replay: compareReceipts(previous, receipt) });
  });

  // 7. The timeline in words.
  const timeline: TwinEvent[] = ordered.map((snapshot) => {
    if (snapshot.kind === 'receipt') return { at: snapshot.capturedAt!, kind: 'forecast', snapshot: snapshot.id, title: 'Forecast',
      detail: `${snapshot.issueCount} issues; chance of meeting the deadline (${day(snapshot.deadline)}) ${pct(snapshot.deadlineProbability)}; P80 ${snapshot.p80Days === null ? 'unknown' : `${snapshot.p80Days.toFixed(1)} business days`}.` };
    if (snapshot.kind === 'passport') return { at: snapshot.capturedAt!, kind: 'decision-record', snapshot: snapshot.id, title: 'Decision record (Passport)',
      detail: `${snapshot.approvals!.bound} of ${snapshot.approvals!.decisions} recorded decisions have bound approval evidence${snapshot.decision ? `; decision intelligence said: ${snapshot.decision.label}` : ''}. Made ${day(snapshot.madeAt)}. Signer: ${snapshot.authenticity.toLowerCase()}. Approval evidence is history, not authority to execute.` };
    return { at: snapshot.capturedAt!, kind: 'challenge', snapshot: snapshot.id, title: 'Robust challenge (certificate)',
      detail: `${snapshot.decision!.kind.replace(/_/g, ' ').toLowerCase()}: ${snapshot.decision!.label}. Deadline ${day(snapshot.deadline)}; ${snapshot.issueCount} issues.` };
  });

  // 8. An observed outcome joins only if it belongs to a forecast in this twin.
  let outcome: ObservedOutcome | null = null;
  if (options.outcome && receipts.has(options.outcome.receiptHash) && forecastHashes.includes(options.outcome.receiptHash)) {
    outcome = options.outcome.observed;
    links.push({ from: 'outcome', to: options.outcome.receiptHash, relation: 'observes-receipt' });
    timeline.push({ at: outcome.finishedAt ?? 'not recorded', kind: 'outcome', snapshot: null, title: outcome.state === 'finished' ? 'Outcome: finished' : outcome.state === 'not-finished' ? 'Outcome: not finished yet' : 'Outcome: unknown',
      detail: `${outcome.reason}${outcome.metDeadline === null ? '' : ` The deadline was ${outcome.metDeadline ? 'met' : 'missed'}.`}${outcome.comparison ? ` The finish fell ${outcome.comparison.position}.` : outcome.comparisonWithheld ? ` ${outcome.comparisonWithheld}` : ''}` });
  }

  // 9. Does the latest decision rest on the latest forecast?
  const decisions = ordered.filter((snapshot) => snapshot.kind !== 'receipt');
  const latestDecision = decisions[decisions.length - 1];
  const latestForecast = forecastHashes.length ? receipts.get(forecastHashes[forecastHashes.length - 1])! : null;
  let currency: TwinCurrency | null = null;
  if (latestDecision && latestForecast) {
    const name = latestDecision.kind === 'passport' ? 'The latest decision record' : 'The latest robust challenge';
    if (latestDecision.receiptHash) {
      const own = receipts.get(latestDecision.receiptHash)!; const replay = latestDecision.receiptHash === latestForecast.mathematicalResultHash ? null : compareReceipts(own, latestForecast);
      currency = !replay || !replay.stale
        ? { decision: latestDecision.id!, state: 'current', detail: `${name} rests on the latest forecast in this twin.` }
        : { decision: latestDecision.id!, state: 'stale', detail: `${name} rests on evidence from ${day(own.normalizedInput.capturedAt)}. A later forecast differs (${replay.changes.map((change) => change.title.toLowerCase()).join(', ')}). Do not use it without deciding again.` };
    } else {
      // A certificate carries its own input, not a receipt, so only the capture times can be compared.
      currency = (latestDecision.capturedAt ?? '') >= latestForecast.normalizedInput.capturedAt
        ? { decision: latestDecision.id!, state: 'current', detail: `${name} was made from evidence at least as new as the latest forecast.` }
        : { decision: latestDecision.id!, state: 'newer-evidence', detail: `${name} uses evidence from ${day(latestDecision.capturedAt)}; a forecast from ${day(latestForecast.normalizedInput.capturedAt)} is newer. Run the challenge again before relying on it.` };
    }
  }

  return { ...base, snapshots, duplicates, state: 'ready', reason: `${accepted.length} accepted file${accepted.length === 1 ? '' : 's'} about ${projectKeys.join(', ') || 'one scope'}.`, projectKeys, timeline, links, trajectory, transitions, currency, outcome };
}

/**
 * The verified receipt behind a forecast on the trajectory, read again from the opened
 * files. The caller sends it to the existing server-checked outcome lookup, which
 * verifies it again and checks Jira permissions before reading any history.
 */
export function findReceipt(files: TwinFile[], hash: string): MathReceiptV1 | null {
  for (const file of files) {
    let value: unknown;
    try { value = JSON.parse(file.text); } catch { continue; }
    const kind = kindOf(value);
    const receipt = kind === 'receipt' ? value as MathReceiptV1 : kind === 'passport' ? (value as any).sections?.mathematics?.receipt : null;
    if (object(receipt) && receipt.mathematicalResultHash === hash) return receipt as MathReceiptV1;
  }
  return null;
}
