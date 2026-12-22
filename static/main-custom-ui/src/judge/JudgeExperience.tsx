import { useEffect, useState } from 'react';
import { Dialog, useDialogClose } from '../components/Dialog';
import { Icon } from '../components/Icon';
import {
  CAPABILITIES, clock, contextMatches, JUDGE_BUDGET_SECONDS, judgeOutcomes, judgeSteps, KIND_LABEL, nextRecommendation,
  type CapabilityKind, type JudgeMode, type JudgeSnapshot, type JudgeStep, type JudgeStepId,
} from './judge-path';

/** "run" computes in place (the drawer stays open to show the result); "show" closes it and takes the judge there. */
export type StepIntent = 'run' | 'show';
const IN_PLACE = new Set(['Run it', 'Verify now', 'Build it', 'Find options']);
const STATUS_LABEL: Record<JudgeStep['status'], string> = { done: 'Done', viewed: 'Viewed', next: 'Next', open: 'Open', waiting: 'Waiting', unavailable: 'Unavailable' };
const KINDS: CapabilityKind[] = ['verified', 'experimental', 'unavailable', 'simulated'];

/** Real elapsed time since the path started. It never moves faster than the clock. */
export function useElapsed(startedAt: number | null, now: () => number = Date.now) {
  const [elapsed, setElapsed] = useState(() => startedAt === null ? 0 : (now() - startedAt) / 1000);
  useEffect(() => {
    if (startedAt === null) { setElapsed(0); return; }
    setElapsed((now() - startedAt) / 1000);
    const timer = window.setInterval(() => setElapsed((now() - startedAt) / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt, now]);
  return elapsed;
}

function StepRow({ step, index, onStep }: { step: JudgeStep; index: number; onStep: (id: JudgeStepId, intent: StepIntent) => void }) {
  const close = useDialogClose();
  const inPlace = step.action !== null && IN_PLACE.has(step.action);
  const run = () => inPlace || !close ? onStep(step.id, inPlace ? 'run' : 'show') : close(() => onStep(step.id, 'show'));
  const finished = step.status === 'done' || step.status === 'viewed';
  return <li className={`judge-step judge-${step.status}`} data-step={step.id}>
    <span className="judge-mark" aria-hidden="true">{finished ? <Icon name="check" size={14} /> : index + 1}</span>
    <div className="judge-step-body">
      <div className="judge-step-head"><strong>{step.title}</strong><span className={`judge-status judge-status-${step.status}`}>{STATUS_LABEL[step.status]}</span><span className="judge-budget" title="Suggested time">{clock(step.budgetSeconds)}</span></div>
      <p className="judge-detail">{step.detail}</p>
      <details className="judge-look"><summary>What to look for</summary><p>{step.look}</p><p className="muted tiny">Engine: {step.capability}</p></details>
    </div>
    {step.action && <button type="button" className={`button button-small ${step.status === 'next' ? 'button-primary' : ''}`} onClick={run} aria-label={`${step.action}: ${step.title}`}>{step.action}</button>}
  </li>;
}

/**
 * The Judge Experience drawer. Everything shown comes from the snapshot, which the App builds
 * from the existing controllers; this component computes no release figure of its own.
 */
export function JudgeExperience({ snapshot, startedAt, onMode, onStep, onRestart, onEnd, onClose }: {
  snapshot: JudgeSnapshot; startedAt: number | null;
  onMode: (mode: JudgeMode) => void; onStep: (id: JudgeStepId, intent: StepIntent) => void; onRestart: () => void; onEnd: () => void; onClose: () => void;
}) {
  const steps = judgeSteps(snapshot);
  const outcomes = judgeOutcomes(snapshot);
  const next = nextRecommendation(snapshot);
  const elapsed = useElapsed(startedAt);
  const finished = steps.filter((step) => step.status === 'done' || step.status === 'viewed').length;
  const matches = contextMatches(snapshot);
  const risks = matches ? [...snapshot.reasons, ...snapshot.cautions].slice(0, 4) : [];
  return <Dialog title="Judge Experience" size="drawer" onClose={onClose} footer={<>
    <button type="button" className="button" onClick={onRestart}>Restart the clock</button>
    <CloseButton label="End evaluation" after={onEnd} primary={false} />
    <CloseButton label="Close" />
  </>}>
    <div className="judge" data-testid="judge-experience" data-mode={snapshot.mode}>
      <p className="judge-lede">Three minutes, seven steps, all on TeamGuard&rsquo;s existing engines. A step is marked <strong>Done</strong> only when its result is on the page, and <strong>Viewed</strong> when you opened a panel whose result this guide cannot read.</p>

      <fieldset className="judge-modes">
        <legend>Data</legend>
        {([['sandbox', 'Synthetic sandbox', 'No setup. 28 made-up issues; nothing comes from Jira.'], ['live', 'Live Jira', 'Your projects, read as you. Nothing is written to Jira.']] as const).map(([mode, label, text]) =>
          <label key={mode} className={`judge-mode judge-mode-${mode}`}>
            <input type="radio" name="judge-mode" value={mode} checked={snapshot.mode === mode} onChange={() => onMode(mode)} />
            <span><strong>{label}</strong><small>{text}</small></span>
          </label>)}
      </fieldset>
      <p className={`source-pill judge-source source-${snapshot.synthetic ? 'scenario' : 'live'}`}><i aria-hidden="true" />{snapshot.synthetic ? 'SYNTHETIC SCENARIO OPEN' : snapshot.resolverAvailable ? 'LIVE JIRA DATA' : 'ISOLATED DEMO DATA'}</p>
      {!matches && <p className="muted tiny" role="note">The open result is from {snapshot.synthetic ? 'the synthetic scenario' : 'live Jira data'}, so it does not count for this mode.</p>}

      <div className="judge-clock" aria-label="Progress">
        <div><span className="metric-label">Elapsed</span><strong>{clock(elapsed)}</strong><small>of {clock(JUDGE_BUDGET_SECONDS)} suggested{elapsed > JUDGE_BUDGET_SECONDS ? ' · over, which is fine' : ''}</small></div>
        <div><span className="metric-label">Steps with a result</span><strong>{finished} / {steps.length}</strong><small>Counted from the page, not from clicks</small></div>
        <meter className="judge-meter" min={0} max={steps.length} value={finished} aria-label={`${finished} of ${steps.length} steps have a result`} />
      </div>

      <section aria-labelledby="judge-path-title"><h3 id="judge-path-title">Three-minute path</h3>
        <ol className="judge-steps">{steps.map((step, index) => <StepRow key={step.id} step={step} index={index} onStep={onStep} />)}</ol>
      </section>

      <section aria-labelledby="judge-outcomes-title"><h3 id="judge-outcomes-title">Measured outcomes</h3>
        {outcomes.length ? <dl className="judge-outcomes">{outcomes.map((item) => <div key={item.id} className={`judge-outcome tone-${item.tone}`}><dt>{item.label}</dt><dd><strong>{item.value}</strong><small>{item.basis}</small></dd></div>)}</dl>
          : <p className="muted">No result yet. Outcomes appear here as the engines produce them; nothing is filled in beforehand.</p>}
      </section>

      {risks.length > 0 && <section aria-labelledby="judge-risk-title"><h3 id="judge-risk-title">Why this verdict</h3><ul className="plain-list judge-risks">{risks.map((text) => <li key={text}>{text}</li>)}</ul></section>}

      <section className="judge-recommend" aria-labelledby="judge-next-title"><h3 id="judge-next-title">Next recommended action</h3>
        <p><strong>{next.title}</strong></p><p className="muted">{next.why}</p>
        {next.step && <NextButton step={steps.find((item) => item.id === next.step)!} onStep={onStep} />}
      </section>

      <section aria-labelledby="judge-capabilities-title"><h3 id="judge-capabilities-title">What is verified, and what is not</h3>
        <div className="judge-ledger">{KINDS.map((kind) => <div key={kind} className={`judge-kind judge-kind-${kind}`}>
          <h4><span className={`judge-badge judge-badge-${kind}`}>{KIND_LABEL[kind]}</span></h4>
          <ul>{CAPABILITIES.filter((item) => item.kind === kind).map((item) => <li key={item.name}><strong>{item.name}</strong><small>{item.basis}</small></li>)}</ul>
        </div>)}</div>
      </section>
    </div>
  </Dialog>;
}

function NextButton({ step, onStep }: { step: JudgeStep; onStep: (id: JudgeStepId, intent: StepIntent) => void }) {
  const close = useDialogClose();
  if (!step.action) return null;
  const inPlace = IN_PLACE.has(step.action);
  return <button type="button" className="button button-primary button-small" onClick={() => inPlace || !close ? onStep(step.id, inPlace ? 'run' : 'show') : close(() => onStep(step.id, 'show'))}>{step.action}</button>;
}

function CloseButton({ label, after, primary = true }: { label: string; after?: () => void; primary?: boolean }) {
  const close = useDialogClose();
  return <button type="button" className={`button ${primary ? 'button-primary' : ''}`} onClick={() => close?.(after)}>{label}</button>;
}

/** Small persistent entry that reopens the drawer while a path is running. */
export function JudgeDock({ snapshot, startedAt, onOpen }: { snapshot: JudgeSnapshot; startedAt: number; onOpen: () => void }) {
  const steps = judgeSteps(snapshot);
  const finished = steps.filter((step) => step.status === 'done' || step.status === 'viewed').length;
  const elapsed = useElapsed(startedAt);
  return <button type="button" className="judge-dock" onClick={onOpen} aria-label={`Open the Judge Experience: ${finished} of ${steps.length} steps, ${clock(elapsed)} elapsed`}>
    <Icon name="guide" size={15} /><span className="judge-dock-label">Judge path</span><strong>{finished}/{steps.length}</strong><span className="judge-dock-time">{clock(elapsed)}</span>
  </button>;
}
