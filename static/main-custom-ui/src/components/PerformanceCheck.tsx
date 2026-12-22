import { useRef, useState } from 'react';
import { jiraApi } from '../lib/api';
import type { BenchmarkRun, EngineScaleRun } from '../types';

/** The sizes the server accepts, smallest first. Each is a separate request with its own time budget. */
const SIZES = [28, 50, 100, 200];
/** A run slower than this is too close to the 25 second limit of the platform for a larger one to be tried. */
const STOP_ABOVE_MS = 8_000;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
type Row = BenchmarkRun & { roundTripMs: number };
/** Engine scale sizes the server accepts. 1,000 is the engine's node limit; it is not raised. */
const ENGINE_SIZES = [200, 500, 1000];
const days = (value: number | null) => (value === null ? '—' : `${value} d`);

/**
 * Measures decision intelligence on the real host with invented data. The server lets only a Jira administrator run it.
 * Sizes run one after another, and a slow, stopped or failed run ends the check.
 */
export function PerformanceCheck() {
  const [rows, setRows] = useState<Row[]>([]); const [running, setRunning] = useState<number | null>(null); const [message, setMessage] = useState('');
  const stop = useRef(false);
  const [engineRows, setEngineRows] = useState<EngineScaleRun[]>([]); const [engineRunning, setEngineRunning] = useState<number | null>(null); const [engineMessage, setEngineMessage] = useState('');
  /** Engine scale check: one size at a time; any refusal, failure or incomplete result ends it. */
  const startEngine = async () => {
    setEngineRows([]); setEngineMessage('');
    for (const size of ENGINE_SIZES) {
      setEngineRunning(size);
      let answer: Awaited<ReturnType<typeof jiraApi.engineScaleBenchmark>> | null = null;
      try { answer = await jiraApi.engineScaleBenchmark(size); } catch { answer = null; }
      if (!answer?.ok) { setEngineMessage(answer ? answer.error.message : `The ${size}-issue run did not answer. Larger sizes were not tried.`); break; }
      const row = answer.data; setEngineRows((current) => [...current, row]);
      if (row.state !== 'complete') { setEngineMessage(`The engine did not complete the ${size}-issue graph (${row.state}). Larger sizes were not tried.`); break; }
      if (size === ENGINE_SIZES[ENGINE_SIZES.length - 1]) setEngineMessage('All sizes finished.');
    }
    setEngineRunning(null);
  };
  const start = async () => {
    stop.current = false; setRows([]); setMessage('');
    for (const size of SIZES) {
      if (stop.current) { setMessage('Stopped. Larger sizes were not tried.'); break; }
      setRunning(size); const began = performance.now();
      let answer: Awaited<ReturnType<typeof jiraApi.intelligenceBenchmark>> | null = null;
      try { answer = await jiraApi.intelligenceBenchmark(size); } catch { answer = null; }
      if (!answer?.ok) { setMessage(answer ? answer.error.message : `The ${size}-issue run did not answer. Larger sizes were not tried.`); break; }
      const row = { ...answer.data, roundTripMs: Math.round(performance.now() - began) }; setRows((current) => [...current, row]);
      if (row.state !== 'complete') { setMessage(`The ${size}-issue run was stopped at its ${seconds(row.budgetMs)} budget. Larger sizes were not tried.`); break; }
      if (row.totalMs > STOP_ABOVE_MS && size !== SIZES[SIZES.length - 1]) { setMessage(`The ${size}-issue run took ${seconds(row.totalMs)}. Larger sizes were not tried.`); break; }
      if (size === SIZES[SIZES.length - 1]) setMessage('All sizes finished.');
    }
    setRunning(null);
  };
  return <section className="panel" aria-labelledby="performance-title" data-testid="performance-check">
    <div className="panel-heading"><div><div className="section-overline">Administrators only</div><h2 id="performance-title">Performance check</h2></div><span className="panel-tag">Synthetic</span></div>
    <p className="panel-description">Runs decision intelligence on invented releases of 28, 50, 100 and 200 issues, one at a time, and shows how long this site takes. It reads no Jira issue and saves nothing. Passing here does not raise the limit for real releases.</p>
    <div className="receipt-actions"><button type="button" className="button" disabled={running !== null} onClick={() => void start()}>{running === null ? 'Run performance check' : `Running ${running} issues…`}</button>
      {running !== null && <button type="button" className="button" onClick={() => { stop.current = true; }}>Stop after this size</button>}</div>
    {message && <p role="status">{message}</p>}
    {rows.length > 0 && <div className="table-scroll" role="group" aria-label="Performance results" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Issues</th><th scope="col">Server time</th><th scope="col">Round trip</th><th scope="col">Processor time</th><th scope="col">Memory</th><th scope="col">Plans</th><th scope="col">Result</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.size}><th scope="row">{row.size}</th><td>{seconds(row.totalMs)}</td><td>{seconds(row.roundTripMs)}</td><td>{seconds(row.cpuMs)}</td><td>{row.rssMb} MB</td><td>{row.plans}</td><td>{row.state === 'complete' ? <code>{row.resultDigest?.slice(0, 12)}</code> : 'Stopped'}</td></tr>)}</tbody></table></div>}
    <h3>Engine scale check</h3>
    <p className="panel-description" data-testid="engine-scale-scope">Runs the critical path and 1,000-draw Monte Carlo forecast on invented graphs of 200, 500 and 1,000 issues with invented estimates. It is not a Jira read, not a background job and not decision intelligence. It reads no Jira issue and saves nothing, and passing here does not raise any limit.</p>
    <div className="receipt-actions"><button type="button" className="button" disabled={engineRunning !== null} onClick={() => void startEngine()}>{engineRunning === null ? 'Run engine scale check' : `Running ${engineRunning} issues…`}</button></div>
    {engineMessage && <p role="status">{engineMessage}</p>}
    {engineRows.length > 0 && <div className="table-scroll" role="group" aria-label="Engine scale results" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Issues</th><th scope="col">Links</th><th scope="col">Engine state</th><th scope="col">Critical path</th><th scope="col">P50 / P80 / P95</th><th scope="col">Engine time</th><th scope="col">Memory</th><th scope="col">Forecast digest</th></tr></thead>
      <tbody>{engineRows.map((row) => <tr key={row.size}><th scope="row">{row.size}</th><td>{row.edges}</td><td>{row.state}</td><td>{days(row.cpmDays)}</td><td>{days(row.p50Days)} / {days(row.p80Days)} / {days(row.p95Days)}</td><td>{seconds(row.timingsMs.engine)}</td><td>{row.rssMb} MB</td><td>{row.monteCarloHash ? <code>{row.monteCarloHash.slice(0, 12)}</code> : '—'}</td></tr>)}</tbody></table></div>}
  </section>;
}
