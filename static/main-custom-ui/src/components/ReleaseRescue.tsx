import { useEffect, useState, type ReactNode } from 'react';
import { percentText } from '../../../../src/quant/interpretation';
import { deadlineBasis, deadlineMove, percent, signed, type Alternative, type RecoveryView } from '../lib/recoveryView';
import type { WorkspaceId } from '../lib/workspaces';
import { ForecastComparison } from './ForecastComparison';
import { OutcomeComparison } from './OutcomeComparison';
import { withheldByAge } from '../lib/policyView';
import { planStatusText } from './PlanApprovals';
import { PolicyCheck } from './PolicyCheck';
import { ReceiptVerification } from './ReceiptPanels';
import { Help } from './SubNav';
import { Waiting } from './Waiting';
import type { DecisionLabController } from './useDecisionLab';
import type { PlansController } from './usePlans';
import type { RecoveryController } from './useRecovery';

const approvalText = (outcome: string) => outcome === 'REQUIRE_DUAL_APPROVAL' ? 'Two people must approve it.' : 'One person must approve it.';

/** Detect, predict, rescue, govern and prove, in one pass over one evidence snapshot. */
export function ReleaseRescue({ lab, recovery, plans, onNavigate }: { lab: DecisionLabController; recovery: RecoveryController; plans: PlansController; onNavigate: (id: WorkspaceId) => void }) {
  const { view } = recovery;
  const analysis = lab.visibleAnalysis;
  const expired = view?.policy && view.plan ? withheldByAge(view.policy, view.plan.id, view.analysis.capturedAt, Date.now()) : null;
  return <div className="rescue">
    <RescueSetup lab={lab} recovery={recovery} />
    {analysis && analysis.state !== 'complete' && <section className="panel" aria-labelledby="rescue-blocked"><h2 id="rescue-blocked">Recovery options need complete evidence</h2>
      <p className="panel-description">The engine returned the state “{analysis.state.replaceAll('-', ' ')}”, so no proposal was calculated.</p>
      <ul className="plain-list">{analysis.validationIssues.slice(0, 6).map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>
    </section>}
    {view ? <>
      <DetectAndPredict view={view} />
      <RescueOptions view={view} />
      {view.policy && <PolicyCheck policy={view.policy} expired={expired} />}
      <GovernAndProve view={view} expired={expired} lab={lab} plans={plans} onNavigate={onNavigate} />
    </> : !analysis && !lab.loading && <section className="panel empty-inline">Choose what the team could change, then select “Find recovery options”. Nothing is written to Jira.</section>}
  </div>;
}

function RescueSetup({ lab, recovery }: { lab: DecisionLabController; recovery: RecoveryController }) {
  const { inputs, update, problem } = recovery;
  const keys = lab.editorIssues;
  // The section opens once when an overlap needs a reason, and then belongs to the
  // user. Editing any field drops the result, which must not close it mid-sentence.
  const [overlapOpen, setOverlapOpen] = useState(false); const heldBackId = recovery.view?.heldBack?.id;
  useEffect(() => { if (heldBackId) setOverlapOpen(true); }, [heldBackId]);
  return <section className="panel" aria-labelledby="rescue-title">
    <div className="panel-heading"><div><div className="section-overline">Release Rescue</div><h2 id="rescue-title">What could the team change?</h2></div><span className="panel-tag">Read-only</span></div>
    <p className="panel-description">TeamGuard tests each change on the same simulated runs. You decide which changes are realistic.</p>
    <div className="rescue-inputs">
      <label>Deadline (UTC)<input type="date" value={lab.deadline} onChange={(event) => { lab.invalidateAnalysis(); lab.setDeadline(event.target.value); }} /><small>Without a date, plans are compared by finish time.</small></label>
      <label>Required chance of meeting it (%)<input type="number" min="0" max="100" step="5" value={inputs.target} onChange={(event) => update({ target: event.target.value })} /><small>A plan below this is never recommended.</small></label>
      <label>Finish one task sooner (days)<input type="number" min="0" max="30" step="0.5" value={inputs.shortenDays} onChange={(event) => update({ shortenDays: event.target.value })} /><small>0 leaves this out.</small></label>
      <label>Move the deadline (days)<input type="number" min="0" max="365" step="1" value={inputs.extendDays} onChange={(event) => update({ extendDays: event.target.value })} /><small>0 leaves this out.</small></label>
      <label>Approval<select value={inputs.approval} onChange={(event) => update({ approval: event.target.value as 'human' | 'dual' })}><option value="human">One person</option><option value="dual">Two people</option></select><small>Every plan needs approval.</small></label>
      <label className="check-field"><input type="checkbox" checked={inputs.allowParallel} onChange={(event) => update({ allowParallel: event.target.checked })} /><span>Consider overlapping critical work<small>Tests starting a task before its blocker finishes.</small></span></label>
      <label className="check-field"><input type="checkbox" checked={inputs.combine} onChange={(event) => update({ combine: event.target.checked })} /><span>Test changes together<small>Simulates pairs and groups of three as one plan.</small></span></label>
    </div>
    <details className="help"><summary>Issues that may be deferred ({inputs.optionalKeys.length})</summary><div>
      {keys.length ? <><p>Only issues you select here can be proposed for deferral. An issue that blocks required work is refused.</p><div className="check-grid">{keys.map((issue) => <label key={issue.key} className="check-field"><input type="checkbox" checked={inputs.optionalKeys.includes(issue.key)} onChange={(event) => update({ optionalKeys: event.target.checked ? [...inputs.optionalKeys, issue.key] : inputs.optionalKeys.filter((key) => key !== issue.key) })} /><span><b>{issue.key}</b> {issue.summary}</span></label>)}</div></>
        : <p>{inputs.optionalKeys.length ? `${inputs.optionalKeys.join(', ')}. ` : ''}The issue list appears after the first analysis.</p>}
    </div></details>
    {inputs.allowParallel && <details className="help overlap-evidence" open={overlapOpen} onToggle={(event) => setOverlapOpen(event.currentTarget.open)}><summary>Why the work can overlap ({Object.values(inputs.overlaps).filter((text) => text.trim()).length} confirmed)</summary><div>
      <p>A blocking link usually has a technical reason. TeamGuard tests what happens without it, but recommends the change only when you record why the overlap is possible. TeamGuard cannot check your reason.</p>
      {recovery.overlapLinks.length ? recovery.overlapLinks.map((link) => { const [before, after] = link.split('>'); return <label key={link} className="overlap-field"><span><b>{after}</b> can start before <b>{before}</b> finishes, because</span><input type="text" maxLength={300} value={inputs.overlaps[link] ?? ''} placeholder="Blank means not confirmed" onChange={(event) => update({ overlaps: { ...inputs.overlaps, [link]: event.target.value } })} /></label>; }) : <p>The links appear here after the first search.</p>}
    </div></details>}
    {problem && <p className="decision-error" role="alert">{problem}</p>}
    {lab.error && <p className="decision-error" role="alert">{lab.error}</p>}
    <div className="rescue-run"><button type="button" className="button button-primary" disabled={!lab.live || !lab.projectKeys.length || lab.loading} onClick={recovery.find}>{lab.loading ? 'Calculating…' : 'Find recovery options'}</button>
      {lab.loading && <Waiting label="Reading the issues and testing changes…" onStop={lab.invalidateAnalysis} />}
      {!lab.live && <small className="muted">Live analysis is off in demo mode.</small>}</div>
    <Help label="How are options chosen?"><p>The engine ranks tasks by how much a shorter duration moves the median finish, and finds links that hold back critical work. It then runs each change separately, with up to 12 changes per search. Effects of separate changes do not add up.</p><p>Combinations get their own simulation on the same runs, with up to 28 per search, or up to 56 when some overlaps are not confirmed. One is recommended only when no single change meets your limits, or when the only one that does is a later deadline.</p><p>The search covers these changes only. It is not a guarantee that no better plan exists.</p></Help>
  </section>;
}

function Stage({ number, name, title, tag, children }: { number: number; name: string; title: string; tag?: string; children: ReactNode }) {
  const id = `stage-${name.toLowerCase()}`;
  return <section className="panel stage" aria-labelledby={id}><div className="panel-heading"><div><div className="section-overline">{number}. {name}</div><h2 id={id}>{title}</h2></div>{tag && <span className="panel-tag">{tag}</span>}</div>{children}</section>;
}

function DetectAndPredict({ view }: { view: RecoveryView }) {
  const { analysis, baseline, target } = view;
  const { deadlineProbability, p50Days, p80Days, p95Days } = baseline.outcome;
  const { criticality, excludedDoneIssues } = analysis.recovery!;
  const summaries = new Map(analysis.evidence.issues.map((issue) => [issue.key, issue.summary]));
  const critical = new Set(analysis.cpm?.state === 'computed' ? analysis.cpm.nodeTimings.filter((node) => node.critical).map((node) => node.issueKey) : []);
  const links = analysis.evidence.dependencies.filter((edge) => critical.has(edge.predecessor) && critical.has(edge.successor));
  const left = analysis.remaining?.deadlineSuccessProbability ?? null;
  const belowTarget = deadlineProbability !== null && target !== null && deadlineProbability < target;
  const remainingMeets = belowTarget && left !== null && left >= target;
  const title = deadlineProbability === null ? 'No deadline to compare against' : belowTarget ? 'The current plan is below your target' : target === null ? 'Current chance of meeting the deadline' : 'The current plan meets your target';
  return <div className="stage-pair">
    <Stage number={1} name="Detect" title={title} tag={`${analysis.graph.nodeCount} issues`}>
      <p className={`stage-figure ${belowTarget ? 'tone-critical' : ''}`}>{deadlineProbability === null ? `${p80Days.toFixed(1)} days` : percent(deadlineProbability)}</p>
      <p className="muted">{deadlineProbability === null ? 'Set a deadline to calculate the chance of meeting it. 80% of runs finish within this time.' : `of ${baseline && analysis.monteCarlo!.runCount.toLocaleString('en-US')} runs finish by ${analysis.evidence.deadline!.slice(0, 10)}${target === null ? '.' : `. Your target is ${percentText(target)}.`}`}</p>
      <ForecastComparison analysis={analysis} />
      {analysis.remaining && <p className="panel-description">The figure above and the changes below use the total modeled schedule.{remainingMeets && ' Counting only open work, the plan already meets your target. Check the remaining estimates before you change the plan.'}</p>}
      <h3>Links between critical tasks</h3>
      {links.length ? <ul className="plain-list">{links.slice(0, 8).map((edge) => <li key={`${edge.predecessor}-${edge.successor}`}><b>{edge.predecessor}</b> blocks <b>{edge.successor}</b></li>)}</ul> : <p className="muted">No critical task is blocked by another.</p>}
      {links.length > 8 && <p className="muted">{links.length - 8} more are in the schedule model.</p>}
      {excludedDoneIssues > 0 && <p className="panel-foot">{excludedDoneIssues} completed {excludedDoneIssues === 1 ? 'issue is' : 'issues are'} never proposed for change.</p>}
    </Stage>
    <Stage number={2} name="Predict" title="Which tasks drive the finish date" tag={`P50 ${p50Days.toFixed(1)} · P80 ${p80Days.toFixed(1)} · P95 ${p95Days.toFixed(1)} days`}>
      {criticality.state === 'computed' ? <>
        <table className="data-table criticality"><thead><tr><th scope="col">Task</th><th scope="col">Critical in</th>{criticality.lateRunCount !== null && <th scope="col">In late runs</th>}</tr></thead>
          <tbody>{criticality.items.filter((item) => item.criticalityIndex > 0).slice(0, 8).map((item) => <tr key={item.issueKey}><td><b>{item.issueKey}</b><span>{summaries.get(item.issueKey)}</span></td><td><div className="meter" aria-hidden="true"><i style={{ width: `${item.criticalityIndex * 100}%` }} /></div>{percent(item.criticalityIndex)}</td>{criticality.lateRunCount !== null && <td>{item.lateRunCriticality === null ? 'No late runs' : percent(item.lateRunCriticality)}</td>}</tr>)}</tbody></table>
        <Help label="What does “critical in” mean?"><p>It is the share of simulated runs in which a task has no slack. {criticality.lateRunCount !== null && `The last column uses only the ${criticality.lateRunCount} runs that miss the deadline.`} With {criticality.runCount.toLocaleString('en-US')} runs, the standard error is at most {(criticality.maxStandardError * 100).toFixed(1)} percentage points.</p><p>This describes the model. It does not prove that a task will cause a delay.</p></Help>
      </> : <p className="muted">Not available: {criticality.reason}</p>}
    </Stage>
  </div>;
}

function Change({ plan }: { plan: Alternative }) {
  if (plan.probabilityPoints !== null) return <>{signed(plan.probabilityPoints)} points</>;
  return <>{signed(plan.p80Change)} days</>;
}

function RescueOptions({ view }: { view: RecoveryView }) {
  const { plan: recommended, closest, baseline, alternatives, combined, baselineRecommended, skipped, target, decision, optional } = view;
  const shown = recommended ?? closest;
  const together = recommended?.intervention?.kind === 'combined'; const moved = deadlineMove(shown?.intervention ?? null);
  const currency = (view.analysis.phase4a!.result as any).evidence?.costEvidence?.currency;
  const basis = shown ? deadlineBasis(shown, target) : null;
  return <Stage number={3} name="Rescue" title={decision.title} tag={`${alternatives.length + (combined?.plans.length ?? 0)} tested`}>
    <p className={view.search.state === 'complete' ? 'panel-description' : 'decision-warning'} role="status"><strong>{view.search.label}.</strong> {view.search.detail}</p>
    {view.heldBack && <p className="decision-warning">{recommended ? 'Not recommended: ' : ''}“{view.heldBack.label}” would reach {view.heldBack.outcome.deadlineProbability === null ? `a P80 finish of ${view.heldBack.outcome.p80Days.toFixed(1)} days` : percent(view.heldBack.outcome.deadlineProbability)}. Nobody has recorded why {view.heldBack.needsConfirmation.map((link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', or why ')}. Ask both teams, then add the reason above.</p>}
    {recommended && <><p className="stage-lead">{recommended.label}</p>{(decision.note || recommended.probabilityPoints === 0) && <p className="panel-description">{decision.reason} {decision.note}</p>}</>}
    {recommended && basis?.moved && target !== null && <p className={basis.meetsOriginal ? 'panel-description' : 'decision-warning'}>{basis.meetsOriginal ? 'This meets your target on the original date as well as the later one.' : 'This meets your target on the later date only. It does not meet it on the original date.'}</p>}
    {together && <p className="panel-description">{view.onlyLaterDate ? 'The only single change that meets your limits is a later deadline. This combination keeps the date.' : 'No single change meets your limits.'} These changes were simulated together as one plan. This is not a sum of separate effects.</p>}
    {!recommended && !baselineRecommended && !view.heldBack && <p className="panel-description">{closest ? <>The closest result is “{closest.label}”{closest.outcome.deadlineProbability !== null && target !== null && <>, at {percent(closest.outcome.deadlineProbability)} against a target of {percentText(target)}</>}. It is shown for information and is not a recommendation.</> : 'None of the tested changes improves the modeled finish.'}</p>}
    {baselineRecommended && <p className="panel-description">{decision.reason}{optional && ` “${optional.label}” would still improve the result, but it is optional.`}</p>}
    {shown && <div className="stage-split"><OutcomeComparison baseline={baseline.outcome} changed={shown.outcome} changedLabel={recommended ? 'Recommended' : 'Closest result'} />
      <dl className="impact-list">
        <div><dt>Expected improvement</dt><dd><Change plan={shown} />{shown.probabilityPoints !== null && <small>P80 finish {signed(shown.p80Change)} days</small>}</dd></div>
        {moved > 0 && <div><dt>Deadline moved</dt><dd>{moved} business {moved === 1 ? 'day' : 'days'} later<small>Against the original date: {percent(shown.originalDeadlineProbability ?? null)}</small></dd></div>}
        <div><dt>Cost</dt><dd>{shown.costImpact === null ? 'Not assessed' : `${currency ?? ''} ${shown.costImpact}`}{shown.costImpact === null && <small>No cost evidence was supplied.</small>}</dd></div>
        <div><dt>Uncertainty</dt><dd>{shown.outcome.p50Days.toFixed(1)} to {shown.outcome.p95Days.toFixed(1)} days<small>P50 to P95 finish</small></dd></div>
        <div><dt>Why it was tested</dt><dd className="plain-value">{shown.basis}</dd></div>
        <div><dt>Trade-off</dt><dd className="plain-value">{shown.tradeOff}</dd></div>
      </dl></div>}
    {alternatives.length > 0 && <><h3 id="tested-changes">Every tested change, each run on its own</h3><PlanTable labelledBy="tested-changes" baseline={baseline} plans={alternatives} recommended={recommended} target={target} /></>}
    {combined && <><h3 id="tested-combinations">Combinations, each simulated as one plan</h3>
      {combined.withheldReason && <p className="panel-description">No combination is recommended. {combined.withheldReason}</p>}
      {combined.plans.length > 0 && <PlanTable labelledBy="tested-combinations" baseline={baseline} plans={topCombinations(combined.plans, recommended)} recommended={recommended} target={target} />}
      {combined.plans.length > SHOWN_COMBINATIONS && <p className="panel-foot">Showing {SHOWN_COMBINATIONS} of {combined.plans.length} tested combinations.</p>}
      {combined.refused.length > 0 && <p className="panel-foot">{combined.refused.length} {combined.refused.length === 1 ? 'combination was' : 'combinations were'} refused. {[...new Set(combined.refused.map((item) => item.reason))].join(' ')}</p>}</>}
    {skipped.length > 0 && <p className="panel-foot">Not tested: {skipped.map((item) => `${item.id}. ${item.reason}`).join(' ')}</p>}
  </Stage>;
}

const SHOWN_COMBINATIONS = 8;
/** The engine already ranks combinations by schedule. Keep the recommended one in view. */
const topCombinations = (plans: Alternative[], recommended: Alternative | null) => {
  const top = plans.slice(0, SHOWN_COMBINATIONS);
  return recommended && plans.includes(recommended) && !top.includes(recommended) ? [recommended, ...top.slice(0, -1)] : top;
};

/** "Met" alone would hide that a plan succeeds only because the date moved. */
function limitsText(plan: Alternative, target: number | null) {
  const basis = deadlineBasis(plan, target);
  return !plan.meetsPolicy ? 'Not met' : basis.moved && basis.meetsOriginal === false ? 'Met on the later date only' : 'Met';
}

function PlanTable({ labelledBy, baseline, plans, recommended, target }: { target: number | null; labelledBy: string; baseline: RecoveryView['baseline']; plans: Alternative[]; recommended: Alternative | null }) {
  return <div className="table-scroll" role="group" aria-labelledby={labelledBy} tabIndex={0}><table className="data-table" aria-labelledby={labelledBy}><thead><tr><th scope="col">Change</th><th scope="col">Meets deadline</th><th scope="col">Difference</th><th scope="col">P80 finish</th><th scope="col">Your limits</th></tr></thead><tbody>
    <tr><td>Current plan</td><td>{percent(baseline.outcome.deadlineProbability)}</td><td>—</td><td>{baseline.outcome.p80Days.toFixed(1)} days</td><td>{baseline.policy.outcome === 'DENY' ? 'Not met' : 'Met'}</td></tr>
    {plans.map((plan) => <tr key={plan.id} className={plan === recommended ? 'row-recommended' : ''}><td>{plan.label}{plan === recommended && <span className="row-tag">Recommended</span>}</td><td>{percent(plan.outcome.deadlineProbability)}{deadlineMove(plan.intervention) > 0 && <small className="cell-note">Later date. Original date: {percent(plan.originalDeadlineProbability ?? null)}</small>}</td><td><Change plan={plan} /></td><td>{plan.outcome.p80Days.toFixed(1)} days</td><td title={plan.policy.reasons.join(' ')}>{limitsText(plan, target)}{plan.needsConfirmation.length > 0 && <small className="cell-note">Overlap not confirmed</small>}</td></tr>)}
  </tbody></table></div>;
}

function GovernAndProve({ view, expired, lab, plans, onNavigate }: { view: RecoveryView; expired: string | null; lab: DecisionLabController; plans: PlansController; onNavigate: (id: WorkspaceId) => void }) {
  const { currentReceipt, currentReceiptJson } = lab;
  const { plan } = view; const saved = plan && plans.proposalFor(plan);
  return <div className="stage-pair">
    <Stage number={4} name="Govern" title={plan ? approvalText(plan.policy.outcome) : 'Nothing to approve'}>
      <p className="panel-description">{plan ? `${plan.policy.reasons.join(' ')} TeamGuard does not change the schedule, dependencies or scope in Jira. After approval, the team makes the change.` : `${view.decision.reason} No approval is requested.`}</p>
      {saved && <p role="status"><span className={`plan-status plan-${saved.status.toLowerCase()}`}>{planStatusText[saved.status]}</span> {saved.approvals.length} of {saved.required} approvals.</p>}
      {plans.enabled && plans.error && <p className="decision-error" role="alert">{plans.error}</p>}
      <div className="receipt-actions">{plan && plans.enabled && !saved && <button type="button" className="button button-primary" disabled={Boolean(plans.busy) || lab.loading || !currentReceipt || expired !== null} onClick={() => void plans.propose(plan)}>{plans.busy === 'Propose plan' ? 'Proposing…' : 'Propose for approval'}</button>}
        <button type="button" className="button" onClick={() => onNavigate('governance-execution')}>Open Governance &amp; Execution</button></div>
      <p className="panel-foot">The only Jira change TeamGuard can make is a reversible label on a sandbox issue. It is separate from this proposal.</p>
    </Stage>
    <Stage number={5} name="Prove" title={currentReceipt ? 'Receipt ready to check' : 'Receipt not available'}>
      {currentReceipt ? <dl className="decision-hashes"><dt>Forecast receipt SHA-256</dt><dd>Covers the current plan: inputs, critical path and simulation. <code>{currentReceipt.mathematicalResultHash}</code></dd>{view.digest && <><dt>Proposal evidence SHA-256</dt><dd>Covers the tested changes, limits and recommendation. <code>{view.digest}</code></dd></>}</dl> : <p className="muted">The evidence was too large for a receipt.</p>}
      {currentReceipt && <div className="receipt-actions"><button type="button" className="button" disabled={!lab.live || lab.loading} onClick={() => lab.runReceiptVerification('current', currentReceiptJson)}>Verify receipt</button><button type="button" className="button" onClick={() => onNavigate('decision-trust')}>Open Trust Center</button></div>}
      <ReceiptVerification lab={lab} source="current" />
      <p className="panel-foot">Hashes show whether content changed. They are not signatures, and they do not prove an estimate is accurate.</p>
    </Stage>
  </div>;
}
