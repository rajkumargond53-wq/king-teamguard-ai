import { useEffect, useId, useRef, useState } from 'react';
import { useImmuneEvidence } from '../immune/EvidenceSignals';
import type { SignatureSettings, Verification } from '../lib/passportRuntime';
import { statusWord } from '../../../../verifier/src/report';
import { copyPlain } from '../lib/share';
import { useFeedback } from './Feedback';
import type { PassportState } from './usePassport';
import { ReleaseEvidenceCheck } from './ReleaseEvidence';

const LIMIT = 4 * 1024 * 1024;
const tone = (verdict: Verification['summary']['verdict']) => verdict === 'ACCEPTED_WITH_LIMITS' ? 'verified' : verdict === 'REJECTED' ? 'tampered' : 'warning';
const word = (verdict: string) => verdict.replace(/_/g, ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
const SECTION_NAMES: Record<string, string> = { mathematics: 'Mathematical receipt', recovery: 'Recovery candidates', solver: 'Constraint solver evidence', intelligence: 'Decision intelligence run', policy: 'Policy and symbolic trace', formal: 'Formal proof references', temporal: 'Temporal verification', audit: 'Audit events and decision records', authorization: 'Recorded approvals' };

/** What the signature check found, in words that keep a valid signature, a trusted signer and correct content apart. */
function authenticityText(result: Verification): string {
  const { summary } = result; const signer = summary.signer; const signed = result.components.some((item) => item.id === 'signature');
  if (summary.authenticity === 'TRUSTED_SIGNER_VERIFIED' && signer) return `Trusted signer verified: ${signer.algorithm} key ${signer.fingerprint.slice(0, 16)}…${signer.label ? ` "${signer.label}"` : ''}. The signing time (${signer.signedAt}) is claimed by the signer. This does not show the contents are right or that anything may run.`;
  if (summary.authenticity === 'SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED' && signer) return `Not established. The ${signer.algorithm} signature is valid for the key in the file (${signer.fingerprint.slice(0, 16)}…), but no trust store you supplied vouches for that key.`;
  return signed ? 'Not established. The signature check did not pass or could not run.' : 'Not established. The passport is not signed.';
}

type TrustPolicyView = { requirement: string; signature: string; signer: string; satisfied: boolean; acceptedUnderPolicy: boolean; explanation: string };
const trustPolicyOf = (result: Verification) => (result.summary as { trustPolicy?: TrustPolicyView }).trustPolicy ?? null;
/** Signature validity, signer trust and acceptance under the required policy, kept as three separate statements. */
function trustPolicyText(policy: TrustPolicyView): string {
  const required = policy.requirement === 'TRUSTED_SIGNER' ? 'a trusted signer' : policy.requirement === 'SIGNATURE_PRESENT' ? 'a signature, not a trusted signer' : 'nothing';
  return `Required: ${required}. Signature: ${policy.signature.replace(/_/g, ' ').toLowerCase()}. Signer: ${policy.signer.replace(/_/g, ' ').toLowerCase()}. Accepted under this policy: ${policy.acceptedUnderPolicy ? 'yes' : 'no'}. ${policy.explanation}`;
}

/** A verification, laid out so that each kind of statement stays apart. Text only: nothing from the file is rendered as markup. */
export function PassportResult({ result }: { result: Verification }) {
  const { summary } = result;
  return <div className={`receipt-verification receipt-${tone(summary.verdict)}`} role="status" aria-live="polite" data-testid="passport-result">
    <strong>{word(summary.verdict)}</strong>
    <span>{summary.verdictMeaning}</span>
    <ul className="plain-list passport-components">
      {result.components.map((component) => <li key={component.id + component.title}>
        <details open={['FAILED', 'VIOLATION', 'NOT_VERIFIED'].includes(component.status)}>
          <summary><b>{statusWord(component.status)}</b> · {component.title}</summary>
          <p className="panel-foot">How: {component.basis}</p>
          {component.checked.map((item) => <p key={item}>✓ {item}</p>)}
          {component.problems.map((problem) => <p key={problem.code + problem.explanation} role={component.status === 'FAILED' ? 'alert' : undefined}><b>{problem.code}</b>: {problem.explanation}</p>)}
          {component.notes.map((note) => <p key={note} className="panel-foot">{note}</p>)}
        </details>
      </li>)}
    </ul>
    <dl className="passport-kept-apart">
      <div><dt>Calculations recomputed</dt><dd>{summary.calculationsRecomputed.length ? summary.calculationsRecomputed.join(', ') : 'none'}</dd></div>
      <div><dt>Evidence integrity</dt><dd>{summary.evidenceIntegrity.replace('_', ' ').toLowerCase()}</dd></div>
      <div><dt>Formal proofs</dt><dd>{summary.referencedProofs.policyAuthorizationTheorems} policy and authorization theorems, {summary.referencedProofs.temporalModelTheorems} temporal model theorems: {summary.referencedProofs.kernelReplayedHere ? 'kernel replayed here' : 'referenced only. The Lean kernel was not run in this page.'}</dd></div>
      <div><dt>Missing or undecided</dt><dd>{summary.missingEvidence.length ? summary.missingEvidence.join(', ') : 'nothing'}</dd></div>
      <div><dt>Authenticity</dt><dd data-testid="passport-authenticity">{authenticityText(result)}</dd></div>
      {trustPolicyOf(result) && <div><dt>Trust policy</dt><dd data-testid="passport-trust-policy">{trustPolicyText(trustPolicyOf(result)!)}</dd></div>}
      <div><dt>Execution authorization</dt><dd>Not established. A passport records history; the server decides live.</dd></div>
    </dl>
    <small>Describes history as of {summary.asOf.createdAt ?? 'an unknown time'}{summary.asOf.auditSequence !== null ? `, audit sequence ${summary.asOf.auditSequence}` : ''}. Root digest <code>{result.passportRoot ? `${result.passportRoot.slice(0, 16)}…` : 'not readable'}</code></small>
  </div>;
}

/**
 * Export a Decision Passport and verify one that somebody else sent. Verification runs in this
 * page with the same verifier as the command-line tool. It reads no Jira data and writes nothing.
 */
export function DecisionPassportPanel({ passport: state, live }: { passport: PassportState; live: boolean }) {
  const id = useId(); const { notify } = useFeedback(); const immune = useImmuneEvidence();
  const [solverText, setSolverText] = useState(''); const [solverNote, setSolverNote] = useState(''); const [pasted, setPasted] = useState(''); const [checking, setChecking] = useState(false); const [sig, setSig] = useState<SignatureSettings>({ trustText: '', minimum: 'ML-DSA-65', requireSignature: false, tenant: '' });
  const text = state.passport ? JSON.stringify(state.passport, null, 2) : '';
  // Finding R3: a verdict is shown only for the exact inputs it was computed from, the rule Release Evidence already uses.
  // "revision" counts changes to which Passport is being checked (pasted text, a chosen file, a rebuilt Passport);
  // "settingsKey" is every verification setting. Changing either hides the old verdict at once.
  const revision = useRef(0); const [currentRevision, setCurrentRevision] = useState(0);
  const touch = () => { revision.current += 1; setCurrentRevision(revision.current); return revision.current; };
  const settingsKey = JSON.stringify([sig.trustText, sig.minimum, sig.tenant, sig.requireSignature, sig.requireTrustedSigner === true]);
  const settingsKeyRef = useRef(settingsKey); settingsKeyRef.current = settingsKey;
  const immuneScopeRef = useRef(immune.scope); immuneScopeRef.current = immune.scope;
  const [outcome, setOutcome] = useState<{ revision: number; settings: string; text: string; result: Verification | null; note: string } | null>(null);
  // Only the newest check may publish. An older check that resolves later (out of order) is dropped.
  const latest = useRef(0);
  const checkedSource = useRef<'current' | 'external'>('external');
  const current = outcome && outcome.revision === currentRevision && outcome.settings === settingsKey ? outcome : null;
  const result = current?.result ?? null; const note = current?.note ?? '';
  // The text that was verified, and only while it is still current, is the Passport that release evidence is checked against.
  const checked = result ? current!.text : null;
  // Rebuilding the current Passport invalidates its own check, never an independent imported file.
  useEffect(() => { if (checkedSource.current === 'current') touch(); }, [state.passport]);
  const check = async (value: string, at: number, source: 'current' | 'external' = 'external') => {
    checkedSource.current = source;
    const ticket = ++latest.current; const settings = settingsKey; const scope = immune.scope;
    setChecking(true); setOutcome(null);
    const stillActive = () => ticket === latest.current && at === revision.current && settings === settingsKeyRef.current && scope === immuneScopeRef.current;
    let done: { result: Verification | null; note: string };
    try { const answer = await state.verifyText(value, sig, { scope, owner: id, shouldPublish: stillActive }); done = answer.problem ? { result: null, note: answer.problem } : { result: answer.result, note: '' }; }
    catch { done = { result: null, note: 'The check could not run. Nothing was concluded.' }; }
    if (ticket !== latest.current) return; // a newer check has started; this answer is for older inputs
    setOutcome({ revision: at, settings, text: value, ...done }); setChecking(false);
  };
  const download = () => {
    if (!state.passport) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `king-decision-passport-${state.passport.digests.root.slice(0, 12)}.json`; link.click(); URL.revokeObjectURL(url);
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    checkedSource.current = 'external';
    const at = touch(); const selectTicket = ++latest.current; setChecking(false);
    if (file.size > LIMIT) { setOutcome({ revision: at, settings: settingsKey, text: '', result: null, note: `That file is ${file.size.toLocaleString()} bytes. The limit is ${LIMIT.toLocaleString()}.` }); return; }
    const value = await file.text();
    if (selectTicket !== latest.current || at !== revision.current) return; // a newer selection or check superseded this file read
    await check(value, at, 'external');
  };
  return <section className="panel passport-panel" aria-labelledby={`${id}-title`} aria-busy={state.busy || checking}>
    <div className="panel-heading"><div><div className="section-overline">Decision Passport</div><h2 id={`${id}-title`}>Evidence you can check anywhere</h2></div><span className="panel-tag">Read-only</span></div>
    <p className="panel-description">A passport packs the receipt, policy trace, proof references, temporal result and audit evidence into one file. Anyone can check it offline with the standalone verifier, without Jira.</p>
    <p className="trust-note">A passport is not signed. A matching digest shows the file is unchanged, not who made it. It records history and never authorizes execution. This page holds no private key and cannot sign; a passport can carry an ML-DSA signature made offline, covered under Verify below.</p>

    <h3>Create</h3>
    <div className="receipt-actions">
      <button type="button" className="button button-primary" disabled={state.busy} onClick={() => void state.build()}>{state.busy ? 'Building…' : 'Create passport'}</button>
      {state.passport && <><button type="button" className="button" onClick={download}>Download passport</button>
        <button type="button" className="button" onClick={async () => notify(await copyPlain(text) === 'failed' ? { tone: 'warning', title: 'Passport not copied', detail: 'Clipboard access is unavailable here.' } : { tone: 'positive', title: 'Passport copied' })}>Copy passport</button>
        <button type="button" className="button" disabled={checking} onClick={() => void check(text, touch(), 'current')}>Verify this passport</button></>}
    </div>
    {!live && <p className="muted">Open a live site for audit evidence. Without it the passport has no audit or approval sections.</p>}
    {state.message && <p role="status" className="receipt-message">{state.message}</p>}
    {state.passport && <div data-testid="passport-summary">
      <p>Sections: {Object.keys(state.passport.sections).map((name) => SECTION_NAMES[name] ?? name).join(' · ')}</p>
      {state.omitted.length > 0 && <><p><b>Left out:</b></p><ul className="plain-list">{state.omitted.map((item) => <li key={item}>{item}</li>)}</ul></>}
      <p className="panel-foot">Root digest <code title={state.passport.digests.root}>{state.passport.digests.root.slice(0, 16)}…</code> · {(text.length / 1024).toFixed(0)} KB · {state.passport.sections.formal ? `${state.passport.sections.formal.policyTheorems.length} policy and authorization theorems and ${state.passport.sections.formal.temporalTheorems.length} temporal model theorems are referenced, not re-proved.` : 'No proof references.'}</p>
    </div>}

    {state.passport && <details className="help" data-testid="passport-solver"><summary>Constraint solver evidence (optional)</summary>
      <p>Z3 runs outside this page. Copy the input for this passport, run the solver command on your computer, and paste its evidence file here. The evidence is checked against this passport before it is attached. A solver answer is not a Lean proof and authorizes nothing.</p>
      <div className="receipt-actions"><button type="button" className="button" onClick={async () => { const value = await state.solverInput(); notify(value && await copyPlain(value) !== 'failed' ? { tone: 'positive', title: 'Solver input copied', detail: 'Save it as solver-input.json. Run: node z3/dist/king-z3.mjs analyze solver-input.json --out solver-evidence.json' } : { tone: 'warning', title: 'Solver input not copied', detail: 'Clipboard access is unavailable here.' }); }}>Copy solver input</button></div>
      <label className="receipt-input">Solver evidence text<textarea value={solverText} rows={3} spellCheck={false} aria-label="Solver evidence text" onChange={(event) => setSolverText(event.target.value)} /></label>
      <div className="receipt-actions"><button type="button" className="button" disabled={!solverText.trim() || solverText.length > 1_048_576} onClick={async () => { const done = await state.attachSolver(solverText); setSolverNote(done.message); if (done.ok) setSolverText(''); }}>Check and attach</button></div>
      {solverNote && <p role="status" className="receipt-message">{solverNote}</p>}</details>}

    <h3>Verify a passport you received</h3>
    <div className="integrity-controls">
      <label>Passport file<input type="file" accept=".json,application/json" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ''; }} /></label>
    </div>
    <details className="help" data-testid="passport-signature-settings"><summary>Signature trust (optional)</summary>
      <p>A signature shows which key approved a passport's exact bytes. A key is trusted only if it is in the trust store you give here. A key that travels inside the passport is never trusted. A valid signature is not a proof of the contents and does not authorize execution. Signing is done offline with <code>king-pqc</code>; this page can only check.</p>
      <label className="receipt-input">Trust store (king-trust-store-1 JSON, up to 256 KiB)<textarea value={sig.trustText} rows={3} spellCheck={false} aria-label="Trust store text" onChange={(event) => setSig({ ...sig, trustText: event.target.value.slice(0, 262144) })} /></label>
      <div className="integrity-controls">
        <label>Expected tenant<input type="text" value={sig.tenant} autoComplete="off" aria-label="Expected tenant" onChange={(event) => setSig({ ...sig, tenant: event.target.value.slice(0, 200) })} /></label>
        <label>Lowest accepted algorithm<select value={sig.minimum} aria-label="Lowest accepted algorithm" onChange={(event) => setSig({ ...sig, minimum: event.target.value })}><option value="ML-DSA-65">ML-DSA-65 (default)</option><option value="ML-DSA-44">ML-DSA-44</option><option value="ML-DSA-87">ML-DSA-87 only</option></select></label>
        <label><input type="checkbox" checked={sig.requireSignature} onChange={(event) => setSig({ ...sig, requireSignature: event.target.checked })} /> Reject a passport with no signature (does not check who signed)</label>
        <label><input type="checkbox" checked={sig.requireTrustedSigner === true} onChange={(event) => setSig({ ...sig, requireTrustedSigner: event.target.checked })} /> Require a trusted signer from this trust store</label>
      </div></details>
    <label className="receipt-input">Or paste its text<textarea value={pasted} rows={4} spellCheck={false} onChange={(event) => { setPasted(event.target.value); touch(); }} /></label>
    <div className="receipt-actions"><button type="button" className="button" disabled={checking || !pasted.trim()} onClick={() => void check(pasted, revision.current)}>{checking ? 'Checking…' : 'Verify pasted passport'}</button></div>
    {/* One visible state at a time: not verified, verifying, outdated, a verdict, or a reason nothing was concluded. */}
    {checking ? <p role="status" className="muted" data-testid="passport-state">Verifying… No verdict is shown until this check finishes.</p>
      : current ? null
      : outcome ? <p role="status" className="muted" data-testid="passport-state">The Passport or trust settings changed after the last check. Its result is hidden; verify again.</p>
      : <p className="muted" data-testid="passport-state">Not verified yet.</p>}
    {!checking && note && <p role="alert" className="decision-error">{note}</p>}
    {!checking && result && <PassportResult result={result} />}
    <ReleaseEvidenceCheck passportText={checked} settings={sig} runtime={state.runtime} />
    <p className="panel-foot">For a check outside Jira, use <code>king-verify.mjs</code> or the single-page <code>king-verify.html</code> from the verifier folder of the repository.</p>
  </section>;
}
