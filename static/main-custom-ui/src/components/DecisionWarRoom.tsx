import { useEffect, useRef, useState } from 'react';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
import type { IntelligenceResult } from '../../../../src/quant/intelligence';
import { analyzeDecisionAssurance, type DecisionAssuranceResult } from '../../../../src/quant/decision-assurance';
import { DecisionAssuranceEvidence } from './DecisionAssuranceEvidence';
import { sourceBasis, twinComparison, type TwinBasis, type TwinRole } from '../../../../src/quant/twin-comparison';

const probability = (value: number | null) => value === null ? 'Unavailable' : `${(100 * value).toFixed(1)}%`;
const days = (value: number | null) => value === null ? 'Unavailable' : `${value.toFixed(2)} business days`;
const CLASS_TEXT = { ROBUST_ELIGIBLE: 'Robust eligible', NOMINALLY_ELIGIBLE: 'Nominally eligible only' } as const;
const TWIN_ROLE: Record<TwinRole, string> = { baseline: 'Original baseline', nominal: 'Best nominally eligible', robust: 'Best robust eligible', hypothetical: 'Your hypothetical' };
const TWIN_CLASS = { ...CLASS_TEXT, NOT_ELIGIBLE: 'Not policy-eligible' } as const;
const BASIS_TEXT: Record<TwinBasis, string> = { 'jira-evidence': 'Jira evidence', 'synthetic-scenario': 'Synthetic scenario', 'historical-snapshot': 'Historical snapshot', 'hypothetical-change': 'Hypothetical' };
/** The sentence under the twin heading: what the unchanged plan is, from the source metadata. */
const SOURCE_TEXT: Record<Exclude<TwinBasis, 'hypothetical-change'>, string> = {
  'jira-evidence': 'Only the original baseline is Jira evidence, read with your permissions; every other row applies a hypothetical change to it and changes nothing in Jira.',
  'synthetic-scenario': 'Nothing in this table comes from Jira: the baseline is the bundled synthetic scenario, and every other row applies a hypothetical change to it.',
  'historical-snapshot': 'The baseline is a saved historical snapshot, not a current read of Jira; every other row applies a hypothetical change to it.',
};
/** The challenge introduction, from the same source metadata as the twin table, so synthetic data is never called Jira evidence. */
const INTRO_TEXT: Record<Exclude<TwinBasis, 'hypothetical-change'>, { separate: string; source: (capturedAt: string) => string }> = {
  'jira-evidence': { separate: 'Jira evidence stays separate from hypothetical changes.', source: capturedAt => `Uses the current authorized snapshot, ${capturedAt}.` },
  'synthetic-scenario': { separate: 'This is a synthetic scenario, not Jira data; every changed plan is hypothetical.', source: capturedAt => `Uses the bundled synthetic scenario (timestamp ${capturedAt}). Nothing is read from Jira.` },
  'historical-snapshot': { separate: 'The saved historical snapshot stays separate from hypothetical changes.', source: capturedAt => `Uses a saved historical snapshot from ${capturedAt}, not a current Jira read.` },
};
const short = (value: number | null) => value === null ? '—' : value.toFixed(2);
/** Whole days between the snapshot and now, for the freshness line. Never negative. */
const ageDays = (iso: string) => { const time = Date.parse(iso); return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 86_400_000)) : null; };

/** An explicit, browser-local challenge of an already authorized ADI snapshot. No writes or approval routes. */
export function DecisionWarRoom({ input, intelligence }: { input: IntelligenceInput; intelligence: IntelligenceResult }) {
  const [result, setResult] = useState<DecisionAssuranceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [selected, setSelected] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setResult(null); setProblem(''); setBusy(false); setSelected('');
    return () => { generation.current += 1; };
  }, [input, intelligence.inputDigest]);
  const challenge = async () => {
    const request = ++generation.current;
    setResult(null); setProblem(''); setBusy(true);
    // Let the loading state paint before the bounded, pure calculation starts.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (request !== generation.current) return;
    try {
      const next = await analyzeDecisionAssurance(input, { budgetMs: 2000 });
      if (request === generation.current) {
        setResult(next);
        setSelected(next.recommendedId ?? next.plans[0]?.id ?? '');
      }
    } catch {
      if (request === generation.current) setProblem('The challenge could not complete. Recompute the current analysis before retrying.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const byId = new Map(result?.plans.map(plan => [plan.id, plan]));
  // Recomputed per plan from the same kernel and seed; cheap (four plans, at most 100 issues), so not memoised.
  const twin = result ? twinComparison(input, result, selected || null) : null;
  const age = ageDays(input.graph.capturedAt);
  const intro = INTRO_TEXT[sourceBasis(input)];
  const comparisons = result ? [
    ['Existing baseline', byId.get('plan-00')],
    ['Highest nominal probability', byId.get(result.nominalBestId ?? '')],
    ['Robust recommendation', byId.get(result.recommendedId ?? '')],
    ['Selected hypothetical plan', byId.get(selected)],
  ] as const : [];
  return <section className="panel" aria-labelledby="war-room-title" data-testid="decision-war-room">
    <div className="panel-heading"><h3 id="war-room-title">Challenge this decision</h3><span className="panel-tag">Read-only</span></div>
    <p>Compare eligible plans on the same modeled stresses. {intro.separate} Every proposed change retains its human approval requirement.</p>
    <p className="muted">{intro.source(input.graph.capturedAt)} Calculations run locally in this browser with 1,000 seeded draws per completed simulation. This challenge uses a two-second computation budget.</p>
    <button type="button" className="button" onClick={() => void challenge()} disabled={busy}>{busy ? 'Challenging the decision…' : 'Run decision challenge'}</button>
    {problem && <p role="alert">{problem}</p>}
    {result && <>
      <p role="status">Challenge {result.state}. Decision: {result.decision === 'ROBUST_ELIGIBLE' ? 'robust eligible plan found' : 'abstain'}. {result.evaluatedScenarios} scenarios evaluated, {result.skippedScenarios} skipped. {result.evaluatedCandidates} of {result.search.nominallyEligiblePlans} nominally eligible plans evaluated{result.search.complete ? ' (complete search)' : ' (search incomplete)'}. {result.reason}</p>
      <p className="muted">Acceptance policy {result.acceptancePolicy.id}: {result.testedScenarios.filter(t => t.role === 'mandatory').length} mandatory and {result.testedScenarios.filter(t => t.role === 'diagnostic').length} diagnostic scenarios. The required chance is rechecked in every mandatory scenario. {result.search.statement}</p>
      {result.plans.length > 0 && <>
        <label>Hypothetical comparison<select aria-label="Hypothetical comparison" value={selected} onChange={event => setSelected(event.target.value)}>{result.plans.map(plan => <option value={plan.id} key={plan.id}>{plan.label}</option>)}</select></label>
        <div className="table-scroll" role="group" aria-label="Nominal and robust decision comparison" tabIndex={0}><table className="data-table">
          <thead><tr><th scope="col">Comparison</th><th scope="col">Plan</th><th scope="col">Nominal chance, original date</th><th scope="col">Worst tested chance, original date</th><th scope="col">Best tested chance, original date</th><th scope="col">Worst tested chance, plan's own date</th><th scope="col">Tail lateness (CVaR)</th><th scope="col">Maximum regret</th><th scope="col">Class</th><th scope="col">Mandatory scenarios failed</th><th scope="col">Human approval</th></tr></thead>
          <tbody>{comparisons.map(([label, plan]) => <tr key={label}><th scope="row">{label}</th><td>{plan?.label ?? 'No eligible supported plan'}</td><td>{probability(plan?.nominalProbability ?? null)}</td><td>{probability(plan?.worstTestedProbability ?? null)}</td><td>{probability(plan?.bestTestedProbability ?? null)}</td><td>{probability(plan?.worstTestedPlanDateProbability ?? null)}</td><td>{days(plan?.cvarDays ?? null)}</td><td>{days(plan?.maxRegretDays ?? null)}</td><td>{plan ? CLASS_TEXT[plan.classification] : 'Unavailable'}</td><td>{plan ? `${plan.failedMandatory.length} of ${result.testedScenarios.filter(t => t.role === 'mandatory').length}` : 'Unavailable'}</td><td>{plan ? plan.approvalRequired === 'dual' ? 'Two distinct authorized reviewers' : 'Human approval for any change' : 'Unavailable'}</td></tr>)}</tbody>
        </table></div>
        {twin && <div data-testid="twin-comparison">
          <h4>Predictive twin: forecast of each plan</h4>
          <p className="muted">Evidence snapshot {input.graph.capturedAt}{age === null ? '' : `, ${age} day${age === 1 ? '' : 's'} old`}. {SOURCE_TEXT[twin.source]} {twin.abstained ? 'The challenge abstained, so no robust plan is shown.' : ''}</p>
          <div className="table-scroll" role="group" aria-label="Predictive twin comparison" tabIndex={0}><table className="data-table">
            <thead><tr><th scope="col">Plan</th><th scope="col">Basis</th><th scope="col">Critical path (days)</th><th scope="col">P50 / P80 / P95 (days)</th><th scope="col">Chance, original date</th><th scope="col">Chance, plan's own date</th><th scope="col">Worst tested, plan's date</th><th scope="col">CVaR (days)</th><th scope="col">Max regret (days)</th><th scope="col">Policy</th><th scope="col">Mandatory failed</th></tr></thead>
            <tbody>{twin.rows.map(row => <tr key={row.role}><th scope="row">{TWIN_ROLE[row.role]}{row.label && <><br /><span className="muted">{row.label}</span></>}</th>
              {row.planId && !row.absent ? <><td>{BASIS_TEXT[row.basis]}</td><td>{short(row.cpmDays)}</td><td>{short(row.p50Days)} / {short(row.p80Days)} / {short(row.p95Days)}</td><td>{probability(row.chanceOriginalDate)}</td><td>{probability(row.chancePlanDate)}{row.deadlineMoveDays ? ` (date +${row.deadlineMoveDays})` : ''}</td><td>{probability(row.worstTestedPlanDate)}</td><td>{short(row.cvarDays)}</td><td>{short(row.maxRegretDays)}</td><td>{row.classification ? TWIN_CLASS[row.classification] : '—'}</td><td>{row.failedMandatory ?? '—'}</td></>
                : <td colSpan={10}>{row.absent}</td>}</tr>)}</tbody>
          </table></div>
        </div>}
        <p className="muted" data-testid="chance-dates">Original-date chances ignore any proposed deadline move. The required chance is judged on the plan's own date, after any move it proposes, so a plan that moves the date can be robust eligible while its original-date chance is low.</p>
        {result.decision === 'ABSTAIN' && <div data-testid="nominal-alternatives">
          <h4>Nominal alternatives for analysis and human review only</h4>
          <p>These plans meet every limit before stress but fail at least one mandatory scenario. None is a robust recommendation.</p>
          <ul className="plain-list">{result.plans.map(plan => <li key={plan.id}>{plan.label}: worst tested chance {probability(plan.worstTestedPlanDateProbability)} on its own date ({probability(plan.worstTestedProbability)} on the original date); fails {plan.failedMandatory.length} mandatory scenarios{plan.failedMandatory.length ? `, first "${result.testedScenarios[plan.failedMandatory[0]].label}"` : ''}.</li>)}</ul>
        </div>}
      </>}
      {result.requiredEvidence.length > 0 && <div><h4>What a robust recommendation would need</h4><ul className="plain-list">{result.requiredEvidence.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
      <DecisionAssuranceEvidence key={intelligence.inputDigest} input={input} result={result} />
      <details className="help"><summary>Structured decision challenge and evidence</summary>
        <dl>
          <dt>Strategist</dt><dd>{result.nominalBestId ? `Highest nominal probability among evaluated eligible plans: ${result.nominalBestId}.` : 'No eligible supported plan is available.'}</dd>
          <dt>Adversary</dt><dd>Replays bounded modeled stresses against the same eligible alternatives. Worst tested outcomes cover only completed scenarios.</dd>
          <dt>Mathematician</dt><dd>Uses aligned seeded simulations, fractional quantile-boundary tail loss and minimax expected-lateness regret in business days. CVaR pools draws with equal weight for each tested scenario against each scenario’s deadline before any proposed extension. The 95% confidence level defines the worst 5% tail, and scenario weights describe the test design. These model calculations do not establish real-world prediction accuracy.</dd>
          <dt>Policy Guardian</dt><dd>Existing mandatory policies and evidence requirements filter eligible plans. Advice cannot approve or execute a change.</dd>
          <dt>Evidence Guardian</dt><dd>Evidence confidence: {intelligence.evidence.level}. {intelligence.evidence.meaning} This challenge does not perform signature verification or prove Jira evidence authenticity.</dd>
          <dt>Decision Arbiter</dt><dd>{result.recommendedId ? `The bounded minimax-regret comparison identifies ${result.recommendedId}; nominal preference is ${result.nominalBestId ?? 'unavailable'}. Compare all non-dominated alternatives before human review.` : 'Abstain. No complete supported robust recommendation is available. Nominal alternatives remain for analysis and human review only.'}</dd>
        </dl>
        <ul className="plain-list">{result.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
        <p>{result.paretoIds.length} non-dominated plans in the evaluated set. Historical receipts and Passports continue to describe their original evidence.</p>
      </details>
    </>}
  </section>;
}
