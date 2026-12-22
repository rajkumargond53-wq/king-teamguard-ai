export type Percentiles = { p50Days: number; p80Days: number; p95Days: number };

/** Draw engine percentiles on one shared origin. The values are never rescaled or inferred here. */
export function PercentileChart({ percentiles }: { percentiles: Percentiles }) {
  const maximum = Math.max(1, percentiles.p50Days, percentiles.p80Days, percentiles.p95Days);
  return <svg className="percentile-chart" viewBox="0 0 660 170" role="img" aria-label={`P50 ${percentiles.p50Days.toFixed(2)}, P80 ${percentiles.p80Days.toFixed(2)}, P95 ${percentiles.p95Days.toFixed(2)} business days`}>
    {(['p50Days', 'p80Days', 'p95Days'] as const).map((key, index) => {
      const value = percentiles[key];
      const x = 102;
      const width = Math.max(1, value / maximum * 350);
      return <g key={key}>
        <text x="12" y={44 + index * 48} className="percentile-label">{key.slice(0, 3).toUpperCase()}</text>
        <rect x={x} y={22 + index * 48} width={width} height="30" rx="6" className={`percentile-bar percentile-${index}`} />
        <text x={x + width + 12} y={44 + index * 48} className="percentile-value">{value.toFixed(2)} days</text>
      </g>;
    })}
  </svg>;
}
