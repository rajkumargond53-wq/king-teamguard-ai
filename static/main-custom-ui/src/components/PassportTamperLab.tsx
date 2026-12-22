import { useEffect, useRef, useState } from 'react';
import type { AttackId, IntelligenceAttackId, SignatureAttackId, SolverAttackId, Verification } from '../lib/passportRuntime';
import type { PassportState } from './usePassport';

const CHOICES: Array<[AttackId, string]> = [
  ['math-input', 'Change one estimate in the receipt'], ['inflated-probability', 'Inflate the deadline probability'], ['policy-trace', 'Flip one policy rule result'],
  ['theorem-claim', 'Weaken a theorem statement'], ['approval-evidence', 'Add an approval that never happened'], ['audit-event', 'Edit an audit event'],
];
const SOLVER_CHOICES: Array<[SolverAttackId, string]> = [
  ['solver-status', 'Flip a solver answer'], ['solver-witness', 'Change a witness value'], ['solver-finding', 'Claim a different finding'],
  ['solver-input', 'Ask the solver about a different plan'], ['solver-unsupported', 'Report an unsupported question as answered'], ['solver-questions', 'Replace the list of questions'],
];
const INTELLIGENCE_CHOICES: Array<[IntelligenceAttackId, string]> = [
  ['intelligence-decision', 'Recommend a different plan'], ['intelligence-chance', 'Change the delivery chance'], ['intelligence-limit', 'Loosen a limit the run used'],
  ['intelligence-robustness', 'Change the stress-test summary'], ['intelligence-graph', 'Run the analysis on a different graph'], ['intelligence-execute', 'Claim the decision was executed'],
];
type Step = { title: string; detail: string; result: Verification | null };
const word = (verdict: string) => verdict.replace(/_/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());

/**
 * The passport version of the Integrity Lab. It changes a COPY of the passport, re-seals the digests
 * the way a careful forger would, and asks the same verifier that checks real passports to judge it.
 * The original is never modified, and nothing is sent to a server.
 */
export function PassportTamperLab({ passport }: { passport: PassportState }) {
  const [choice, setChoice] = useState<AttackId | SolverAttackId | IntelligenceAttackId>('math-input'); const [steps, setSteps] = useState<Step[]>([]); const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const run = useRef(0); const root = passport.passport?.digests.root ?? null;
  useEffect(() => { run.current += 1; setSteps([]); setNote(''); setBusy(false); }, [root]);
  useEffect(() => () => { run.current += 1; }, []);

  const start = async () => {
    const original = passport.passport; if (!original || busy) return;
    const request = ++run.current; setBusy(true); setNote('');
    try {
      const runtime = await passport.runtime(); const altered = choice.startsWith('intelligence-') ? runtime.alterIntelligence(original, choice as IntelligenceAttackId, true) : choice.startsWith('solver-') ? runtime.alterSolver(original, choice as SolverAttackId, true) : runtime.alterPassport(original, choice as AttackId, true);
      if (!altered) { setSteps([]); setNote('This passport has nothing of that kind to change. Choose another change, or create a passport with more evidence.'); return; }
      const plan: Array<{ title: string; detail: string; value: unknown }> = [
        { title: '1. Original passport', detail: 'A copy of your passport, unchanged.', value: original },
        { title: '2. Changed copy', detail: `${altered.detail} The digests were recomputed so that they agree.`, value: altered.passport },
        { title: '3. Restored passport', detail: 'A new copy of the original. The changed copy was discarded.', value: original },
      ];
      const done: Step[] = plan.map(({ title, detail }) => ({ title, detail, result: null })); setSteps([...done]);
      for (const [index, item] of plan.entries()) {
        const result = await runtime.verifyIntegrity(JSON.stringify(item.value));
        if (request !== run.current) return;
        done[index] = { ...done[index], result }; setSteps([...done]);
      }
      const [first, second, third] = done.map((item) => item.result!.summary.verdict);
      const failing = done[1].result!.components.filter((component) => component.status === 'FAILED').map((component) => component.title);
      setNote(second === 'REJECTED' && first !== 'REJECTED' && third === first ? `The verifier rejected the changed copy even though its digests agreed. The check that caught it: ${failing.join(', ')}. Your passport was not modified.`
        : first === 'REJECTED' ? 'The original was not accepted, so this run shows nothing about tampering.' : 'The run did not end as expected. Read each result.');
    } catch { setNote('The test could not run. Nothing was concluded.'); } finally { if (request === run.current) setBusy(false); }
  };

  return <div className="passport-tamper" aria-busy={busy}>
    <h3>Can a passport be changed unnoticed?</h3>
    <p className="panel-description">The lab changes a temporary copy of your passport and recomputes its digests, as a forger would. The verifier then judges it. It uses no server.</p>
    {passport.passport ? <div className="integrity-controls"><label>Change to make<select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value as AttackId | SolverAttackId | IntelligenceAttackId)}>{[...CHOICES, ...(passport.passport?.sections.solver ? SOLVER_CHOICES : []), ...(passport.passport?.sections.intelligence ? INTELLIGENCE_CHOICES : [])].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <button type="button" className="button button-primary" disabled={busy} onClick={() => void start()}>{busy ? 'Checking…' : 'Run passport tamper test'}</button></div>
      : <p className="muted">Create a passport first (Decision Passport panel). The test needs one to copy.</p>}
    {steps.length > 0 && <ol className="integrity-steps">{steps.map((step) => <li key={step.title} className={step.result ? step.result.summary.verdict === 'REJECTED' ? 'integrity-tampered' : 'integrity-verified' : ''}>
      <strong>{step.title}</strong><span>{step.detail}</span>
      {step.result ? <b>{word(step.result.summary.verdict)}</b> : <small>Checking…</small>}
      {step.result && step.result.components.filter((component) => component.status === 'FAILED').map((component) => <small key={component.id}>{component.title}: {component.problems[0]?.explanation}</small>)}
    </li>)}</ol>}
    {note && <p role="status" className="receipt-message">{note}</p>}
    <p className="panel-foot">Re-sealing makes the digests agree, so the digest check alone would accept the copy. The deeper checks (receipt recomputation, policy trace, theorem list, hash chain, recorded approvals) are what reject it. A forger who also rebuilds a whole hash chain can only be caught by a head hash from a trusted source.</p>
  </div>;
}

const SIGNATURE_CHOICES: Array<[SignatureAttackId, string]> = [
  ['sig-bitflip', 'Flip one bit of the signature'], ['sig-edit-reseal', 'Edit the content and re-seal the digests, keeping the signature'], ['sig-downgrade', 'Claim a weaker algorithm (ML-DSA-44)'],
  ['sig-key-swap', "Replace the signer's public key with another key"], ['sig-strip', 'Remove the signature (verifier requires one)'], ['sig-revoked', 'Verify against a trust store where the key is revoked'], ['sig-wrong-tenant', 'Verify as another tenant'],
];

/**
 * The signature version of the lab. It uses a bundled SYNTHETIC passport that was signed offline with a key that no longer exists,
 * and the matching public trust store. Nothing here can sign: no private key is held. Each change is something an attacker without
 * the key could really do, and the same verifier that checks real passports judges the copy.
 */
export function SignatureTamperLab({ passport }: { passport: PassportState }) {
  const [choice, setChoice] = useState<SignatureAttackId>('sig-bitflip'); const [steps, setSteps] = useState<Step[]>([]); const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const run = useRef(0); useEffect(() => () => { run.current += 1; }, []);
  const start = async () => {
    if (busy) return; const request = ++run.current; setBusy(true); setNote(''); setSteps([]);
    try {
      const rt = await passport.runtime(); const sample = await rt.loadSignedSample(); const attack = rt.alterSigned(sample.passport, sample.trustStore, choice, sample.otherPublicKey);
      if (!attack) { setNote('That change could not be made to the sample.'); return; }
      const trustFor = (store: unknown, policy: { minimumAlgorithm?: string; expectedTenant?: string; requireSignature?: boolean }) => ({ trustText: JSON.stringify(store), minimum: policy.minimumAlgorithm ?? 'ML-DSA-65', requireSignature: !!policy.requireSignature, tenant: policy.expectedTenant ?? 'tenant-fixture' });
      const plan = [
        { title: '1. Original signed sample', detail: 'A synthetic passport, signed offline. The trust store holds its public key.', text: JSON.stringify(sample.passport), settings: trustFor(sample.trustStore, {}) },
        { title: '2. Changed copy', detail: attack.detail, text: JSON.stringify(attack.passport), settings: trustFor(attack.store, attack.policy) },
        { title: '3. Restored sample', detail: 'A new copy of the original. The changed copy was discarded.', text: JSON.stringify(sample.passport), settings: trustFor(sample.trustStore, {}) },
      ];
      const done: Step[] = plan.map(({ title, detail }) => ({ title, detail, result: null })); setSteps([...done]);
      for (const [index, item] of plan.entries()) {
        const { result } = await rt.verifyWithSignature(item.text, item.settings); if (request !== run.current) return;
        done[index] = { ...done[index], result }; setSteps([...done]);
      }
      const [first, second, third] = done.map((item) => item.result?.summary.verdict);
      const codes = done[1].result?.components.flatMap((component) => component.status === 'FAILED' ? component.problems.map((problem) => problem.code) : []) ?? [];
      setNote(first !== 'REJECTED' && second === 'REJECTED' && third === first ? `The verifier rejected the changed copy. Reasons: ${codes.join(', ')}. The sample was not modified, and nothing could be re-signed because no private key exists here.` : 'The run did not end as expected. Read each result.');
    } catch { setNote('The test could not run. Nothing was concluded.'); } finally { if (request === run.current) setBusy(false); }
  };
  return <div className="signature-tamper" aria-busy={busy} data-testid="signature-lab">
    <h3>Can a signed passport be forged?</h3>
    <p className="panel-description">The lab uses a bundled synthetic passport that was signed with an ML-DSA key that has since been discarded. It tries what an attacker without that key could try. The verifier then judges each copy. It uses no server and cannot sign.</p>
    <div className="integrity-controls"><label>Forgery to try<select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value as SignatureAttackId)}>{SIGNATURE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button type="button" className="button button-primary" disabled={busy} onClick={() => void start()}>{busy ? 'Checking…' : 'Run signature tamper test'}</button></div>
    {steps.length > 0 && <ol className="integrity-steps">{steps.map((step) => <li key={step.title} className={step.result ? step.result.summary.verdict === 'REJECTED' ? 'integrity-tampered' : 'integrity-verified' : ''}>
      <strong>{step.title}</strong><span>{step.detail}</span>
      {step.result ? <b>{word(step.result.summary.verdict)}</b> : <small>Checking…</small>}
      {step.result && step.result.components.filter((component) => component.status === 'FAILED').map((component) => <small key={component.id}>{component.title}: {component.problems[0]?.explanation}</small>)}
    </li>)}</ol>}
    {note && <p role="status" className="receipt-message">{note}</p>}
    <p className="panel-foot">A signature protects against changes by someone who lacks the key. It does not protect against the key holder signing something wrong, a stolen key (revoke it), or a verifier that trusts the wrong key. It is not a claim of absolute or permanent security.</p>
  </div>;
}
