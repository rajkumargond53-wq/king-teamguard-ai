import { describe, expect, it, vi } from 'vitest';
import { fixture } from './test-fixture';
import { verifyMathReceipt } from '../../../../src/quant/phase3b';
import { buildExecutiveDecision } from '../lib/executiveDecision';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { assessment, classify, coordinate, type Assessment, type Services } from './coordinator';

const policy = { ...DEFAULT_VERDICT_POLICY, goProbability: 0.8 };
async function services(days = 1) {
  const data = await fixture(days); const events: Assessment[] = [];
  const adapter: Services = { forecast: vi.fn(async () => data), recover: vi.fn(async () => data),
    verify: vi.fn(receipt => verifyMathReceipt(receipt, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN'])),
    fresh: vi.fn(async () => data), decide: value => buildExecutiveDecision(value, { status: 'verified' }, policy, null) };
  return { data, adapter, events, publish: (value: Assessment) => events.push(value) };
}
describe('bounded decision coordination with actual mathematics and verification', () => {
  it('reuses deterministic forecasts and real receipt verification without altering results', async () => {
    const { data, adapter, events, publish } = await services(); const before = structuredClone(data);
    const result = await coordinate(adapter, () => true, publish);
    expect(result?.assessment).toMatchObject({ state: 'healthy', executionAuthorized: false, recommendation: null });
    expect(adapter.recover).not.toHaveBeenCalled(); expect(adapter.verify).toHaveBeenCalledOnce();
    expect(events.map(e => e.state)).toEqual(['analysis-required', 'revalidation-required', 'healthy']);
    expect(data).toEqual(before); expect((await fixture()).monteCarlo).toEqual(data.monteCarlo);
  });
  it('evaluates recovery at most once and abstains when no supported plan is found', async () => {
    const { adapter, publish } = await services(10);
    const result = await coordinate(adapter, () => true, publish);
    expect(adapter.recover).toHaveBeenCalledOnce(); expect(result?.assessment.recommendation).toBeNull(); expect(result?.assessment.executionAuthorized).toBe(false);
  });
  it.each(['partial', 'empty', 'insufficient-evidence', 'invalid-input'] as const)('withholds incomplete %s evidence before verification', async state => {
    const { adapter, data, publish } = await services(); adapter.forecast = async () => ({ ...data, state });
    expect(await coordinate(adapter, () => true, publish)).toBeNull(); expect(adapter.verify).not.toHaveBeenCalled(); expect(adapter.recover).not.toHaveBeenCalled();
  });
  it('detects changed dependencies using the existing receipt replay', async () => {
    const { adapter, events, publish } = await services(); adapter.fresh = async () => fixture(1, true);
    expect(await coordinate(adapter, () => true, publish)).toBeNull(); expect(events.at(-1)?.state).toBe('evidence-invalidated');
  });
  it.each(['tampered', 'invalid', 'unsupported-version', 'failed'] as const)('withdraws on verifier outcome %s', async status => {
    const { adapter, events, publish } = await services(); adapter.verify = async () => ({ status, reason: 'Refused by the existing verifier' });
    expect(await coordinate(adapter, () => true, publish)).toBeNull(); expect(events.at(-1)?.state).toBe('evidence-invalidated'); expect(adapter.fresh).not.toHaveBeenCalled();
  });
  it('stops after scope/identity cancellation and ignores the delayed completion', async () => {
    const { adapter, data, publish } = await services(); let finish!: (value: typeof data) => void;
    adapter.forecast = () => new Promise(resolve => { finish = resolve; }); let valid = true;
    const running = coordinate(adapter, () => valid, publish); valid = false; finish(data);
    expect(await running).toBeNull(); expect(adapter.verify).not.toHaveBeenCalled(); expect(adapter.recover).not.toHaveBeenCalled();
  });
  it('keeps missing evidence distinct from a permission/infrastructure rejection', async () => {
    const { adapter, publish } = await services(); adapter.forecast = async () => null;
    expect(await coordinate(adapter, () => true, publish)).toBeNull(); adapter.forecast = async () => { throw new Error('permission denied'); };
    await expect(coordinate(adapter, () => true, publish)).rejects.toThrow('permission denied');
  });
  it('never claims execution authorization, even for an explicit attempted override', () => {
    expect(assessment('human-approval-required', 'Review', 'Proposal').executionAuthorized).toBe(false);
    expect(classify(null, null)).toMatchObject({ state: 'analysis-required', executionAuthorized: false });
  });
  it('does no work for an invalidated tenant/user context', async () => {
    const { adapter, publish } = await services();
    expect(await coordinate(adapter, () => false, publish)).toBeNull(); expect(adapter.forecast).not.toHaveBeenCalled();
  });
  it('refuses contradictory schedule identities even when an outer state claims complete', async () => {
    const { data } = await services();
    const changed = { ...data, inputHash: 'foreign-snapshot' };
    expect(classify(changed, buildExecutiveDecision(data, { status: 'verified' }, policy, null), true).state).toBe('insufficient-evidence');
  });
  it('bounds repeated coordination and records local synthetic resource observations', async () => {
    const { adapter, publish } = await services(); const started = performance.now(); const before = process.memoryUsage().rss;
    for (let index = 0; index < 25; index++) await coordinate(adapter, () => true, publish);
    expect(adapter.forecast).toHaveBeenCalledTimes(25); expect(adapter.verify).toHaveBeenCalledTimes(25); expect(adapter.fresh).toHaveBeenCalledTimes(25); expect(adapter.recover).not.toHaveBeenCalled();
    console.info(JSON.stringify({ event: 'immune_local_synthetic_sample', runs: 25, issues: 2, draws: 1000, elapsedMs: performance.now() - started, rssBefore: before, rssAfter: process.memoryUsage().rss, node: process.version, architecture: process.arch }));
  });

});
