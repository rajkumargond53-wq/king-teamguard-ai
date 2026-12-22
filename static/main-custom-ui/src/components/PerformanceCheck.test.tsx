import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { benchmark, engine } = vi.hoisted(() => ({ benchmark: vi.fn(), engine: vi.fn() }));
vi.mock('../lib/api', () => ({ jiraApi: { intelligenceBenchmark: benchmark, engineScaleBenchmark: engine } }));
import { PerformanceCheck } from './PerformanceCheck';

const answer = (size: number, change: object = {}) => ({ ok: true, data: { size, state: 'complete', stoppedAt: null, budgetMs: 15_000, synthetic: true, totalMs: 900, beforeMs: 1, referenceMs: 1, stages: {}, cpuMs: 800, rssMb: 120, heapMb: 30, responseBytes: 1, decision: 'RECOMMEND', plans: 42, eligible: 12, stressScenarios: 16, changesSearched: 70, resultDigest: 'abcdef0123456789', ...change } });
const sizes = () => benchmark.mock.calls.map(([size]) => size);
const start = () => { render(<PerformanceCheck />); fireEvent.click(screen.getByRole('button', { name: 'Run performance check' })); };

describe('performance check', () => {
  beforeEach(() => { benchmark.mockReset(); });
  afterEach(cleanup);
  it('runs nothing by itself, then runs the sizes one at a time, smallest first', async () => {
    let open = 0; let most = 0; benchmark.mockImplementation(async (size: number) => { most = Math.max(most, ++open); await new Promise((resolve) => setTimeout(resolve, 5)); open -= 1; return answer(size); });
    const { unmount } = render(<PerformanceCheck />); expect(benchmark).not.toHaveBeenCalled(); unmount();
    start(); await screen.findByText('All sizes finished.'); expect(sizes()).toEqual([28, 50, 100, 200]); expect(most).toBe(1); expect(screen.getAllByRole('row')).toHaveLength(5);
  });
  it('tries no larger size after a slow, stopped, refused or lost run', async () => {
    const cases: Array<[() => Promise<unknown>, RegExp]> = [
      [async () => answer(50, { totalMs: 8_001 }), /took 8\.00 s\. Larger sizes were not tried/], [async () => answer(50, { state: 'stopped', resultDigest: null }), /stopped at its 15\.00 s budget/],
      [async () => ({ ok: false, error: { code: 'ADMIN_REQUIRED', message: 'Only a Jira administrator can run the performance check.', retryable: false } }), /Only a Jira administrator/], [async () => { throw new Error('timeout'); }, /50-issue run did not answer/],
    ];
    for (const [second, text] of cases) {
      benchmark.mockReset(); benchmark.mockImplementation(async (size: number) => size === 28 ? answer(28) : second());
      const { unmount } = render(<PerformanceCheck />); fireEvent.click(screen.getByRole('button', { name: 'Run performance check' }));
      await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(text)); expect(sizes()).toEqual([28, 50]); unmount();
    }
  });
  it('can be stopped between sizes', async () => {
    benchmark.mockImplementation(async (size: number) => { await new Promise((resolve) => setTimeout(resolve, 20)); return answer(size); });
    start(); fireEvent.click(await screen.findByRole('button', { name: 'Stop after this size' })); await screen.findByText(/Stopped\. Larger sizes were not tried/); expect(sizes()).toEqual([28]);
  });
});

describe('engine scale check', () => {
  const run = (size: number, change: object = {}) => ({ ok: true, data: { size, synthetic: true, scope: 'Synthetic', edges: size, state: 'complete', cpmDays: 60, criticalPathLength: 16, p50Days: 70.5, p80Days: 75, p95Days: 80, draws: 1000, validationCodes: [], inputHash: 'i', monteCarloHash: 'fedcba9876543210', timingsMs: { buildInput: 1, engine: 40, total: 41 }, rssMb: 90, ...change } });
  beforeEach(() => { engine.mockReset(); benchmark.mockReset(); });
  afterEach(cleanup);
  it('says what it is not, runs nothing by itself, then 200, 500 and 1,000 in turn', async () => {
    engine.mockImplementation(async (size: number) => run(size));
    render(<PerformanceCheck />); expect(engine).not.toHaveBeenCalled();
    expect(screen.getByTestId('engine-scale-scope').textContent).toMatch(/not a Jira read, not a background job and not decision intelligence/);
    fireEvent.click(screen.getByRole('button', { name: 'Run engine scale check' }));
    await screen.findByText('All sizes finished.'); expect(engine.mock.calls.map(([size]) => size)).toEqual([200, 500, 1000]); expect(benchmark).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Engine scale results' }).textContent).toContain('70.5 d / 75 d / 80 d');
  });
  it('stops at a refusal or an incomplete engine result', async () => {
    engine.mockImplementation(async (size: number) => size === 200 ? run(200) : run(size, { state: 'invalid-input', p50Days: null, monteCarloHash: null }));
    const { unmount } = render(<PerformanceCheck />); fireEvent.click(screen.getByRole('button', { name: 'Run engine scale check' }));
    await screen.findByText(/did not complete the 500-issue graph \(invalid-input\)/); expect(engine).toHaveBeenCalledTimes(2); unmount();
    engine.mockReset(); engine.mockResolvedValue({ ok: false, error: { code: 'ADMIN_REQUIRED', message: 'Only a Jira administrator can run the engine scale check.', retryable: false } });
    render(<PerformanceCheck />); fireEvent.click(screen.getByRole('button', { name: 'Run engine scale check' }));
    await screen.findByText(/Only a Jira administrator/); expect(engine).toHaveBeenCalledTimes(1);
  });
});
