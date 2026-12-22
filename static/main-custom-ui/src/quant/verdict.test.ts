import { describe, expect, it } from 'vitest';
import { decide, DEFAULT_VERDICT_POLICY, type VerdictInput, type VerdictPolicy } from '../../../../src/quant/verdict';

const policy: VerdictPolicy = { ...DEFAULT_VERDICT_POLICY, goProbability: 0.8 };
const input = (change: Partial<VerdictInput> = {}): VerdictInput => ({ analysisState: 'complete', deadline: '2026-04-10', probability: 0.65, runCount: 1000, ageHours: 1, receipt: 'unchecked', plan: null, searched: true, ...change });
const plan = (originalProbability: number | null, moved = false) => ({ label: 'Plan', originalProbability, moved });

describe('forecast verdict', () => {
  it.each([
    [0.8, null, 'GO'], [0.7999, null, 'AT RISK'], [0.5, null, 'AT RISK'], [0.4999, null, 'NO-GO'], [0, null, 'NO-GO'], [1, null, 'GO'],
    [0.3, plan(0.85), 'AT RISK'], [0.3, plan(0.79), 'NO-GO'],
    // A later date does not rescue the date that was asked about.
    [0.3, plan(0.3, true), 'NO-GO'], [0.6, plan(0.6, true), 'AT RISK'],
  ] as const)('chance %s with plan %o gives %s', (probability, candidate, verdict) => expect(decide(input({ probability, plan: candidate }), policy).verdict).toBe(verdict));

  it('never turns a plan into a GO', () => expect(decide(input({ probability: 0.79, plan: plan(1) }), policy).verdict).toBe('AT RISK'));

  it.each([
    ['partial analysis', { analysisState: 'partial' }, {}], ['no deadline', { deadline: null, probability: null }, {}], ['no probability', { probability: null }, {}], ['old evidence', { ageHours: 25 }, {}],
    ['unreadable age', { ageHours: NaN }, {}], ['rejected receipt', { receipt: 'rejected' }, {}], ['unchecked receipt under a strict policy', {}, { requireVerifiedReceipt: true }], ['no target', {}, { goProbability: null }],
    ['floor above target', {}, { floorProbability: 0.9 }], ['unreadable policy', {}, { floorProbability: NaN }],
  ] as const)('withholds a verdict for %s, even with a high chance', (_name, change, limits) => {
    const result = decide(input({ probability: 0.99, ...change } as Partial<VerdictInput>), { ...policy, ...limits }); expect(result.verdict).toBe('INSUFFICIENT EVIDENCE'); expect(result.reasons.length).toBeGreaterThan(0);
  });

  it('warns when simulation noise could change the verdict', () => {
    expect(decide(input({ probability: 0.81 }), policy).cautions).toHaveLength(1); expect(decide(input({ probability: 0.95 }), policy).cautions).toHaveLength(0);
  });
  it('gives synthetic evidence no age limit', () => expect(decide(input({ ageHours: null }), policy).verdict).toBe('AT RISK'));
});
