import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { HistoryAccuracy } from './HistoryAccuracy';

afterEach(cleanup);

describe('HistoryAccuracy issue count wording', () => {
  it('distinguishes start-and-finish counts from no-start completions included by throughput', () => {
    const withheld = { completionDays: null, deadlineProbability: null, reason: '3 finished issues have a usable history. At least 20 are needed.', sample: { completed: 3, unfinished: 0 }, assumptions: [] };
    const history = {
      loading: false,
      error: '',
      load: vi.fn(),
      stop: vi.fn(),
      data: {
        retrieval: { issueCount: 53, state: 'complete', warning: null },
        forecast: {
          algorithmVersion: 'king-history.1.0.0',
          digest: 'a'.repeat(64),
          notes: [],
          coverage: {
            issues: 53,
            completed: 1,
            started: 0,
            notStarted: 50,
            firstCompletion: '2023-03-12',
            newestCompletion: '2023-03-25',
            excluded: { 'incomplete-history': 0, 'inconsistent-transitions': 0, 'unknown-status': 0, 'no-start': 2 },
          },
          methods: { cycleTime: withheld, throughput: withheld, hybrid: withheld },
        },
        accuracy: null,
        scopeChange: null,
      },
    };
    const lab = { live: true, scenario: null, projectKeys: ['MOBL'], visibleAnalysis: null };
    render(<HistoryAccuracy lab={lab as any} history={history as any} />);
    fireEvent.click(screen.getByText('Which history was used'));
    expect(screen.getByText(/With start and finish history: 1 finished, 0 running, 50 not started\./)).toBeInTheDocument();
    expect(screen.getByText(/Left out of cycle-time\/hybrid: .* 2 finished without a recorded start \(throughput still counts those\)\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Historical data eligibility check')).toHaveTextContent('1 of 20 min');
    expect(screen.getByLabelText('Historical data eligibility check')).toHaveTextContent('2023-03-25');
  });

  it('offers the synthetic 24-release demo button in live mode and labels synthetic MAE/Brier clearly', () => {
    const onOpenScenario = vi.fn();
    const emptyHistory = { loading: false, error: '', load: vi.fn(), stop: vi.fn(), data: null };
    const { rerender } = render(<HistoryAccuracy lab={{ live: true, scenario: null, projectKeys: ['TGEXEC'], visibleAnalysis: null } as any} history={emptyHistory as any} onOpenScenario={onOpenScenario} />);
    expect(screen.getByText(/Minimum gates:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try synthetic 24-release demo' }));
    expect(onOpenScenario).toHaveBeenCalledTimes(1);

    const score = (maeDays: number, brier: number) => ({
      cases: 21, maeDays, biasDays: 0,
      brier: [{ horizonDays: 10, score: brier }],
      coverage: [{ level: 0.8, inside: 17, cases: 21 }],
    });
    const withheld = { completionDays: null, deadlineProbability: null, reason: 'demo', sample: { completed: 24, unfinished: 0 }, assumptions: [] };
    const syntheticHistory = {
      loading: false, error: '', load: vi.fn(), stop: vi.fn(),
      data: {
        retrieval: { issueCount: 220, state: 'complete', warning: null },
        forecast: {
          algorithmVersion: 'king-history.1.0.0', digest: 'b'.repeat(64), notes: [],
          coverage: { issues: 220, completed: 192, started: 10, notStarted: 18, firstCompletion: '2026-01-01', newestCompletion: '2026-12-01', excluded: { 'incomplete-history': 0, 'inconsistent-transitions': 0, 'unknown-status': 0, 'no-start': 0 } },
          methods: { cycleTime: withheld, throughput: withheld, hybrid: withheld },
        },
        accuracy: {
          state: 'computed', algorithmVersion: 'king-backtest.1.0.0', digest: 'c'.repeat(64),
          releases: { usable: 24, found: 24, skipped: [] },
          comparison: { cases: 21, maeDays: { estimate: 5.1, cycleTime: 4.2, throughput: 6.0, hybrid: 2.327 }, meanBrier: { estimate: 0.14, cycleTime: 0.09, throughput: 0.12, hybrid: 0.0509 } },
          scores: { estimate: score(5.1, 0.14), cycleTime: score(4.2, 0.09), throughput: score(6.0, 0.12), hybrid: score(2.327, 0.0509) },
          cases: [], calibration: { state: 'reported', reason: 'No miscalibration detected.' }, limitations: [],
        },
        scopeChange: null,
      },
    };
    rerender(<HistoryAccuracy lab={{ live: true, scenario: { title: 'Synthetic' }, projectKeys: ['SCEN'], visibleAnalysis: null } as any} history={syntheticHistory as any} onOpenScenario={onOpenScenario} />);
    expect(screen.queryByRole('button', { name: 'Try synthetic 24-release demo' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('history-comparison-summary')).toHaveTextContent('Shared 21-release comparison (synthetic): lowest average error is Hybrid (2.33 days MAE); lowest Brier score is Hybrid (0.0509).');
  });
});
