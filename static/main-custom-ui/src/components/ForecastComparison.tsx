import { percent } from '../lib/recoveryView';
import type { DecisionAnalysisResponseV1 } from '../types';

const rows = [['p50Days', 'P50 finish'], ['p80Days', 'P80 finish'], ['p95Days', 'P95 finish']] as const;

/**
 * The two forecasts side by side. They answer different questions, so neither is
 * shown without its name, and a forecast the engine withheld stays "Not available".
 */
export function ForecastComparison({ analysis }: { analysis: DecisionAnalysisResponseV1 | null }) {
  const remaining = analysis?.remaining;
  if (!analysis || !remaining) return null;
  const total = analysis.state === 'complete' ? analysis.monteCarlo?.completionDays ?? null : null;
  const left = remaining.completionDays;
  const days = (value: number | undefined) => value === undefined ? 'Not available' : `${value.toFixed(1)} days`;
  return <div className="forecast-comparison">
    <div className="table-scroll" role="group" aria-label="Total and remaining forecast" tabIndex={0}><table className="data-table">
      <thead><tr><th scope="col">From the snapshot</th><th scope="col">Total modeled schedule</th><th scope="col">Remaining time to release</th></tr></thead>
      <tbody>
        {rows.map(([key, label]) => <tr key={key}><th scope="row">{label}</th><td>{days(total?.[key])}</td><td><strong>{days(left?.[key])}</strong></td></tr>)}
        {analysis.evidence.deadline && <tr><th scope="row">Meets {analysis.evidence.deadline.slice(0, 10)}</th><td>{percent(total ? analysis.monteCarlo!.deadlineSuccessProbability : null)}</td><td><strong>{percent(remaining.deadlineSuccessProbability)}</strong></td></tr>}
      </tbody></table></div>
    <p className="panel-foot">The total lays out every issue in full, as if no work had started. Remaining time reschedules open work only.{remaining.reason && ` Remaining time is not available: ${remaining.reason}`}</p>
    <details className="help"><summary>How remaining time was counted</summary><div><ul className="plain-list">{remaining.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></div></details>
  </div>;
}
