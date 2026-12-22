import { useImmuneEvidence } from '../immune/EvidenceSignals';
import { useEffect, useRef, useState } from 'react';
import type { DataSource } from '../types';
import type { WorkspaceId } from '../lib/workspaces';
import { analyseRecurrence, describe, replayRecurrence, type RecurrenceInput, type RecurrenceResult } from '../../../../src/incident/recurrence';
import { readIncidentHistory, syntheticIncidentHistory, type IncidentRead, type TypeCheck } from '../lib/incidentHistory';

const LEVEL_TEXT = { HIGH: 'High', MODERATE: 'Moderate', LOW: 'Low' } as const;
const BASIS_TEXT = { CORRELATION: 'Correlation', RECORDED_CAUSE: 'Cause recorded in Jira' } as const;
const STATE_TEXT = { ANALYSED: 'Repeated patterns found', NO_REPEATED_PATTERN: 'No repeated pattern found', ABSTAINED: 'Not enough history' } as const;
type Reader = (query: { projectKeys: string[]; incidentTypes: string[]; windowDays: number }, now: string) => Promise<IncidentRead>;

/**
 * Incident recurrence, in History & accuracy. On demand only: a click reads incidents (live: with the person's Jira
 * permissions; otherwise a labelled synthetic history), analyses them in this browser and shows the result. Nothing is
 * stored, written, reopened or executed. A result is shown only for the exact source, projects and settings it came from.
 */
export function IncidentRecurrence({ source, projectKeys, onNavigate, read = readIncidentHistory }: { source: DataSource; projectKeys: string[]; onNavigate: (id: WorkspaceId, view?: string) => void; read?: Reader }) {
  const immune = useImmuneEvidence();
  const live = source === 'live';
  const [types, setTypes] = useState('Incident, Bug');
  const [windowDays, setWindowDays] = useState(365);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ key: string; input: RecurrenceInput | null; result: RecurrenceResult | null; problem: string; types?: TypeCheck } | null>(null);
  const request = useRef(0);
  const signalScope = useRef('');
  // Everything the result depends on. Changing any of it hides the old result until the next check.
  const key = JSON.stringify([source, projectKeys, live ? types : 'synthetic', windowDays, immune.scope]);
  const current = outcome?.key === key ? outcome : null;
  const check = async () => {
    const id = ++request.current; const at = key;
    signalScope.current = immune.scope;
    setBusy(true); setOutcome(null);
    try {
      const now = new Date().toISOString();
      const read_ = live ? await read({ projectKeys, incidentTypes: types.split(',').map((type) => type.trim()).filter(Boolean), windowDays }, now) : { ok: true as const, input: syntheticIncidentHistory(now, windowDays) };
      if (id !== request.current) return;
      if (!read_.ok) { setOutcome({ key: at, input: null, result: null, problem: read_.problem }); return; }
      setOutcome({ key: at, input: read_.input, result: analyseRecurrence(read_.input), problem: '', types: 'types' in read_ ? read_.types : undefined });
    } catch { if (id === request.current) setOutcome({ key: at, input: null, result: null, problem: 'The check could not run. Nothing was concluded.' }); }
    finally { if (id === request.current) setBusy(false); }
  };
  const result = current?.result ?? null;
  const typeCheck = current?.types;
  useEffect(() => {
    if (!result || signalScope.current !== immune.scope) return;
    immune.publish(immune.scope, 'incidents', { status: result.state === 'ABSTAINED' ? 'unknown' : result.patterns.some(pattern => pattern.level === 'HIGH') ? 'risk' : 'checked', reason: result.abstention ?? 'The existing incident-recurrence analysis was evaluated for this page context.' });
  }, [result, immune.scope, immune.publish]);
  // Valid types and no matching issue: said plainly, never as "not enough history" for a type that may not exist (R2).
  const none = !!result && !!typeCheck && current?.input?.incidents.length === 0;
  const typeNotes = typeCheck ? [
    ...(typeCheck.unknown.length ? [`${typeCheck.unknown.map((type) => `“${type}”`).join(', ')} ${typeCheck.unknown.length === 1 ? 'is not an issue type' : 'are not issue types'} in the selected projects, so ${typeCheck.unknown.length === 1 ? 'it was' : 'they were'} not searched.`] : []),
    ...typeCheck.missingIn.map((item) => `“${item.type}” is not an issue type in ${item.projects.join(', ')}.`),
  ] : [];
  const replay = result && current?.input ? replayRecurrence(current.input, result) : null;
  return <section className="panel" aria-labelledby="recurrence-title" aria-busy={busy} data-testid="incident-recurrence">
    <div className="panel-heading"><div><div className="section-overline">Incident history</div><h2 id="recurrence-title">Do incidents keep coming back?</h2></div><span className="panel-tag">{result ? `${live ? 'Jira incidents' : 'Synthetic incidents'} · read-only` : 'Read-only'}</span></div>
    <p className="panel-description">{live ? 'TeamGuard reads incidents in the selected projects with your Jira permissions, then compares them in this browser. It changes nothing in Jira, reopens nothing and stores nothing.' : 'This uses a fixed synthetic incident history. Nothing here comes from Jira.'}</p>
    <p className="trust-note">Shared components, labels or words show that incidents are alike, not why they happen. A cause is shown only where a person recorded one in Jira.</p>
    <div className="integrity-controls">
      {live && <label>Incident issue types<input type="text" value={types} maxLength={200} autoComplete="off" spellCheck={false} aria-label="Incident issue types" onChange={(event) => setTypes(event.target.value)} /></label>}
      <label>History window (days)<input type="number" min={30} max={730} value={windowDays} aria-label="History window in days" onChange={(event) => setWindowDays(Math.max(30, Math.min(730, Math.floor(Number(event.target.value) || 365))))} /></label>
    </div>
    <button type="button" className="button button-primary" disabled={busy || (live && !projectKeys.length)} onClick={() => void check()}>{busy ? 'Reading incidents…' : live ? 'Check incident recurrence' : 'Check the synthetic incident history'}</button>
    {live && !projectKeys.length && <p className="muted" role="note">Choose a project first.</p>}
    {current?.problem && <p className="decision-error" role="alert">{current.problem}</p>}
    {outcome && !current && !busy && <p className="muted" role="status">The projects or settings changed after the last check. Its result is hidden; check again.</p>}
    {typeNotes.length > 0 && <ul className="plain-list" data-testid="recurrence-type-notes">{typeNotes.map((line) => <li key={line}>{line}</li>)}</ul>}
    {none && typeCheck && <p role="status" data-testid="recurrence-none"><strong>No incidents found.</strong> {typeCheck.found.join(', ')} {typeCheck.found.length === 1 ? 'is a valid issue type' : 'are valid issue types'} here, and Jira returned no such issue created in the last {windowDays} days that you can see. There is nothing to analyse, so no recurrence level is given.</p>}
    {result && !none && <div role="status" aria-live="polite" data-testid="recurrence-result">
      <p><strong>{STATE_TEXT[result.state]}.</strong> {result.counted.incidents} incident{result.counted.incidents === 1 ? '' : 's'} over {result.counted.historyDays} days in a {result.counted.windowDays}-day window.{result.abstention ? ` ${result.abstention} No recurrence level is given.` : ''}{result.state === 'NO_REPEATED_PATTERN' ? ' This does not show that none exists.' : ''}</p>
      {result.patterns.length > 0 && <div className="table-scroll" role="group" aria-label="Repeated incident patterns" tabIndex={0}><table className="data-table">
        <caption>Repeated patterns, highest level first</caption>
        <thead><tr><th scope="col">Shared</th><th scope="col">Incidents</th><th scope="col">Came back after a fix</th><th scope="col">Level</th><th scope="col">Basis</th><th scope="col">Root-cause signs</th></tr></thead>
        <tbody>{result.patterns.map((pattern) => <tr key={pattern.id}>
          <th scope="row">{pattern.features.map(describe).join(', ')}</th>
          <td>{pattern.occurrences} ({pattern.incidentKeys.join(', ')}); last {pattern.daysSinceLast} days ago; about {pattern.observedPer30Days} per 30 days</td>
          <td>{pattern.recurredAfterResolution}</td>
          <td><strong>{LEVEL_TEXT[pattern.level]}</strong><br /><small>{pattern.levelRule.replace(/^[A-Z]+: /, '')}</small></td>
          <td>{BASIS_TEXT[pattern.basis]}<br /><small>{pattern.basisExplanation}</small></td>
          <td>{pattern.indicators.length ? <ul className="plain-list">{pattern.indicators.map((item) => <li key={item.code}>{item.explanation} <small>{item.issueKeys.join(', ')}</small></li>)}</ul> : 'None found'}{(pattern.remediation.completed.length > 0 || pattern.remediation.open.length > 0) && <small>Linked remediation: {pattern.remediation.completed.length ? `done ${pattern.remediation.completed.join(', ')}` : ''}{pattern.remediation.completed.length && pattern.remediation.open.length ? '; ' : ''}{pattern.remediation.open.length ? `open ${pattern.remediation.open.join(', ')}` : ''}</small>}</td>
        </tr>)}</tbody></table></div>}
      {result.similar.to && <p>Most like {result.similar.to}: {result.similar.incidents.length ? result.similar.incidents.map((item) => `${item.key} (shares ${item.shared.map(describe).join(', ')})`).join('; ') : 'no earlier incident is similar enough.'}</p>}
      {result.recommendations.length > 0 && <div data-testid="recurrence-recommendations"><h3>For a person to review</h3><p className="muted">TeamGuard suggests these steps. It does not carry them out, and nothing is changed in Jira.</p>
        <ol className="plain-list">{result.recommendations.map((item) => <li key={item.id}><strong>{item.action}</strong> <small>{item.why} Evidence: {item.evidenceKeys.join(', ')}.</small>{item.next && <> <button type="button" className="button button-small" onClick={() => onNavigate(item.next!.target, item.next!.view)}>{item.next.label}</button></>}</li>)}</ol></div>}
      <details className="help"><summary>Limits of this check</summary><ul className="plain-list">{[...result.limitations, result.causationNote, ...result.rules].map((line) => <li key={line}>{line}</li>)}</ul></details>
      <small>Result digest <code>{result.digest.slice(0, 16)}…</code> · {replay?.matches ? 'recomputed from the same incidents: identical' : 'recomputation differs'} · {result.algorithmVersion}</small>
    </div>}
  </section>;
}
