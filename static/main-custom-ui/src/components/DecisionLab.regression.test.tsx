import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionLab } from './DecisionLab';

const { analyze } = vi.hoisted(() => ({ analyze: vi.fn() }));
vi.mock('../lib/api', () => ({ jiraApi: { analyze } }));

function response(issueKey: string, complete = false) {
  const durationDays = complete ? { optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 } : null;
  return { ok: true as const, data: {
    schemaVersion: '1.0.0', algorithmVersion: 'king-quant-3b.1.0.0', state: complete ? 'complete' : 'insufficient-evidence', capturedAt: '2026-12-12T09:00:00.000Z',
    retrieval: { state: 'complete', issueCount: 1, pageCount: 1, warning: null }, inputHash: 'a'.repeat(64),
    graph: { nodeCount: 1, edgeCount: 0, unrelatedLinkCount: 0, externalDependencyCount: 0, missingNodes: [], cycleComponents: [], topologicalOrder: [issueKey], blastRadiusByIssue: { [issueKey]: { upstream: 0, downstream: 0 } } },
    cpm: complete ? { state: 'computed', inputHash: 'a'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', projectDurationDays: 2, deadlineMet: null, criticalPath: [issueKey], nodeTimings: [{ issueKey, earliestStartDays: 0, earliestFinishDays: 2, latestStartDays: 0, latestFinishDays: 2, slackDays: 0, critical: true }] } : null,
    monteCarlo: complete ? { state: 'computed', inputHash: 'a'.repeat(64), resultHash: 'b'.repeat(64), algorithmVersion: 'king-quant-3b.1.0.0', seed: 314159, runCount: 1000, completionDays: { p50Days: 2.5, p80Days: 3, p95Days: 4 }, deadlineSuccessProbability: 0.8, validationIssues: [] } : null,
    validationIssues: complete ? [] : [{ code: 'MISSING_DURATION', issueKeys: [issueKey], message: `Missing duration for ${issueKey}` }],
    evidence: { issues: [{ id: issueKey.slice(-1), key: issueKey, projectKey: issueKey.split('-')[0], summary: 'authorized Jira task', estimateSeconds: complete ? 57600 : null, durationSource: complete ? 'human-estimate' : 'missing', durationDays, durationAssumptionId: null }], dependencies: [], durationAssumptions: [], deadline: null, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar', percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' }, engineLatencyMs: 2,
  } };
}

describe('Decision Lab Phase 3B state regressions', () => {
  beforeEach(() => { analyze.mockReset(); });
  afterEach(() => cleanup());

  it('clears assumptions and prior analysis when the authorized project selection changes', async () => {
    analyze.mockImplementation(async (projectKeys: string[] = ['CLSD']) => response(`${projectKeys[0]}-7`));
    const view = render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await screen.findByText(/Provide explicit duration assumptions for 1 missing estimate/);
    fireEvent.click(screen.getByRole('button', { name: 'Override CLSD-7 duration' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'CLSD-7 likely duration in business days' }), { target: { value: '9' } });
    view.rerender(<DecisionLab projectKeys={['KTG']} live />);
    await waitFor(() => expect(screen.queryByText('Missing duration for CLSD-7')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    expect(await screen.findByRole('button', { name: 'Override KTG-7 duration' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Override KTG-7 duration' }));
    expect(screen.getByRole('spinbutton', { name: 'KTG-7 likely duration in business days' })).toHaveValue(null);
    expect(analyze).toHaveBeenLastCalledWith(['KTG'], 314159, null, []);
  });

  it('ignores out-of-order resolver responses after a project switch', async () => {
    const pending: Array<(value: ReturnType<typeof response>) => void> = [];
    analyze.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const view = render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(pending).toHaveLength(1));
    view.rerender(<DecisionLab projectKeys={['KTG']} live />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run quantitative analysis' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => { pending[1](response('KTG-1', true)); });
    expect((await screen.findAllByText('KTG-1')).length).toBeGreaterThan(0);
    await act(async () => { pending[0](response('CLSD-1', true)); });
    await waitFor(() => expect(screen.queryByText('CLSD-1')).not.toBeInTheDocument());
    expect(screen.getAllByText('KTG-1').length).toBeGreaterThan(0);
  }, 30_000);

  it('overrides a Jira point estimate without changing the original and resets to Jira evidence', async () => {
    analyze.mockResolvedValue(response('TGEXEC-1', true));
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    expect(await screen.findByText(/Jira original: 2.00 business days/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Override TGEXEC-1 duration' }));
    expect(screen.queryByLabelText('Analysis measurements')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'TGEXEC-1 optimistic duration in business days' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'TGEXEC-1 pessimistic duration in business days' }), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(analyze).toHaveBeenLastCalledWith(['TGEXEC'], 314159, null, [{ issueKey: 'TGEXEC-1', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }]));
    fireEvent.click(screen.getByRole('button', { name: 'Reset TGEXEC-1 to Jira estimate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(analyze).toHaveBeenLastCalledWith(['TGEXEC'], 314159, null, []));
  });

  it('rejects incomplete, non-finite, negative, out-of-range and disordered overrides before calling Jira', async () => {
    analyze.mockResolvedValue(response('TGEXEC-1', true));
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    const run = screen.getByRole('button', { name: 'Run quantitative analysis' });
    fireEvent.click(run);
    await screen.findByRole('button', { name: 'Override TGEXEC-1 duration' });
    fireEvent.click(screen.getByRole('button', { name: 'Override TGEXEC-1 duration' }));
    const optimistic = screen.getByRole('spinbutton', { name: 'TGEXEC-1 optimistic duration in business days' });
    for (const value of ['', '-1', '3651', '3']) {
      fireEvent.change(optimistic, { target: { value } });
      fireEvent.click(run);
      expect(screen.getByRole('alert')).toHaveTextContent('Complete valid O/M/P values');
      expect(analyze).toHaveBeenCalledTimes(1);
    }
    fireEvent.change(optimistic, { target: { value: '1e9999' } });
    fireEvent.click(run);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('invalidates a late response and generated receipt after a scenario input changes', async () => {
    let finish: ((value: ReturnType<typeof response>) => void) | undefined;
    analyze.mockImplementation((_projects, _seed, _deadline, _assumptions, phase3b) => phase3b?.mode === 'receipt'
      ? Promise.resolve({ ok: true, data: { ...response('TGEXEC-1', true).data, phase3b: { mode: 'receipt', state: 'complete', result: { schemaVersion: '1.0.0' }, elapsedMs: 1 } } })
      : new Promise((resolve) => { finish = resolve; }));
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await act(async () => finish?.(response('TGEXEC-1', true)));
    fireEvent.click(screen.getByText(/Adversarial analysis and mathematical verification/));
    fireEvent.click(screen.getByRole('button', { name: 'Create math receipt' }));
    await screen.findByText(/Receipt generated from this analysis/);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Simulation seed' }), { target: { value: '9' } });
    expect(screen.queryByText(/Receipt generated from this analysis/)).not.toBeInTheDocument();
    await act(async () => finish?.(response('TGEXEC-1', true)));
    expect(screen.queryByLabelText('Analysis measurements')).not.toBeInTheDocument();
  });

  it('keeps a 50-node graph readable in its own scroll area', async () => {
    const keys = Array.from({ length: 51 }, (_, index) => `TGEXEC-${index + 1}`);
    const base = response('TGEXEC-1', true).data;
    analyze.mockResolvedValue({ ok: true, data: { ...base,
      graph: { ...base.graph, nodeCount: 51, edgeCount: 50, topologicalOrder: keys, blastRadiusByIssue: Object.fromEntries(keys.map((key) => [key, { upstream: 0, downstream: 0 }])) },
      evidence: { ...base.evidence, issues: keys.map((key, index) => ({ ...base.evidence.issues[0], key, id: String(index + 1) })), dependencies: keys.slice(1).map((key, index) => ({ predecessor: keys[index], successor: key })) },
    } });
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    const graph = await screen.findByRole('group', { name: /Dependency graph: 51 computed issues, showing 50 nodes/ });
    expect(graph.querySelectorAll('.quant-node')).toHaveLength(50);
    expect(graph.querySelectorAll('.quant-edge')).toHaveLength(49);
    expect(Number.parseFloat(graph.getAttribute('style')?.match(/width:\s*([\d.]+)px/)?.[1] ?? '0')).toBeGreaterThan(900);
    expect(graph.parentElement).toHaveClass('quant-graph-scroll');
  });

  it('explains slack-threshold sensitivity exclusion without assigning an impact', async () => {
    const base = response('TGEXEC-1', true).data;
    analyze.mockImplementation(async (_projects, _seed, _deadline, _assumptions, phase3b) => ({ ok: true, data: phase3b?.mode === 'sensitivity' ? { ...base, phase3b: {
      mode: 'sensitivity', state: 'partial', completion: 'slack-threshold', elapsedMs: 3, eligibleCount: 1, evaluated: ['TGEXEC-1'], skipped: ['TGEXEC-3'], skippedDetails: [{ issueKey: 'TGEXEC-3', reason: 'slack-threshold' }],
      result: { baseline: { p50Days: 2.5, deadlineProbability: null }, items: [{ issueKey: 'TGEXEC-1', jiraIssueId: '1', critical: true, slackDays: 0, intervention: { p50Days: 1.5, deadlineProbability: null }, impact: { p50Days: -1, deadlineProbabilityPoints: null }, explanation: 'Test counterfactual' }] },
    } } : base }));
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await screen.findByRole('button', { name: 'Sensitivity & impact leverage' });
    fireEvent.click(screen.getByText(/Adversarial analysis and mathematical verification/));
    fireEvent.click(screen.getByRole('button', { name: 'Sensitivity & impact leverage' }));
    const explanation = await screen.findByRole('status', { name: '' });
    expect(explanation).toHaveTextContent('Eligible for reduction (positive optimistic duration and slack ≤ 2 days): 1; evaluated: 1');
    expect(explanation).toHaveTextContent('TGEXEC-3: excluded by slack threshold');
    expect(explanation).toHaveTextContent('Partial results do not assign zero impact');
  });

  it('keeps percentile bars on a common origin with a bounded responsive SVG viewport', async () => {
    analyze.mockResolvedValue(response('CLSD-1', true));
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    const chart = await screen.findByRole('img', { name: /P50 2.50/ });
    expect(chart).toHaveAttribute('viewBox', '0 0 660 170');
    expect([...chart.querySelectorAll('.percentile-bar')].map((bar) => bar.getAttribute('x'))).toEqual(['102','102','102']);
    expect(chart).toHaveClass('percentile-chart');
  });

  it('renders professional chaos and feasibility results while keeping diagnostic JSON collapsed', async () => {
    analyze.mockImplementation(async (_projects, _seed, _deadline, _assumptions, phase3b) => {
      const base = response('CLSD-7', true).data;
      if (phase3b?.mode === 'chaos') return { ok: true, data: { ...base, phase3b: { mode: 'chaos', state: 'complete', completion: 'complete', elapsedMs: 21, evaluated: ['key-engineer-absence'], skipped: [], result: { scenarios: [{ id: 'key-engineer-absence', state: 'computed', assumption: { issueKeys: ['CLSD-7'], delayDays: 1, rationale: 'Named reviewer absent', source: 'explicit-user-assumption' }, affectedIssues: [{ issueKey: 'CLSD-7', jiraIssueId: '7', dependencies: [] }], baseline: { p50Days: 2.5, p80Days: 3, p95Days: 4, deadlineProbability: 0.8 }, shocked: { p50Days: 3.5, p80Days: 4, p95Days: 5, deadlineProbability: 0.2 }, deltas: { p50Days: 1, p80Days: 1, p95Days: 1, deadlineProbabilityPoints: -60 }, recoveryProposals: [] }] } } } };
      return { ok: true, data: { ...base, phase3b: { mode: 'feasibility', state: 'complete', completion: 'complete', elapsedMs: 1, result: { state: 'proven-infeasible-under-explicit-lower-bounds', availableDeadlineDays: 3, minimumPathDays: 4, requiredRelaxationDays: 1, criticalLowerBoundPath: ['CLSD-7'], arithmetic: '4 = 4; capacity 3; relaxation 1.', assumptions: ['CLSD-7 minimum 4 business days (explicit user-declared guaranteed lower bound)'], limitation: 'Bounded hard lower-bound certificate only.' } } } };
    });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sensitivity & impact leverage' })).toBeEnabled());
    fireEvent.click(screen.getByText(/Adversarial analysis and mathematical verification/));
    fireEvent.change(screen.getByRole('textbox', { name: 'Affected issue keys' }), { target: { value: 'CLSD-7' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Assumption rationale' }), { target: { value: 'Named reviewer absent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Red-team this scenario' }));
    expect(await screen.findByRole('heading', { name: 'Key engineer absence' })).toBeInTheDocument();
    expect(screen.getByText(/P50 2\.50d/)).toBeInTheDocument();
    expect(screen.getByText(/P50 3\.50d/)).toBeInTheDocument();
    expect(screen.getByText(/CLSD-7 \(ID 7\)/)).toBeInTheDocument();
    expect(screen.getAllByText(/Named reviewer absent/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Available capacity, business days' }), { target: { value: '3' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Guaranteed minimum durations JSON' }), { target: { value: '{"CLSD-7":4}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check bounded feasibility' }));
    expect(await screen.findByText('Model-bounded feasibility result')).toBeInTheDocument();
    expect(screen.getByText('4.00 business days')).toBeInTheDocument();
    expect(screen.getByText('3.00 business days')).toBeInTheDocument();
    expect(screen.getByText('1.00 business days')).toBeInTheDocument();
    const diagnostics = screen.getByText('Technical JSON evidence');
    expect(diagnostics.closest('details')).not.toHaveAttribute('open');
  });

  it('clears receipt verification when the selected project changes', async () => {
    analyze.mockImplementation(async (projects: string[] = ['CLSD'], _seed, _deadline, _assumptions, phase3b) => {
      const base = response(`${projects[0]}-7`, true).data;
      return { ok: true, data: { ...base, ...(phase3b?.mode === 'receipt' ? { phase3b: { mode: 'receipt', state: 'complete', completion: 'verified', elapsedMs: 1, result: null, verification: { status: 'verified', reason: 'Verified by resolver test fixture.' } } } : {}) } };
    });
    const view = render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create math receipt' })).toBeEnabled());
    fireEvent.click(screen.getByText('Verify external receipt', { selector: 'summary' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'External receipt JSON' }), { target: { value: '{}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify external receipt' }));
    expect(await screen.findByText('Receipt verified')).toBeInTheDocument();
    view.rerender(<DecisionLab projectKeys={['KTG']} live />);
    await waitFor(() => expect(screen.queryByText('Receipt verified')).not.toBeInTheDocument());
  });

  it('shows verification loading until a supported resolver decision arrives', async () => {
    let resolveVerification: ((value: ReturnType<typeof response>) => void) | undefined;
    analyze.mockImplementation(async (projects: string[] = ['CLSD'], _seed, _deadline, _assumptions, phase3b) => {
      if (phase3b?.mode === 'receipt' && Object.hasOwn(phase3b, 'receipt')) return new Promise((resolve) => { resolveVerification = resolve; });
      return response(`${projects[0]}-7`, true);
    });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create math receipt' })).toBeEnabled());
    fireEvent.click(screen.getByText('Verify external receipt', { selector: 'summary' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'External receipt JSON' }), { target: { value: '{}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify external receipt' }));
    expect(screen.getByText('Verification in progress')).toBeInTheDocument();
    await act(async () => { const verified = response('CLSD-7', true); Object.assign(verified.data, { phase3b: { mode: 'receipt', state: 'complete', completion: 'verified', elapsedMs: 1, result: null, verification: { status: 'verified', reason: 'Validated by resolver test fixture.' } } }); resolveVerification?.(verified); });
    expect(await screen.findByText('Receipt verified')).toBeInTheDocument();
  });

  it('does not verify replacement JSON with the pending response for the previous import', async () => {
    let resolveVerification: ((value: unknown) => void) | undefined;
    analyze.mockImplementationOnce(() => new Promise((resolve) => { resolveVerification = resolve; }));
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    fireEvent.click(screen.getByText('Verify external receipt', { selector: 'summary' }));
    const input = screen.getByRole('textbox', { name: 'External receipt JSON' });
    fireEvent.change(input, { target: { value: '{}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify external receipt' }));
    expect(screen.getByText('Verification in progress')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '{"replacement":true}' } });
    await act(async () => {
      resolveVerification?.({ ok: true, data: { phase3b: { verification: { status: 'verified', reason: 'Older import.' } } } });
    });
    expect(screen.queryByText('Receipt verified')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify external receipt' })).toBeEnabled();
  });

  it('sends an empty or cleared deadline as null, and removes the current receipt when a rerun fails', async () => {
    analyze.mockResolvedValueOnce(response('TGEXEC-1', true));
    analyze.mockResolvedValueOnce({ ok: true, data: { ...response('TGEXEC-1', true).data,
      phase3b: { mode: 'receipt', state: 'complete', result: { normalizedInput: { deadline: null } }, elapsedMs: 1 } } });
    analyze.mockResolvedValueOnce({ ok: false, error: { code: 'JIRA_UNAVAILABLE', message: 'Jira unavailable.' } });
    render(<DecisionLab projectKeys={['TGEXEC']} live />);
    const deadline = screen.getByLabelText('Analysis deadline UTC');
    const run = screen.getByRole('button', { name: 'Run quantitative analysis' });
    expect(deadline).toHaveValue('');
    expect(screen.getByText('No deadline set.')).toBeVisible();
    fireEvent.click(run);
    await screen.findByRole('button', { name: 'Create math receipt' });
    expect(analyze).toHaveBeenLastCalledWith(['TGEXEC'], 314159, null, []);
    fireEvent.click(screen.getByText(/Adversarial analysis and mathematical verification/));
    fireEvent.click(screen.getByRole('button', { name: 'Create math receipt' }));
    await screen.findByRole('textbox', { name: 'Current receipt JSON' });
    expect(analyze).toHaveBeenLastCalledWith(['TGEXEC'], 314159, null, [], { mode: 'receipt' }, undefined);
    fireEvent.click(run);
    expect(await screen.findByRole('alert')).toHaveTextContent('Jira unavailable.');
    expect(screen.queryByRole('textbox', { name: 'Current receipt JSON' })).not.toBeInTheDocument();
    fireEvent.change(deadline, { target: { value: '2026-12-22' } });
    expect(screen.queryByText('No deadline set.')).not.toBeInTheDocument();
    fireEvent.change(deadline, { target: { value: '' } });
    expect(screen.getByText('No deadline set.')).toBeVisible();
  });

  it('invalidates a displayed Phase 4A result when decision inputs change or fail validation', async () => {
    analyze.mockImplementation(async (projects: string[] = ['CLSD'], _seed, _deadline, _assumptions, _phase3b, phase4a) => {
      const base = response(`${projects[0]}-7`, true).data;
      if (phase4a?.mode !== 'optimize') return { ok: true, data: base };
      return { ok: true, data: { ...base, phase4a: { state: 'complete', result: {
        state: 'complete', evaluated: 1, skipped: [], runCount: 1000, ranking: { explanation: 'Bounded ranking.' }, highestWeightedProposalId: 'baseline', policyRecommendation: null,
        pareto: [{ id: 'baseline', intervention: null, affectedIssues: [], baselineOutcome: { meanDays: 2, p50Days: 2, p80Days: 2, p95Days: 2, deadlineProbability: .8 }, outcome: { meanDays: 2, p50Days: 2, p80Days: 2, p95Days: 2, deadlineProbability: .8 }, originalDeadlineProbability: .8, adjustedDeadlineProbability: .8, scopeRetention: 1, overtimeDays: 0, costImpact: null, violations: [], policy: { outcome: 'DENY', reasons: ['Policy denied proposal.'] }, rankScore: .8 }],
        information: { state: 'no-admissible-alternative', reason: 'No allowed plan.' }, evidence: { digest: 'a'.repeat(64), hashKind: 'unsigned SHA-256 integrity digest; not a digital signature', assumptions: [], costEvidence: null }
      }, elapsedMs: 1 } } } as any;
    });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await screen.findByRole('button', { name: 'Create math receipt' });
    fireEvent.click(screen.getByText(/Decision optimizer and information value/));
    fireEvent.click(screen.getByRole('button', { name: 'Evaluate bounded proposals' }));
    expect(await screen.findByText('Bounded alternatives')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Decision utility assumptions' }), { target: { value: '{broken' } });
    expect(screen.queryByText('Bounded alternatives')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Evaluate bounded proposals' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Expected property name or '}' in JSON");
    expect(screen.queryByText('Bounded alternatives')).not.toBeInTheDocument();
  });

  it('shows a conditional policy-only proposal and its dual approval requirement', async () => {
    analyze.mockImplementation(async (_projects, _seed, _deadline, _assumptions, _phase3b, phase4a) => {
      const base = response('CLSD-7', true).data;
      if (phase4a?.mode !== 'optimize') return { ok: true, data: base };
      const outcome = { meanDays: 2, p50Days: 2, p80Days: 2, p95Days: 2, deadlineProbability: null };
      const baseline = {
        id: 'baseline', intervention: null, affectedIssues: [], baselineOutcome: outcome, outcome,
        originalDeadlineProbability: null, adjustedDeadlineProbability: null, scopeRetention: 1, overtimeDays: 0,
        costImpact: null, violations: [], policy: { outcome: 'INSUFFICIENT_EVIDENCE', reasons: ['Cost evidence required.'] }, rankScore: 1,
      };
      const proposal = { ...baseline, id: 'proposal-02', intervention: { kind: 'reduce-duration', rationale: 'Evidence for the approved scope' },
        costImpact: 0, policy: { outcome: 'REQUIRE_DUAL_APPROVAL', reasons: ['Dual approval is required.'] } };
      return { ok: true, data: { ...base, phase4a: { state: 'partial', elapsedMs: 1, result: {
        state: 'partial', evaluated: 2, skipped: ['proposal-03'], runCount: 1000, ranking: { explanation: 'Bounded ranking.' },
        costComparison: 'mixed', pareto: [baseline], highestWeightedProposalId: 'baseline',
        policyFrontier: { state: 'partial', costComparison: 'assessed', plans: [proposal] },
        policyRecommendation: { id: proposal.id, outcome: 'REQUIRE_DUAL_APPROVAL', requiresHumanApproval: true },
        information: { state: 'unavailable', reason: 'Information value was withheld because bounded candidate evaluation was partial.' },
        evidence: { digest: 'a'.repeat(64), hashKind: 'unsigned SHA-256 integrity digest', assumptions: [], costEvidence: { currency: 'USD' } },
      } } } } as any;
    });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await screen.findByRole('button', { name: 'Create math receipt' });
    const details = screen.getByText(/Decision optimizer and information value/).closest('details')!;
    act(() => {
      details.open = true;
      fireEvent(details, new Event('toggle'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Evaluate bounded proposals' }));
    expect(await screen.findByRole('heading', { name: 'Policy-admissible alternative' })).toBeVisible();
    expect(screen.getByText(/proposal-02 · REQUIRE DUAL APPROVAL · dual approval required/)).toBeVisible();
    expect(screen.getByText(/Cost evidence required/, { selector: 'p' })).toBeVisible();
    expect(screen.getByText(/cost USD 0/)).toBeVisible();
    expect(screen.getByText(/cost unavailable/)).toBeVisible();
    expect(screen.getByText(/candidate search is incomplete/)).toBeVisible();
    expect(screen.getByText(/^Policy-admissible EVPI: Information value was withheld/)).toBeVisible();
  });
});
