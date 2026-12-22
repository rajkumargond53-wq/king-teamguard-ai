import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import { runIntelligence } from '../../../../src/quant/intelligence';
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { DecisionWarRoom } from './DecisionWarRoom';

const fixture = (): IntelligenceInput => ({
  graph: { capturedAt: '2026-12-01T09:00:00.000Z', deadline: '2026-12-08T09:00:00.000Z', issueKeys: ['TGEXEC-1'], doneKeys: [], dependencies: [], durationsByIssue: { 'TGEXEC-1': { kind: 'triangular', optimisticDays: 2, mostLikelyDays: 3, pessimisticDays: 7, source: 'human-estimate', assumptionId: 'explicit-fixture' } } },
  seed: 314159, scope: { 'TGEXEC-1': 'mandatory' }, candidates: [{ kind: 'reduce-duration', issueKey: 'TGEXEC-1', days: 1, rationale: 'Synthetic fixture capacity assumption.' }], maxSetSize: 1, objective: 'max-chance', constraints: {
    policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0.1, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false },
    resources: { reductionDaysBudget: 1, maxChanges: 1, maxDeadlineMoveDays: 0 }, evidence: { requireMeasuredEstimates: false }, confirmedOverlaps: [],
  }, evidenceSources: { 'TGEXEC-1': 'human-estimate' }, criticalKeys: ['TGEXEC-1'], retrievalState: 'complete', live: false, utility: null,
});
afterEach(cleanup);

describe('read-only decision challenge', () => {
  it('runs real seeded analysis on demand and presents comparable model evidence with human approval', async () => {
    const input = fixture(); const intelligence = await runIntelligence(input);
    const original = JSON.stringify(input);
    render(<DecisionWarRoom input={input} intelligence={intelligence} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run decision challenge' }));
    expect(await screen.findByRole('group', { name: 'Nominal and robust decision comparison' })).toBeInTheDocument();
    expect(screen.getByText('Worst tested chance, original date')).toBeInTheDocument();
    expect(screen.getByText("Worst tested chance, plan's own date")).toBeInTheDocument();
    expect(screen.getByTestId('chance-dates')).toHaveTextContent(/judged on the plan's own date/);
    expect(screen.getByText('Maximum regret')).toBeInTheDocument();
    // Predictive twin rows. The fixture is not live (live: false), so nothing may be called Jira evidence (corrected
    // in the connected-intelligence round: this assertion previously expected "Jira evidence" for this fixture).
    const twin = screen.getByRole('group', { name: 'Predictive twin comparison' });
    for (const role of ['Original baseline', 'Best nominally eligible', 'Best robust eligible', 'Your hypothetical']) expect(twin.textContent).toContain(role);
    expect(twin.textContent).toContain('Synthetic scenario'); expect(twin.textContent).not.toContain('Jira evidence');
    expect(screen.getByTestId('twin-comparison').textContent).toMatch(/days old.*Nothing in this table comes from Jira/);
    // The introduction follows the same source: a synthetic scenario is never described as Jira evidence or an authorized snapshot.
    const intro = screen.getByTestId('decision-war-room').textContent!.split('Run decision challenge')[0];
    expect(intro).toMatch(/This is a synthetic scenario, not Jira data/); expect(intro).toMatch(/Nothing is read from Jira/);
    expect(intro).not.toMatch(/Jira evidence|authorized snapshot/);
    fireEvent.click(screen.getByText('Structured decision challenge and evidence'));
    expect(screen.getByText('Policy Guardian')).toBeInTheDocument();
    expect(screen.getByText(/Advice cannot approve or execute/)).toBeInTheDocument();
    expect(screen.getByText(/Calculations run locally/)).toBeInTheDocument();
    expect(JSON.stringify(input)).toBe(original);
  });

  it('clears the challenge when evidence changes and prevents pending old evidence from appearing', async () => {
    const first = fixture(); const intelligence = await runIntelligence(first);
    const view = render(<DecisionWarRoom input={first} intelligence={intelligence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run decision challenge' }));
    const second = fixture(); second.seed = 1;
    view.rerender(<DecisionWarRoom input={second} intelligence={{ ...intelligence, inputDigest: 'new-snapshot' }} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run decision challenge' })).toBeEnabled());
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('labels a live analysis as Jira evidence and says an abstention once per row', async () => {
    let input: IntelligenceInput | null = null;
    for (const required of [0.5, 0.6, 0.7, 0.8, 0.9, 0.95]) {
      const candidate = { ...fixture(), live: true }; candidate.constraints.policy.minDeadlineProbability = required;
      const r = await analyzeDecisionAssurance(candidate, { budgetMs: 2000 });
      if (r.state === 'complete' && r.decision === 'ABSTAIN') { input = candidate; break; }
    }
    expect(input).not.toBeNull();
    const intelligence = await runIntelligence(input!);
    render(<DecisionWarRoom input={input!} intelligence={intelligence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run decision challenge' }));
    const twin = await screen.findByRole('group', { name: 'Predictive twin comparison' });
    expect(screen.getByTestId('twin-comparison').textContent).toMatch(/Only the original baseline is Jira evidence, read with your permissions/);
    const intro = screen.getByTestId('decision-war-room').textContent!.split('Run decision challenge')[0];
    expect(intro).toMatch(/Jira evidence stays separate from hypothetical changes/); expect(intro).toMatch(/Uses the current authorized snapshot/);
    const robust = [...twin.querySelectorAll('tr')].find((row) => row.textContent?.startsWith('Best robust eligible'))!;
    expect(robust.textContent!.match(/none is made up/g)).toHaveLength(1);
  });

  it('abstains explicitly when no supported eligible plan exists', async () => {
    const input = fixture(); input.constraints.policy.minDeadlineProbability = 1; input.candidates = [];
    const intelligence = await runIntelligence(input);
    render(<DecisionWarRoom input={input} intelligence={intelligence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run decision challenge' }));
    expect(await screen.findByText(/Abstain\. No complete supported robust recommendation/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Hypothetical comparison')).not.toBeInTheDocument();
  });

  it('shows nominal alternatives for human review only when the required chance fails a mandatory stress', async () => {
    let input: IntelligenceInput | null = null;
    for (const required of [0.5, 0.6, 0.7, 0.8, 0.9, 0.95]) {
      const candidate = fixture(); candidate.constraints.policy.minDeadlineProbability = required;
      const r = await analyzeDecisionAssurance(candidate, { budgetMs: 2000 });
      if (r.state === 'complete' && r.decision === 'ABSTAIN' && r.plans.length) { input = candidate; break; }
    }
    expect(input).not.toBeNull();
    const intelligence = await runIntelligence(input!);
    render(<DecisionWarRoom input={input!} intelligence={intelligence} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run decision challenge' }));
    expect(await screen.findByTestId('nominal-alternatives')).toHaveTextContent(/None is a robust recommendation/);
    expect(screen.getByRole('status')).toHaveTextContent(/Decision: abstain/);
    expect(screen.getByText('What a robust recommendation would need')).toBeInTheDocument();
    expect(screen.getAllByText('Nominally eligible only').length).toBeGreaterThan(0);
  });
});
