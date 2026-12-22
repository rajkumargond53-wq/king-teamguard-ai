import { useEffect, useRef, useState } from 'react';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import { compareReceipts, type Replay } from '../../../../src/quant/replay';
import { revalidate, savedSettings, type Revalidation } from '../../../../src/quant/revalidation';
import { jiraApi } from '../lib/api';
import { percent } from '../lib/recoveryView';
import type { OutcomeCheck, PlanView } from '../types';
import { planStatusText } from './PlanApprovals';
import type { DecisionLabController } from './useDecisionLab';

type Result = { hash: string; replay: Replay | null; outcome: OutcomeCheck | null; problem: string; revalidation?: Revalidation | null };

/**
 * Compare an earlier receipt with the evidence on this page, and with what really
 * happened. The old receipt is verified first and is never rewritten.
 */
export function DecisionReplay({ lab, plans }: { lab: DecisionLabController; plans: PlanView[] | null }) {
  const { currentReceipt } = lab; const [text, setText] = useState('');
  const [result, setResult] = useState<Result | null>(null); const [busy, setBusy] = useState(''); const [problem, setProblem] = useState('');
  const run = useRef(0); const freshHash = currentReceipt?.mathematicalResultHash ?? null;
  const reset = () => { run.current += 1; setResult(null); setBusy(''); setProblem(''); };
  useEffect(() => { reset(); setText(''); }, [lab.selectionKey]);
  // A comparison is only true for the evidence it was made with.
  useEffect(reset, [freshHash]);
  const parse = (source = text): MathReceiptV1 | null => {
    if (new TextEncoder().encode(source).byteLength > 512 * 1024) { setProblem('The receipt is larger than 512 KiB.'); return null; }
    try { const value = JSON.parse(source); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* Reported below. */ }
    setProblem('This is not receipt JSON.'); return null;
  };
  const act = async (label: string, work: (receipt: MathReceiptV1) => Promise<Partial<Result>>, source = text) => {
    const receipt = parse(source); if (!receipt || busy) return;
    const request = ++run.current; setBusy(label); setProblem('');
    let next: Partial<Result>;
    try { next = await work(receipt); } catch { next = { problem: 'The check could not reach the server. Nothing is concluded.' }; }
    if (request !== run.current) return;
    const hash = String(receipt.mathematicalResultHash);
    setBusy(''); setResult((current) => ({ ...(current?.hash === hash ? current : { replay: null, outcome: null }), problem: '', ...next, hash } as Result));
  };
  const compare = () => act('compare', async (receipt) => {
    const reply = await lab.analyze(lab.projectKeys, 0, null, [], { mode: 'receipt', receipt });
    const check = reply.ok ? reply.data.phase3b?.verification : null;
    if (check?.status !== 'verified') return { replay: null, problem: `The earlier receipt was not accepted, so it is not compared. ${reply.ok ? check?.reason ?? '' : reply.error.message}` };
    return { replay: compareReceipts(receipt, currentReceipt!) };
  });
  /**
   * Revalidation on open (src/quant/revalidation.ts). Two existing read-only checks, as the signed-in user, with the
   * saved receipt's own projects, seed and deadline: verify the saved receipt, then compute today's receipt.
   * The replay comparison of the two decides whether the saved forecast, and plans built on it, may still be used.
   */
  const revalidateOnOpen = (source: string) => act('revalidate', async (receipt) => {
    const checkedAt = new Date().toISOString(); const settings = savedSettings(receipt);
    if (!settings) return { replay: null, revalidation: revalidate({ saved: receipt, verification: { status: 'invalid', reason: 'The receipt has no usable projects, seed or deadline.' }, fresh: null, checkedAt }) };
    const check = await lab.analyze(settings.projectKeys, settings.seed, settings.deadline, [], { mode: 'receipt', receipt });
    const verification = check.ok ? check.data.phase3b?.verification ?? null : null;
    if (verification?.status !== 'verified') {
      return { replay: null, revalidation: revalidate({ saved: receipt, verification: verification ?? { status: 'failed', reason: check.ok ? 'The check did not finish.' : check.error.message }, fresh: null, checkedAt }) };
    }
    const today = await lab.analyze(settings.projectKeys, settings.seed, settings.deadline, [], { mode: 'receipt' });
    const fresh = today.ok && today.data.phase3b?.state === 'complete' ? today.data.phase3b.result as MathReceiptV1 | null : null;
    const revalidation = revalidate({ saved: receipt, verification, fresh, freshProblem: today.ok ? String(today.data.phase3b?.completion ?? today.data.retrieval?.state ?? '') : today.error.message, checkedAt });
    return { replay: revalidation.replay, revalidation };
  }, source);
  const openFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 512 * 1024) { setProblem('The receipt is larger than 512 KiB.'); return; }
    const source = await file.text(); setText(source); reset(); void revalidateOnOpen(source);
  };
  const observe = () => act('outcome', async (receipt) => { const reply = await jiraApi.outcome(receipt, Boolean(lab.scenario)); return reply.ok ? { outcome: reply.data } : { outcome: null, problem: reply.error.message }; });
  const linked = result && plans?.filter((plan) => plan.envelope.receipt.mathematicalResultHash === result.hash);
  const { replay, outcome } = result ?? {}; const seen = outcome?.outcome;
  return <section className="panel decision-replay" aria-labelledby="replay-title" aria-busy={Boolean(busy)}>
    <div className="panel-heading"><div><div className="section-overline">Decision replay</div><h2 id="replay-title">Does an earlier decision still hold?</h2></div><span className="panel-tag">Read-only</span></div>
    <p className="panel-description">Paste a receipt you saved earlier. TeamGuard verifies it, then compares it with the analysis on this page.</p>
    <label className="receipt-input">Earlier receipt JSON<textarea value={text} onChange={(event) => { setText(event.target.value); reset(); }}
      onPaste={(event) => { const source = event.clipboardData.getData('text'); if (source.trim()) { event.preventDefault(); setText(source); reset(); void revalidateOnOpen(source); } }} /></label>
    <label className="receipt-input">Open a saved receipt file<input type="file" accept="application/json,.json" disabled={!lab.live || Boolean(busy)} onChange={(event) => { void openFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
    <p className="muted">Opening or pasting a saved receipt checks it again at once: TeamGuard verifies it and recomputes it from today’s Jira as you, with its own projects, seed and deadline.</p>
    <div className="receipt-actions"><button type="button" className="button button-primary" disabled={!lab.live || !text.trim() || Boolean(busy) || !currentReceipt || lab.loading} onClick={() => void compare()}>{busy === 'compare' ? 'Comparing…' : 'Compare with today'}</button>
      <button type="button" className="button" disabled={!lab.live || !text.trim() || Boolean(busy)} onClick={() => void observe()}>{busy === 'outcome' ? 'Reading history…' : 'Look up what happened'}</button></div>
    {!currentReceipt && <p className="muted">To compare, create a math receipt for the current analysis first.</p>}
    {(problem || result?.problem) && <p className="decision-error" role="alert">{problem || result!.problem}</p>}
    {busy === 'revalidate' && <p role="status">Checking the saved receipt against today’s Jira…</p>}
    {result?.revalidation && <div role="status" aria-label="Revalidation on open" className="replay-result">
      <h3>{result.revalidation.verdict === 'current' ? 'Checked on open: still current' : result.revalidation.verdict === 'stale' ? 'Checked on open: stale' : 'Checked on open: not supported'}</h3>
      <p>{result.revalidation.recommendationUsable ? 'The saved forecast, and plans built on it, still match the evidence.' : 'Do not use the saved forecast, or any recommendation or plan built on it, until it is calculated again.'}</p>
      <ul className="plain-list">{result.revalidation.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      <p className="panel-foot">Checked {result.revalidation.checkedAt.slice(0, 16).replace('T', ' ')} UTC against the Jira evidence your account can see. Nothing was stored.</p></div>}
    {replay && <div role="status" className="replay-result"><h3>{replay.stale ? 'Stale: the evidence has changed' : 'Current: the evidence is the same'}</h3>
      <p>{replay.stale ? 'Do not use the earlier recommendation without calculating it again.' : 'The same issues, estimates, links and deadline give the same forecast.'} The chance of meeting the deadline was {percent(replay.before.deadlineProbability)} on {replay.before.capturedAt.slice(0, 10)}. It is {percent(replay.after.deadlineProbability)} now.</p>
      {replay.changes.map((change) => <div key={change.kind}><h4>{change.title}</h4><ul className="plain-list">{change.items.map((item) => <li key={item}>{item}</li>)}</ul>{change.total > change.items.length && <p className="muted">{change.total - change.items.length} more are not shown.</p>}</div>)}
      {replay.changes.length > 1 && <p className="panel-foot">Several things changed at once. TeamGuard does not say how much each one contributed.</p>}</div>}
    {outcome && <div role="status" className="replay-result"><h3>{!seen ? 'Outcome not available' : seen.state === 'finished' ? `Finished on ${seen.finishedAt!.slice(0, 10)}` : seen.state === 'not-finished' ? 'Not finished yet' : 'Outcome unknown'}</h3>
      {!seen ? <p>{outcome.retrieval.state !== 'complete' ? 'Jira history was read only in part, so the outcome is unknown.' : outcome.verification.reason}</p> : <><p>{seen.reason}{seen.metDeadline !== null && ` The original deadline was ${seen.metDeadline ? 'met' : 'missed'}.`}{seen.actualDays !== null && ` It took ${seen.actualDays.toFixed(1)} weekdays from the snapshot.`}</p>
        {seen.comparison && <p>That is {seen.comparison.position}.{seen.comparison.deadlineProbability !== null && ` The forecast gave the deadline a ${percent(seen.comparison.deadlineProbability)} chance. One result cannot show whether that figure was right.`}</p>}
        {seen.comparisonWithheld && <p>{seen.comparisonWithheld}</p>}
        <p className="panel-foot">TeamGuard does not know whether the team carried out a plan, so it does not say what caused this result.</p></>}</div>}
    {result && !lab.scenario && <p>{linked === null || linked === undefined ? 'Open Governance & Execution once to see plans linked to this receipt.' : linked.length ? linked.map((plan) => `Linked plan: ${planStatusText[plan.status]}, ${plan.approvals.length} of ${plan.required} approvals recorded.${result.revalidation && !result.revalidation.recommendationUsable ? ' It is not supported by current evidence: recalculate before acting on it.' : ''}`).join(' ') : 'No saved plan is linked to this receipt.'} A recorded approval does not authorize or prove any change in Jira.</p>}
  </section>;
}
