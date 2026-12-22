import { useState } from 'react';
import type { Method } from '../../../../src/quant/history';
import { assessEvidence } from '../lib/evidenceQuality';
import { percent } from '../lib/recoveryView';
import { RangeTable } from './Charts';
import { CalibrationCheck } from './CalibrationCheck';
import { EvidenceQuality } from './EvidenceQuality';
import { Help } from './SubNav';
import { Waiting } from './Waiting';
import type { DecisionLabController } from './useDecisionLab';
import type { HistoryController } from './useHistory';

const names: Record<Method, string> = { estimate: 'Jira estimates only', cycleTime: 'Cycle time', throughput: 'Throughput', hybrid: 'Hybrid' };
const historical = ['cycleTime', 'throughput', 'hybrid'] as const;
/** The newest releases come first, and a long list stays readable. */
const CASE_LIMIT = 12;
const number = (value: number | undefined) => value === undefined ? '—' : value.toFixed(1);

/** Forecasts from past work, and how such forecasts did on past releases. */
export function HistoryAccuracy({ lab, history, onOpenScenario }: { lab: DecisionLabController; history: HistoryController; onOpenScenario?: (() => void) | null }) {
  const { data } = history; const { visibleAnalysis: analysis } = lab;
  const remaining = analysis?.remaining?.state === 'complete' ? analysis.remaining : null;
  const accuracy = data?.accuracy; const synthetic = Boolean(lab.scenario);
  const origin = synthetic ? 'Synthetic history' : 'Jira history';
  const scored = accuracy ? (['estimate', ...historical] as Method[]).filter((method) => accuracy.scores[method]) : [];
  const [method, setMethod] = useState<Method>('hybrid'); const picked = scored.includes(method) ? method : scored[0];
  const cases = accuracy && picked ? accuracy.cases.filter((item) => item.predictions[picked]) : [];
  const comparison = accuracy?.comparison;
  const sharedMethods = comparison ? scored.filter((item) => typeof comparison.maeDays[item] === 'number' && typeof comparison.meanBrier[item] === 'number') : [];
  const bestMae = sharedMethods.length >= 2 ? [...sharedMethods].sort((a, b) => (comparison!.maeDays[a] ?? Infinity) - (comparison!.maeDays[b] ?? Infinity))[0] : null;
  const bestBrier = sharedMethods.length >= 2 ? [...sharedMethods].sort((a, b) => (comparison!.meanBrier[a] ?? Infinity) - (comparison!.meanBrier[b] ?? Infinity))[0] : null;
  const bestMaeValue = bestMae ? comparison?.maeDays[bestMae] : undefined;
  const bestBrierValue = bestBrier ? comparison?.meanBrier[bestBrier] : undefined;
  return <div className="history-view">
    <section className="panel" aria-labelledby="history-title" aria-busy={history.loading}>
      <div className="panel-heading"><div><div className="section-overline">Forecast from past work</div><h2 id="history-title">What does delivery history suggest?</h2></div><span className="panel-tag">{data ? origin : 'Not read yet'}</span></div>
      <p className="panel-description">{synthetic ? 'SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY. These past issues and releases are generated to show how cycle-time, throughput, hybrid forecasting, backtesting, and calibration work.' : 'TeamGuard reads issue changes with your Jira permissions. It changes nothing and stores nothing. Real Jira accuracy is reported only when strict evidence gates pass.'}</p>
      <p className="muted tiny history-thresholds">Minimum gates: <strong>20</strong> fresh completed issues (newest &le; 180 days, complete retrieval) for forecasts; <strong>5</strong> dated released versions for backtesting; <strong>20</strong> scored releases per method for calibration. Missing data triggers abstention, never guesses.</p>
      <div className="receipt-actions">
        <button type="button" className="button button-primary" disabled={!lab.live || history.loading || !lab.projectKeys.length} onClick={() => void history.load()}>{history.loading ? 'Reading history…' : data ? 'Read history again' : 'Read history'}</button>
        {!synthetic && lab.live && onOpenScenario && <button type="button" className="button" disabled={history.loading} onClick={onOpenScenario}>Try synthetic 24-release demo</button>}
      </div>
      {history.loading && <Waiting label="Reading issue changes. A large project can take up to 20 seconds." onStop={history.stop} />}
      {history.error && <p className="decision-error" role="alert">{history.error}</p>}
      {data && <>
        <dl className="fact-row history-readiness" aria-label="Historical data eligibility check">
          <div><dt>Retrieval</dt><dd>{data.retrieval.state} ({data.retrieval.issueCount} issues)</dd></div>
          <div><dt>Start/finish history</dt><dd>{data.forecast.coverage.completed} of 20 min</dd></div>
          <div><dt>Newest completion</dt><dd>{data.forecast.coverage.newestCompletion ?? 'None'}</dd></div>
          {accuracy && <div><dt>Dated releases</dt><dd>{accuracy.releases.usable} of {accuracy.releases.found} usable (5 backtest / 20 calibration)</dd></div>}
        </dl>
        {data.retrieval.warning && <p className="decision-warning" role="status">{data.retrieval.warning}</p>}
        <div className="table-scroll" role="group" aria-label="Forecasts of the open work" tabIndex={0}><table className="data-table">
          <caption>Weekdays until the open work is finished</caption>
          <thead><tr><th scope="col">Method</th><th scope="col">P50</th><th scope="col">P80</th><th scope="col">P95</th><th scope="col">Meets deadline</th><th scope="col">Based on</th></tr></thead>
          <tbody>
            <tr><th scope="row">Your estimates (O/M/P)</th><td>{number(remaining?.completionDays?.p50Days)}</td><td>{number(remaining?.completionDays?.p80Days)}</td><td>{number(remaining?.completionDays?.p95Days)}</td><td>{percent(remaining?.deadlineSuccessProbability ?? null)}</td><td>{remaining ? 'Remaining time in the Schedule model' : 'Run the Schedule model to fill this row'}</td></tr>
            {historical.map((method) => { const result = data.forecast.methods[method]; const days = result.completionDays; return <tr key={method}><th scope="row">{names[method]}</th>{days ? <><td>{number(days.p50Days)}</td><td>{number(days.p80Days)}</td><td>{number(days.p95Days)}</td><td>{percent(result.deadlineProbability)}</td><td>{result.sample.completed} finished{result.sample.unfinished ? ` and ${result.sample.unfinished} running` : ''} issues</td></> : <td colSpan={5}><strong>Withheld.</strong> {result.reason}</td>}</tr>; })}
          </tbody></table></div>
        <RangeTable caption="Range of each forecast" nameHeading="Method" rows={[{ id: 'own', label: 'Your estimates (O/M/P)', days: remaining?.completionDays ?? null, missing: 'Run the Schedule model' }, ...historical.map((item) => ({ id: item, label: names[item], days: data.forecast.methods[item].completionDays ?? null, missing: 'Withheld' }))]} />
        <p className="panel-foot">The methods answer the question in different ways and are never averaged. The O/M/P forecast stays the one used for plans and receipts.</p>
        {data.forecast.notes.length > 0 && <ul className="plain-list">{data.forecast.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
        <Help label="What each method assumes"><dl className="method-notes">{historical.map((method) => <div key={method}><dt>{names[method]}</dt>{data.forecast.methods[method].assumptions.map((item) => <dd key={item}>{item}</dd>)}</div>)}</dl></Help>
        <Help label="Which history was used"><ul className="plain-list">
          <li>{data.retrieval.issueCount} issues read ({data.retrieval.state}). With start and finish history: {data.forecast.coverage.completed} finished, {data.forecast.coverage.started} running, {data.forecast.coverage.notStarted} not started.</li>
          <li>Finished work dates from {data.forecast.coverage.firstCompletion ?? 'no date'} to {data.forecast.coverage.newestCompletion ?? 'no date'}.</li>
          <li>Left out of cycle-time/hybrid: {data.forecast.coverage.excluded['incomplete-history']} with a shortened history, {data.forecast.coverage.excluded['inconsistent-transitions']} with contradicting changes, {data.forecast.coverage.excluded['unknown-status']} with a deleted status, {data.forecast.coverage.excluded['no-start']} finished without a recorded start (throughput still counts those).</li>
          {data.scopeChange && <li data-testid="history-scope-change">Scope changes (last {data.scopeChange.windowWeeks} weeks): {data.scopeChange.versionAdditionsInWindow} version additions, {data.scopeChange.versionRemovalsInWindow} removals (net {data.scopeChange.netVersionScopeDeltaInWindow >= 0 ? '+' : ''}{data.scopeChange.netVersionScopeDeltaInWindow}); {data.scopeChange.createdInWindow} issues created; {data.scopeChange.incompleteHistories} incomplete histories.</li>}
        </ul></Help>
      </>}
    </section>

    {accuracy && <section className="panel" aria-labelledby="accuracy-title">
      <div className="panel-heading"><div><div className="section-overline">Check against past releases</div><h2 id="accuracy-title">{accuracy.state === 'computed' ? 'How close were these methods before?' : 'Past accuracy cannot be measured yet'}</h2></div><span className="panel-tag">{origin} · {accuracy.releases.usable} of {accuracy.releases.found} releases</span></div>
      {accuracy.state === 'computed' ? <>
        {synthetic && <p className="decision-warning">SYNTHETIC DEMO — NOT LIVE JIRA ACCURACY. The generator and the methods share assumptions, so these scores are a demonstration only.</p>}
        {comparison && bestMae && bestBrier && bestMaeValue !== undefined && bestBrierValue !== undefined && <p className="history-summary" data-testid="history-comparison-summary" role="status">Shared {comparison.cases}-release comparison ({synthetic ? 'synthetic' : 'Jira'}): lowest average error is <strong>{names[bestMae]}</strong> ({bestMaeValue.toFixed(2)} days MAE); lowest Brier score is <strong>{names[bestBrier]}</strong> ({bestBrierValue.toFixed(4)}).</p>}
        <div className="table-scroll" role="group" aria-label="Accuracy on past releases" tabIndex={0}><table className="data-table">
          <caption>{accuracy.comparison ? `Same ${accuracy.comparison.cases} releases for every method` : 'Each method on the releases it could forecast'}</caption>
          <thead><tr><th scope="col">Method</th><th scope="col">Average error</th><th scope="col">Brier score</th><th scope="col">Typical direction</th><th scope="col">Finished by P80</th><th scope="col">Releases scored</th></tr></thead>
          <tbody>{scored.map((method) => { const score = accuracy.scores[method]!; const comparison = accuracy.comparison; const p80 = score.coverage.find((item) => item.level === 0.8)!;
            return <tr key={method}><th scope="row">{names[method]}</th><td>{(comparison?.maeDays[method] ?? score.maeDays).toFixed(1)} days</td><td>{(comparison?.meanBrier[method] ?? score.brier.reduce((sum, item) => sum + item.score, 0) / score.brier.length).toFixed(3)}</td><td>{Math.abs(score.biasDays) < 0.5 ? 'Balanced' : score.biasDays > 0 ? `Finished ${score.biasDays.toFixed(1)} days later` : `Finished ${Math.abs(score.biasDays).toFixed(1)} days sooner`}</td><td>{p80.inside} of {score.cases}</td><td>{score.cases}</td></tr>; })}</tbody></table></div>
        <p className="panel-foot">Lower is better for error and Brier score. A well calibrated P80 holds in about 8 of 10 releases. Direction and P80 use every release scored for that method.</p>
        {cases.length > 0 && <><div className="filter-row"><label>Method shown<select value={picked} onChange={(event) => setMethod(event.target.value as Method)}>{scored.map((item) => <option key={item} value={item}>{names[item]}</option>)}</select></label></div>
          <RangeTable withActual caption={`${names[picked!]}: forecast and real finish of ${cases.length > CASE_LIMIT ? `the newest ${CASE_LIMIT} of ${cases.length}` : cases.length} releases`} nameHeading="Release" rows={cases.slice(0, CASE_LIMIT).map((item) => ({ id: item.release, label: item.release, note: `${item.openIssues} open on ${item.cutoff}`, days: item.predictions[picked!]!, actual: item.actualDays }))} /></>}
        <p className="muted"><strong>{accuracy.calibration.state === 'reported' ? 'Calibration.' : 'Calibration withheld.'}</strong> {accuracy.calibration.reason}</p>
        {picked && <CalibrationCheck accuracy={accuracy} method={picked} label={names[picked]} synthetic={synthetic} />}
      </> : <p>{accuracy.reason} No accuracy figure is shown.</p>}
      {accuracy.releases.skipped.length > 0 && <Help label={`${accuracy.releases.skipped.length} skipped`}><ul className="plain-list">{accuracy.releases.skipped.map((item) => <li key={`${item.release}-${item.reason}`}><strong>{item.release}</strong> {item.reason}</li>)}</ul></Help>}
      <Help label="How the check works"><ul className="plain-list">{accuracy.limitations.map((item) => <li key={item}>{item}</li>)}<li>The Brier score averages three questions: is the work finished within 5, 10 and 20 weekdays?</li></ul></Help>
      <details className="technical-evidence"><summary>Technical details</summary><dl className="decision-hashes"><dt>Forecast</dt><dd>{data!.forecast.algorithmVersion} <code>{data!.forecast.digest}</code></dd><dt>Accuracy check</dt><dd>{accuracy.algorithmVersion} <code>{accuracy.digest}</code></dd></dl></details>
    </section>}

    {analysis && <section className="panel"><EvidenceQuality indicators={assessEvidence(analysis, data)} /></section>}
  </div>;
}
