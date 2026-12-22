import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from '../../../../src/quant/engine';
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { createDecisionCertificate, verifyDecisionCertificate, compareDecisionFreshness, DECISION_CERTIFICATE_LIMIT_BYTES, type DecisionCertificate } from '../../../../src/quant/decision-certificate';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';

function fixture(): IntelligenceInput {
  return {
    graph: { capturedAt: '2026-12-01T09:00:00.000Z', issueKeys: ['TGEXEC-1', 'TGEXEC-2'], doneKeys: [], deadline: '2026-12-15T09:00:00.000Z', dependencies: [{ predecessor: 'TGEXEC-1', successor: 'TGEXEC-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }], durationsByIssue: {
      'TGEXEC-1': { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate', assumptionId: 'explicit-1' },
      'TGEXEC-2': { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4, source: 'human-estimate', assumptionId: 'explicit-2' },
    } }, seed: 314159, scope: { 'TGEXEC-1': 'mandatory', 'TGEXEC-2': 'mandatory' }, candidates: [], maxSetSize: 1, objective: 'max-chance',
    constraints: { policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false }, resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [] },
    evidenceSources: { 'TGEXEC-1': 'human-estimate', 'TGEXEC-2': 'human-estimate' }, criticalKeys: ['TGEXEC-1', 'TGEXEC-2'], retrievalState: 'complete', live: false, utility: null,
  };
}
let certificate: DecisionCertificate;
beforeAll(async () => { const input = fixture(); certificate = await createDecisionCertificate(input, await analyzeDecisionAssurance(input), 'a'.repeat(64)); });
const copy = () => structuredClone(certificate);
async function reseal(value: DecisionCertificate) {
  value.inputSha256 = await sha256(canonicalJson(value.input));
  value.resultSha256 = await sha256(canonicalJson(value.result));
  const { certificateSha256: _digest, ...payload } = value;
  value.certificateSha256 = await sha256(canonicalJson(payload));
  return JSON.stringify(value);
}
describe('portable robust certificate integrity and actual engine replay', () => {
  it('still verifies the 1.2.0 certificate exported from hosted Development 4.6.0, and catches edits to it', async () => {
    const legacy = (await import('./fixtures/hosted-dev-4.6.0-decision-assurance-1.2.0.json')).default as unknown as DecisionCertificate;
    expect(legacy.algorithmVersion).toBe('king-decision-assurance.1.2.0');
    expect(await verifyDecisionCertificate(JSON.stringify(legacy))).toMatchObject({ status: 'verified' });
    const edited = structuredClone(legacy); edited.result.plans[0].scenarioCount += 1;
    expect((await verifyDecisionCertificate(await reseal(edited))).status).toBe('tampered');
    // A 1.2.1 result relabelled as 1.2.0 still carries the added fields, so it cannot pass as a 1.2.0 result.
    const relabelled = copy(); (relabelled as any).algorithmVersion = 'king-decision-assurance.1.2.0'; (relabelled.result as any).algorithmVersion = 'king-decision-assurance.1.2.0';
    expect((await verifyDecisionCertificate(await reseal(relabelled))).status).toBe('tampered');
    const unknown = copy(); (unknown as any).algorithmVersion = 'king-decision-assurance.1.1.0'; (unknown.result as any).algorithmVersion = 'king-decision-assurance.1.1.0';
    expect((await verifyDecisionCertificate(await reseal(unknown))).status).toBe('unsupported-version');
  }, 30_000);
  it('binds an ABSTAIN decision and the all-mandatory acceptance policy, and refuses a relabelled class or policy', async () => {
    // Find a required chance that holds before stress but fails under a mandatory stress.
    let input = fixture(); let result = await analyzeDecisionAssurance(input);
    for (const deadline of ['2026-12-08T09:00:00.000Z', '2026-12-07T09:00:00.000Z', '2026-12-04T09:00:00.000Z']) for (const required of [0.5, 0.7, 0.8, 0.9, 0.95]) {
      if (result.decision === 'ABSTAIN' && result.plans.length) break;
      input = fixture(); input.graph.deadline = deadline; input.constraints.policy.minDeadlineProbability = required;
      result = await analyzeDecisionAssurance(input);
    }
    expect([result.state, result.decision, result.plans.length > 0]).toEqual(['complete', 'ABSTAIN', true]);
    const abstained = await createDecisionCertificate(input, result);
    expect((await verifyDecisionCertificate(JSON.stringify(abstained))).status).toBe('verified');
    const relabelled = structuredClone(abstained); relabelled.result.plans[0].classification = 'ROBUST_ELIGIBLE'; relabelled.result.decision = 'ROBUST_ELIGIBLE'; relabelled.result.recommendedId = relabelled.result.plans[0].id;
    expect((await verifyDecisionCertificate(await reseal(relabelled))).status).toBe('tampered');
    const repoliced = structuredClone(abstained); repoliced.result.acceptancePolicy = { id: 'lenient', diagnostic: [repoliced.result.testedScenarios[0].label] };
    expect((await verifyDecisionCertificate(await reseal(repoliced))).status).toBe('unsupported-version');
    const custom = await analyzeDecisionAssurance(input, { acceptancePolicy: { id: 'custom-policy', diagnostic: [result.testedScenarios[0].label] } });
    await expect(createDecisionCertificate(input, custom)).rejects.toThrow();
  });
  it('round-trips a genuine complete result with optional existing Passport root', async () => {
    expect((await verifyDecisionCertificate(JSON.stringify(certificate))).status).toBe('verified');
    expect(certificate.passportRoot).toBe('a'.repeat(64));
    expect(certificate.statement).toContain('execution authorization are not established');
    expect(certificate.result.plans[0].approvalRequired).toBe('dual');
  });
  it('produces identical bytes for identical fixed inputs', async () => {
    const input = fixture();
    expect(await createDecisionCertificate(input, await analyzeDecisionAssurance(input), 'a'.repeat(64))).toEqual(certificate);
  });
  it.each(['inputSha256', 'resultSha256', 'certificateSha256', 'passportRoot'] as const)('rejects altered %s', async field => {
    const value = copy(); value[field] = 'b'.repeat(64);
    expect((await verifyDecisionCertificate(JSON.stringify(value))).status).toBe('tampered');
  });
  it('rejects numerical forgery even when every public unsigned hash is recomputed', async () => {
    const value = copy(); value.result.plans[0].cvarDays! += 2;
    const verification = await verifyDecisionCertificate(await reseal(value));
    expect(verification.status).toBe('tampered'); expect(verification.reason).toContain('independent recomputation');
  });
  it('rejects seed substitution without resealing and fabricated input bindings', async () => {
    const value = copy(); value.input.seed++;
    expect((await verifyDecisionCertificate(JSON.stringify(value))).status).toBe('tampered');
  });
  it('rejects unsupported schema and algorithm versions', async () => {
    for (const field of ['schema', 'algorithmVersion']) {
      const value = { ...copy(), [field]: 'future' };
      expect((await verifyDecisionCertificate(JSON.stringify(value))).status).toBe('unsupported-version');
    }
  });
  it('refuses incomplete results, invalid JSON, unknown fields and oversized files', async () => {
    const value = copy(); value.result.state = 'partial';
    expect((await verifyDecisionCertificate(await reseal(value))).status).toBe('incomplete');
    for (const text of ['{broken', 'null', '[]', JSON.stringify({ ...copy(), extra: true }), ' '.repeat(DECISION_CERTIFICATE_LIMIT_BYTES + 1)]) expect((await verifyDecisionCertificate(text)).status).toBe('invalid');
  });
  it('refuses invalid or unauthorized issue references rather than claiming evidence authenticity', async () => {
    const value = copy(); value.input.criticalKeys.push('OTHER-9');
    expect((await verifyDecisionCertificate(await reseal(value))).status).toBe('invalid');
    const forged = copy(); (forged.input as any).actor = 'admin';
    expect((await verifyDecisionCertificate(JSON.stringify(forged))).status).toBe('invalid');
  });
  it('rejects non-finite inputs before JSON coercion and incomplete export', async () => {
    const input = fixture(); input.seed = Infinity;
    await expect(createDecisionCertificate(input, certificate.result)).rejects.toThrow();
    await expect(createDecisionCertificate(fixture(), { ...certificate.result, state: 'partial' })).rejects.toThrow();
  });
  it('cannot export a claimed complete numerical result without matching actual recomputation', async () => {
    const value = copy(); value.result.plans[0].cvarDays! += 1;
    await expect(createDecisionCertificate(value.input, value.result)).rejects.toThrow('independent recomputation');
  });
  it('rejects polluted metadata and malformed nested input safely', async () => {
    const value = JSON.parse(JSON.stringify(copy()).replace('"scope":{', '"scope":{"__proto__":"bad",'));
    expect((await verifyDecisionCertificate(JSON.stringify(value))).status).toBe('invalid');
    const malformed = copy(); (malformed.input as any).constraints = null;
    expect((await verifyDecisionCertificate(JSON.stringify(malformed))).status).toBe('invalid');
  });
});
describe('read-only explicit decision freshness comparison', () => {
  it('keeps snapshot-time-only changes distinct from changed mathematical evidence', () => {
    const old = fixture(); const fresh = fixture(); fresh.graph.capturedAt = '2026-12-01T10:00:00.000Z';
    expect(compareDecisionFreshness(old, fresh).state).toBe('current');
    fresh.graph.durationsByIssue['TGEXEC-1'].pessimisticDays = 5;
    expect(compareDecisionFreshness(old, fresh)).toMatchObject({ state: 'requires-recomputation', changedFields: ['graph'] });
  });
  it('invalidates an unchanged graph when the same deadline has less remaining business-day capacity', () => {
    const old = fixture(); const fresh = fixture(); fresh.graph.capturedAt = '2026-12-02T09:00:00.000Z';
    expect(compareDecisionFreshness(old, fresh)).toMatchObject({ state: 'requires-recomputation', changedFields: ['graph'] });
  });
  it('keeps weekend-only passage current when the supported calendar gives equal capacity', () => {
    const old = fixture(); const fresh = fixture();
    old.graph.capturedAt = '2026-12-05T09:00:00.000Z'; fresh.graph.capturedAt = '2026-12-06T09:00:00.000Z';
    expect(compareDecisionFreshness(old, fresh).state).toBe('current');
  });
  it('invalidates crossing the exact deadline cutoff even within the same UTC date', () => {
    const old = fixture(); const fresh = fixture();
    old.graph.capturedAt = old.graph.deadline!; fresh.graph.capturedAt = '2026-12-15T09:00:00.001Z';
    expect(compareDecisionFreshness(old, fresh).state).toBe('requires-recomputation');
  });
  it('treats timestamp-only passage without a deadline as metadata rather than changed capacity', () => {
    const old = fixture(); const fresh = fixture(); old.graph.deadline = null; fresh.graph.deadline = null;
    fresh.graph.capturedAt = '2026-12-22T09:00:00.000Z';
    expect(compareDecisionFreshness(old, fresh).state).toBe('current');
  });
  it('identifies policy changes without fabricating a newly evaluated verdict', () => {
    const fresh = fixture(); fresh.constraints.policy.minDeadlineProbability = 0.5;
    expect(compareDecisionFreshness(fixture(), fresh)).toMatchObject({ state: 'policy-changed', changedFields: ['constraints'] });
  });
  it('withholds a current claim for partial or invalid fresh evidence', () => {
    const fresh = fixture(); fresh.retrievalState = 'partial';
    expect(compareDecisionFreshness(fixture(), fresh).state).toBe('insufficient-evidence');
    expect(compareDecisionFreshness(fixture(), null as any).state).toBe('insufficient-evidence');
  });
});
