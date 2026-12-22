import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Dialog, exitDurationMs } from '../components/Dialog';
import { JudgeDock, JudgeExperience } from './JudgeExperience';
import {
  CAPABILITIES, clock, JUDGE_BUDGET_SECONDS, judgeOutcomes, judgeSteps, nextRecommendation,
  type JudgeSnapshot, type JudgeStepId,
} from './judge-path';

const empty = (over: Partial<JudgeSnapshot> = {}): JudgeSnapshot => ({
  mode: 'sandbox', synthetic: false, resolverAvailable: true, projectCount: 0, busy: false, analysisState: null,
  verdict: null, reasons: [], cautions: [], improve: [], probability: null, target: null, deadline: null,
  p50Days: null, p80Days: null, p95Days: null, runCount: null, issueCount: null, linkCount: null,
  recoverySearched: false, alternatives: 0, plan: null, receipt: 'none', passportBuilt: false, secondsToVerdict: null,
  visited: new Set<JudgeStepId>(), ...over,
});
/** The figures the Production acceptance recorded for the Crisis Lab (check 4), used here as page state. */
const crisis = (over: Partial<JudgeSnapshot> = {}) => empty({
  synthetic: true, projectCount: 1, analysisState: 'complete', verdict: 'AT RISK', reasons: ['40.1% of simulated runs meet the deadline; 75.0% is required.'], cautions: ['Another seed could differ by about 3 points.'],
  improve: ['Add estimates for 2 issues.'], probability: 0.401, target: 0.75, deadline: '2027-03-31T00:00:00.000Z', p50Days: 30.55, p80Days: 32.66, p95Days: 34.45, runCount: 1000,
  issueCount: 28, linkCount: 31, recoverySearched: true, alternatives: 26, plan: { label: 'plan-04', from: 0.401, to: 0.771 }, receipt: 'unchecked', secondsToVerdict: 4.9, ...over,
});
const status = (s: JudgeSnapshot) => Object.fromEntries(judgeSteps(s).map((step) => [step.id, step.status]));

afterEach(() => { cleanup(); vi.useRealTimers(); document.documentElement.removeAttribute('style'); delete document.documentElement.dataset.motion; });

describe('judge path model', () => {
  it('fits seven steps into a three-minute budget', () => {
    expect(judgeSteps(empty())).toHaveLength(7);
    expect(JUDGE_BUDGET_SECONDS).toBe(180);
    expect(clock(JUDGE_BUDGET_SECONDS)).toBe('3:00');
    expect(clock(61.9)).toBe('1:01');
  });

  it('starts with one runnable step and claims no result before the engines produce one', () => {
    const steps = judgeSteps(empty());
    expect(steps[0]).toMatchObject({ id: 'verdict', status: 'next', action: 'Run it' });
    expect(steps.slice(1).every((step) => step.status === 'waiting')).toBe(true);
    expect(judgeOutcomes(empty())).toEqual([]);
    expect(nextRecommendation(empty())).toMatchObject({ title: 'Run the one-click verdict', step: 'verdict' });
  });

  it('reports only the figures the page holds, unchanged', () => {
    const s = crisis();
    expect(status(s)).toMatchObject({ verdict: 'done', immune: 'next', rescue: 'done', twin: 'open', receipt: 'open', passport: 'open', forensics: 'open' });
    const values = Object.fromEntries(judgeOutcomes(s).map((o) => [o.id, o.value]));
    expect(values).toEqual({ verdict: 'AT RISK', chance: '40.1%', p80: '32.7 business days', scope: '28 issues · 31 blocking links', rescue: 'plan-04', time: '4.9 s' });
    expect(judgeSteps(s)[0].detail).toContain('4.9 s from the click');
    expect(judgeSteps(s).find((x) => x.id === 'rescue')!.detail).toBe('“plan-04” moves the chance from 40.1% to 77.1%. 26 options were tested.');
    expect(judgeOutcomes(s).find((o) => o.id === 'scope')!.basis).toBe('Made-up issues; no Jira data.');
    expect(nextRecommendation(s)).toMatchObject({ title: 'Send “plan-04” for approval', step: 'rescue' });
  });

  it('marks opened panels "viewed", never "done"', () => {
    const s = crisis({ visited: new Set<JudgeStepId>(['immune', 'twin', 'forensics']) });
    expect(status(s)).toMatchObject({ immune: 'viewed', twin: 'viewed', forensics: 'viewed' });
    expect(judgeSteps(crisis()).filter((x) => x.status === 'done').map((x) => x.id)).toEqual(['verdict', 'rescue']);
  });

  it('never credits a result from the other mode', () => {
    const liveModeSyntheticResult = crisis({ mode: 'live' });
    expect(status(liveModeSyntheticResult).verdict).toBe('next');
    expect(judgeSteps(liveModeSyntheticResult)[0].action).toBe('Return to Jira');
    expect(judgeOutcomes(liveModeSyntheticResult)).toEqual([]);
    const sandboxLiveResult = crisis({ synthetic: false });
    expect(status(sandboxLiveResult).verdict).toBe('next');
    expect(judgeSteps(sandboxLiveResult)[0].action).toBe('Run it');
  });

  it('guides live mode through project choice and an incomplete analysis honestly', () => {
    expect(judgeSteps(empty({ mode: 'live' }))[0].action).toBe('Choose project');
    expect(judgeSteps(empty({ mode: 'live', projectCount: 1 }))[0]).toMatchObject({ action: 'Run it' });
    const incomplete = empty({ mode: 'live', projectCount: 1, analysisState: 'insufficient-evidence', verdict: 'INSUFFICIENT EVIDENCE', reasons: ['10 issues have no estimate.'], improve: ['Estimate 10 issues.'] });
    expect(judgeSteps(incomplete)[0].detail).toContain('insufficient evidence');
    expect(status(incomplete).verdict).toBe('next');
    expect(nextRecommendation(incomplete)).toEqual({ title: 'Estimate 10 issues.', why: '10 issues have no estimate.', step: 'forensics' });
    const noEvidence = empty({ mode: 'live', projectCount: 1, analysisState: 'complete', verdict: 'INSUFFICIENT EVIDENCE', reasons: ['No deadline is set.'], improve: ['Set a deadline.'] });
    expect(nextRecommendation(noEvidence)).toMatchObject({ title: 'Set a deadline.', step: 'forensics' });
  });

  it('maps receipt states and marks resolver-dependent steps unavailable in the demo route', () => {
    expect(judgeSteps(crisis({ receipt: 'verified' })).find((x) => x.id === 'receipt')!.status).toBe('done');
    expect(judgeSteps(crisis({ receipt: 'rejected' })).find((x) => x.id === 'receipt')!.detail).toMatch(/^Rejected/);
    expect(judgeSteps(crisis({ receipt: 'loading' })).find((x) => x.id === 'receipt')!.action).toBeNull();
    expect(judgeSteps(crisis({ receipt: 'none' })).find((x) => x.id === 'receipt')!.status).toBe('waiting');
    expect(judgeSteps(crisis({ resolverAvailable: false })).find((x) => x.id === 'receipt')!.status).toBe('unavailable');
    expect(judgeSteps(empty({ resolverAvailable: false }))[0].status).toBe('unavailable');
    expect(judgeOutcomes(crisis({ receipt: 'verified' })).find((o) => o.id === 'receipt')!.value).toBe('Verified');
  });

  it('keeps a busy run honest and recommends the next unfinished engine step', () => {
    expect(judgeSteps(empty({ busy: true }))[0]).toMatchObject({ status: 'next', action: null, detail: 'Calculating now. No result is shown until it finishes.' });
    expect(nextRecommendation(crisis({ plan: null, verdict: 'GO' }))).toMatchObject({ title: 'Verify the receipt', step: 'receipt' });
    expect(nextRecommendation(crisis({ plan: null, verdict: 'GO', receipt: 'verified' }))).toMatchObject({ title: 'Build the Decision Passport', step: 'passport' });
    expect(nextRecommendation(crisis({ plan: null, verdict: 'GO', receipt: 'verified', passportBuilt: true })).step).toBeNull();
    expect(nextRecommendation(crisis({ recoverySearched: false, plan: null }))).toMatchObject({ title: 'Find recovery options', step: 'rescue' });
    expect(judgeSteps(crisis({ recoverySearched: false })).find((x) => x.id === 'passport')!.status).toBe('waiting');
  });

  it('labels every capability with one of four kinds and its basis', () => {
    const kinds = new Set(CAPABILITIES.map((c) => c.kind));
    expect([...kinds].sort()).toEqual(['experimental', 'simulated', 'unavailable', 'verified']);
    expect(CAPABILITIES.every((c) => c.basis.length > 10)).toBe(true);
    const kindOf = (fragment: string) => CAPABILITIES.find((c) => c.name.includes(fragment))!.kind;
    expect(kindOf('Zero-knowledge')).toBe('unavailable');
    expect(kindOf('Background analysis jobs')).toBe('unavailable');
    expect(kindOf('Scheduled continuous monitoring')).toBe('unavailable');
    expect(kindOf('External OAuth MCP')).toBe('unavailable');
    expect(kindOf('Enterprise Crisis Lab')).toBe('simulated');
    expect(kindOf('Judge Experience')).toBe('experimental');
    expect(kindOf('Multi-role policy')).toBe('experimental');
    expect(kindOf('Bounded Jira execution')).toBe('verified');
    expect(kindOf('Confluence read-only')).toBe('verified');
    expect(kindOf('Native Rovo agent')).toBe('verified');
    expect(kindOf('Historical abstention')).toBe('verified');
    expect(CAPABILITIES.find((c) => c.name.includes('External OAuth MCP'))!.basis).toContain('-32014');
    expect(CAPABILITIES.find((c) => c.name.includes('Bounded Jira execution'))!.basis).toContain('OFF in 5.18.0');
    expect(CAPABILITIES.find((c) => c.name.includes('Historical abstention'))!.basis).toContain('0/27 eligible');
    expect(CAPABILITIES.find((c) => c.name.includes('Zero-knowledge'))!.basis).toContain('not quantum-resistant');
    expect(CAPABILITIES.filter((c) => c.kind === 'verified').every((c) => /hosted|build gate/i.test(c.basis))).toBe(true);
  });
});

describe('Judge Experience drawer', () => {
  const renderDrawer = (snapshot: JudgeSnapshot, overrides: Partial<Parameters<typeof JudgeExperience>[0]> = {}) => {
    const props = { snapshot, startedAt: Date.now(), onMode: vi.fn(), onStep: vi.fn(), onRestart: vi.fn(), onEnd: vi.fn(), onClose: vi.fn(), ...overrides };
    render(<JudgeExperience {...props} />);
    return props;
  };

  it('onboards with both modes, the path, outcomes and the capability ledger', () => {
    const props = renderDrawer(crisis());
    const drawer = screen.getByRole('dialog', { name: 'Judge Experience' });
    expect(within(drawer).getByRole('radio', { name: /Synthetic sandbox/ })).toBeChecked();
    fireEvent.click(within(drawer).getByRole('radio', { name: /Live Jira/ }));
    expect(props.onMode).toHaveBeenCalledWith('live');
    expect(within(drawer).getByText('SYNTHETIC SCENARIO OPEN')).toBeInTheDocument();
    expect(within(drawer).getAllByRole('listitem').length).toBeGreaterThan(7);
    expect(within(drawer).getByText('2 / 7')).toBeInTheDocument();
    expect(within(drawer).getByText('40.1%')).toBeInTheDocument();
    expect(within(drawer).getByRole('heading', { name: 'Why this verdict' })).toBeInTheDocument();
    for (const label of ['Verified', 'Experimental', 'Unavailable', 'Simulated']) expect(within(drawer).getByText(label, { selector: '.judge-badge' })).toBeInTheDocument();
  });

  it('shows no outcome or risk text before a result exists', () => {
    renderDrawer(empty());
    expect(screen.getByText(/No result yet/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Why this verdict' })).not.toBeInTheDocument();
    expect(screen.getByText('0 / 7')).toBeInTheDocument();
  });

  it('runs computing steps in place and closes before taking the judge to a panel', () => {
    const props = renderDrawer(crisis());
    fireEvent.click(screen.getByRole('button', { name: 'Verify now: Verify the math receipt' }));
    expect(props.onStep).toHaveBeenCalledWith('receipt', 'run');
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show me: Decision Twin' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onStep).toHaveBeenLastCalledWith('twin', 'show');
  });

  it('runs the sandbox verdict in place so it can be watched arriving', () => {
    const props = renderDrawer(empty());
    fireEvent.click(screen.getByRole('button', { name: 'Run it: One-click verdict' }));
    expect(props.onStep).toHaveBeenCalledWith('verdict', 'run');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('ends the evaluation through the animated close', () => {
    const props = renderDrawer(empty());
    fireEvent.click(screen.getByRole('button', { name: 'End evaluation' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onEnd).toHaveBeenCalledTimes(1);
  });

  it('counts real elapsed time only', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00.000Z'));
    renderDrawer(empty(), { startedAt: Date.now() });
    expect(screen.getByText('0:00')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(65_000); });
    expect(screen.getByText('1:05')).toBeInTheDocument();
  });

  it('dock reopens the drawer and reports progress from the page', () => {
    const onOpen = vi.fn();
    render(<JudgeDock snapshot={crisis()} startedAt={Date.now()} onOpen={onOpen} />);
    const dock = screen.getByRole('button', { name: /Open the Judge Experience: 2 of 7 steps/ });
    fireEvent.click(dock);
    expect(onOpen).toHaveBeenCalled();
  });
});

describe('dialog opening and closing motion', () => {
  it('closes at once when no motion styles apply (as before)', () => {
    expect(exitDurationMs()).toBe(0);
    const onClose = vi.fn();
    render(<Dialog title="Plain" onClose={onClose}>Body</Dialog>);
    fireEvent.click(screen.getByRole('button', { name: 'Close Plain' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tells the owner at once and plays the exit on an inert copy that is then removed', () => {
    vi.useFakeTimers();
    document.documentElement.style.setProperty('--motion-fast', '140ms');
    expect(exitDurationMs()).toBe(140);
    const onClose = vi.fn();
    const { rerender } = render(<Dialog title="Animated" onClose={onClose}><label>Pick <input type="checkbox" defaultChecked /></label></Dialog>);
    fireEvent.click(screen.getByRole('button', { name: 'Close Animated' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<></>);
    const ghost = document.querySelector<HTMLElement>('.modal-backdrop.is-closing')!;
    expect(ghost).toHaveAttribute('aria-hidden', 'true');
    expect(ghost.inert).toBe(true);
    expect(ghost.querySelector('[id], [role], [aria-modal]')).toBeNull();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull(); // the palette shortcut must not see an open dialog
    expect(ghost.querySelector<HTMLInputElement>('input')!.checked).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); // hidden from assistive technology
    act(() => { vi.advanceTimersByTime(140); });
    expect(document.querySelector('.modal-backdrop')).toBeNull();
  });

  it('never loses a dialog reopened during the exit animation', () => {
    vi.useFakeTimers();
    document.documentElement.style.setProperty('--motion-fast', '140ms');
    const { rerender } = render(<Dialog title="Settings" onClose={() => rerender(<></>)}>One</Dialog>);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    rerender(<Dialog title="Settings" onClose={() => undefined}>Two</Dialog>);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toHaveTextContent('Two');
  });

  it('closes at once with reduced or off motion', () => {
    document.documentElement.style.setProperty('--motion-fast', '140ms');
    for (const motion of ['reduced', 'off']) {
      document.documentElement.dataset.motion = motion;
      expect(exitDurationMs()).toBe(0);
    }
  });
});
