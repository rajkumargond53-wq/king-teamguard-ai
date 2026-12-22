import { EnterpriseIntegrationStatus } from '../enterprise/EnterpriseIntegrationStatus';
import { useImmuneEvidence } from '../immune/EvidenceSignals';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReleaseCheck, ReleaseSettings, SignatureSettings } from '../lib/passportRuntime';

type Runtime = typeof import('../lib/passportRuntime');
const LIMIT = 64 * 1024;
const BASIS = { CHECKED_HERE: 'Checked here', SIGNED_CLAIM: 'Signed claim', UNSIGNED_CLAIM: 'Unsigned claim' } as const;
const SIGNER_TEXT: Record<string, string> = { NOT_EVALUATED: 'not evaluated (the check stopped before the signature step)', UNSIGNED: 'none (the record is unsigned)' };
/** Reason codes that mean evidence is absent or too old, rather than present and wrong. */
const ABSENT = new Set(['MANDATORY_EVIDENCE_MISSING', 'APPROVAL_MISSING', 'EVIDENCE_STALE', 'SNAPSHOT_STALE']);
const REQUIRABLE = [['build', 'Build'], ['approval', 'Approval'], ['deployment', 'Deployment'], ['pull-request', 'Pull request']] as const;

/**
 * Connected release evidence for the Passport verified above: is it bound to this Passport and tenant, is it fresh and
 * consistent, and does the decision accepted on an earlier record still stand? Text only: nothing from a file becomes markup.
 * Nothing is stored; closing the page forgets it.
 */
export function ReleaseEvidenceCheck({ passportText, settings, runtime }: { passportText: string | null; settings: SignatureSettings; runtime: () => Promise<Runtime> }) {
  const immune = useImmuneEvidence();
  const id = useId();
  const [evidence, setEvidence] = useState('');
  const [release, setRelease] = useState<ReleaseSettings>({ required: ['build', 'approval'], minApprovals: 1, allowUnsigned: false, commit: '', repository: '', environment: '', previousText: '' });
  // Every input the result depends on. A result is only shown for the exact inputs it was computed from: changing the
  // Passport, the tenant, the trust store or any field here hides it until the next check, so it is never misread.
  const inputs = JSON.stringify([passportText, settings.trustText, settings.minimum, settings.tenant, evidence, release]);
  const inputsRef = useRef(inputs); inputsRef.current = inputs;
  const scopeRef = useRef(immune.scope); scopeRef.current = immune.scope;
  const latest = useRef(0);
  const mountedInputs = useRef(false);
  const lastPublished = useRef<{ scope: string; status: 'checked' | 'invalid' | 'stale' } | null>(null);
  const [outcome, setOutcome] = useState<{ inputs: string; scope: string; result: ReleaseCheck | null; note: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const current = outcome && outcome.inputs === inputs ? outcome : null;
  useEffect(() => {
    if (!mountedInputs.current) { mountedInputs.current = true; return; }
    latest.current += 1;
    setChecking(false);
  }, [inputs]);
  useEffect(() => {
    if (!outcome || outcome.scope !== immune.scope) return;
    if (!current) {
      const status = 'stale';
      lastPublished.current = { scope: immune.scope, status };
      immune.publish(immune.scope, 'release', { status, reason: 'Release-evidence inputs changed; repeat the existing verification.' }, id);
      return;
    }
    const valid = current.result?.decision === 'PASS' && current.result.revalidation?.status !== 'INVALIDATED';
    const status = valid ? 'checked' : 'invalid';
    lastPublished.current = { scope: immune.scope, status };
    immune.publish(immune.scope, 'release', { status, reason: 'Review the existing release-evidence verification and revalidation findings before relying on this decision.' }, id);
  }, [current, outcome, immune.scope, immune.publish, id]);
  const tooLarge = evidence.length > LIMIT || release.previousText.length > LIMIT;
  const run = async () => {
    if (!passportText) return;
    const at = inputs; const scope = immune.scope; const ticket = ++latest.current;
    if (lastPublished.current?.scope === scope && lastPublished.current.status === 'checked') {
      lastPublished.current = { scope, status: 'stale' };
      immune.publish(scope, 'release', { status: 'stale', reason: 'Release-evidence re-check in progress.' }, id);
    }
    setChecking(true); setOutcome(null);
    try {
      const done = await (await runtime()).checkReleaseText(passportText, evidence, settings, release);
      if (ticket !== latest.current || at !== inputsRef.current || scope !== scopeRef.current) return;
      setOutcome({ inputs: at, scope, result: done.problem ? null : done.result, note: done.problem ?? '' });
    } catch {
      if (ticket !== latest.current || at !== inputsRef.current || scope !== scopeRef.current) return;
      setOutcome({ inputs: at, scope, result: null, note: 'The check could not run. Nothing was concluded.' });
    } finally { if (ticket === latest.current) setChecking(false); }
  };
  const toggle = (item: ReleaseSettings['required'][number], on: boolean) => setRelease({ ...release, required: on ? [...new Set([...release.required, item])] : release.required.filter((value) => value !== item) });
  return <details className="help" data-testid="release-evidence">
    <summary>Release evidence (optional)</summary>
    <p>A release evidence record ties this Passport to a repository commit, and optionally a pull request, a build, a deployment and approvals. CI writes and signs it offline. Here it is checked against the Passport verified above and the trust store and tenant under Signature trust.</p>
    <p className="trust-note">No provider is contacted. A trusted signature shows who vouches for the record, not that the build ran or the approval was given. Only items marked “Checked here” were compared with something this page holds.</p>
    {!passportText && <p className="muted" role="note">Verify a Passport above first. Evidence is only ever checked against a specific Passport.</p>}
    <label className="receipt-input">Release evidence record (king-release-evidence-1, up to 64 KiB)<textarea value={evidence} rows={3} spellCheck={false} aria-label="Release evidence record" onChange={(event) => setEvidence(event.target.value)} /></label>
    <label className="receipt-input">Earlier accepted record, to check the decision still stands (optional)<textarea value={release.previousText} rows={2} spellCheck={false} aria-label="Earlier accepted release evidence" onChange={(event) => setRelease({ ...release, previousText: event.target.value })} /></label>
    <div className="integrity-controls">
      <label>Expected commit<input type="text" value={release.commit} autoComplete="off" spellCheck={false} aria-label="Expected commit" onChange={(event) => setRelease({ ...release, commit: event.target.value.slice(0, 64) })} /></label>
      <label>Expected repository<input type="text" value={release.repository} autoComplete="off" spellCheck={false} aria-label="Expected repository" placeholder="owner/name" onChange={(event) => setRelease({ ...release, repository: event.target.value.slice(0, 201) })} /></label>
      <label>Expected environment<input type="text" value={release.environment} autoComplete="off" spellCheck={false} aria-label="Expected environment" onChange={(event) => setRelease({ ...release, environment: event.target.value.slice(0, 40) })} /></label>
      <label>Approvals needed<input type="number" min={0} max={16} value={release.minApprovals} aria-label="Approvals needed" onChange={(event) => setRelease({ ...release, minApprovals: Math.max(0, Math.min(16, Math.floor(Number(event.target.value) || 0))) })} /></label>
    </div>
    <fieldset className="integrity-controls" aria-labelledby={`${id}-required`}>
      <legend id={`${id}-required`}>Required evidence</legend>
      {REQUIRABLE.map(([item, label]) => <label key={item}><input type="checkbox" checked={release.required.includes(item)} onChange={(event) => toggle(item, event.target.checked)} /> {label}</label>)}
      <label><input type="checkbox" checked={release.allowUnsigned} onChange={(event) => setRelease({ ...release, allowUnsigned: event.target.checked })} /> Accept a record no trusted key signed (not for release gates)</label>
    </fieldset>
    <div className="receipt-actions"><button type="button" className="button" disabled={checking || !passportText || !evidence.trim() || tooLarge} onClick={() => void run()}>{checking ? 'Checking…' : 'Check release evidence'}</button></div>
    {tooLarge && <p role="alert" className="decision-error">A record is larger than 64 KiB.</p>}
    {current?.note && <p role="alert" className="decision-error">{current.note}</p>}
    {current?.result && <ReleaseCheckResult result={current.result} />}
    {outcome && !current && !checking && <p className="muted" role="status" data-testid="release-evidence-outdated">The Passport, trust settings or evidence changed after the last check. Its result is hidden; check again.</p>}
    <EnterpriseIntegrationStatus />
  </details>;
}

export function ReleaseCheckResult({ result }: { result: ReleaseCheck }) {
  const pass = result.decision === 'PASS'; const { verification, revalidation } = result;
  // Each code is shown once: a revalidation finding the gate already listed above is not repeated in other words.
  const listed = new Set(result.recordReasons.map((reason) => reason.code));
  const findings = revalidation?.invalidations.filter((item) => !listed.has(item.code)) ?? [];
  const repeated = (revalidation?.invalidations.length ?? 0) - findings.length;
  const count = (basis: keyof typeof BASIS) => verification.items.filter((item) => item.basis === basis).length;
  const absent = [...new Set(result.reasons.filter((reason) => ABSENT.has(reason.code)).map((reason) => reason.code))];
  return <div className={`receipt-verification receipt-${pass ? 'verified' : 'tampered'}`} role="status" aria-live="polite" data-testid="release-evidence-result">
    <strong>{pass ? 'Release gate: pass' : 'Release gate: fail'}</strong>
    <span>{pass ? 'The record is intact, bound to this Passport and tenant, fresh, and meets the policy.' : 'Do not release on this evidence. Each reason is listed below.'}</span>
    {result.recordReasons.length > 0 && <ul className="plain-list">{result.recordReasons.map((reason, index) => <li key={reason.code + index} role={index === 0 ? 'alert' : undefined}><b>{reason.code}</b>: {reason.explanation}</li>)}</ul>}
    {verification.items.length > 0 && <ul className="plain-list" aria-label="Evidence items">{verification.items.map((item) => <li key={item.id}><b>{BASIS[item.basis]}</b> · {item.title}<br /><small>{item.detail}</small></li>)}</ul>}
    <p data-testid="release-evidence-categories"><small><b>Provider-verified: none.</b> This app has no authorized connection to a code host, CI or deployment system, so nothing here was confirmed with the provider. · Checked here: {count('CHECKED_HERE')} · Signed claims: {count('SIGNED_CLAIM')} · Unsigned claims: {count('UNSIGNED_CLAIM')} · Missing or stale: {absent.length ? absent.join(', ') : 'none'}</small></p>
    {revalidation && <div data-testid="release-revalidation"><p><b>{revalidation.recommendation.status === 'STANDS' ? 'The earlier decision still stands.' : 'The earlier decision is withdrawn pending revalidation.'}</b> {revalidation.recommendation.explanation}</p>
      {findings.length > 0 && <ol className="plain-list">{findings.map((item) => <li key={item.code}><b>{item.code}</b>: {item.reason} <i>Next: {item.nextAction}</i></li>)}</ol>}
      {repeated > 0 && <p className="muted">Also withdrawn for the {repeated === 1 ? 'reason' : 'reasons'} listed above.</p>}</div>}
    <small>Signer: {SIGNER_TEXT[verification.signer.trust] ?? verification.signer.trust.toLowerCase().replace(/_/g, ' ')}{verification.signer.label ? ` (“${verification.signer.label}”)` : ''} · record <code>{result.evidenceRoot ? `${result.evidenceRoot.slice(0, 16)}…` : 'not readable'}</code> · Passport <code>{result.passportRoot ? `${result.passportRoot.slice(0, 16)}…` : 'not readable'}</code></small>
  </div>;
}
