import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionImmune } from '../immune/DecisionImmune';
import { ImmuneEvidenceProvider } from '../immune/EvidenceSignals';
import { fixture } from '../immune/test-fixture';
import { verifyMathReceipt } from '../../../../src/quant/phase3b';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { buildExecutiveDecision } from '../lib/executiveDecision';
import type { DecisionLabController } from '../components/useDecisionLab';
import type { RecoveryController } from '../components/useRecovery';
import { createLiveAdapters } from './live-adapters';
import { partitionId, useAssuranceRecheck } from './useAssuranceRecheck';

const policy = { ...DEFAULT_VERDICT_POLICY, goProbability: 0.8 };
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-20T01:00:00.000Z')); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function setup() {
  const data = await fixture();
  const drifted = await fixture(1, true);
  const verify = (json: string) => verifyMathReceipt(JSON.parse(json), data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']);
  const lab = { selectionKey: 'tenant-user-project-synthetic', seed: '314159', deadline: '2026-12-22', assumptionInputs: [], invalidAssumptionKeys: [], live: true, projectKeys: ['SYN'], loading: false, visibleAnalysis: data, scenario: { id: 'synthetic' }, invalidateAnalysis: vi.fn(), invalidateDecisionResult: vi.fn(),
    run: vi.fn(async () => data),
    runReceiptVerification: vi.fn(async (_source: string, json: string) => ({ ...data, phase3b: { ...data.phase3b, verification: await verify(json) } })),
    analyze: vi.fn(async () => ({ ok: true, data })) };
  const recovery = { inputs: {}, find: vi.fn(async () => data) };
  const props = { lab: lab as unknown as DecisionLabController, recovery: recovery as unknown as RecoveryController, policy, decision: buildExecutiveDecision(data, { status: 'verified' }, policy, null), onNavigate: vi.fn() };
  const ui = () => <ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>;
  return { data, drifted, lab, props, ui };
}
async function assess(lab: Awaited<ReturnType<typeof setup>>['lab']) {
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
  lab.runReceiptVerification.mockClear(); lab.analyze.mockClear(); lab.run.mockClear();
  fireEvent.click(screen.getByText(/Continuous assurance/));
}

describe('Continuous Assurance integration with Decision Immune (existing read-only services)', () => {
  it('offers no recheck before an assessment and never starts anything by itself', async () => {
    const { lab, ui } = await setup();
    render(ui());
    expect(screen.getByRole('button', { name: 'Recheck receipt now' })).toBeDisabled();
    expect(screen.getByTestId('assurance-state')).toHaveTextContent('available after an assessment');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(lab.run).not.toHaveBeenCalled(); expect(lab.runReceiptVerification).not.toHaveBeenCalled(); expect(lab.analyze).not.toHaveBeenCalled();
  });

  it('rechecks with exactly two existing read-only calls and keeps a current assessment', async () => {
    const { lab, ui } = await setup();
    render(ui()); await assess(lab);
    expect(screen.getByRole('button', { name: 'Recheck receipt now' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    await waitFor(() => expect(screen.getByTestId('assurance-state')).toHaveTextContent('still current'));
    expect(lab.runReceiptVerification).toHaveBeenCalledTimes(1); expect(lab.analyze).toHaveBeenCalledTimes(1); expect(lab.run).not.toHaveBeenCalled();
    expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy');
    expect(screen.queryByRole('button', { name: /execute|approve|schedule|enable/i })).not.toBeInTheDocument();
  });

  it('withdraws the recommendation at once when the fresh snapshot has drifted', async () => {
    const { lab, drifted, ui } = await setup();
    render(ui()); await assess(lab);
    lab.analyze.mockResolvedValueOnce({ ok: true, data: drifted } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('evidence invalidated'));
    expect(screen.getAllByText(/Receipt recheck:/).length).toBeGreaterThan(0);
    expect(lab.invalidateAnalysis).toHaveBeenCalled();
    expect(screen.queryByText('healthy', { selector: '[data-testid=immune-state]' })).not.toBeInTheDocument();
  });

  it('stops after verification fails: no fresh snapshot is requested and the assessment is withdrawn', async () => {
    const { lab, ui } = await setup();
    render(ui()); await assess(lab);
    lab.runReceiptVerification.mockResolvedValueOnce({ phase3b: { verification: { status: 'tampered', reason: 'hash mismatch' } } } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    await waitFor(() => expect(screen.getByTestId('immune-state')).not.toHaveTextContent('healthy'));
    expect(lab.analyze).not.toHaveBeenCalled();
    expect(screen.getByTestId('immune-state')).toHaveTextContent(/evidence invalidated|insufficient evidence|revalidation required/);
  });

  it('fails closed on a resolver error and does not retry by itself', async () => {
    const { lab, ui } = await setup();
    render(ui()); await assess(lab);
    lab.runReceiptVerification.mockRejectedValueOnce(new Error('resolver unreachable'));
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('revalidation required'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(lab.runReceiptVerification).toHaveBeenCalledTimes(1); expect(lab.analyze).not.toHaveBeenCalled();
  });

  it('cancels an in-flight recheck and ignores its late reply', async () => {
    const { lab, data, ui } = await setup();
    render(ui()); await assess(lab);
    let finish!: (value: unknown) => void;
    lab.runReceiptVerification.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel recheck' }));
    await act(async () => { finish({ ...data, phase3b: { ...data.phase3b, verification: { status: 'verified' } } }); });
    expect(lab.analyze).not.toHaveBeenCalled();
    expect(screen.getByTestId('immune-state')).not.toHaveTextContent('healthy');
    expect(screen.getByTestId('immune-state')).toHaveTextContent('revalidation required');
  });

  it('drops a pending recheck when the selection (partition) changes', async () => {
    const { lab, data, props, ui } = await setup();
    const tree = render(ui()); await assess(lab);
    let finish!: (value: unknown) => void;
    lab.runReceiptVerification.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
    fireEvent.click(screen.getByRole('button', { name: 'Recheck receipt now' }));
    tree.rerender(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, selectionKey: 'other-tenant-other-user' }} /></ImmuneEvidenceProvider>);
    await act(async () => { finish({ ...data, phase3b: { ...data.phase3b, verification: { status: 'verified' } } }); });
    expect(lab.analyze).not.toHaveBeenCalled();
    expect(screen.queryByText('healthy', { selector: '[data-testid=immune-state]' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recheck receipt now' })).toBeDisabled();
  });
});

describe('useAssuranceRecheck: partition isolation, backoff and exhaustion with a retained receipt', () => {
  it('derives distinct, whitespace-free partitions and keeps one context from touching another', async () => {
    expect(partitionId('a')).not.toBe(partitionId('b'));
    expect(partitionId('a')).toBe(partitionId('a'));
    expect(partitionId('x y\tz')).toMatch(/^ctx-[0-9a-f]{16}$/);
    const data = await fixture();
    const services = { verify: vi.fn(async () => ({ status: 'verified' as const, reason: 'ok' })), fresh: vi.fn(async () => data) };
    const onWithdraw = vi.fn();
    const receipt = data.phase3b.result as never;
    const hook = renderHook((p: { scope: string }) => useAssuranceRecheck({ scope: p.scope, receipt, services, maxAgeHours: 24, onWithdraw }), { initialProps: { scope: 'ctx-1' } });
    act(() => hook.result.current.recheck());
    await waitFor(() => expect(hook.result.current.snapshot?.state).toBe('current'));
    hook.rerender({ scope: 'ctx-2' });
    expect(hook.result.current.snapshot).toBeNull();
    expect(onWithdraw).not.toHaveBeenCalled();
  });

  it('backs off after a failure, refuses to call during the window, and stops after three failures', async () => {
    const data = await fixture();
    const services = { verify: vi.fn(async () => { throw new Error('upstream unavailable'); }), fresh: vi.fn(async () => data) };
    const onWithdraw = vi.fn();
    const receipt = data.phase3b.result as never;
    const hook = renderHook(() => useAssuranceRecheck({ scope: 's', receipt, services, maxAgeHours: 24, onWithdraw }));
    act(() => hook.result.current.recheck());
    await waitFor(() => expect(hook.result.current.snapshot?.state).toBe('backoff'));
    expect(onWithdraw).toHaveBeenCalledTimes(1);
    act(() => hook.result.current.recheck());
    await act(async () => { await Promise.resolve(); });
    expect(services.verify).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-20T01:00:02.000Z'));
    act(() => hook.result.current.recheck());
    await waitFor(() => expect(services.verify).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hook.result.current.snapshot?.consecutiveFailures).toBe(2));
    vi.setSystemTime(new Date('2026-12-20T01:00:10.000Z'));
    act(() => hook.result.current.recheck());
    await waitFor(() => expect(hook.result.current.snapshot?.state).toBe('exhausted'));
    act(() => hook.result.current.recheck());
    await act(async () => { await Promise.resolve(); });
    expect(services.verify).toHaveBeenCalledTimes(3);
    expect(services.fresh).not.toHaveBeenCalled();
    act(() => hook.result.current.reset());
    expect(hook.result.current.snapshot?.state).toBe('pending');
  });
});

describe('live adapters reuse existing services only', () => {
  it('reports a missing fresh receipt as a problem, never as a pass', async () => {
    const data = await fixture();
    const adapters = createLiveAdapters({ verify: async () => null, fresh: async () => null });
    expect(await adapters.fetchFreshReceipt!('t', data.phase3b.result as never)).toMatchObject({ receipt: null, problem: expect.stringMatching(/could not be read/) });
    const partial = createLiveAdapters({ verify: async () => null, fresh: async () => ({ ...data, phase3b: { mode: 'receipt', state: 'partial', completion: 'receipt-size-limit' } }) as never });
    expect((await partial.fetchFreshReceipt!('t', data.phase3b.result as never)).problem).toMatch(/receipt-size-limit/);
  });

  it('exposes read-only job status only when supplied, treating expiry as definite and other errors as retryable', async () => {
    expect(createLiveAdapters({ verify: async () => null, fresh: async () => null }).readJobStatus).toBeUndefined();
    const jobStatus = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { state: 'complete', snapshotDigest: 'd1' } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'JOB_NOT_FOUND', message: 'gone' } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'JOBS_DISABLED', message: 'Background analysis jobs are not enabled on this site.' } });
    const adapters = createLiveAdapters({ verify: async () => null, fresh: async () => null, jobStatus });
    expect(await adapters.readJobStatus!('t', 'j')).toEqual({ state: 'complete', snapshotDigest: 'd1', resultDigest: null });
    expect(await adapters.readJobStatus!('t', 'j')).toBeNull();
    await expect(adapters.readJobStatus!('t', 'j')).rejects.toThrow(/not enabled/);
  });
});
