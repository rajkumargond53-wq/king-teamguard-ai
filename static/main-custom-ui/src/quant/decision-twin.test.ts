import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeGraph, canonicalJson } from '../../../../src/quant/engine';
import { createMathReceipt, type MathReceiptV1 } from '../../../../src/quant/phase3b';
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { createDecisionCertificate } from '../../../../src/quant/decision-certificate';
import { buildDecisionTwin, findReceipt, TWIN_LIMITS, type TwinFile } from '../../../../src/quant/decision-twin';
import type { DecisionGraphInputV1, DurationDistribution } from '../../../../src/quant/contracts';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import type { ObservedOutcome } from '../../../../src/quant/outcome';
import { verifyPassportText } from '../../../../src/passport/verify';
import { manifest } from '../test-support/passport-fixture';
import validPassport from '../../../../verifier/samples/passport-valid.json';
import tamperedPassport from '../../../../verifier/samples/passport-tampered-receipt.json';
import hostedCertificate from './fixtures/hosted-dev-4.6.0-decision-assurance-1.2.0.json';

// The same synthetic BEN project, seed and capture time as the bundled sample Passport,
// so the first receipt here is exactly the forecast that Passport carries.
const FIRST = '2026-12-12T09:00:00.000Z';
const duration = (key: string, most = 2): DurationDistribution => ({ kind: 'triangular', optimisticDays: 1, mostLikelyDays: most, pessimisticDays: 4, source: 'human-estimate', assumptionId: `fixture:${key}` });
function graph(capturedAt = FIRST, change: { most?: number; deadline?: string } = {}): DecisionGraphInputV1 {
  const keys = ['BEN-1', 'BEN-2', 'BEN-3'];
  const issues = keys.map((issueKey, i) => ({ issueKey, projectKey: 'BEN', summary: `Synthetic ${i}`, status: 'Open', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'live' as const, source: 'jira' as const, permissionMode: 'asUser' as const, fetchedAt: capturedAt, snapshotId: 'test' } }));
  const dependencies = [{ predecessor: 'BEN-1', successor: 'BEN-2', relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null }, { predecessor: 'BEN-2', successor: 'BEN-3', relation: 'blocks' as const, source: 'jira-issue-link' as const, assumptionId: null }];
  return { schemaVersion: '1.0.0', tenantSnapshotId: 'twin-fixture', capturedAt, projectKeys: ['BEN'], issues, dependencies,
    durationsByIssue: Object.fromEntries(keys.map((key) => [key, duration(key, key === 'BEN-3' ? change.most ?? 2 : 2)])), deadline: change.deadline ?? '2026-12-30T23:59:59.000Z' };
}
async function receiptAt(capturedAt = FIRST, change: { most?: number; deadline?: string } = {}): Promise<MathReceiptV1> {
  const input = graph(capturedAt, change);
  return createMathReceipt(input, await analyzeGraph(input, { seed: 77, retrieval: { state: 'complete', issueCount: 3, pageCount: 1, warning: null }, evidence: [] }), 77);
}
async function certificateAt(capturedAt: string, passportRoot: string | null) {
  const g = graph(capturedAt);
  const input: IntelligenceInput = {
    graph: { capturedAt, issueKeys: ['BEN-1', 'BEN-2', 'BEN-3'], doneKeys: [], deadline: g.deadline, dependencies: g.dependencies, durationsByIssue: g.durationsByIssue }, seed: 77,
    scope: { 'BEN-1': 'mandatory', 'BEN-2': 'mandatory', 'BEN-3': 'mandatory' }, candidates: [], maxSetSize: 1, objective: 'max-chance',
    constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] } as unknown as IntelligenceInput['constraints'],
    evidenceSources: { 'BEN-1': 'human-estimate', 'BEN-2': 'human-estimate', 'BEN-3': 'human-estimate' }, criticalKeys: ['BEN-1', 'BEN-2', 'BEN-3'], retrievalState: 'complete', live: false, utility: null,
  };
  return createDecisionCertificate(input, await analyzeDecisionAssurance(input), passportRoot);
}

const passport = (text: string) => verifyPassportText(text, { manifest });
const file = (name: string, value: unknown): TwinFile => ({ name, text: typeof value === 'string' ? value : JSON.stringify(value) });
const twin = (files: TwinFile[], outcome: Parameters<typeof buildDecisionTwin>[1]['outcome'] = null) => buildDecisionTwin(files, { passport, outcome });
const ROOT = (validPassport as any).digests.root as string;

let first: MathReceiptV1; let later: MathReceiptV1; let moved: MathReceiptV1;
beforeAll(async () => {
  first = await receiptAt();
  later = await receiptAt('2026-12-16T09:00:00.000Z', { most: 3 });
  moved = await receiptAt('2026-12-18T09:00:00.000Z', { most: 3, deadline: '2027-01-08T23:59:59.000Z' });
});

describe('Unified Decision Digital Twin', () => {
  it('uses the sample Passport\'s own forecast, so the fixtures line up', () => {
    expect(first.mathematicalResultHash).toBe((validPassport as any).sections.mathematics.receipt.mathematicalResultHash);
  });

  it('links a Passport to the receipt it contains, counts that forecast once, and calls the decision current', async () => {
    const result = await twin([file('passport.json', validPassport), file('receipt.json', first)]);
    expect(result).toMatchObject({ state: 'ready', projectKeys: ['BEN'], duplicates: 0 });
    expect(result.links).toEqual([{ from: ROOT, to: first.mathematicalResultHash, relation: 'contains-receipt' }]);
    expect(result.trajectory).toHaveLength(1);
    expect(result.timeline.map((event) => event.kind)).toEqual(['forecast', 'decision-record']);
    expect(result.timeline[1].detail).toContain('not authority to execute');
    expect(result.currency).toMatchObject({ decision: ROOT, state: 'current' });
  });

  it('marks the decision stale when a later forecast differs, and names the change with the existing replay', async () => {
    const result = await twin([file('later.json', later), file('passport.json', validPassport), file('first.json', first)]);
    expect(result.trajectory.map((point) => point.at)).toEqual([FIRST, '2026-12-16T09:00:00.000Z']);
    expect(result.trajectory.every((point) => point.comparable)).toBe(true);
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].replay.changes.map((change) => change.kind)).toContain('assumptions');
    expect(result.transitions[0].replay.stale).toBe(true);
    expect(result.currency).toMatchObject({ state: 'stale' });
    expect(result.currency!.detail).toContain('Do not use it without deciding again');
  });

  it('gives the same twin whatever order the files are opened in', async () => {
    const a = await twin([file('a', first), file('b', later), file('c', validPassport), file('d', moved)]);
    const b = await twin([file('d', moved), file('c', validPassport), file('a', first), file('b', later)]);
    const { snapshots: _a, ...restA } = a; const { snapshots: _b, ...restB } = b;
    expect(canonicalJson(restA)).toBe(canonicalJson(restB));
  });

  it('says a chance is not comparable after the deadline moves', async () => {
    const result = await twin([file('first', first), file('later', later), file('moved', moved)]);
    expect(result.trajectory.map((point) => point.comparable)).toEqual([true, true, false]);
    expect(result.trajectory[2].note).toContain('different question');
  });

  it('lists rejected files with their reason and never uses them', async () => {
    const edited = structuredClone(later) as any; edited.result.monteCarlo.deadlineSuccessProbability = 0.99;
    const result = await twin([file('first', first), file('edited', edited), file('tampered-passport', tamperedPassport), file('notes', { hello: 'world' }), file('broken', '{')]);
    expect(result.state).toBe('ready');
    expect(result.snapshots.map((snapshot) => [snapshot.kind, snapshot.accepted, snapshot.status])).toEqual([
      ['receipt', true, 'verified'], ['receipt', false, 'tampered'], ['passport', false, 'REJECTED'], ['unknown', false, 'unsupported'], ['unknown', false, 'invalid'],
    ]);
    expect(result.trajectory).toHaveLength(1);
    expect(result.timeline).toHaveLength(1);
    expect(result.currency).toBeNull();
  });

  it('refuses to mix projects', async () => {
    const result = await twin([file('ben', first), file('hosted', hostedCertificate)]);
    expect(result.state).toBe('mixed-scope');
    expect(result.timeline).toEqual([]); expect(result.trajectory).toEqual([]);
    expect(result.reason).toContain('BEN'); expect(result.reason).toContain('SYNTH_LAB');
  });

  it('places a certificate, links it to the Passport root it names, and flags newer evidence', async () => {
    const certificate = await certificateAt('2026-12-14T09:00:00.000Z', ROOT);
    const result = await twin([file('cert', certificate), file('passport', validPassport), file('first', first), file('later', later)]);
    expect(result.state).toBe('ready');
    expect(result.links).toContainEqual({ from: certificate.certificateSha256, to: ROOT, relation: 'names-passport' });
    expect(result.timeline.map((event) => event.kind)).toEqual(['forecast', 'decision-record', 'challenge', 'forecast']);
    expect(result.currency).toMatchObject({ decision: certificate.certificateSha256, state: 'newer-evidence' });
    const alone = await twin([file('cert', certificate)]);
    expect(alone.links).toEqual([]);
    expect(alone.currency).toBeNull();
  });

  it('adds an outcome only to the forecast it observes', async () => {
    const observed: ObservedOutcome = { state: 'not-finished', reason: '1 of 3 issues are done.', scope: 3, done: 1, openAtSnapshot: 3, finishedAt: null, actualDays: null, metDeadline: null, comparison: null, comparisonWithheld: null };
    const joined = await twin([file('first', first)], { receiptHash: first.mathematicalResultHash, observed });
    expect(joined.outcome).toEqual(observed);
    expect(joined.timeline.at(-1)).toMatchObject({ kind: 'outcome', title: 'Outcome: not finished yet' });
    expect(findReceipt([file('p', validPassport)], first.mathematicalResultHash)).toEqual((validPassport as any).sections.mathematics.receipt);
    expect(findReceipt([file('p', validPassport)], 'f'.repeat(64))).toBeNull();
    const foreign = await twin([file('first', first)], { receiptHash: 'f'.repeat(64), observed });
    expect(foreign.outcome).toBeNull(); expect(foreign.timeline).toHaveLength(1);
  });

  it('counts a file opened twice once', async () => {
    const result = await twin([file('a', first), file('a-copy', first)]);
    expect(result.duplicates).toBe(1); expect(result.timeline).toHaveLength(1);
  });

  it('refuses too many files as a whole instead of cutting the list', async () => {
    const files = Array.from({ length: TWIN_LIMITS.files + 1 }, (_, i) => file(`f${i}`, first));
    const result = await twin(files);
    expect(result.state).toBe('too-many-files'); expect(result.snapshots).toEqual([]);
    expect((await twin([])).state).toBe('empty');
  });

  it('never claims authenticity or authority', async () => {
    const result = await twin([file('passport', validPassport)]);
    expect(result.snapshots[0].authenticity).toBe('Not established');
    expect(result.statements.join(' ')).toContain('does not authorize any change');
    expect(result.statements.join(' ')).toContain('does not show who made the file');
  });
});
