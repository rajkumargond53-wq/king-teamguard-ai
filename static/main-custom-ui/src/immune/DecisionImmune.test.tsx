import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DecisionImmune } from './DecisionImmune';
import { ImmuneEvidenceProvider, useImmuneEvidence } from './EvidenceSignals';
import { fixture } from './test-fixture';
import { verifyMathReceipt } from '../../../../src/quant/phase3b';
import { DEFAULT_VERDICT_POLICY } from '../../../../src/quant/verdict';
import { buildExecutiveDecision } from '../lib/executiveDecision';
import type { DecisionLabController } from '../components/useDecisionLab';
import type { RecoveryController } from '../components/useRecovery';

const policy = { ...DEFAULT_VERDICT_POLICY, goProbability: 0.8 };
afterEach(() => { cleanup(); vi.useRealTimers(); });
async function setup() {
  const data = await fixture();
  const lab = { selectionKey: 'tenant-user-project-synthetic', seed: '314159', deadline: '2026-12-22', assumptionInputs: [], invalidAssumptionKeys: [], live: true, projectKeys: ['SYN'], loading: false, visibleAnalysis: data, scenario: { id: 'synthetic' }, invalidateAnalysis: vi.fn(), invalidateDecisionResult: vi.fn(),
    run: vi.fn(async () => data), runReceiptVerification: vi.fn(async (_source: string, json: string) => ({ ...data, phase3b: { ...data.phase3b, verification: await verifyMathReceipt(JSON.parse(json), data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']) } })), analyze: vi.fn(async (_projects, _seed, _deadline, _assumptions, phase) => ({ ok: true, data: phase?.receipt ? { ...data, phase3b: { ...data.phase3b, verification: await verifyMathReceipt(phase.receipt, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']) } } : data })) };
  const recovery = { inputs: {}, find: vi.fn(async () => data) };
  const props = { lab: lab as unknown as DecisionLabController, recovery: recovery as unknown as RecoveryController, policy, decision: buildExecutiveDecision(data, { status: 'verified' }, policy, null), onNavigate: vi.fn() };
  return { lab, props, data };
}
it('assesses on open without new reads, deduplicates refresh, and uses the real verifier', async () => {
  const { lab, props } = await setup();
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  expect(lab.run).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Refresh and assess decision' });
  fireEvent.click(button); fireEvent.click(button);
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
  expect(lab.run).toHaveBeenCalledOnce(); expect(lab.runReceiptVerification).toHaveBeenCalledOnce(); expect(lab.analyze).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /execute|approve/i })).not.toBeInTheDocument();
});
it('ignores a delayed result after project or actor context changes', async () => {
  const { lab, props, data } = await setup(); let finish!: (value: typeof data) => void;
  lab.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const tree = render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  tree.rerender(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, selectionKey: 'other-tenant-other-user' }} /></ImmuneEvidenceProvider>);
  await act(async () => { finish(data); }); expect(lab.analyze).not.toHaveBeenCalled();
  expect(screen.queryByText('healthy', { selector: '[data-testid=immune-state]' })).not.toBeInTheDocument();
});
it('times out bounded waiting and stops issuing subsequent calls', async () => {
  const { lab, props, data } = await setup(); vi.useFakeTimers(); let finish!: (value: typeof data) => void;
  lab.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByTestId('immune-state')).toHaveTextContent('error or timeout');
  await act(async () => { finish(data); }); expect(lab.analyze).not.toHaveBeenCalled(); expect(lab.invalidateAnalysis).toHaveBeenCalledOnce();
});
it('cancels locally and rejects a late reply without retrying', async () => {
  const { lab, props, data } = await setup(); let finish!: (value: typeof data) => void;
  lab.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel local assessment' }));
  await act(async () => { finish(data); }); expect(lab.analyze).not.toHaveBeenCalled();
  expect(screen.getByText(/Already issued read-only requests may finish/)).toBeVisible();
});
it('withdraws on invalid verification evidence and cannot promote advice through a checked signal', async () => {
  const { props, lab } = await setup();
  function Signal() { const value = useImmuneEvidence(); return <button onClick={() => value.publish(value.scope, 'passport', { status: 'invalid', reason: 'Signature or integrity check rejected.' })}>Reject signature fixture</button>; }
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /><Signal /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
  fireEvent.click(screen.getByRole('button', { name: 'Reject signature fixture' }));
  expect(screen.getByTestId('immune-state')).toHaveTextContent('evidence invalidated'); expect(lab.invalidateDecisionResult).toHaveBeenCalled();
});
it('invalidates after focus recovery without starting unattended computation', async () => {
  const { props, lab } = await setup(); render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' })); await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
  fireEvent(window, new Event('focus'));
  expect(screen.getByTestId('immune-state')).toHaveTextContent('revalidation required'); expect(lab.run).toHaveBeenCalledOnce();
});

it('withdraws when a decision revision clears recovery even if its mathematical hash is unchanged', async () => {
  const { lab, props, data } = await setup();
  const tree = render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
  tree.rerender(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, visibleAnalysis: { ...data, recovery: undefined, phase4a: undefined } }} /></ImmuneEvidenceProvider>);
  expect(screen.queryByText('healthy', { selector: '[data-testid=immune-state]' })).not.toBeInTheDocument();
  expect(lab.run).toHaveBeenCalledOnce();
});

it('distinguishes insufficient history from invalid cryptographic evidence', async () => {
  const { props } = await setup();
  function Signal() { const context = useImmuneEvidence(); return <button onClick={() => context.publish(context.scope, 'incidents', { status: 'unknown', reason: 'Not enough incident history.' })}>Insufficient history fixture</button>; }
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /><Signal /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Insufficient history fixture' }));
  expect(screen.getByTestId('immune-state')).toHaveTextContent('insufficient evidence');
  expect(screen.queryByText('evidence invalidated', { selector: '[data-testid=immune-state]' })).not.toBeInTheDocument();
});

it('exposes an existing authorization or API failure without retrying or showing advice', async () => {
  const { props, lab } = await setup();
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, error: 'The authorized Jira read was refused.' }} /></ImmuneEvidenceProvider>);
  expect(screen.getByTestId('immune-state')).toHaveTextContent('error or timeout');
  expect(screen.getByRole('status')).toHaveTextContent('The authorized Jira read was refused.');
  expect(lab.run).not.toHaveBeenCalled();
});

it('uses current-receipt verification and withdraws the existing analysis when it fails', async () => {
  const { props, lab, data } = await setup();
  const tampered = structuredClone(data.phase3b.result); tampered.mathematicalResultHash = '0'.repeat(64);
  lab.runReceiptVerification.mockImplementationOnce(async () => ({ ...data, phase3b: { ...data.phase3b, verification: await verifyMathReceipt(tampered, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']) } }));
  render(<ImmuneEvidenceProvider><DecisionImmune {...props} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('evidence invalidated'));
  expect(lab.runReceiptVerification).toHaveBeenCalledWith('current', JSON.stringify(data.phase3b.result));
  expect(lab.invalidateAnalysis).toHaveBeenCalledOnce(); expect(lab.analyze).not.toHaveBeenCalled();
});

it('flags live historical miscalibration as risk detected without flagging synthetic history', async () => {
  const { props } = await setup();
  const liveHistory = {
    evidenceSource: 'jira-history',
    capturedAt: '2026-12-20T14:00:00.000Z',
    deadline: null,
    elapsedMs: 10,
    retrieval: { state: 'complete', issueCount: 40, pageCount: 1, warning: null },
    forecast: { algorithmVersion: 'king-history.1.0.0', asOf: '2026-12-20T14:00:00.000Z', seed: 1, runCount: 1000, openIssues: 2, capacityDays: null, coverage: { issues: 40, completed: 30, started: 5, notStarted: 5, reopened: 0, excluded: { 'incomplete-history': 0, 'inconsistent-transitions': 0, 'unknown-status': 0, 'no-start': 0 }, firstCompletion: '2026-08-01', newestCompletion: '2026-12-10', newestCompletionAgeDays: 10, completionDates: 20, weeks: 12, created: 10, finishedInWindow: 10 }, methods: { cycleTime: { state: 'withheld', reason: 'x', completionDays: null, deadlineProbability: null, sample: { completed: 0, unfinished: 0 }, assumptions: [] }, throughput: { state: 'withheld', reason: 'x', completionDays: null, deadlineProbability: null, sample: { completed: 0, unfinished: 0 }, assumptions: [] }, hybrid: { state: 'withheld', reason: 'x', completionDays: null, deadlineProbability: null, sample: { completed: 0, unfinished: 0 }, assumptions: [] } }, notes: [], digest: 'a'.repeat(64) },
    accuracy: { algorithmVersion: 'king-backtest.1.0.0', state: 'computed', reason: null, releases: { found: 25, usable: 25, skipped: [] }, cases: [], scores: {}, comparison: null, calibration: { state: 'reported', reason: '' }, limitations: [], digest: 'b'.repeat(64) },
    calibration: { algorithmVersion: 'king-calibration.1.0.0', source: 'jira', isSynthetic: false, state: 'reported', reportedMethods: ['hybrid'], withheldMethods: [], miscalibratedMethods: ['hybrid'], anyMiscalibrated: true, reports: {} },
  } as any;

  const tree = render(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, scenario: null }} history={liveHistory} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and assess decision' }));
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('risk detected'));
  expect(screen.getByRole('status')).toHaveTextContent(/miscalibration/i);

  tree.rerender(<ImmuneEvidenceProvider><DecisionImmune {...props} lab={{ ...props.lab, scenario: { id: 'synthetic' } as any }} history={{ ...liveHistory, evidenceSource: 'synthetic-scenario' }} /></ImmuneEvidenceProvider>);
  await waitFor(() => expect(screen.getByTestId('immune-state')).toHaveTextContent('healthy'));
});
