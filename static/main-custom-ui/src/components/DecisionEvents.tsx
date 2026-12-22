import { useState } from 'react';
import { describeIntervention } from '../lib/recoveryView';
import type { PlanView } from '../types';
import { eventText } from './PlanApprovals';

/** Every event the server recorded for the plans this account can see, newest first. */
export function DecisionEvents({ plans }: { plans: PlanView[] }) {
  const [kind, setKind] = useState('all'); const [project, setProject] = useState('all');
  const events = plans.flatMap((plan) => plan.history.map((item, index) => ({ ...item, id: `${plan.envelope.planId}-${index}`, label: describeIntervention(plan.envelope.request.change).label, projects: plan.envelope.projects.map(({ key }) => key), receipt: plan.envelope.receipt.mathematicalResultHash }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!events.length) return null;
  const shown = events.filter((item) => (kind === 'all' || item.event === kind) && (project === 'all' || item.projects.includes(project)));
  return <section className="panel" aria-labelledby="events-title"><div className="panel-heading"><div><div className="section-overline">Decision history</div><h2 id="events-title">Plan events</h2></div><span className="panel-tag">Server recorded</span></div>
    <div className="filter-row"><label>Event<select value={kind} onChange={(event) => setKind(event.target.value)}><option value="all">All events</option>{[...new Set(events.map((item) => item.event))].map((item) => <option key={item} value={item}>{eventText[item] ?? item}</option>)}</select></label>
      <label>Project<select value={project} onChange={(event) => setProject(event.target.value)}><option value="all">All projects</option>{[...new Set(events.flatMap((item) => item.projects))].sort().map((key) => <option key={key}>{key}</option>)}</select></label></div>
    <p className="muted" role="status">{shown.length} of {events.length} events</p>
    {shown.length > 0 && <div className="table-scroll" role="group" aria-label="Plan events" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">Plan</th><th scope="col">Account</th><th scope="col">Forecast receipt</th></tr></thead>
      <tbody>{shown.map((item) => <tr key={item.id}><td><time dateTime={item.at}>{new Date(item.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></td><td><strong>{eventText[item.event] ?? item.event}</strong><small className="cell-note">{item.detail}</small></td><td>{item.label}<small className="cell-note">{item.projects.join(', ')}</small></td><td className="wrap">{item.accountId}</td><td><code title={item.receipt}>{item.receipt.slice(0, 12)}…</code></td></tr>)}</tbody></table></div>}
    <p className="panel-foot">These events approve or reject a modeled plan. None of them authorizes or makes a Jira change.</p></section>;
}
