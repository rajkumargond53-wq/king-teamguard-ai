import { useState } from 'react';
import type { CheckedPlan, PolicyView } from '../lib/policyView';
import { Help } from './SubNav';

const words: Record<string, string> = { SATISFIED: 'Met', VIOLATED: 'Not met', UNKNOWN: 'No evidence', CONFLICT: 'Conflict' };
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const people = (count: number) => count === 1 ? 'One person' : count === 2 ? 'Two people' : `${count} people`;

export function PlanCard({ plan }: { plan: CheckedPlan }) {
  return <section className="policy-plan" aria-label={plan.eligible ? 'Eligible plan' : 'Withheld plan'}>
    <p><span className={`plan-status ${plan.eligible ? 'plan-approved' : 'plan-stale'}`}>{plan.eligible ? 'Eligible' : 'Withheld'}</span></p>
    <p className="policy-name">{plan.label}</p>
    <dl className="impact-list"><div><dt>Simulated result</dt><dd>{sentence(plan.measure.replace(/^a /, ''))}</dd></div>
      <div><dt>Policy</dt><dd className="plain-value">{plan.eligible ? 'It passes every rule, so it may be put forward.' : plan.reasons.join(' ')}</dd></div>
      <div><dt>Approval</dt><dd className="plain-value">{plan.eligible ? `Not given yet. ${people(plan.approvals)} other than the proposer must approve it.` : 'It cannot be proposed for approval while it is withheld.'}</dd></div></dl>
  </section>;
}

/** Every rule for one plan: what it needs, what the evidence shows, and what follows. */
export function PolicyTrace({ policy, name }: { policy: Pick<PolicyView, 'plans' | 'heldBack' | 'chosen'>; name: string }) {
  const first = policy.heldBack ?? policy.chosen ?? policy.plans[0]; const [picked, setPicked] = useState<string | null>(null);
  const plan = policy.plans.find((item) => item.id === picked) ?? first; if (!plan) return <p className="muted">No plan was checked.</p>;
  return <div className="policy-trace">
    <label className="policy-pick">Plan<select value={plan.id} onChange={(event) => setPicked(event.target.value)}>{policy.plans.map((item) => <option key={item.id} value={item.id}>{item.eligible ? 'Eligible' : 'Withheld'}: {item.label}</option>)}</select></label>
    <div className="table-scroll" role="group" aria-label={name} tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Rule</th><th scope="col">Result</th><th scope="col">Needed and found</th></tr></thead>
      <tbody>{plan.rows.map((row) => <tr key={row.ruleId}><th scope="row">{row.title}<small className="cell-note"><code>{row.ruleId}</code> · {row.policyVersion}</small></th>
        {/* Nobody can have approved a plan that was only just tested, so that is no failure. */}
        <td><strong>{row.outcome === null ? 'Does not apply' : row.stage === 'authorization' && row.outcome === 'VIOLATED' ? 'Still needed' : words[row.outcome]}</strong><small className="cell-note">{row.reason}</small></td>
        <td>{sentence(row.expected)}<small className="cell-note">Found: {row.observed}</small></td></tr>)}</tbody></table></div>
    <dl className="decision-hashes"><dt>Trace SHA-256</dt><dd><code>{plan.digest}</code></dd></dl>
  </div>;
}

export function PolicyCheck({ policy, expired }: { policy: PolicyView; /** Set when the evidence became too old after the search. */ expired: string | null }) {
  const { heldBack, chosen, summary, review } = policy;
  return <section className="panel policy-check" aria-labelledby="policy-check-title">
    <div className="panel-heading"><div><div className="section-overline">Policy check</div><h2 id="policy-check-title">{chosen ? 'One plan may be put forward' : 'No plan is put forward'}</h2></div><span className="panel-tag">{policy.plans.length} plans checked</span></div>
    <p className="panel-description">The chance is what the model expects. The policy says whether a plan may be put forward. A high chance never overrides a rule.</p>
    {expired && <p className="decision-warning" role="status">{expired}</p>}
    {(heldBack || chosen) && <div className="policy-plans">{heldBack && <PlanCard plan={heldBack} />}{chosen && <PlanCard plan={chosen} />}</div>}
    <p className={review.problems.length || review.report.conflicts.length ? 'decision-warning' : 'panel-description'}>{summary.coverage} {summary.conflicts}</p>
    <details className="help"><summary>Every rule, plan by plan</summary><PolicyTrace policy={policy} name="Policy rules in Release Rescue" /></details>
    <Help label="What does this check prove?"><p>It proves that these rules were applied to these facts. Missing evidence never counts as a pass, and no limit you set can switch off a built-in rule.</p><p>It does not prove that the rules are the right ones, that a recorded reason is true, or that the forecast is accurate.</p></Help>
  </section>;
}
