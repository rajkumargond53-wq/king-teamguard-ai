import { useEffect, useRef, useState } from 'react';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import { alterReceipt, type AlterationId } from '../lib/tamper';
import { Help } from './SubNav';
import type { DecisionLabController } from './useDecisionLab';
import { PassportTamperLab, SignatureTamperLab } from './PassportTamperLab';
import type { PassportState } from './usePassport';

type Verdict = { status: string; reason: string };
type Step = { title: string; detail: string; verdict: Verdict | null };
const words: Record<string, string> = { verified: 'Accepted', tampered: 'Rejected', invalid: 'Rejected as unreadable', 'unsupported-version': 'Version not supported', failed: 'Check did not finish' };
const choices: Array<[AlterationId, string]> = [['estimate', 'Change one estimate'], ['result', 'Make the forecast look better'], ['link', 'Remove a dependency'], ['digest', 'Change the recorded hash']];

/**
 * Show that the verifier rejects a changed receipt. Every status below is the reply
 * of the same resolver that checks real receipts. The copy lives in this component
 * only, so the original and its recorded check are never replaced.
 */
export function IntegrityLab({ lab, passport }: { lab: DecisionLabController; passport?: PassportState }) {
  const { currentReceipt: receipt, currentReceiptJson: json } = lab;
  const [choice, setChoice] = useState<AlterationId>('result');
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const run = useRef(0); const latest = useRef(json); latest.current = json;
  useEffect(() => { run.current += 1; setSteps([]); setBusy(false); setNote(''); }, [json, lab.selectionKey]);
  useEffect(() => () => { run.current += 1; }, []);

  const start = async () => {
    if (!receipt || busy) return;
    const request = ++run.current; const before = json; const current = () => request === run.current;
    const altered = alterReceipt(receipt, choice);
    if (!altered) { setSteps([]); setNote('This receipt has nothing of that kind to change. Choose another change.'); return; }
    setBusy(true); setNote('');
    const plan = [
      { title: '1. Original receipt', detail: 'A copy of the current receipt, unchanged.', receipt: JSON.parse(before) as MathReceiptV1 },
      { title: '2. Changed copy', detail: altered.detail, receipt: altered.receipt },
      { title: '3. Restored receipt', detail: 'A new copy of the original. The changed copy was discarded.', receipt: JSON.parse(before) as MathReceiptV1 },
    ];
    const done: Step[] = plan.map(({ title, detail }) => ({ title, detail, verdict: null })); setSteps([...done]);
    for (const [index, item] of plan.entries()) {
      let verdict: Verdict = { status: 'failed', reason: 'The verifier could not be reached. Nothing is concluded.' };
      try {
        const reply = await lab.analyze(lab.projectKeys, 0, null, [], { mode: 'receipt', receipt: item.receipt });
        verdict = reply.ok ? reply.data.phase3b?.verification ?? { status: 'failed', reason: 'The verifier returned no decision.' } : { status: 'failed', reason: reply.error.message };
      } catch { /* Keep the failure text above. */ }
      if (!current()) return;
      done[index] = { ...done[index], verdict }; setSteps([...done]);
    }
    const [first, second, third] = done.map((item) => item.verdict!.status);
    const untouched = latest.current === before;
    setNote(first === 'verified' && second === 'tampered' && third === 'verified' && untouched ? 'The verifier accepted the original and rejected the changed copy. Your receipt was not modified.'
      : first !== 'verified' ? 'The original was not accepted, so this run shows nothing about tampering. Create a new receipt and try again.'
      : `The run did not end as expected. Read each result.${untouched ? ' Your receipt was not modified.' : ''}`);
    setBusy(false);
  };

  return <section className="panel integrity-lab" aria-labelledby="integrity-title" aria-busy={busy}>
    <div className="panel-heading"><div><div className="section-overline">Decision Integrity Lab</div><h2 id="integrity-title">Can a receipt be changed unnoticed?</h2></div><span className="panel-tag">Demonstration on a copy</span></div>
    <p className="panel-description">TeamGuard changes a temporary copy of your receipt and asks the real verifier to judge it.</p>
    {receipt ? <div className="integrity-controls"><label>Change to make<select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value as AlterationId)}>{choices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <button type="button" className="button button-primary" disabled={busy || !lab.live || lab.loading} onClick={() => void start()}>{busy ? 'Checking…' : 'Run tamper test'}</button></div>
      : <p className="muted">Create a math receipt first. The test needs a valid one.</p>}
    {steps.length > 0 && <ol className="integrity-steps">{steps.map((step) => <li key={step.title} className={step.verdict ? `integrity-${step.verdict.status}` : ''}><strong>{step.title}</strong><span>{step.detail}</span><b>{step.verdict ? words[step.verdict.status] ?? step.verdict.status : busy ? 'Waiting…' : ''}</b>{step.verdict && <small>{step.verdict.reason}</small>}</li>)}</ol>}
    <p role="status">{note}</p>
    <Help label="What this proves, and what it does not"><ul className="plain-list"><li><strong>Integrity:</strong> the hashes show that the content is unchanged. They are not signatures. Someone who recalculates every hash and result can build a new, consistent receipt from false inputs.</li><li><strong>Recalculation:</strong> the verifier runs the forecast again from the inputs and compares the results.</li><li><strong>Accuracy:</strong> neither check shows that the forecast was right. See History &amp; accuracy for that.</li></ul></Help>
    {passport && <PassportTamperLab passport={passport} />}
    {passport && <SignatureTamperLab passport={passport} />}
  </section>;
}
