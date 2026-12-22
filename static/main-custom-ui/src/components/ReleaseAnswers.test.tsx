/**
 * The five release questions on the overview (VerdictStrip with the overview's context): loading, error and result states,
 * one primary action, no invented figures, and the plain strip unchanged for callers that pass no context.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { VerdictStrip, type ReleaseAnswersContext } from './ExecutiveVerdict';
import type { ExecutiveDecision } from '../lib/executiveDecision';

afterEach(cleanup);
const context = (extra: Partial<ReleaseAnswersContext> = {}): ReleaseAnswersContext => ({
  nextAction: { title: 'Run an analysis', detail: 'd', source: 's', cta: 'Analyze', target: 'analyze' }, loading: false, error: null, synthetic: false, onNavigate: vi.fn(), ...extra,
});
const decision = (extra: Partial<ExecutiveDecision> = {}) => ({ verdict: 'AT RISK', reasons: ['The chance is below the required 80%.', 'Two issues have no estimate.'], probability: 0.62, target: 0.8, plan: null, view: null, ...extra }) as unknown as ExecutiveDecision;
const answer = (id: string) => document.querySelector(`li[data-question="${id}"]`)!.textContent!;

describe('Five release questions', () => {
  it('while loading: busy, no figures, nothing alarming', () => {
    render(<VerdictStrip decision={null} onOpen={vi.fn()} answers={context({ loading: true })} />);
    const region = screen.getByRole('region', { name: 'Forecast verdict' });
    expect(region.getAttribute('aria-busy')).toBe('true'); expect(region.textContent).toContain('CALCULATING');
    expect(answer('safe')).not.toMatch(/\d%/); expect(within(region).queryByRole('alert')).toBeNull();
  });
  it('after a failed analysis: refers to the one announced error instead of repeating it', () => {
    render(<VerdictStrip decision={null} onOpen={vi.fn()} answers={context({ error: 'Jira refused the request.' })} />);
    expect(answer('safe')).toMatch(/did not finish.*Recommended next action/);
    expect(screen.getByRole('region', { name: 'Forecast verdict' }).textContent).not.toContain('Jira refused the request.');
  });
  it('with a result: answers in order, no primary button, and drill-downs that navigate', () => {
    const onNavigate = vi.fn(); const onOpen = vi.fn();
    render(<VerdictStrip decision={decision()} onOpen={onOpen} answers={context({ onNavigate, synthetic: true, nextAction: { title: 'Find recovery options.', detail: '', source: '', cta: 'Open', target: 'decision-lab', view: 'rescue' } })} />);
    const region = screen.getByRole('region', { name: 'Forecast verdict' });
    expect(within(region).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Is the release safe?', 'Why is it at risk?', 'What should I do next?', 'What improvement is expected?', 'How can the decision be checked independently?']);
    expect(answer('safe')).toMatch(/AT RISK\. Chance of meeting the deadline today: 62(\.0)?%, against a required 80/);
    expect(answer('next')).toBe('What should I do next?Find recovery options. Use the button under “Recommended next action”.Show me');
    expect(answer('gain')).toMatch(/No change has been tested yet/); expect(answer('verify')).toMatch(/made-up inputs/);
    expect(region.querySelector('.button-primary')).toBeNull();
    fireEvent.click(within(region).getByRole('button', { name: 'See why' })); expect(onOpen).toHaveBeenCalledOnce();
    fireEvent.click(within(region).getByRole('button', { name: 'Open the Trust Center' })); expect(onNavigate).toHaveBeenLastCalledWith('decision-trust', undefined);
    fireEvent.click(within(region).getByRole('button', { name: 'Find recovery options' })); expect(onNavigate).toHaveBeenLastCalledWith('decision-lab', 'rescue');
  });
  it('states the main limitation with the expected improvement, and the approval requirement with verification', () => {
    render(<VerdictStrip decision={decision({ limitations: ['Two issues use assumed durations', 'Other'], approval: 'Two people must approve the plan.' })} onOpen={vi.fn()} answers={context()} />);
    expect(answer('gain')).toMatch(/No change has been tested yet\. Main limitation: Two issues use assumed durations\.(Find recovery options)?$/);
    expect(answer('verify')).toMatch(/^How can the decision be checked independently\?Approval: Two people must approve the plan\. Create a Decision Passport/);
  });
  it('"Show me" only leads to the single primary action: it scrolls and focuses it, and never acts', () => {
    const onNavigate = vi.fn();
    render(<><VerdictStrip decision={null} onOpen={vi.fn()} answers={context({ onNavigate })} />
      <section className="action-panel"><h2 id="action-title">Run an analysis</h2><button type="button" className="button button-primary">Analyze</button></section></>);
    const panel = document.querySelector<HTMLElement>('.action-panel')!; const scroll = vi.fn(); panel.scrollIntoView = scroll;
    const region = screen.getByRole('region', { name: 'Forecast verdict' });
    expect(region.querySelector('.button-primary')).toBeNull();
    fireEvent.click(within(region).getByRole('button', { name: 'Show me' }));
    expect(scroll).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Analyze' }));
    expect(onNavigate).not.toHaveBeenCalled();
  });
  it('"Show me" focuses the heading when the primary action is disabled, and is absent without an action', () => {
    render(<><VerdictStrip decision={null} onOpen={vi.fn()} answers={context()} />
      <section className="action-panel"><h2 id="action-title">Run an analysis</h2><button type="button" className="button button-primary" disabled>Analyze</button></section></>);
    const panel = document.querySelector<HTMLElement>('.action-panel')!; panel.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Show me' }));
    expect(document.activeElement).toBe(document.getElementById('action-title'));
    cleanup();
    render(<VerdictStrip decision={null} onOpen={vi.fn()} answers={context({ nextAction: { title: 'Nothing to do', detail: '', source: '', cta: null, target: null } as unknown as ReleaseAnswersContext['nextAction'] })} />);
    expect(screen.queryByRole('button', { name: 'Show me' })).toBeNull();
  });
  it('without context the plain strip is unchanged, and renders nothing without a decision', () => {
    const { container } = render(<VerdictStrip decision={null} onOpen={vi.fn()} />); expect(container.innerHTML).toBe('');
    render(<VerdictStrip decision={decision()} onOpen={vi.fn()} />);
    const region = screen.getByRole('region', { name: 'Forecast verdict' });
    expect(region.querySelector('ol')).toBeNull(); expect(region.textContent).toBe('AT RISKThe chance is below the required 80%.See why');
  });
});
