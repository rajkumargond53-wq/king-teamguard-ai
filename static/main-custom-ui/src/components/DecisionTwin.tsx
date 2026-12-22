import { useEffect, useRef, useState } from 'react';
import type { DecisionTwin as Twin, TwinFile } from '../../../../src/quant/decision-twin';
/** Plain numbers, copied so the first page load does not pull in the engine. A test keeps them equal to the engine's. */
export const TWIN_LIMITS = { files: 12, bytesPerFile: 4 * 1024 * 1024, totalBytes: 16 * 1024 * 1024 } as const;
import { jiraApi } from '../lib/api';
import { percent } from '../lib/recoveryView';
import type { DecisionLabController } from './useDecisionLab';

/** The twin engine and the Passport verifier load only when someone builds a twin. */
const loadTwin = () => import('../../../../src/quant/decision-twin');
const loadPassport = () => import('../lib/passportRuntime');

const STATE_TEXT: Record<Twin['state'], string> = {
  empty: 'No files opened', 'too-many-files': 'Too many files', 'nothing-accepted': 'No file was accepted', 'mixed-scope': 'Files about different projects', ready: 'Decision timeline',
};
const day = (iso: string | null) => (iso && /^\d{4}-/.test(iso) ? iso.slice(0, 10) : iso ?? 'unknown');

/**
 * Unified Decision Digital Twin. A person opens saved evidence files; each is verified
 * here with its existing verifier and placed on one timeline. Files stay in memory on
 * this page: nothing is stored, and nothing is read from Jira unless the person asks
 * for the outcome, which uses the existing server-checked lookup.
 */
export function DecisionTwin({ lab }: { lab: DecisionLabController }) {
  const [files, setFiles] = useState<TwinFile[]>([]);
  const [twin, setTwin] = useState<Twin | null>(null);
  const [busy, setBusy] = useState(''); const [problem, setProblem] = useState('');
  const run = useRef(0);

  // An outcome belongs to the Jira selection it was read with.
  useEffect(() => { run.current += 1; setBusy(''); setTwin((current) => (current?.outcome ? null : current)); }, [lab.selectionKey]);

  const build = async (next: TwinFile[], outcome: Parameters<Awaited<ReturnType<typeof loadTwin>>['buildDecisionTwin']>[1]['outcome'] = null) => {
    const request = ++run.current; setBusy(outcome ? 'outcome' : 'build'); setProblem('');
    try {
      const [engine, passport] = await Promise.all([loadTwin(), loadPassport()]);
      const result = await engine.buildDecisionTwin(next, {
        passport: async (text) => (await passport.verifyWithSignature(text, passport.NO_SIGNATURE_SETTINGS)).result,
        outcome,
      });
      if (request === run.current) setTwin(result);
    } catch {
      if (request === run.current) setProblem('The files could not be checked. Nothing is concluded.');
    } finally { if (request === run.current) setBusy(''); }
  };

  const open = async (list: FileList | null) => {
    if (!list?.length) return;
    // Sizes are checked before any file is read, so a huge file never reaches memory.
    // An oversized set is refused as a whole; no file is dropped silently.
    const all = [...list]; const total = all.reduce((sum, file) => sum + file.size, 0);
    if (all.length > TWIN_LIMITS.files || total > TWIN_LIMITS.totalBytes || all.some((file) => file.size > TWIN_LIMITS.bytesPerFile)) {
      run.current += 1; setFiles([]); setTwin(null); setBusy('');
      setProblem(`A twin takes at most ${TWIN_LIMITS.files} files, 4 MiB each and 16 MiB in all. You chose ${all.length} files (${total} bytes). Nothing was read.`); return;
    }
    const next = await Promise.all(all.map(async (file) => ({ name: file.name, text: await file.text() })));
    setFiles(next); setTwin(null); void build(next);
  };

  const latest = twin?.trajectory.at(-1) ?? null;
  const lookUp = async () => {
    if (!latest || busy) return;
    const { findReceipt } = await loadTwin(); const receipt = findReceipt(files, latest.receiptHash);
    if (!receipt) { setProblem('The forecast could not be found in the opened files.'); return; }
    const request = ++run.current; setBusy('outcome'); setProblem('');
    let reply;
    try { reply = await jiraApi.outcome(receipt, Boolean(lab.scenario)); } catch { reply = null; }
    if (request !== run.current) return;
    setBusy('');
    if (!reply || !reply.ok) { setProblem(reply ? reply.error.message : 'The outcome could not be read. Nothing is concluded.'); return; }
    if (!reply.data.outcome) { setProblem(reply.data.retrieval.state !== 'complete' ? 'Jira history was read only in part, so the outcome is unknown.' : reply.data.verification.reason); return; }
    void build(files, { receiptHash: latest.receiptHash, observed: reply.data.outcome });
  };

  return <section className="panel decision-twin" aria-labelledby="twin-title" aria-busy={Boolean(busy)} data-testid="decision-twin">
    <div className="panel-heading"><div><div className="section-overline">Decision digital twin</div><h2 id="twin-title">How did this decision change over time?</h2></div><span className="panel-tag">Offline, nothing stored</span></div>
    <p className="panel-description">Open saved math receipts, Decision Passports and challenge certificates about one decision. Each file is verified, then placed on one timeline. Files are linked only by the digests they carry.</p>
    <div className="integrity-controls"><label>Evidence files (up to 12)<input type="file" multiple accept=".json,application/json" aria-label="Evidence files" onChange={(event) => { void open(event.target.files); event.target.value = ''; }} /></label></div>
    {busy === 'build' && <p role="status">Verifying {files.length} file{files.length === 1 ? '' : 's'}…</p>}
    {problem && <p className="decision-error" role="alert">{problem}</p>}
    {twin && <div className="replay-result" role="status">
      <h3>{STATE_TEXT[twin.state]}</h3>
      <p>{twin.reason}{twin.duplicates ? ` ${twin.duplicates} duplicate file${twin.duplicates === 1 ? ' was' : 's were'} counted once.` : ''}</p>

      {twin.snapshots.length > 0 && <><h4>Files</h4><ul className="plain-list" data-testid="twin-files">{twin.snapshots.map((snapshot, index) => <li key={`${snapshot.file}-${index}`}>
        <strong>{snapshot.file}</strong>: {snapshot.kind === 'unknown' ? 'unrecognized' : snapshot.kind}, {snapshot.accepted ? 'accepted' : `not used (${snapshot.status})`}. {snapshot.accepted ? '' : snapshot.reason}</li>)}</ul></>}

      {twin.currency && <p className={twin.currency.state === 'current' ? '' : 'decision-error'} data-testid="twin-currency"><strong>{twin.currency.state === 'current' ? 'Current.' : twin.currency.state === 'stale' ? 'Stale.' : 'Newer evidence exists.'}</strong> {twin.currency.detail}</p>}

      {twin.timeline.length > 0 && <><h4>Timeline</h4><ol className="plain-list" data-testid="twin-timeline">{twin.timeline.map((event, index) => <li key={`${event.kind}-${index}`}><strong>{day(event.at)} · {event.title}.</strong> {event.detail}</li>)}</ol></>}

      {twin.trajectory.length > 0 && <><h4>Forecast over time</h4>
        <table className="data-table" data-testid="twin-trajectory"><thead><tr><th>Evidence captured</th><th>Deadline</th><th>Chance of meeting it</th><th>P80 finish</th><th>Comparable with the row before</th></tr></thead>
          <tbody>{twin.trajectory.map((point) => <tr key={point.receiptHash}><td>{day(point.at)}</td><td>{day(point.deadline)}</td><td>{percent(point.deadlineProbability)}</td><td>{point.p80Days === null ? 'Unknown' : `${point.p80Days.toFixed(1)} business days`}</td><td>{point.comparable ? 'Yes' : `No. ${point.note}`}</td></tr>)}</tbody></table></>}

      {twin.transitions.length > 0 && <><h4>What changed between forecasts</h4><ul className="plain-list">{twin.transitions.map((step) => <li key={`${step.from}-${step.to}`}>{day(step.replay.before.capturedAt)} to {day(step.replay.after.capturedAt)}: {step.replay.stale ? step.replay.changes.map((change) => change.title.toLowerCase()).join('; ') : 'nothing that changes the forecast'}.</li>)}</ul>
        {twin.transitions.some((step) => step.replay.changes.length > 1) && <p className="muted">When several things change at once, TeamGuard does not say how much each one contributed.</p>}</>}

      {twin.state === 'ready' && latest && !twin.outcome && <div className="receipt-actions"><button type="button" className="button" disabled={!lab.live || Boolean(busy)} onClick={() => void lookUp()}>{busy === 'outcome' ? 'Reading history…' : 'Look up what happened to the latest forecast'}</button>
        {!lab.live && <span className="muted"> Needs a live Jira or scenario selection.</span>}</div>}

      <ul className="plain-list muted" data-testid="twin-statements">{twin.statements.map((statement) => <li key={statement}>{statement}</li>)}</ul>
    </div>}
  </section>;
}
