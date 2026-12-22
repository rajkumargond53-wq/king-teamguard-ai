import { useEffect, useState } from 'react';
import { PLAN_SCOPE_NOTE, planApprovalProblem, requiredPlanApprovals, type PlanPolicyOutcome, type PlanStatus } from '../../../../src/governance/plan-rules';
import { describeIntervention, percent, type Alternative } from '../lib/recoveryView';
import type { PlanView } from '../types';
import type { PlansController } from './usePlans';
import { MultiRoleApprovals } from '../governance/MultiRoleApprovals';

export const planStatusText: Record<PlanStatus, string> = { PENDING_APPROVAL: 'Waiting for approval', APPROVED: 'Modeled plan approved', REJECTED: 'Rejected', EXPIRED: 'Expired', STALE: 'Closed: evidence changed' };
export const eventText: Record<string, string> = { PLAN_PROPOSED: 'Proposed', PLAN_APPROVAL_RECORDED: 'Approval recorded', PLAN_REJECTED: 'Rejected', PLAN_STALE: 'Closed', PLAN_EXPIRED: 'Expired' };
const time = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** Saved proposals for modeled plans. Separate from the sandbox label workflow. */
export function PlanApprovals({ controller, onOpenRescue }: { controller: PlansController; onOpenRescue: () => void }) {
  const { plans, error, busy, load } = controller;
  return <section className="panel plan-approvals" aria-labelledby="plans-title" aria-busy={Boolean(busy) || (!plans && !error)}>
    <div className="panel-heading"><div><div className="section-overline">Recovery plans</div><h2 id="plans-title">Plan proposals and approvals</h2></div><span className="panel-tag">No Jira changes</span></div>
    <p className="panel-description">{PLAN_SCOPE_NOTE} Each proposal is tied to one forecast receipt.</p>
    {error && <p className="decision-error" role="alert">{error}</p>}
    {!plans && !error && <p role="status" className="loading-strip"><span className="spinner" /> Loading plan proposals…</p>}
    {busy && <p role="status" className="loading-strip"><span className="spinner" /> {busy}…</p>}
    {plans?.length === 0 && <div className="empty-inline">No plan has been proposed for a project you can browse. <button type="button" className="button button-small" onClick={onOpenRescue}>Open Release Rescue</button></div>}
    {plans && plans.length > 0 && <ol className="plan-list">{plans.map((plan) => <PlanItem key={plan.envelope.planId} plan={plan} controller={controller} />)}</ol>}
    {(plans || error) && <button type="button" className="button button-small" disabled={Boolean(busy)} onClick={() => void load()}>Reload list</button>}
  </section>;
}

function PlanItem({ plan, controller }: { plan: PlanView; controller: PlansController }) {
  const { envelope, viewer, status } = plan; const { busy, approve, reject, check, checks } = controller;
  const { label } = describeIntervention(envelope.request.change);
  const checked = checks[envelope.planId]; const expired = status === 'PENDING_APPROVAL' && Date.parse(envelope.expiresAt) <= Date.now();
  const probability = envelope.modeledOutcome.deadlineProbability;
  return <li className="plan-item">
    <div className="plan-head"><h3>{label}</h3><span className={`plan-status plan-${status.toLowerCase()}`}>{expired ? 'Expired' : planStatusText[status]}</span></div>
    <dl className="impact-list impact-row">
      <div><dt>{probability === null ? 'P80 finish' : 'Meets deadline'}</dt><dd>{probability === null ? `${envelope.baselineOutcome.p80Days.toFixed(1)} to ${envelope.modeledOutcome.p80Days.toFixed(1)} days` : `${percent(envelope.baselineOutcome.deadlineProbability)} to ${percent(probability)}`}<small>Modeled, total schedule</small></dd></div>
      <div><dt>Approvals</dt><dd>{plan.approvals.length} of {plan.required}<small>{viewer.isProposer ? 'You proposed this plan.' : 'Proposed by another person.'}</small></dd></div>
      <div><dt>Project</dt><dd>{envelope.projects.map(({ key }) => key).join(', ')}<small>{envelope.request.deadline ? `Deadline ${envelope.request.deadline.slice(0, 10)}` : 'No deadline'}</small></dd></div>
    </dl>
    <ApprovalTrack plan={plan} expired={expired} />
    {checked && <div role="status" className={checked.current ? 'plan-check' : 'decision-warning'}>{!checked.current && <strong>Stale recommendation. </strong>}{checked.reason} Checked {time(checked.checkedAt)}.{Boolean(checked.changes?.length) && <ul className="plain-list">{checked.changes!.map((item) => <li key={item}>{item}</li>)}</ul>}</div>}
    {status !== 'PENDING_APPROVAL' && <div className="receipt-actions"><button type="button" className="button" disabled={Boolean(busy)} onClick={() => void check(plan)}>Check current evidence</button></div>}
    {status === 'PENDING_APPROVAL' && <div className="receipt-actions">
      <button type="button" className="button button-primary" disabled={Boolean(busy) || !viewer.canApprove || expired} onClick={() => void approve(plan, label)}>Approve modeled plan</button>
      <button type="button" className="button" disabled={Boolean(busy) || !viewer.canReject} onClick={() => void reject(plan, label)}>Reject plan</button>
      <button type="button" className="button" disabled={Boolean(busy)} onClick={() => void check(plan)}>Check current evidence</button>
    </div>}
    {status === 'PENDING_APPROVAL' && viewer.blockedReason && <p className="panel-foot">{viewer.blockedReason}</p>}
    <MultiRoleApprovals subjectType="plan" subjectId={envelope.planId} />
    <details className="help"><summary>History and evidence</summary><div>
      <ol className="plan-history">{plan.history.map((item, index) => <li key={index}><time dateTime={item.at}>{time(item.at)}</time><span><b>{eventText[item.event] ?? item.event}</b> {item.detail}<small>Account {item.accountId}</small></span></li>)}</ol>
      <h4>Assumptions</h4><ul className="plain-list">{envelope.assumptions.map((item) => <li key={item}>{item}</li>)}</ul>
      <dl className="decision-hashes"><dt>Forecast receipt SHA-256</dt><dd><code>{envelope.receipt.mathematicalResultHash}</code></dd><dt>Evidence SHA-256</dt><dd><code>{envelope.evidenceFingerprint}</code></dd><dt>Plan SHA-256</dt><dd><code>{plan.digest}</code></dd><dt>Plan ID</dt><dd><code>{envelope.planId}</code></dd><dt>Seed</dt><dd>{envelope.request.seed}</dd><dt>Expires</dt><dd>{time(envelope.expiresAt)}</dd></dl>
    </div></details>
  </li>;
}

/** Where a proposal stands. Each step repeats what the server recorded, with its time. */
function ApprovalTrack({ plan, expired }: { plan: PlanView; expired: boolean }) {
  const { status, history, required } = plan; const at = (event: string, index = 0) => history.filter((item) => item.event === event)[index]?.at ?? null;
  const ended = status === 'REJECTED' ? 'Rejected' : status === 'STALE' ? 'Closed: evidence changed' : status === 'EXPIRED' || expired ? 'Expired' : null;
  const steps = [{ title: 'Proposed', at: at('PLAN_PROPOSED'), done: true }, ...Array.from({ length: required }, (_, index) => ({ title: required > 1 ? `Approval ${index + 1} of ${required}` : 'Approval', at: at('PLAN_APPROVAL_RECORDED', index), done: index < plan.approvals.length })),
    ended ? { title: ended, at: history.at(-1)?.at ?? null, done: true, bad: true } : { title: 'Modeled plan approved', at: null, done: status === 'APPROVED' }] as Array<{ title: string; at: string | null; done: boolean; bad?: boolean }>;
  return <ol className="approval-track" aria-label="Approval progress">{steps.map((step) => <li key={step.title} className={step.bad ? 'track-ended' : step.done ? 'track-done' : ''}><strong>{step.title}</strong><small>{step.bad && expired && status === 'PENDING_APPROVAL' ? time(plan.envelope.expiresAt) : step.at ? time(step.at) : step.done ? 'Done' : ended ? 'Not given' : 'Waiting'}</small></li>)}</ol>;
}

const cast = ['Delivery lead', 'Release manager', 'Security lead'] as const;

/**
 * Practice the approval rules with invented people. It uses the live rules, but it
 * stays in this component's memory: no request is sent and nothing is saved.
 */
export function ApprovalRehearsal({ plan, receiptHash, onProve }: { plan: Alternative; receiptHash: string; onProve: () => void }) {
  type Practice = { status: PlanStatus; proposedBy: string; approvedBy: string[]; expiresAt: string };
  const [practice, setPractice] = useState<Practice | null>(null);
  const [message, setMessage] = useState('');
  const identity = `${receiptHash}:${plan.id}:${JSON.stringify(plan.intervention)}`;
  // New evidence needs a new proposal, here as in the live workflow.
  useEffect(() => { setPractice(null); setMessage(''); }, [identity]);
  const needed = requiredPlanApprovals(plan.policy.outcome as PlanPolicyOutcome);
  const start = () => { setPractice({ status: 'PENDING_APPROVAL', proposedBy: cast[0], approvedBy: [], expiresAt: new Date(Date.now() + 86_400_000).toISOString() }); setMessage(`${cast[0]} proposed the plan.`); };
  const sign = (person: string) => {
    if (!practice) return;
    const problem = planApprovalProblem(practice, person, Date.now());
    if (problem) return setMessage(`${person}: refused. ${problem.message}`);
    const approvedBy = [...practice.approvedBy, person]; const done = approvedBy.length >= needed;
    setPractice({ ...practice, approvedBy, status: done ? 'APPROVED' : 'PENDING_APPROVAL' });
    setMessage(`${person}: approval counted, ${approvedBy.length} of ${needed}.`);
  };
  return <section className="panel rehearsal" aria-labelledby="rehearsal-title">
    <div className="panel-heading"><div><div className="section-overline">Rehearsal</div><h2 id="rehearsal-title">Practice the approval rules</h2></div><span className="panel-tag">Synthetic · not saved</span></div>
    <p className="panel-description">These people are invented. The rules are the ones the live workflow enforces.</p>
    {!practice ? <button type="button" className="button button-primary" onClick={start}>Start approval rehearsal</button> : <>
      <div className="plan-head"><h3>{plan.label}</h3><span className={`plan-status plan-${practice.status.toLowerCase()}`}>{practice.status === 'APPROVED' ? 'Rehearsal approved' : planStatusText[practice.status]}</span></div>
      <p className="panel-foot">Tied to forecast receipt <code>{receiptHash.slice(0, 16)}…</code></p>
      <div className="receipt-actions">{cast.map((person) => <button key={person} type="button" className="button" disabled={practice.status !== 'PENDING_APPROVAL'} onClick={() => sign(person)}>Approve as {person}</button>)}</div>
      {practice.status === 'APPROVED' && <><p className="panel-description">{PLAN_SCOPE_NOTE}</p><button type="button" className="button button-primary" onClick={onProve}>Check the evidence</button></>}
    </>}
    <p role="status">{message}</p>
  </section>;
}
