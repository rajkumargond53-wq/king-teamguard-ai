import { percentText } from '../../../../src/quant/interpretation';
import { deadlineBasis, deadlineMove, percent, signed } from '../lib/recoveryView';
import type { ExecutiveDecision } from '../lib/executiveDecision';
import type { Verdict } from '../../../../src/quant/verdict';
import { EvidenceQuality } from './EvidenceQuality';
import type { RecoveryController } from './useRecovery';
import type { VerdictPolicyController } from './useVerdictPolicy';
import type { ExecutiveBrief } from '../lib/executive';
import type { WorkspaceId } from '../lib/workspaces';

const tones: Record<Verdict, string> = { GO: 'positive', 'AT RISK': 'warning', 'NO-GO': 'critical', 'INSUFFICIENT EVIDENCE': 'neutral' };
const List = ({ items }: { items: string[] }) => <ul className="plain-list">{items.map((item) => <li key={item}>{item}</li>)}</ul>;

/** Say what a plan improves. A chance that does not change is never said to rise. */
function describeGain(plan: NonNullable<ExecutiveDecision['plan']>, before: number | null): string {
  const after = plan.outcome.deadlineProbability;
  const finish = `The P80 finish changes by ${signed(plan.p80Change)} days.`;
  return before === null || after === null ? finish : after > before ? `The chance rises from ${percent(before)} to ${percent(after)}.` : `The chance stays at ${percent(after)}. ${finish}`;
}

/** What the overview knows besides the verdict. With it, the strip answers the five release questions in order. */
export interface ReleaseAnswersContext {
  nextAction: ExecutiveBrief['nextAction']; loading: boolean; error: string | null; synthetic: boolean;
  onNavigate: (id: WorkspaceId, view?: string) => void;
}

/**
 * The short version, for the overview page. Given the overview's context it becomes the first-time path: five questions,
 * each answered in a sentence from results the page already has, with the full analysis one click away. It computes
 * nothing new and has no primary button of its own: the single primary action stays under "Recommended next action".
 */
export function VerdictStrip({ decision, onOpen, answers }: { decision: ExecutiveDecision | null; onOpen: () => void; answers?: ReleaseAnswersContext }) {
  if (!answers) return decision && <section className={`panel verdict-strip verdict-${tones[decision.verdict]}`} aria-label="Forecast verdict"><strong className="verdict-word">{decision.verdict}</strong><p>{decision.reasons[0]}</p><button type="button" className="button" onClick={onOpen}>See why</button></section>;
  const plan = decision?.plan ?? null; const go = (id: WorkspaceId, view?: string) => () => answers.onNavigate(id, view);
  const showNextAction = () => {
    const panel = document.querySelector<HTMLElement>('.action-panel'); if (!panel) return;
    panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // Focus the enabled primary button; without one (demo mode, or busy), the heading, which takes focus without scrolling again.
    const target = panel.querySelector<HTMLButtonElement>('.button-primary:not(:disabled)') ?? panel.querySelector<HTMLElement>('#action-title');
    if (target && target.tagName !== 'BUTTON') target.setAttribute('tabindex', '-1');
    target?.focus({ preventScroll: true });
  };
  // An error is announced once, under "Recommended next action". Here it is only referred to.
  const pending = answers.loading ? 'Calculating. The answer appears when the analysis finishes.' : answers.error ? 'Not known: the analysis did not finish. The reason is under “Recommended next action”.' : 'Not known yet: no analysis has run for this selection.';
  const rows: Array<{ id: string; question: string; answer: string; more?: { label: string; open: () => void } }> = [
    { id: 'safe', question: 'Is the release safe?', answer: decision ? `${decision.verdict}. Chance of meeting the deadline today: ${percent(decision.probability)}${decision.target === null ? '' : `, against a required ${percentText(decision.target)}`}.` : pending },
    { id: 'why', question: 'Why is it at risk?', answer: decision ? decision.reasons.slice(0, 2).join(' ') : answers.loading ? 'Calculating.' : 'The reasons come from the analysis.', more: decision ? { label: 'See why', open: onOpen } : undefined },
    { id: 'next', question: 'What should I do next?', answer: `${answers.nextAction.title.replace(/\.$/, '')}.${answers.nextAction.cta ? ' Use the button under “Recommended next action”.' : ''}`,
      // Before an analysis that button is usually below the fold. This one only leads to it: it scrolls the
      // single primary action into view and focuses it, and never acts itself (first-impression review).
      more: answers.nextAction.cta ? { label: 'Show me', open: showNextAction } : undefined },
    { id: 'gain', question: 'What improvement is expected?', answer: `${plan ? `${plan.label}: ${describeGain(plan, decision!.probability)} Modeled, not approved; nothing changes in Jira.` : decision?.view ? 'No tested plan meets the policy, so no improvement is promised.' : 'No change has been tested yet.'}${decision?.limitations?.length ? ` Main limitation: ${decision.limitations[0].replace(/\.?$/, '.')}` : ''}`,
      more: decision ? { label: plan ? 'Compare the plans' : 'Find recovery options', open: go('decision-lab', 'rescue') } : undefined },
    { id: 'verify', question: 'How can the decision be checked independently?', answer: `${decision?.approval ? `Approval: ${decision.approval} ` : ''}Create a Decision Passport. Anyone can check it offline with king-verify, without Jira, and a signed release evidence record can bind it to a commit and build.${answers.synthetic ? ' With synthetic data it shows only that these made-up inputs give this result.' : ''}`,
      more: { label: 'Open the Trust Center', open: go('decision-trust') } },
  ];
  const tone = decision ? tones[decision.verdict] : 'neutral';
  return <section className={`panel verdict-strip release-answers verdict-${tone}`} aria-label="Forecast verdict" aria-busy={answers.loading} data-testid="release-answers">
    <div className="release-answers-head"><strong className="verdict-word">{decision ? decision.verdict : answers.loading ? 'CALCULATING' : 'NOT ANALYSED'}</strong><span className="section-overline">Five questions before release</span></div>
    <ol className="release-answer-list">{rows.map((row) => <li key={row.id} data-question={row.id}>
      <h3>{row.question}</h3><p>{row.answer}</p>
      {row.more && <button type="button" className="button button-small" onClick={row.more.open}>{row.more.label}</button>}
    </li>)}</ol>
    <details className="help release-advanced"><summary>The mathematics behind these answers</summary>
      <p>Every answer above comes from the same seeded critical-path and Monte Carlo model. The full analysis stays one step away.</p>
      <div className="receipt-actions">
        <button type="button" className="button button-small" onClick={go('decision-lab', 'schedule')}>Schedule model</button>
        <button type="button" className="button button-small" onClick={go('decision-lab', 'intelligence')}>Decision intelligence and War Room</button>
        <button type="button" className="button button-small" onClick={go('decision-lab', 'history')}>History and accuracy</button>
        <button type="button" className="button button-small" onClick={go('command-center', 'brief')}>Decision brief</button>
      </div></details>
  </section>;
}

export function ExecutiveVerdict({ decision, policy, recovery }: { decision: ExecutiveDecision; policy: VerdictPolicyController; recovery: RecoveryController }) {
  const { plan, view } = decision; const basis = plan ? deadlineBasis(plan, decision.target) : null; const moved = deadlineMove(plan?.intervention ?? null);
  return <section className={`panel verdict verdict-${tones[decision.verdict]}`} aria-labelledby="verdict-title">
    <div className="section-overline">Forecast verdict for the current plan</div>
    <h2 id="verdict-title" className="verdict-word">{decision.verdict}</h2>
    <List items={decision.reasons} />
    <dl className="verdict-facts">
      <div><dt>Chance today</dt><dd>{percent(decision.probability)}</dd></div>
      <div><dt>Required chance</dt><dd>{decision.target === null ? 'Not set' : percentText(decision.target)}</dd></div>
      <div><dt>Original deadline</dt><dd>{decision.deadline ?? 'Not set'}</dd></div>
      <div><dt>Proposed deadline</dt><dd>{!plan ? 'No plan' : moved ? `${moved} business ${moved === 1 ? 'day' : 'days'} later` : 'Unchanged'}</dd></div>
    </dl>
    <div className="verdict-columns">
      <section aria-labelledby="verdict-plan"><h3 id="verdict-plan">{plan && !decision.deadline ? 'Recovery plan, compared by finish time' : 'Best supported recovery plan'}</h3>
        {plan ? <><p className="stage-lead">{plan.label}</p><p>{basis!.moved ? `On the later date the chance is ${percent(basis!.proposed)}. On the original date it is ${percent(basis!.original)}.` : describeGain(plan, decision.probability)} {plan.tradeOff}</p>{decision.interpretation?.note && <p className="muted">{decision.interpretation.note}</p>}{decision.verdict === 'INSUFFICIENT EVIDENCE' && decision.deadline && <p className="decision-warning">Resolve the evidence problems above before you use this plan.</p>}</>
          : <p>{!view ? 'No change has been tested yet. Open Release Rescue to compare options.' : !decision.interpretation ? 'The tested plans used another required chance. Search again.' : decision.interpretation.reason}{view?.optional && decision.interpretation ? ` “${view.optional.label}” would still improve the result, but it is optional.` : ''}</p>}
        <p><strong>Approval.</strong> {decision.approval} TeamGuard does not change the plan in Jira.</p>
        {view?.policy && decision.interpretation && view.policy.sentences.length > 0 && <><h3>Policy check</h3><List items={view.policy.sentences} /></>}</section>
      <section aria-labelledby="verdict-more"><h3 id="verdict-more">What would improve this decision</h3>{decision.improve.length ? <List items={decision.improve.slice(0, 4)} /> : <p>No missing input was found.</p>}</section>
    </div>
    {decision.rejected.length > 0 && <details className="help"><summary>Why the {plan ? 'other ' : ''}{decision.rejectedCount} tested plans were not chosen</summary><div><ul className="plain-list">{decision.rejected.map((item) => <li key={item.id}><strong>{item.label}</strong> ({item.probability === null ? `P80 finish ${item.p80Days.toFixed(1)} days` : percent(item.probability)}). {item.reason}</li>)}</ul>{decision.rejectedCount > decision.rejected.length && <p>These are the {decision.rejected.length} with the {decision.deadline ? 'highest chance' : 'earliest P80 finish'}. Release Rescue lists the rest.</p>}</div></details>}
    <details className="help"><summary>Limits of this evidence</summary><div><List items={decision.limitations} /><EvidenceQuality indicators={decision.indicators} headingId="verdict-quality" /></div></details>
    <details className="help"><summary>Change the policy</summary><div className="rescue-inputs">
      <label>Required chance for GO (%)<input type="number" min="0" max="100" step="5" value={recovery.inputs.target} onChange={(event) => recovery.update({ target: event.target.value })} /><small>Shared with Release Rescue. A change removes the tested plans.</small></label>
      <label>NO-GO below (%)<input type="number" min="0" max="100" step="5" value={policy.inputs.floor} onChange={(event) => policy.update({ floor: event.target.value })} /><small>Unless a supported plan reaches the required chance.</small></label>
      <label>Oldest evidence allowed (hours)<input type="number" min="1" max="8760" step="1" value={policy.inputs.age} onChange={(event) => policy.update({ age: event.target.value })} /><small>Does not apply to synthetic data.</small></label>
      <label className="check-field"><input type="checkbox" checked={policy.inputs.receipt} onChange={(event) => policy.update({ receipt: event.target.checked })} /><span>Require a verified receipt<small>Without one, the verdict is “insufficient evidence”.</small></span></label>
    </div></details>
    <p className="panel-foot">The verdict compares a model result with your limits. It is not a promise, and it approves nothing.</p>
  </section>;
}
