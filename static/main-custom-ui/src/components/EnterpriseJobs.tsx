import { useEffect, useRef, useState } from 'react';
import { jiraApi } from '../lib/api';

/*
 * Large release analysis (background jobs). The page drives the job: each "advance" call reads one page of up to 100
 * issues from Jira as the signed-in user, on the server. When the last page is read, the snapshot is sealed and a queue
 * worker runs the existing engine (CPM and 1,000 seeded draws) on it. The worker never reads Jira.
 *
 * Whether jobs are on is decided by the server (Development only). The job id lives in this component's state only:
 * nothing is written to localStorage. After a reload, a running job is found again through the server.
 */

export type JobActivation = { enabled: boolean; siteLimit: number; deadlineMinutes: number; maxIssues: number; engineNodeLimit: number };
export type JobGaps = { retrieval: string | null; unresolvedEndpoints: string[]; duplicateIssues: number; externalBlockers?: string[]; rangeEndpointsMissing?: string[] };

/** Why reading ended without a complete selection, in words. Unknown codes fall back to the code itself, readably. */
const RETRIEVAL_GAP: Record<string, string> = {
  SELECTION_EXCEEDS_LIMIT: 'Jira confirmed that this selection holds more issues than one job may read. Nothing past the limit was kept. Choose fewer projects or a narrower key range.',
  COMPLETENESS_UNCONFIRMED: 'The job read exactly its issue limit, and Jira did not confirm that nothing follows. Completeness was not assumed.',
  RANGE_ENDPOINT_MISSING: 'Jira did not return the first or last key of the range, so the selection is not the one asked for (an issue may have been deleted, moved or hidden while the job ran).',
  WORKLOAD_LIMIT_REACHED: 'Reading stopped at the issue limit before Jira confirmed the end of the selection.',
};
export const retrievalGapText = (code: string) => RETRIEVAL_GAP[code] ?? `Reading stopped early: ${code.replace(/_/g, ' ').toLowerCase()}.`;
export type JobSummary = { jobId: string; state: string; pagesDone: number; issueCount: number; failure: { code: string; message: string } | null; created?: boolean };
export type JobStatusView = Omit<JobSummary, 'jobId'> & { gaps: JobGaps | null; snapshotDigest: string | null; recoveries: number; projectKeys: string[]; keyRange: { from: string; to: string } | null; createdAt: number; deadlineAt: number; resultBytes: number; completedAt: number | null; sealedAt: number | null };
export type JobResultView = { state: string; result: any; gaps: JobGaps | null; issueCount: number; snapshotDigest: string | null; resultDigest?: string | null; revalidated: boolean };
export type JobStorageReport = { records: number; snapshotChunks: number; resultParts: number; userSlots: number; siteSlots: number; capped: boolean };

const TERMINAL = new Set(['complete', 'partial', 'exceeds-supported-limit', 'cancelled', 'failed', 'expired']);
const STATE_MEANING: Record<string, string> = {
  acquiring: 'Reading issues from Jira as you, one page at a time.',
  sealed: 'All pages are read and sealed. The analysis is queued or running.',
  complete: 'Every dependency inside the selection was read. The forecast below is supported by that evidence.',
  partial: 'Evidence is incomplete, so no forecast is given. The gaps are listed below.',
  'exceeds-supported-limit': `The selection is larger than the engine's limit, so no forecast is given.`,
  cancelled: 'Cancelled. Its data was deleted.',
  failed: 'The job failed. Its data was deleted.',
  expired: 'The job ran past its deadline and was deleted.',
};
const PROJECT = /^[A-Z][A-Z0-9_]{0,49}$/; const KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const days = (value: unknown) => (typeof value === 'number' ? `${value.toFixed(2)} days` : 'not available');
const newKey = () => `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Checks the form on the page; the server checks it again and decides. */
export function parseSelection(projects: string, from: string, to: string): { projectKeys: string[]; keyRange: { from: string; to: string } | null } | string {
  const projectKeys = [...new Set(projects.toUpperCase().split(/[\s,]+/).filter(Boolean))];
  if (!projectKeys.length || projectKeys.length > 5 || !projectKeys.every((key) => PROJECT.test(key))) return 'Enter 1 to 5 project keys, such as FAC, INV.';
  const a = from.trim().toUpperCase(); const b = to.trim().toUpperCase();
  if (!a && !b) return { projectKeys, keyRange: null };
  if (!KEY.test(a) || !KEY.test(b)) return 'A key range needs two issue keys, such as ITS-1 and ITS-1000.';
  if (projectKeys.length !== 1 || !a.startsWith(`${projectKeys[0]}-`) || !b.startsWith(`${projectKeys[0]}-`)) return 'A key range works inside one selected project only.';
  return { projectKeys, keyRange: { from: a, to: b } };
}

/** Why the engine gave no figures, in words that fit its state (an empty selection is not missing durations). */
export function withheldReason(state: unknown): string {
  if (state === 'empty') return 'No issue matched the selection, so there is nothing to schedule. Check the projects and the key range.';
  if (state === 'insufficient-evidence') return 'The dependency evidence is complete, but the schedule model needs a duration for every issue.';
  if (state === 'invalid-input') return 'The dependency graph cannot be scheduled as it stands (for example a cycle, or a link to an issue that was not read).';
  return 'The engine did not compute a forecast for this selection.';
}

/** Engine validation findings, grouped by kind, for a result the engine did not compute. */
export function engineReasons(engine: any): string[] {
  const groups = new Map<string, string[]>();
  for (const item of engine?.validationIssues ?? []) if (item?.code !== 'DURATION_UNCERTAINTY_NOT_MODELED') groups.set(item.code, [...(groups.get(item.code) ?? []), ...(item.issueKeys ?? [])]);
  const label: Record<string, string> = { MISSING_DURATION: 'without a Jira estimate', INVALID_DURATION: 'with an unusable estimate', CYCLE: 'in a dependency cycle', MISSING_ENDPOINT: 'linked to issues that were not read', DUPLICATE_ISSUE: 'listed twice', SELF_DEPENDENCY: 'blocking themselves', INVALID_INPUT: 'with invalid input' };
  const lines = [...groups].map(([code, keys]) => `${keys.length} issue${keys.length === 1 ? '' : 's'} ${label[code] ?? code.toLowerCase()}: ${keys.slice(0, 12).join(', ')}${keys.length > 12 ? '…' : ''}`);
  return lines.length ? lines : ['The engine gave no further reason.'];
}

type Timing = { startedAt: number; readMs: number; sealedAt: number | null; finishedAt: number | null };

export function EnterpriseJobs({ pollMs = 3000 }: { pollMs?: number }) {
  const [activation, setActivation] = useState<JobActivation | null>(null); const [note, setNote] = useState(''); const [done, setDone] = useState('');
  const [projects, setProjects] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [job, setJob] = useState<{ jobId: string; state: string; pagesDone: number; issueCount: number; failure: JobSummary['failure'] } | null>(null);
  const [status, setStatus] = useState<JobStatusView | null>(null); const [result, setResult] = useState<JobResultView | null>(null);
  const [timing, setTiming] = useState<Timing | null>(null); const [busy, setBusy] = useState(false); const [storage, setStorage] = useState<JobStorageReport | null>(null); const [unavailable, setUnavailable] = useState(false);
  const stop = useRef(false); const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void (async () => {
      const answer = // A missing or throwing call counts as off, never as an error.
      await Promise.resolve().then(() => jiraApi.jobActivation()).catch(() => null);
      if (!mounted.current) return;
      // Treated as off: nothing is offered unless the server says jobs are on.
      if (!answer?.ok) { setUnavailable(true); return; }
      setActivation(answer.data);
      if (!answer.data.enabled) return;
      // A job still running after a reload: resume it instead of starting another.
      const current = await Promise.resolve().then(() => jiraApi.currentJob()).catch(() => null);
      if (mounted.current && current?.ok && current.data) { setJob({ jobId: current.data.jobId, state: current.data.state, pagesDone: current.data.pagesDone, issueCount: current.data.issueCount, failure: current.data.failure }); setStatus(current.data); setNote('A job you started earlier is still running. Continue it, or cancel it.'); }
    })();
    return () => { mounted.current = false; stop.current = true; };
  }, []);

  const fail = (message: string) => { setNote(message); setBusy(false); };

  /** Read pages one at a time until the snapshot is sealed, then follow the worker until the job is finished. */
  const drive = async (jobId: string, clock: Timing) => {
    stop.current = false; setBusy(true); let state = 'acquiring';
    for (let guard = 0; state === 'acquiring' && guard < 60 && !stop.current; guard += 1) {
      const began = performance.now(); const answer = await jiraApi.advanceJob(jobId).catch(() => null);
      clock = { ...clock, readMs: clock.readMs + (performance.now() - began) };
      if (!mounted.current) return;
      if (!answer?.ok) return fail(answer ? answer.error.message : 'The page read did not answer. Nothing was retried for you.');
      state = answer.data.state; setJob({ ...answer.data, jobId }); setTiming(clock);
    }
    if (state !== 'acquiring' && !clock.sealedAt) { clock = { ...clock, sealedAt: Date.now() }; setTiming(clock); }
    const deadline = Date.now() + (activation?.deadlineMinutes ?? 15) * 60_000;
    while (!stop.current && Date.now() < deadline) {
      const answer = await jiraApi.jobStatus(jobId).catch(() => null);
      if (!mounted.current) return;
      if (!answer?.ok) return fail(answer ? answer.error.message : 'The job status did not answer.');
      setStatus(answer.data); setJob((current) => (current ? { ...current, state: answer.data.state, pagesDone: answer.data.pagesDone, issueCount: answer.data.issueCount, failure: answer.data.failure } : current));
      if (TERMINAL.has(answer.data.state)) { setTiming({ ...clock, finishedAt: Date.now() }); break; }
      await wait(pollMs);
    }
    setBusy(false);
  };

  const start = async () => {
    const selection = parseSelection(projects, from, to);
    if (typeof selection === 'string') { setNote(selection); return; }
    setNote(''); setDone(''); setResult(null); setStatus(null); setStorage(null); setBusy(true);
    const answer = await jiraApi.startJob(selection.projectKeys, newKey(), selection.keyRange).catch(() => null);
    if (!answer?.ok) return fail(answer ? answer.error.message : 'The job could not be started.');
    setJob(answer.data); const clock = { startedAt: Date.now(), readMs: 0, sealedAt: null, finishedAt: null }; setTiming(clock);
    await drive(answer.data.jobId, clock);
  };

  const act = async (kind: 'cancel' | 'delete') => {
    if (!job) return; stop.current = true; setBusy(true);
    const answer = await (kind === 'cancel' ? jiraApi.cancelJob(job.jobId) : jiraApi.deleteJob(job.jobId)).catch(() => null);
    setBusy(false);
    if (!answer?.ok) { setNote(answer ? answer.error.message : 'The request did not answer.'); return; }
    if (kind === 'delete') { setJob(null); setStatus(null); setResult(null); setTiming(null); setNote(''); setDone('The job and all its stored data were deleted.'); }
    else { setJob({ ...job, state: 'cancelled' }); setNote(''); setDone('Cancelled. Its data was deleted.'); }
  };

  const read = async (revalidate: boolean) => {
    if (!job) return; setBusy(true);
    const answer = await jiraApi.jobResult(job.jobId, revalidate).catch(() => null);
    setBusy(false);
    // Access is checked again on the server for every read: a refusal here means the result is withheld.
    if (!answer?.ok) { setResult(null); setNote(answer ? answer.error.message : 'The result could not be read.'); return; }
    setNote(''); setResult(answer.data);
  };

  const inspect = async () => {
    const answer = await jiraApi.jobStorage().catch(() => null);
    if (!answer?.ok) { setNote(answer ? answer.error.message : 'The storage report could not be read.'); return; }
    setStorage(answer.data);
  };

  const gaps = result?.gaps ?? status?.gaps ?? null;
  const terminal = job ? TERMINAL.has(job.state) : false;
  return <section className="panel" aria-labelledby="enterprise-jobs-title" data-testid="enterprise-jobs">
    <div className="panel-heading"><div><div className="section-overline">Large releases</div><h2 id="enterprise-jobs-title">Background analysis</h2></div><span className="panel-tag">{activation?.enabled ? 'Development only' : 'Off'}</span></div>
    <p className="panel-description">Reads up to {activation?.maxIssues ?? 1000} issues with your Jira permissions, one page of 100 at a time, then runs the schedule model (CPM and 1,000 seeded draws) in the background. This is graph computation only: recovery, robustness and information value stay limited to 100 issues in Decision Lab. Nothing is written to Jira.</p>
    {unavailable && <p data-testid="jobs-unavailable">Background analysis is not available here, so it is treated as off.</p>}
    {activation && !activation.enabled && <p role="status" data-testid="jobs-off">Background analysis is off on this site. Nothing is read or stored. It can be turned on only in the Development environment.</p>}
    {activation?.enabled && <>
      <div className="integrity-controls">
        <label>Projects<input type="text" value={projects} aria-label="Projects" placeholder="FAC, INV" autoComplete="off" disabled={busy || (!!job && !terminal)} onChange={(event) => setProjects(event.target.value.slice(0, 80))} /></label>
        <label>First key (optional)<input type="text" value={from} aria-label="First key" placeholder="ITS-1" autoComplete="off" disabled={busy || (!!job && !terminal)} onChange={(event) => setFrom(event.target.value.slice(0, 40))} /></label>
        <label>Last key (optional)<input type="text" value={to} aria-label="Last key" placeholder="ITS-1000" autoComplete="off" disabled={busy || (!!job && !terminal)} onChange={(event) => setTo(event.target.value.slice(0, 40))} /></label>
      </div>
      <p className="panel-foot">One job per person and {activation.siteLimit === 1 ? 'one' : activation.siteLimit} per site at a time. A job not finished within {activation.deadlineMinutes} minutes is deleted. A key range reads only those issues; links leaving it are listed as gaps, never dropped.</p>
      <div className="receipt-actions">
        <button type="button" className="button button-primary" disabled={busy || (!!job && !terminal)} onClick={() => void start()}>Start background analysis</button>
        {job && !terminal && !busy && <button type="button" className="button" onClick={() => void drive(job.jobId, timing ?? { startedAt: Date.now(), readMs: 0, sealedAt: null, finishedAt: null })}>Continue</button>}
        {job && !terminal && <button type="button" className="button" onClick={() => void act('cancel')}>Cancel</button>}
        {job && terminal && <button type="button" className="button" disabled={busy} onClick={() => void act('delete')}>Delete job and its data</button>}
        <button type="button" className="button" onClick={() => void inspect()}>Storage report (administrators)</button>
      </div>
    </>}
    {note && <p role="alert" className="decision-error">{note}</p>}
    {done && !note && <p role="status">{done}</p>}
    {job && <div role="status" aria-live="polite" data-testid="job-progress">
      <p><strong>{job.state}</strong>: {STATE_MEANING[job.state] ?? ''}{job.failure ? ` ${job.failure.message}` : ''}</p>
      <p>{job.pagesDone} pages read, {job.issueCount} issues.{timing ? ` Reading took ${seconds(timing.readMs)}.` : ''}{timing?.sealedAt && timing.finishedAt ? ` Queue and analysis took ${seconds(timing.finishedAt - timing.sealedAt)}; ${seconds(timing.finishedAt - timing.startedAt)} in all.` : ''}</p>
      {status?.resultBytes ? <p className="panel-foot">Stored result: {status.resultBytes.toLocaleString()} bytes. Snapshot <code>{status.snapshotDigest?.slice(0, 16)}…</code></p> : null}
    </div>}
    {job && terminal && ['complete', 'partial', 'exceeds-supported-limit'].includes(job.state) && <div className="receipt-actions">
      <button type="button" className="button" disabled={busy} onClick={() => void read(false)}>Show result</button>
      <button type="button" className="button" disabled={busy} onClick={() => void read(true)}>Check again (recompute)</button>
    </div>}
    {gaps && (gaps.retrieval || gaps.unresolvedEndpoints.length > 0 || (gaps.externalBlockers ?? []).length > 0) && <div data-testid="job-gaps">
      <h3>Why the evidence is incomplete</h3>
      <ul className="plain-list">
        {gaps.retrieval && <li>{retrievalGapText(gaps.retrieval)}</li>}
        {(gaps.rangeEndpointsMissing ?? []).length > 0 && <li>Missing from what Jira returned: {gaps.rangeEndpointsMissing!.join(', ')}.</li>}
        {gaps.unresolvedEndpoints.length > 0 && <li>{gaps.unresolvedEndpoints.length} linked issue{gaps.unresolvedEndpoints.length === 1 ? ' was' : 's were'} not read (outside the range, or not visible to you): {gaps.unresolvedEndpoints.slice(0, 20).join(', ')}{gaps.unresolvedEndpoints.length > 20 ? '…' : ''}</li>}
        {(gaps.externalBlockers ?? []).length > 0 && <li>{gaps.externalBlockers!.length} blocker{gaps.externalBlockers!.length === 1 ? '' : 's'} in projects that were not selected: {gaps.externalBlockers!.slice(0, 20).join(', ')}{gaps.externalBlockers!.length > 20 ? '…' : ''}</li>}
      </ul>
      <p className="panel-foot">No forecast is given for incomplete evidence. Links to issues your account cannot see are not reported by Jira at all, so completeness is only for what you can see.</p>
    </div>}
    {/* The job's state says whether the evidence was read in full; the engine's own state says whether it could
        compute. Figures are shown only when both are complete (the engine withholds them, for example, when an issue
        has no Jira estimate). */}
    {result?.state === 'complete' && result.result && result.result.state !== 'complete' && <div data-testid="job-engine-withheld">
      <h3>No forecast: the engine reports {String(result.result.state).replace(/-/g, ' ')}</h3>
      <ul className="plain-list">{engineReasons(result.result).map((line) => <li key={line}>{line}</li>)}</ul>
      <p className="panel-foot">{withheldReason(result.result.state)} Nothing was guessed. Result digest <code>{result.resultDigest?.slice(0, 16)}…</code>{result.revalidated ? ' · recomputed now and identical' : ''}.</p>
    </div>}
    {result?.state === 'complete' && result.result?.state === 'complete' && <div data-testid="job-result">
      <h3>Forecast for {result.issueCount} issues</h3>
      <p>P50 {days(result.result.monteCarlo?.completionDays?.p50Days)} · P80 {days(result.result.monteCarlo?.completionDays?.p80Days)} · P95 {days(result.result.monteCarlo?.completionDays?.p95Days)} · CPM {days(result.result.cpm?.projectDurationDays)}</p>
      <p className="panel-foot">Critical path: {(result.result.cpm?.criticalPath ?? []).length} issues. Result digest <code>{result.resultDigest?.slice(0, 16)}…</code>{result.revalidated ? ' · recomputed now and identical' : ''}. Access to every project was checked again for this read.</p>
    </div>}
    {storage && <p role="status" data-testid="job-storage">Job storage on this site: {storage.records} records, {storage.snapshotChunks} snapshot parts, {storage.resultParts} result parts, {storage.userSlots} user slots, {storage.siteSlots} site slots{storage.capped ? ' (count capped)' : ''}. Listing can lag a few seconds behind deletions.</p>}
  </section>;
}
