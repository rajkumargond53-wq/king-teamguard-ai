import { useState } from 'react';
import type { SetupItem } from '../lib/setupCheck';
import type { WorkspaceId } from '../lib/workspaces';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

const steps: Array<{ title: string; text: string; points: string[]; target: WorkspaceId; view?: string }> = [
  { title: 'What TeamGuard answers', target: 'command-center', view: 'overview', text: 'Will this release make its date, what could rescue it, and what proves the answer?', points: ['It simulates your schedule 1,000 times from estimates and blocking links.', 'You need estimates, not history. A range per task is enough.', 'Results stay labeled verified, partial, unverified, or abstained — TeamGuard abstains instead of guessing.', 'Advisory recommendations never change Jira. Only a separately authorized TGEXEC sandbox workflow can write a reversible annotation.'] },
  { title: 'Executive Command Center', target: 'command-center', view: 'brief', text: 'Start here for the verdict.', points: ['GO, AT RISK, NO-GO or INSUFFICIENT EVIDENCE, against limits you set.', 'The decision brief gives the reasons, the limits and text you can share.'] },
  { title: 'Decision Lab', target: 'decision-lab', view: 'rescue', text: 'Work out what to change.', points: ['Schedule model: enter estimates and a deadline.', 'Release Rescue: compare changes that could save the date.', 'What-if: try your own change.', 'History & accuracy: compare with past delivery, when there is enough.'] },
  { title: 'Governance & Execution', target: 'governance-execution', text: 'Get a plan approved by other people.', points: ['Nobody can approve their own plan.', 'An approval is a record. It does not authorize or make a Jira change.'] },
  { title: 'Decision DNA & Trust Center', target: 'decision-trust', text: 'Show how the result was made.', points: ['A receipt lets anyone with access calculate the forecast again.', 'The Integrity Lab shows what happens when someone changes one.', 'A valid receipt does not mean that the estimates are right.'] },
];
const states = { ready: 'Ready', action: 'Needs action', unknown: 'Not known' } as const;

export type QuickStep = { id: string; title: string; detail: string; done: boolean; action: string; run: (() => void) | null };

/** The whole workflow in four steps. A step is done when the page holds its result, never because it was clicked. */
export function QuickStart({ steps }: { steps: QuickStep[] }) {
  const next = steps.findIndex((step) => !step.done);
  return <ol className="quick-start" aria-label="Quick start">{steps.map((step, index) => <li key={step.id} className={step.done ? 'quick-done' : index === next ? 'quick-next' : ''}><span className="quick-mark" aria-hidden="true">{step.done ? <Icon name="check" size={14} /> : index + 1}</span><div><strong>{step.title}</strong><small>{step.done ? 'Done' : step.detail}</small></div>{index === next && <button type="button" className="button button-small" disabled={!step.run} onClick={() => step.run?.()}>{step.action}</button>}</li>)}</ol>;
}

/** Guided tour and setup check. The page behind it follows each step. */
export function Guide({ setup, quick, onNavigate, onClose, onCrisis }: { quick: QuickStep[]; setup: SetupItem[]; onNavigate: (id: WorkspaceId, view?: string) => void; onClose: () => void; onCrisis: (() => void) | null }) {
  const [step, setStep] = useState(0); const last = step === steps.length;
  const go = (next: number) => { setStep(next); if (steps[next]) onNavigate(steps[next].target, steps[next].view); };
  const current = steps[step];
  return <Dialog title={last ? 'Check my setup' : 'Guide'} onClose={onClose} footer={<>
    {step > 0 && <button type="button" className="button" onClick={() => go(step - 1)}>Back</button>}
    {last ? <>{onCrisis && <button type="button" className="button" onClick={onCrisis}>Open Enterprise Crisis Lab</button>}<button type="button" className="button button-primary" onClick={onClose}>Done</button></>
      : <><button type="button" className="button" onClick={() => go(steps.length)}>Check my setup</button><button type="button" className="button button-primary" data-autofocus onClick={() => go(step + 1)}>Next</button></>}
  </>}>
    {last ? <><p className="muted">This uses what the page already knows. It sends no request.</p><ul className="quality-list">{setup.map((item) => <li key={item.id}><strong>{item.title}</strong><span className={`quality-level quality-${item.state === 'ready' ? 'strong' : item.state === 'action' ? 'partial' : 'unknown'}`}>{states[item.state]}</span><p>{item.detail}</p></li>)}</ul></>
      : <div aria-live="polite"><p className="section-overline">Step {step + 1} of {steps.length}</p><h3>{current.title}</h3><p>{current.text}</p><ul className="plain-list">{current.points.map((point) => <li key={point}>{point}</li>)}</ul></div>}
    {step === 0 && <><h3>Quick start</h3><QuickStart steps={quick} /></>}
  </Dialog>;
}

export function Welcome({ onCrisis, onGuide, onDismiss, busy, onJudge }: { onCrisis: () => void; onGuide: () => void; onDismiss: () => void; busy: boolean; /** Opens the three-minute Judge Experience and starts its sandbox. */ onJudge?: () => void }) {
  return <section className="panel welcome" aria-labelledby="welcome-title"><div><h2 id="welcome-title">See a release in trouble, and what could rescue it</h2><p>Forecast release risk, critical path and deadline probability, compare recovery plans, and verify SHA-256 / ML-DSA-65 decision receipts. The Enterprise Crisis Lab uses 28 made-up issues with zero Jira setup or writes.</p></div>
    <div className="receipt-actions">{onJudge && <button type="button" className="button button-primary" disabled={busy} onClick={onJudge}>Start the 3-minute evaluation</button>}<button type="button" className={`button ${onJudge ? '' : 'button-primary'}`} disabled={busy} onClick={onCrisis}>{busy ? 'Opening…' : 'Open Enterprise Crisis Lab'}</button><button type="button" className="button" onClick={onGuide}>Take the tour</button><button type="button" className="button" onClick={onDismiss}>Dismiss</button></div></section>;
}
