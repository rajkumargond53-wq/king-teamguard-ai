import { percent, type Outcome } from '../lib/recoveryView';

const rows = [['p50Days', 'P50'], ['p80Days', 'P80'], ['p95Days', 'P95']] as const;

/**
 * Baseline against one changed plan. The hollow ring is always the baseline and
 * the filled dot is always the changed plan, so neither relies on color alone.
 */
export function OutcomeComparison({ baseline, changed, changedLabel }: { baseline: Outcome; changed: Outcome; changedLabel: string }) {
  const values = rows.flatMap(([key]) => [baseline[key], changed[key]]);
  const low = Math.floor(Math.min(...values) - 0.5); const high = Math.max(low + 2, Math.ceil(Math.max(...values) + 0.5));
  const x = (value: number) => 60 + (value - low) / (high - low) * 500;
  const ticks = [low, (low + high) / 2, high];
  return <figure className="comparison">
    <div className="comparison-legend" aria-hidden="true"><span><i className="mark-baseline" />Current plan</span><span><i className="mark-changed" />{changedLabel}</span></div>
    <svg viewBox="0 0 600 168" role="img" aria-label={`Finish in business days. ${rows.map(([key, label]) => `${label} ${baseline[key].toFixed(1)} to ${changed[key].toFixed(1)}`).join(', ')}.`}>
      {ticks.map((tick) => <g key={tick}><line x1={x(tick)} x2={x(tick)} y1="8" y2="138" className="comparison-grid" /><text x={x(tick)} y="160" textAnchor="middle" className="comparison-tick">{tick}</text></g>)}
      {rows.map(([key, label], index) => {
        const y = 32 + index * 42; const from = x(baseline[key]); const to = x(changed[key]);
        const side = to <= from ? { before: 'start', after: 'end', gap: 13 } as const : { before: 'end', after: 'start', gap: -13 } as const;
        const same = Math.abs(from - to) < 1;
        return <g key={key}><title>{`${label}: ${baseline[key].toFixed(2)} to ${changed[key].toFixed(2)} business days`}</title>
          <rect x="0" y={y - 20} width="600" height="40" fill="transparent" />
          <text x="4" y={y + 5} className="comparison-label">{label}</text>
          <line x1={from} x2={to} y1={y} y2={y} className="comparison-link" />
          <circle cx={from} cy={y} r="7" className="comparison-baseline" /><circle cx={to} cy={y} r="6" className="comparison-changed" />
          <text x={from + side.gap} y={y + 5} textAnchor={side.before} className="comparison-value">{baseline[key].toFixed(1)}</text>
          {!same && <text x={to - side.gap} y={y + 5} textAnchor={side.after} className="comparison-value comparison-strong">{changed[key].toFixed(1)}</text>}
        </g>;
      })}
    </svg>
    <figcaption>Finish, in business days from the analysis date. The axis does not start at zero.</figcaption>
    {baseline.deadlineProbability !== null && changed.deadlineProbability !== null && <div className="probability-pair">
      {([['Current plan', baseline.deadlineProbability, 'bar-baseline'], [changedLabel, changed.deadlineProbability, 'bar-changed']] as const).map(([label, value, className]) =>
        <div key={className}><span>{label}</span><div className="probability-track" aria-hidden="true"><i className={className} style={{ width: `${value * 100}%` }} /></div><strong>{percent(value)}</strong></div>)}
      <p>Share of simulated runs that meet the deadline.</p>
    </div>}
  </figure>;
}
