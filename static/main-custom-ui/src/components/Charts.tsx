import { useId, useState, type ReactNode } from 'react';

/**
 * Charts for the Decision Lab.
 *
 * The bar and range charts are real tables with a drawing in one column. So the
 * table view is never missing, a screen reader reads the numbers, and the layout
 * follows the width of its panel. Every position comes from a number the engine
 * returned. Nothing is smoothed, sampled or filled in.
 */
const span = (value: number, low: number, high: number) => `${Math.min(100, Math.max(0, (value - low) / (high - low || 1) * 100))}%`;

export type BarRow = { id: string; label: ReactNode; value: number | null; text: string; note?: string; title?: string };

/** Compare one quantity across items. Bars share one scale that starts at zero. */
export function BarTable({ caption, nameHeading, valueHeading, rows, chartLabel }: { caption: string; nameHeading: string; valueHeading: string; rows: BarRow[]; chartLabel?: string }) {
  const largest = Math.max(...rows.map((row) => Math.abs(row.value ?? 0)), Number.EPSILON);
  return <div className="chart-table"><table className="data-table" aria-label={chartLabel}><caption>{caption}</caption>
    <thead><tr><th scope="col">{nameHeading}</th><th scope="col"><span className="visually-hidden">Chart</span></th><th scope="col" className="number">{valueHeading}</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id} title={row.title}><th scope="row">{row.label}{row.note && <small className="cell-note">{row.note}</small>}</th>
      <td className="chart-cell"><span className="chart-track" aria-hidden="true">{row.value !== null && row.value !== 0 && <i className="chart-bar" style={{ width: span(Math.abs(row.value), 0, largest) }} />}</span></td><td className="number">{row.text}</td></tr>)}</tbody></table></div>;
}

/** A bar inside a table that already holds the number. */
export const InlineBar = ({ value, largest }: { value: number; largest: number }) => <span className="chart-track chart-inline" aria-hidden="true">{value > 0 && <i className="chart-bar" style={{ width: span(value, 0, largest) }} />}</span>;

export type RangeRow = { id: string; label: ReactNode; note?: string; days: { p50Days: number; p80Days: number; p95Days: number } | null; actual?: number | null; missing?: string };

/** P50 to P95 for several forecasts on one scale, and the real finish when one is known. */
export function RangeTable({ caption, nameHeading, rows, withActual = false }: { caption: string; nameHeading: string; rows: RangeRow[]; withActual?: boolean }) {
  const high = Math.max(1, ...rows.flatMap((row) => [row.days?.p95Days ?? 0, row.actual ?? 0]));
  // Without a drawn value there is no scale to explain. The rows still say why.
  const drawn = rows.some((row) => row.days || row.actual != null);
  return <figure className="chart-table">{drawn && <div className="chart-legend" aria-hidden="true"><span><i className="key-range" />P50 to P95</span><span><i className="key-p80" />P80</span>{withActual && <span><i className="key-actual" />Real finish</span>}</div>}
    <div className="table-scroll" role="group" aria-label={caption} tabIndex={0}><table className="data-table"><caption>{caption}</caption>
      <thead><tr><th scope="col">{nameHeading}</th><th scope="col"><span className="visually-hidden">Chart</span></th><th scope="col" className="number">P50</th><th scope="col" className="number">P80</th><th scope="col" className="number">P95</th>{withActual && <th scope="col" className="number">Real</th>}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.label}{row.note && <small className="cell-note">{row.note}</small>}</th>
        <td className="chart-cell"><span className="chart-track" aria-hidden="true">{row.days && <><i className="chart-range" style={{ left: span(row.days.p50Days, 0, high), right: `calc(100% - ${span(row.days.p95Days, 0, high)})` }} /><i className="chart-p80" style={{ left: span(row.days.p80Days, 0, high) }} /></>}{row.actual != null && <i className="chart-actual" style={{ left: span(row.actual, 0, high) }} />}</span></td>
        {row.days ? <><td className="number">{row.days.p50Days.toFixed(1)}</td><td className="number">{row.days.p80Days.toFixed(1)}</td><td className="number">{row.days.p95Days.toFixed(1)}</td></> : <td colSpan={3}>{row.missing ?? 'Not available'}</td>}{withActual && <td className="number">{row.actual == null ? '—' : row.actual.toFixed(1)}</td>}</tr>)}</tbody></table></div>
    {drawn && <figcaption>Business days. The scale starts at zero and ends at {high.toFixed(1)}.</figcaption>}</figure>;
}

export type PlanPoint = { id: string; label: string; x: number; y: number; kind: 'baseline' | 'frontier' | 'other'; facts: string };

/**
 * Evaluated plans by finish time and by a second goal. Points are buttons, so the
 * arrow-free path through them is the Tab key, and the reading line under the plot
 * gives the same facts as the pointer does.
 */
export function PlanMap({ points, yLabel, yText, better }: { points: PlanPoint[]; yLabel: string; yText: (value: number) => string; better: string }) {
  const [active, setActive] = useState<string | null>(null); const id = useId();
  const range = (values: number[], pad: number) => { const low = Math.min(...values); const high = Math.max(...values); const room = Math.max((high - low) * 0.12, pad); return [low - room, high + room] as const; };
  const [x0, x1] = range(points.map(({ x }) => x), 0.5); const [rawY0, rawY1] = range(points.map(({ y }) => y), 0.02);
  const y0 = Math.max(0, rawY0); const y1 = Math.min(1, rawY1) || 1;
  const px = (x: number) => 62 + (x - x0) / (x1 - x0) * 560; const py = (y: number) => 16 + (1 - (y - y0) / (y1 - y0 || 1)) * 220;
  const shown = points.find((point) => point.id === active);
  // Plans of interest are drawn last, so they are never hidden under another one.
  const layer = { other: 0, baseline: 1, frontier: 2 }; const order = [...points].sort((a, b) => layer[a.kind] - layer[b.kind]);
  // Plans can give exactly the same result. Name the ones the eye cannot separate.
  const twins = shown ? points.filter((point) => point !== shown && Math.hypot(px(point.x) - px(shown.x), py(point.y) - py(shown.y)) < 4) : [];
  return <figure className="plan-map" aria-labelledby={`${id}-title`}><h4 id={`${id}-title`}>Finish time against {yLabel.toLowerCase()}</h4>
    <div className="chart-legend" aria-hidden="true"><span><i className="key-frontier" />On the Pareto frontier</span><span><i className="key-other" />Not on the frontier</span>{points.some((point) => point.kind === 'baseline') && <span><i className="key-base" />Current plan</span>}</div>
    <svg viewBox="0 0 640 286" role="group" aria-label={`${points.length} evaluated plans`}>
      {[y0, (y0 + y1) / 2, y1].map((tick) => <g key={tick}><line x1="62" x2="622" y1={py(tick)} y2={py(tick)} className="comparison-grid" /><text x="54" y={py(tick) + 4} textAnchor="end" className="comparison-tick">{yText(tick)}</text></g>)}
      {[x0, (x0 + x1) / 2, x1].map((tick) => <text key={tick} x={px(tick)} y="256" textAnchor="middle" className="comparison-tick">{tick.toFixed(1)}</text>)}
      <text x="342" y="278" textAnchor="middle" className="comparison-tick">P80 finish, business days</text>
      {order.map((point) => <g key={point.id} role="button" tabIndex={0} aria-label={`${point.label}. ${point.facts}`} className={`plan-point point-${point.kind}`} onMouseEnter={() => setActive(point.id)} onFocus={() => setActive(point.id)} onClick={() => setActive(point.id)}>
        <circle cx={px(point.x)} cy={py(point.y)} r="15" fill="transparent" />
        {point.kind === 'baseline' ? <rect x={px(point.x) - 6} y={py(point.y) - 6} width="12" height="12" /> : <circle cx={px(point.x)} cy={py(point.y)} r={point.kind === 'frontier' ? 7 : 5} />}</g>)}
    </svg>
    <p className="chart-reading" aria-hidden="true">{shown ? <><strong>{shown.label}</strong> {shown.facts}{twins.length > 0 && ` Same place: ${twins.map(({ label }) => label).join('; ')}.`}</> : `Point at a plan, or move to it with Tab. ${better}`}</p></figure>;
}
