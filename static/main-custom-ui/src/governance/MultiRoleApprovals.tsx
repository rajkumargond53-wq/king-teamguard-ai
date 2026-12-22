import { useRef, useState } from 'react';
import { describeAudit } from '../lib/audit';
import { jiraApi, type MultiRoleVerificationView } from '../lib/api';

const ROLE_TEXT: Record<string, string> = {
  engineering_reviewer: 'Engineering reviewer', security_reviewer: 'Security reviewer', qa_reviewer: 'QA reviewer', release_manager: 'Release manager', executive_approver: 'Executive approver',
};
const STATUS_TEXT: Record<string, string> = {
  AUTHORIZED: 'Policy satisfied', PENDING_APPROVAL: 'Waiting for role approvals', WITHDRAWN_STALE: 'Withdrawn: evidence changed', EXPIRED: 'Expired: approve again', BLOCKED_CONFLICT: 'Blocked: role conflict', BLOCKED_POLICY: 'Blocked by policy',
};
const roleText = (role: string) => ROLE_TEXT[role] ?? role;
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const time = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

type Policy = { requiredRoles: string[]; minDistinctApprovers: number; revision: number; active?: boolean } | null;
type Api = Pick<typeof jiraApi, 'getMultiRolePolicy' | 'verifyMultiRoleApprovalsServer' | 'recordMultiRoleApproval'>;

/**
 * Multi-role sign-off for one plan or governance proposal. Everything shown is what the server
 * stored and verified: the approver is the Atlassian account Forge reports, never a name from this page.
 * Loads only when opened. With no tenant policy, it says so and changes nothing.
 */
export function MultiRoleApprovals({ subjectType, subjectId, api = jiraApi }: { subjectType: 'governance' | 'plan'; subjectId: string; api?: Api }) {
  const [policy, setPolicy] = useState<Policy | undefined>(undefined);
  const [result, setResult] = useState<MultiRoleVerificationView | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [role, setRole] = useState('');

  const refresh = async () => {
    const verified = await api.verifyMultiRoleApprovalsServer({ subjectType, subjectId });
    if (verified.ok) setResult(verified.data); else { setResult(null); setError(`${verified.error.code}: ${verified.error.message}`); }
  };
  const load = async () => {
    setBusy('Reading the server policy'); setError('');
    try {
      const read = await api.getMultiRolePolicy();
      if (!read.ok) { setError(`${read.error.code}: ${read.error.message}`); return; }
      const next = read.data as Policy;
      setPolicy(next ?? null);
      if (next) { setRole((current) => next.requiredRoles.includes(current) ? current : next.requiredRoles[0] || ''); await refresh(); }
    } finally { setBusy(''); }
  };
  const record = async (decision: 'approved' | 'revoked') => {
    if (!role) return;
    setBusy(decision === 'approved' ? 'Recording your approval' : 'Withdrawing your approval'); setError(''); setNotice('');
    try {
      const saved = await api.recordMultiRoleApproval({ subjectType, subjectId, role, decision, idempotencyKey: randomKey() });
      if (!saved.ok) { setError(`${saved.error.code}: ${saved.error.message}`); return; }
      const who = String((saved.data as { recordedBy?: string }).recordedBy ?? '');
      setNotice(`${decision === 'approved' ? 'Approval recorded' : 'Approval withdrawn'} as ${roleText(role)} for account ${who}, as identified by the server.`);
      await refresh();
    } finally { setBusy(''); }
  };

  const disabledPolicy = policy?.active === false || result?.violations.some(item => item.code === 'POLICY_DISABLED');
  return <details className="governance-setup multirole-approvals" data-testid={`multirole-${subjectType}`} onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open && policy === undefined && !busy) void load(); }}>
    <summary>Multi-role sign-off (server-verified)</summary>
    {busy && <p role="status" className="loading-strip"><span className="spinner" /> {busy}…</p>}
    {error && <p role="alert" className="governance-blocked">{error}</p>}
    {notice && <p role="status" className="governance-status">{notice}</p>}
    {policy === null && <p>No multi-role policy is configured for this site. The existing approval rules apply unchanged.</p>}
    {policy && <>
      {disabledPolicy && <p className="governance-blocked">The configured policy is disabled. New sign-offs are withheld until reactivation.</p>}
      <p>Policy revision {policy.revision}: {policy.requiredRoles.map(roleText).join(', ')}, from at least {policy.minDistinctApprovers} different people. One person counts for one role only. While this policy exists, the server refuses {subjectType === 'plan' ? 'plan approval' : 'execution'} until it is satisfied.</p>
      {result && <div className={result.serverAuthorizationVerified ? 'governance-result' : 'governance-blocked'}>
        <strong>{STATUS_TEXT[result.status] ?? result.status}</strong>
        <span>{result.satisfiedRoles.length ? `Met: ${result.satisfiedRoles.map(roleText).join(', ')}.` : 'No role met yet.'} {result.missingRoles.length ? `Missing: ${result.missingRoles.map(roleText).join(', ')}.` : ''}</span>
        {(result.bindingDigest || result.policyDigest) && <small>{result.bindingDigest ? <>Digest <code className="digest">{result.bindingDigest.slice(0, 12)}…</code></> : null}{result.policyRevision != null ? ` · policy rev ${result.policyRevision}` : ''}{result.policyDigest ? <> (<code className="digest">{result.policyDigest.slice(0, 12)}…</code>)</> : null}</small>}
      </div>}
      {result && result.violations.length > 0 && <ul className="plain-list">{result.violations.map((item, index) => <li key={index}><code>{item.code}</code> {item.message}</li>)}</ul>}
      {result && result.recorded.length > 0 && <ol className="plan-history">{result.recorded.map((item, index) => <li key={index}><time dateTime={item.at}>{time(item.at)}</time><span><b>{item.decision === 'approved' ? 'Approved' : 'Withdrawn'}</b> {roleText(item.role)}{item.current ? '' : ' (no longer counts)'}<small>Account {item.accountId} · expires {time(item.expiresAt)}{item.policyRevision != null ? ` · policy rev ${item.policyRevision}` : ''}</small></span></li>)}</ol>}
      <div className="governance-actions">
        <label>Your role <select value={role} onChange={(event) => setRole(event.target.value)} disabled={Boolean(busy)}>{policy.requiredRoles.map((item) => <option key={item} value={item}>{roleText(item)}</option>)}</select></label>
        <button type="button" className="button button-small" disabled={Boolean(busy) || !role || disabledPolicy} onClick={() => void record('approved')}>Approve as this role</button>
        <button type="button" className="button button-small" disabled={Boolean(busy) || !role} onClick={() => void record('revoked')}>Withdraw my approval</button>
        <button type="button" className="button button-small" disabled={Boolean(busy)} onClick={() => void load()}>Check again</button>
      </div>
      <p className="panel-foot">The server accepts an approval only from an account it has assigned that role, never from the proposer, and binds it to this {subjectType === 'plan' ? 'plan' : 'proposal'}&apos;s SHA-256 digest.</p>
    </>}
  </details>;
}

/** Administrators only: checks the hash links of the multi-role audit chain, with the existing bounded verifier. */
export function MultiRoleAuditLedger({ api = jiraApi }: { api?: Pick<typeof jiraApi, 'verifyMultiRoleAuditLedger'> }) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [view, setView] = useState<{ tone: string; title: string; detail: string } | null>(null);
  const run = async () => {
    // Ref guard prevents duplicate resolver calls before React commits state;
    // aria-disabled keeps keyboard focus on the button instead of dropping it to body.
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const read = await api.verifyMultiRoleAuditLedger();
      setView(read.ok ? describeAudit(read.data) : { tone: 'critical', title: 'Multi-role audit check: not run', detail: `${read.error.code}: ${read.error.message}` });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return <div className="governance-actions">
    <button type="button" aria-disabled={busy || undefined} onClick={() => void run()}>Verify multi-role audit chain</button>
    {view && <div role="status" aria-live="polite" className={view.tone === 'positive' ? 'governance-result' : 'governance-blocked'}><strong>{view.title.replace('Audit check', 'Multi-role audit')}</strong><span>{view.detail}</span></div>}
  </div>;
}
