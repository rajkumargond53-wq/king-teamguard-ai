import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyPassport } from '../../../../src/passport/verify';
import { INTEL_LIMITS, INTELLIGENCE_VERSION, LEGACY_INTELLIGENCE_VERSION } from '../../../../src/quant/intel-kernel';
import { runIntelligence } from '../../../../src/quant/intelligence';

/**
 * The files here were produced by the engine as it was deployed in Development 3.32.0 (commit 2b252f4), before it was
 * made faster. They are never regenerated. If one of these tests fails, a change altered mathematics or broke an old passport.
 */
const read = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));

describe('results made before the engine was made faster', () => {
  const { cases } = read('intelligence-1.0.0.json') as { cases: Array<{ input: any; resultDigest: string }> };
  it('repeats every recorded result to the last bit', async () => {
    expect(cases.length).toBe(48); const kinds = new Set<string>(); let stressed = 0; let searched = 0; let valued = 0;
    for (const item of cases) {
      const again = await runIntelligence(item.input, { version: LEGACY_INTELLIGENCE_VERSION }); expect(again.resultDigest).toBe(item.resultDigest);
      kinds.add(again.decision.kind); stressed += again.robustness.rows.length ? 1 : 0; searched += again.counterfactual.state === 'computed' ? 1 : 0; valued += (again.information.evpi ?? 0) > 0 ? 1 : 0;
    }
    // The recorded cases reach every part of the engine, so equal digests say something about every part.
    expect([...kinds].sort()).toEqual(['ABSTAIN', 'NO_CHANGE', 'RECOMMEND']); for (const count of [stressed, searched, valued]) expect(count).toBeGreaterThan(0);
  });
  it('changes words and the evidence rating in the new version, and no number', async () => {
    for (const { input } of cases) {
      const old = await runIntelligence(input, { version: LEGACY_INTELLIGENCE_VERSION }); const now = await runIntelligence(input); expect(now.algorithmVersion).toBe(INTELLIGENCE_VERSION);
      for (const field of ['certificate', 'delivery', 'baseline', 'recommended', 'eligible', 'nearest', 'exclusions', 'refused', 'robustness', 'counterfactual', 'information', 'review'] as const) expect(now[field]).toEqual(old[field]);
      expect([now.decision.kind, now.decision.planId]).toEqual([old.decision.kind, old.decision.planId]);
      const rank = { HIGH: 3, MODERATE: 2, LOW: 1, SYNTHETIC: 0, INSUFFICIENT: 0 }; expect(rank[now.evidence.level]).toBeLessThanOrEqual(rank[old.evidence.level]);
      if (now.evidence.singleValueOpenIssues) expect(now.evidence.level).not.toBe('HIGH');
    }
  });
  it('still verifies a passport made with the earlier version, and says which version it was', async () => {
    const passport = read('passport-intelligence-1.0.0.json'); const report = await verifyPassport(passport); const part = report.components.find((item) => item.id === 'intelligence')!;
    expect(passport.sections.intelligence.result.algorithmVersion).toBe(LEGACY_INTELLIGENCE_VERSION); expect(part.status).toBe('VERIFIED'); expect(part.notes.join(' ')).toContain('earlier version');
    // Claiming the new version for an old result is a difference, not a pass.
    passport.sections.intelligence.result.algorithmVersion = INTELLIGENCE_VERSION; expect((await verifyPassport(passport)).components.find((item) => item.id === 'intelligence')!.status).not.toBe('VERIFIED');
  });
  it('keeps the limit of the engine at 200 issues, so a verifier can repeat what any host was allowed to run', async () => {
    const big = (count: number) => { const keys = Array.from({ length: count }, (_, i) => `BIG-${i + 1}`); const { input } = cases[0]; return { ...input, graph: { ...input.graph, issueKeys: keys, doneKeys: [], dependencies: [], durationsByIssue: Object.fromEntries(keys.map((key) => [key, { kind: 'triangular', optimisticDays: 1, mostLikelyDays: 1, pessimisticDays: 1, source: 'jira-original-estimate', assumptionId: 'x' }])) }, scope: Object.fromEntries(keys.map((key) => [key, 'unclassified'])), candidates: [], evidenceSources: {}, criticalKeys: [] }; };
    expect((await runIntelligence(big(INTEL_LIMITS.issues))).state).toBe('complete'); const over = await runIntelligence(big(INTEL_LIMITS.issues + 1)); expect(over.state).toBe('invalid-input'); expect(over.reason).toContain('between 1 and 200 issues');
  });
});
