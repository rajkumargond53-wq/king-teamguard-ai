import type { IntelligenceResult } from '../../../../src/quant/intelligence';
import type { DecisionLabController } from './useDecisionLab';
import type { IntelligenceController } from './useIntelligence';
import type { RecoveryController } from './useRecovery';
import { Waiting } from './Waiting';
import { DecisionWarRoom } from './DecisionWarRoom';

const pct = (value: number | null | undefined) => value === null || value === undefined ? 'unknown' : `${Math.round(value * 1000) / 10}%`;
const days = (value: number) => `${Math.round(value * 10) / 10} days`;
const kindWord = { RECOMMEND: 'Recommended', NO_CHANGE: 'Proceed as planned', ABSTAIN: 'No recommendation' } as const;
const evidenceWord = { HIGH: 'High', MODERATE: 'Moderate', LOW: 'Low', SYNTHETIC: 'Synthetic scenario', INSUFFICIENT: 'Insufficient' } as const;
const axisWord: Record<string, string> = { 'estimate-scale': 'Estimates longer', 'estimate-spread': 'Uncertainty wider', 'critical-slip': 'Critical issues longer', 'capacity-realized': 'Less speed-up achieved', 'overlap-fails': 'Overlap fails', 'deadline-shift': 'Deadline moves' };

/** The three questions kept apart: the chance, the evidence behind it, and whether the decision survives stress. */
export function IntelligenceTriad({ result }: { result: IntelligenceResult }) {
  const robust = result.robustness.summary;
  return <div className="intelligence-triad" role="group" aria-label="Delivery chance, evidence confidence and robustness, kept separate">
    <div data-testid="intel-delivery"><span className="metric-label">Delivery chance</span><strong>{result.delivery ? pct(result.delivery.chancePlan) : 'Not available'}</strong><small>{result.delivery ? `A model output on ${result.delivery.runs.toLocaleString()} seeded runs, about ±${pct(result.delivery.samplingHalfWidth)} from sampling alone. ${result.delivery.basis}` : 'No deadline or no complete evidence.'}</small></div>
    <div data-testid="intel-evidence"><span className="metric-label">Evidence confidence</span><strong>{evidenceWord[result.evidence.level]}</strong><small>{result.evidence.measuredOpenIssues} of {result.evidence.openIssues} open issues use a Jira estimate. {result.evidence.meaning}</small></div>
    <div data-testid="intel-robustness"><span className="metric-label">Robustness</span><strong>{robust ? `${robust.holds} of ${robust.scenarios} stresses` : 'Not applicable'}</strong><small>{robust ? `The plan still meets the required chance in ${Math.round(robust.holdShare * 100)}% of the declared stress scenarios. Worst case: ${pct(robust.worstChance)} (${robust.worstScenario}).` : result.robustness.reason}</small></div>
  </div>;
}

/** What was computed, verified, assumed and not established, in plain words. */
export function IntelligenceStatements({ result }: { result: IntelligenceResult }) {
  const groups: Array<[string, string[]]> = [['Computed', result.statements.computed], ['Verified', result.statements.verified], ['Assumed', result.statements.assumed], ['Not established', result.statements.notEstablished]];
  return <div className="intelligence-statements" data-testid="intel-statements">{groups.map(([title, items]) => <section key={title} aria-label={title}><h4>{title}</h4><ul className="plain-list">{items.map((item, index) => <li key={index}>{item}</li>)}</ul></section>)}</div>;
}

export function IntelligencePanel({ lab, recovery, intelligence }: { lab: DecisionLabController; recovery: RecoveryController; intelligence: IntelligenceController }) {
  const { extras, update, problem, find, result } = intelligence; const { inputs } = recovery;
  return <div className="intelligence">
    <section className="panel" aria-labelledby="intel-title">
      <div className="panel-heading"><div><div className="section-overline">Decision intelligence</div><h2 id="intel-title">Which plan is best, and does it hold?</h2></div><span className="panel-tag">Read-only</span></div>
      <p className="panel-description">TeamGuard simulates every combination of the changes it can propose, drops any plan that breaks a limit you set, and names the best one that remains. If no plan qualifies, it says so and recommends nothing. A person must approve any change.</p>
      <div className="rescue-inputs">
        <label>Deadline (UTC)<input type="date" value={lab.deadline} onChange={(event) => { lab.invalidateAnalysis(); lab.setDeadline(event.target.value); }} /></label>
        <label>Required chance of meeting it (%)<input type="number" min="0" max="100" step="5" value={inputs.target} onChange={(event) => recovery.update({ target: event.target.value })} /><small>A plan below this is never recommended.</small></label>
        <label>Finish one task sooner, at most (days)<input type="number" min="0" max="30" step="0.5" value={inputs.shortenDays} onChange={(event) => recovery.update({ shortenDays: event.target.value })} /></label>
        <label>Move the deadline, at most (days)<input type="number" min="0" max="365" step="1" value={inputs.extendDays} onChange={(event) => recovery.update({ extendDays: event.target.value })} /></label>
        <label>Team capacity for faster work (days)<input type="number" min="0" max="1000" step="0.5" value={extras.reductionBudget} onChange={(event) => update({ reductionBudget: event.target.value })} /><small>Blank means not limited.</small></label>
        <label>Most changes in one plan<input type="number" min="0" max="10" step="1" value={extras.maxChanges} onChange={(event) => update({ maxChanges: event.target.value })} /><small>Blank means not limited.</small></label>
        <label>Largest deadline move allowed (days)<input type="number" min="0" max="365" step="1" value={extras.maxMove} onChange={(event) => update({ maxMove: event.target.value })} /><small>Blank means not limited.</small></label>
        <label>Prefer<select value={extras.objective} onChange={(event) => update({ objective: event.target.value as 'least-change' | 'max-chance' })}><option value="least-change">The least change from the team</option><option value="max-chance">The highest chance</option></select></label>
        <label>Combine up to<select value={extras.setSize} onChange={(event) => update({ setSize: event.target.value as '1' | '2' | '3' })}><option value="1">1 change</option><option value="2">2 changes</option><option value="3">3 changes</option></select></label>
        <label className="check-field"><input type="checkbox" checked={extras.measuredOnly} onChange={(event) => update({ measuredOnly: event.target.checked })} /><span>Only change work with a Jira estimate<small>Plans that rely on an assumed estimate are excluded.</small></span></label>
      </div>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <div className="receipt-actions"><button type="button" className="button primary" disabled={lab.loading || !lab.live} onClick={find} data-testid="intel-run">{result ? 'Run again' : 'Find the best plan'}</button></div>
      {lab.loading && <Waiting label="Simulating plans and stress scenarios" onStop={() => lab.invalidateAnalysis()} />}
    </section>
    {result && result.state !== 'complete' && <section className="panel" role="status"><h3>No recommendation</h3><p>{result.reason}</p></section>}
    {result && result.state === 'complete' && <IntelligenceResultView result={result} />}
    {result?.state === 'complete' && lab.visibleAnalysis?.intelligenceInput && <DecisionWarRoom key={`${lab.selectionKey}:${result.inputDigest}`} input={lab.visibleAnalysis.intelligenceInput} intelligence={result} />}
    {!result && !lab.loading && <section className="panel empty-inline">Choose your limits, then select “Find the best plan”. Nothing is written to Jira.</section>}
  </div>;
}

function IntelligenceResultView({ result }: { result: IntelligenceResult }) {
  const { counterfactual: cf, information: info, robustness } = result;
  return <>
    <section className="panel" aria-labelledby="intel-decision" data-testid="intel-decision">
      <div className="panel-heading"><div><div className="section-overline">Decision</div><h2 id="intel-decision">{kindWord[result.decision.kind]}</h2></div><span className={`panel-tag ${result.decision.kind === 'ABSTAIN' ? 'warning' : ''}`}>{result.decision.kind === 'ABSTAIN' ? 'Abstained' : 'Needs approval'}</span></div>
      <p className="lead">{result.headline}</p>
      <ul className="plain-list">{result.decision.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
      <IntelligenceTriad result={result} />
      <p className="muted">{result.certificate.optimality}</p>
    </section>
    <section className="panel" aria-labelledby="intel-plans"><h3 id="intel-plans">Eligible plans ({result.certificate.plansEligible} of {result.certificate.plansEvaluated})</h3>
      {result.eligible.length ? <div className="table-scroll" role="group" aria-label="Eligible plans" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Plan</th><th scope="col">Changes</th><th scope="col">Chance on its date</th><th scope="col">Chance on the original date</th><th scope="col">80% finish</th></tr></thead>
        <tbody>{result.eligible.map((plan) => <tr key={plan.id} className={plan.id === result.decision.planId ? 'selected' : ''}><th scope="row">{plan.id}{plan.id === result.decision.planId ? ' (chosen)' : ''}</th><td>{plan.label}</td><td>{pct(plan.chancePlan)}</td><td>{pct(plan.chanceOriginal)}</td><td>{days(plan.p80Days)}</td></tr>)}</tbody></table></div>
        : <p>No plan is eligible.</p>}
      {result.exclusions.length > 0 && <details className="help"><summary>Why plans were excluded</summary><ul className="plain-list">{result.exclusions.map((item, index) => <li key={index}>{item.count} × {item.reason}</li>)}</ul></details>}
      {result.nearest.length > 0 && <details className="help"><summary>Closest plans that were not eligible</summary><ul className="plain-list">{result.nearest.map((plan) => <li key={plan.id}><b>{plan.label}</b>: {pct(plan.chanceOriginal)} on the original date. {plan.reasons.join(' ')}</li>)}</ul></details>}
    </section>
    <section className="panel" aria-labelledby="intel-robust"><h3 id="intel-robust">Robustness envelope</h3>
      {robustness.summary ? <><p>{robustness.note}</p><div className="table-scroll" role="group" aria-label="Stress scenarios" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Stress</th><th scope="col">Chance</th><th scope="col">Result</th></tr></thead>
        <tbody>{robustness.rows.map((row, index) => <tr key={index}><th scope="row">{row.label}</th><td>{pct(row.chancePlan)}</td><td>{row.holds ? 'Still meets the required chance' : 'Falls below the required chance'}{row.holds && !row.stillBest ? ' (another plan would now be preferred)' : ''}</td></tr>)}</tbody></table></div>
        <ul className="plain-list">{robustness.summary.breakpoints.map((point) => <li key={point.axis}><b>{axisWord[point.axis]}:</b> {point.firstFailingValue === null ? point.label : `first fails at ${point.label.toLowerCase()}`}</li>)}</ul></>
        : <p>{robustness.reason}</p>}
    </section>
    <section className="panel" aria-labelledby="intel-cf" data-testid="intel-counterfactual"><h3 id="intel-cf">Smallest change that would succeed</h3>
      {cf.state === 'not-needed' && <p>{cf.reason}</p>}
      {cf.state === 'not-applicable' && <p>{cf.reason}</p>}
      {cf.state === 'computed' && <>
        {cf.items.length ? <ol className="plain-list">{cf.items.map((item) => <li key={item.id}><b>{item.changes.join(' and ')}</b>: {pct(item.chanceBefore)} to {pct(item.chanceAfter)} (±{pct(item.samplingHalfWidth)} sampling).<ul>{item.why.map((line, index) => <li key={index}>{line}</li>)}</ul></li>)}</ol> : <p>{cf.none}</p>}
        {cf.requiresConfirmation.length > 0 && <><h4>Would need a recorded reason first</h4><ul className="plain-list">{cf.requiresConfirmation.map((item) => <li key={item.id}>{item.changes.join(' and ')} would reach {pct(item.chanceAfter)}, but the link has no recorded reason that it can overlap. It is not a supported change yet.</li>)}</ul></>}
        <details className="help"><summary>Search bounds and limits of this answer</summary><ul className="plain-list">{cf.limitations.map((line, index) => <li key={index}>{line}</li>)}<li>{cf.evaluations} changes were simulated.</li></ul></details></>}
    </section>
    <section className="panel" aria-labelledby="intel-info" data-testid="intel-information"><h3 id="intel-info">What to find out first</h3>
      {info.state === 'unavailable' || info.state === 'insufficient-evidence' || info.state === 'no-admissible-alternative' ? <p>{info.reason}</p> : <>
        <p>{info.state === 'forced-choice' ? info.reason : `Perfect information could add at most ${info.evpi === null ? 'an unknown amount' : info.evpi}, counting only plans that are eligible. Across every simulated plan the figure is ${info.evpiAllPlans ?? 'unknown'}. Measured in: ${info.unit}.`}</p>
        {info.missing.length ? <><h4>Missing or assumed estimates worth confirming</h4><ol className="plain-list">{info.missing.map((row) => <li key={row.issueKey}><b>{row.issueKey}</b> ({row.source === 'missing' ? 'no estimate' : 'assumed estimate'}): worth about {row.value}.</li>)}</ol></> : <p>No assumed or missing estimate would change the choice.</p>}
        {info.confirmations.length > 0 && <><h4>If a link were confirmed</h4><ul className="plain-list">{info.confirmations.map((item) => <li key={`${item.predecessor}>${item.successor}`}>If {item.successor} could start without waiting for {item.predecessor}, the best eligible chance would rise from {pct(item.bestChanceNow)} to {pct(item.bestChanceIfConfirmed)}. How likely that is has not been stated, so it is not weighed.</li>)}</ul></>}
        <ul className="plain-list muted">{info.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></>}
    </section>
    <section className="panel" aria-labelledby="intel-says"><h3 id="intel-says">What this does and does not establish</h3><IntelligenceStatements result={result} /></section>
  </>;
}

/** A short line for the Executive view. It never repeats a figure from another source. */
export function IntelligenceSummary({ result, onOpen }: { result: IntelligenceResult; onOpen: () => void }) {
  return <section className="panel intelligence-summary" aria-labelledby="intel-sum" data-testid="intel-summary"><div className="panel-heading"><div><div className="section-overline">Decision intelligence</div><h3 id="intel-sum">{kindWord[result.decision.kind]}</h3></div><span className="panel-tag">Needs approval</span></div>
    <p>{result.headline}</p><IntelligenceTriad result={result} /><div className="receipt-actions"><button type="button" className="button" onClick={onOpen}>Open the analysis</button></div></section>;
}
