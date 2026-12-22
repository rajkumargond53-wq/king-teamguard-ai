import { useEffect, useRef, useState } from 'react';
import type { BlockerState } from '../../../../src/quant/cross-project';
import { jiraApi } from '../lib/api';
import type { CrossProjectCheck } from '../types';
import { InlineBar } from './Charts';
import { Help } from './SubNav';
import { Waiting } from './Waiting';
import type { DecisionLabController } from './useDecisionLab';

const states: Record<BlockerState, string> = { open: 'Open', done: 'Done', 'not-visible': 'Not visible to you', unknown: 'Not known' };
const short = (keys: string[]) => keys.length > 4 ? `${keys.slice(0, 4).join(', ')} and ${keys.length - 4} more` : keys.join(', ');

/** Blockers outside the selection. It reads on request, and never alters the forecast. */
export function CrossProject({ lab }: { lab: DecisionLabController }) {
  const [data, setData] = useState<CrossProjectCheck | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const run = useRef(0);
  useEffect(() => { run.current += 1; setData(null); setBusy(false); setError(''); return () => { run.current += 1; }; }, [lab.selectionKey]);
  const load = async () => {
    if (busy || !lab.live || !lab.projectKeys.length) return;
    const request = ++run.current; setBusy(true); setError(''); setData(null);
    try { const reply = await jiraApi.crossProject(lab.projectKeys, Boolean(lab.scenario)); if (request !== run.current) return; if (reply.ok) setData(reply.data); else setError(reply.error.message); }
    catch { if (request === run.current) setError('The linked projects could not be read. Try again.'); }
    if (request === run.current) setBusy(false);
  };
  const result = data?.result;
  return <section className="panel cross-project" aria-labelledby="cross-title" aria-busy={busy}>
    <div className="panel-heading"><div><div className="section-overline">Other projects</div><h2 id="cross-title">What outside this selection can block it?</h2></div><span className="panel-tag">{data ? data.evidenceSource === 'jira' ? 'Jira, read as you' : 'Synthetic' : 'Not read yet'}</span></div>
    <p className="panel-description">TeamGuard follows “Blocks” links into projects you can browse. The release forecast is not changed.</p>
    <button type="button" className="button button-primary" disabled={busy || !lab.live || !lab.projectKeys.length} onClick={() => void load()}>{busy ? 'Reading links…' : data ? 'Check again' : 'Check other projects'}</button>
    {busy && <Waiting label="Reading links in other projects." onStop={() => { run.current += 1; setBusy(false); }} />}
    {error && <p className="decision-error" role="alert">{error}</p>}
    {result && <div aria-live="polite">
      {result.state === 'partial' && <p className="decision-warning">This check is incomplete. {data.warnings.join(' ')}</p>}
      <h3 id="cross-blockers">Unfinished or unknown blockers</h3>
      {result.blockers.length ? <div className="table-scroll" role="group" aria-labelledby="cross-blockers" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Blocker</th><th scope="col">State</th><th scope="col">Blocks directly</th><th scope="col">Open work behind it</th><th scope="col">Shortest wait</th></tr></thead>
        <tbody>{result.blockers.map((item) => <tr key={item.key}><td><b>{item.key}</b> {item.summary}{item.dueDate && <small className="cell-note">Due {item.dueDate}</small>}</td><td>{states[item.state]}</td><td>{short(item.blocks)}</td><td>{item.downstream} {item.downstream === 1 ? 'issue' : 'issues'}<InlineBar value={item.downstream} largest={Math.max(...result.blockers.map((other) => other.downstream))} /></td><td>{item.waitDays === null ? <>Unknown<small className="cell-note">{item.waitReason}</small></> : `${item.waitDays.toFixed(1)} days`}</td></tr>)}</tbody></table></div>
        : <p>{result.state === 'complete' ? 'No unfinished blocker was found in another project.' : 'None was found in the part that was read.'}</p>}
      <p className="panel-foot">{result.finishedBlockers} outside {result.finishedBlockers === 1 ? 'blocker is' : 'blockers are'} already done. The shortest wait adds Jira estimates along the longest open chain, as if it started today. It is not a forecast of the delay.</p>
      <h3>Circular dependencies</h3>
      {result.cycles.length ? <ul className="plain-list">{result.cycles.map((cycle) => <li key={cycle.keys.join()}><strong>{short(cycle.keys)}</strong> wait for each other{cycle.projects.length > 1 ? `, across ${cycle.projects.join(' and ')}` : ''}.</li>)}</ul> : <p>{result.state === 'complete' ? 'None found.' : 'None found in the part that was read.'}</p>}
      <h3>Other projects that wait for this work</h3>
      {result.waiting.length ? <ul className="plain-list">{result.waiting.map((item) => <li key={item.project}><strong>{item.project}</strong> {short(item.issues)}. A delay here may delay them too.</li>)}</ul> : <p>{result.state === 'complete' ? 'None found.' : 'None found in the part that was read.'}</p>}
      <Help label="What this check cannot see"><ul className="plain-list"><li>An issue marked “Not visible to you” may be open, finished or deleted. TeamGuard never assumes that it is finished.</li><li>Jira can leave out a link completely when you may not see the other issue. No tool running as you can detect that.</li><li>Only “Blocks” links count. {result.counts.links} were followed across {result.counts.issues} issues.</li></ul></Help>
    </div>}
  </section>;
}
