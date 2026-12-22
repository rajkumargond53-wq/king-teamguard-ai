import { useState, type FormEvent } from 'react';
import { jiraApi, type MultiRoleAssignmentTransitionView, type MultiRoleAssignmentView, type MultiRolePolicyAction, type MultiRolePolicyTransitionView, type MultiRolePolicyView } from '../lib/api';

export const SERVER_ROLES = ['engineering_reviewer', 'security_reviewer', 'qa_reviewer', 'release_manager', 'executive_approver'] as const;
const ROLE_TEXT: Record<string, string> = {
  engineering_reviewer: 'Engineering reviewer', security_reviewer: 'Security reviewer', qa_reviewer: 'QA reviewer', release_manager: 'Release manager', executive_approver: 'Executive approver',
};
// The server's own bounds. It checks them again; these only explain a mistake before anything is sent.
const ACCOUNT_ID = /^[A-Za-z0-9_.:@-]{1,128}$/;
const MAX_HOURS = 168;
const HOUR_MS = 3_600_000;

const roleText = (role: string) => ROLE_TEXT[role] ?? role;
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const hoursOk = (value: string) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= MAX_HOURS;
const revisionOf = (value: string): number | null | undefined => value.trim() === '' ? null : /^\d{1,9}$/.test(value.trim()) && Number(value) >= 1 ? Number(value) : undefined;

type Api = Pick<typeof jiraApi, 'getMultiRolePolicy' | 'setMultiRolePolicy' | 'setMultiRoleAssignment' | 'revokeMultiRoleAssignment'>
  & Partial<Pick<typeof jiraApi,
    | 'getMultiRolePolicyTransition'
    | 'proposeMultiRolePolicyTransition'
    | 'confirmMultiRolePolicyTransition'
    | 'cancelMultiRolePolicyTransition'
    | 'getMultiRoleAssignmentTransition'
    | 'proposeMultiRoleAssignment'
    | 'confirmMultiRoleAssignment'
    | 'cancelMultiRoleAssignmentTransition'>>;
type Message = { tone: 'ok' | 'error'; text: string } | null;

function RoleChecks({ value, onChange, disabled, legend }: { value: string[]; onChange: (next: string[]) => void; disabled: boolean; legend: string }) {
  return <fieldset className="role-checks" disabled={disabled}>
    <legend>{legend}</legend>
    {SERVER_ROLES.map((role) => <label key={role}><input type="checkbox" checked={value.includes(role)} onChange={(event) => onChange(event.target.checked ? [...value, role] : value.filter((item) => item !== role))} /> {roleText(role)}</label>)}
  </fieldset>;
}

function Feedback({ message }: { message: Message }) {
  if (!message) return null;
  return message.tone === 'ok' ? <p role="status" className="governance-status">{message.text}</p> : <p role="alert" className="governance-blocked">{message.text}</p>;
}

/**
 * Tenant multi-role policy and role assignments, through the existing server resolvers.
 * Anyone may read the policy; every change is decided by the server, which checks global Jira
 * administration for the Forge-verified account. Nothing on this page grants authority: a non-administrator
 * sees the controls but the server refuses the change and the refusal is shown as it came back.
 */
export function MultiRoleAdmin({ api = jiraApi, lifecycleAllowed = true }: { api?: Api; lifecycleAllowed?: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [policy, setPolicy] = useState<MultiRolePolicyView | null>(null);
  const [busy, setBusy] = useState('');
  const [readError, setReadError] = useState('');

  const [roles, setRoles] = useState<string[]>([]);
  const [minApprovers, setMinApprovers] = useState('2');
  const [policyHours, setPolicyHours] = useState('24');
  const [policyConfirmed, setPolicyConfirmed] = useState(false);
  const [policyMessage, setPolicyMessage] = useState<Message>(null);
  const [transition, setTransition] = useState<MultiRolePolicyTransitionView | null>(null);
  const [transitionConfirmed, setTransitionConfirmed] = useState(false);
  const [transitionMessage, setTransitionMessage] = useState<Message>(null);

  const [account, setAccount] = useState('');
  const [grantRoles, setGrantRoles] = useState<string[]>([]);
  const [grantHours, setGrantHours] = useState('24');
  const [revision, setRevision] = useState('');
  const [reason, setReason] = useState('');
  const [roleMessage, setRoleMessage] = useState<Message>(null);
  const [roleTransition, setRoleTransition] = useState<MultiRoleAssignmentTransitionView | null>(null);
  const [roleTransitionConfirmed, setRoleTransitionConfirmed] = useState(false);
  const [assignments, setAssignments] = useState<MultiRoleAssignmentView[]>([]);

  const load = async () => {
    setBusy('Reading the server policy'); setReadError('');
    try {
      const read = await api.getMultiRolePolicy();
      if (!read.ok) { setReadError(`${read.error.code}: ${read.error.message}`); return; }
      const current = (read.data ?? null) as MultiRolePolicyView | null;
      setPolicy(current); setLoaded(true);
      if (current) { setRoles(current.requiredRoles); setMinApprovers(String(current.minDistinctApprovers)); setPolicyHours(String(Math.round(current.maxApprovalTtlMs / HOUR_MS))); }
    } finally { setBusy(''); }
  };

  const readRules = () => {
    const min = Number(minApprovers);
    if (roles.length === 0) return 'Choose at least one required role.';
    if (!Number.isInteger(min) || min < 1 || min > 10) return 'Different people required is a whole number from 1 to 10.';
    if (!hoursOk(policyHours)) return `Approval lifetime is a whole number of hours from 1 to ${MAX_HOURS}.`;
    return { requiredRoles: SERVER_ROLES.filter(role => roles.includes(role)), minDistinctApprovers: min, maxApprovalTtlMs: Number(policyHours) * HOUR_MS,
      ...(policy?.conflictGroups?.length ? { conflictGroups: policy.conflictGroups } : {}) };
  };

  const savePolicy = async (event: FormEvent) => {
    event.preventDefault(); setPolicyMessage(null);
    if (!lifecycleAllowed || policy?.active === false || !policyConfirmed) return;
    const rules = readRules();
    if (typeof rules === 'string') { setPolicyMessage({ tone: 'error', text: rules }); return; }
    setBusy('Saving the policy');
    try {
      const saved = await api.setMultiRolePolicy({ ...rules, expectedRevision: policy?.revision ?? null, idempotencyKey: randomKey() });
      if (!saved.ok) { setPolicyMessage({ tone: 'error', text: `Refused by the server: ${saved.error.code}. ${saved.error.message}` }); return; }
      setPolicy(saved.data); setPolicyConfirmed(false);
      setPolicyMessage({ tone: 'ok', text: `Policy revision ${saved.data.revision} saved by account ${saved.data.updatedBy}, as identified by the server.` });
    } finally { setBusy(''); }
  };

  const reviewTransition = async () => {
    if (!api.getMultiRolePolicyTransition) return;
    setBusy('Checking for a policy request'); setTransitionMessage(null); setTransitionConfirmed(false); setTransition(null);
    try {
      const result = await api.getMultiRolePolicyTransition();
      if (result.ok) {
        if (result.data?.status === 'pending') setTransition(result.data);
        else setTransitionMessage({ tone: 'ok', text: 'No policy change is awaiting confirmation.' });
      } else setTransitionMessage({ tone: 'error', text: result.error.message });
    } finally { setBusy(''); }
  };

  const requestTransition = async (action: MultiRolePolicyAction) => {
    if (!lifecycleAllowed || !policy || !api.proposeMultiRolePolicyTransition) return;
    setTransitionMessage(null); setTransitionConfirmed(false);
    const rules = action === 'replace' ? readRules() : undefined;
    if (typeof rules === 'string') { setTransitionMessage({ tone: 'error', text: rules }); return; }
    setBusy('Saving the policy request');
    try {
      const result = await api.proposeMultiRolePolicyTransition({ action, expectedRevision: policy.revision, expectedPolicyDigest: policy.policyDigest, ...(rules ? { rules } : {}), idempotencyKey: randomKey() });
      if (result.ok) { setTransition(result.data); setTransitionMessage({ tone: 'ok', text: 'A different global Jira administrator must review and confirm this request.' }); }
      else setTransitionMessage({ tone: 'error', text: result.error.message });
    } finally { setBusy(''); }
  };

  const confirmTransition = async () => {
    if (!lifecycleAllowed || !transition || !transition.canConfirm || !transitionConfirmed || !api.confirmMultiRolePolicyTransition) return;
    setBusy('Confirming the policy request'); setTransitionMessage(null); setTransitionConfirmed(false);
    try {
      const result = await api.confirmMultiRolePolicyTransition({ confirmationDigest: transition.confirmationDigest, expectedTransitionRevision: transition.revision, confirm: true, idempotencyKey: randomKey() });
      if (result.ok) {
        setPolicy(result.data); setTransition(null); setPolicyConfirmed(false);
        setRoles(result.data.requiredRoles); setMinApprovers(String(result.data.minDistinctApprovers));
        setPolicyHours(String(Math.round(result.data.maxApprovalTtlMs / HOUR_MS)));
        setTransitionMessage({ tone: 'ok', text: `Applied policy revision ${result.data.revision}.` });
      } else setTransitionMessage({ tone: 'error', text: result.error.message });
    } finally { setBusy(''); }
  };

  const cancelTransition = async () => {
    if (!transition || transition.status !== 'pending' || !api.cancelMultiRolePolicyTransition) return;
    setBusy('Cancelling the policy request'); setTransitionMessage(null); setTransitionConfirmed(false);
    try {
      const result = await api.cancelMultiRolePolicyTransition({
        confirmationDigest: transition.confirmationDigest, expectedTransitionRevision: transition.revision, idempotencyKey: randomKey(),
      });
      if (result.ok) {
        setTransition(null);
        setTransitionMessage({ tone: 'ok', text: `Cancelled policy request revision ${result.data.revision}. Audit history preserved.` });
      } else setTransitionMessage({ tone: 'error', text: result.error.message });
    } finally { setBusy(''); }
  };

  const remember = (record: MultiRoleAssignmentView) => {
    setAssignments((current) => [record, ...current.filter((item) => item.accountId !== record.accountId)].slice(0, 20));
    setRevision(String(record.revision));
  };
  const checkAccount = () => ACCOUNT_ID.test(account.trim()) ? '' : 'Enter the person’s Atlassian account ID (letters, digits and _ . : @ -, up to 128 characters).';

  const grant = async (event: FormEvent) => {
    event.preventDefault(); setRoleMessage(null); setRoleTransitionConfirmed(false);
    if (!lifecycleAllowed) return;
    const accountProblem = checkAccount();
    const expected = revisionOf(revision);
    if (accountProblem) { setRoleMessage({ tone: 'error', text: `${accountProblem} Nothing was sent.` }); return; }
    if (grantRoles.length === 0) { setRoleMessage({ tone: 'error', text: 'Choose at least one role to assign. Nothing was sent.' }); return; }
    if (!hoursOk(grantHours)) { setRoleMessage({ tone: 'error', text: `Assignment lifetime is a whole number of hours from 1 to ${MAX_HOURS}. Nothing was sent.` }); return; }
    if (expected === undefined) { setRoleMessage({ tone: 'error', text: 'Current revision is a whole number, or blank for a first assignment. Nothing was sent.' }); return; }
    if (api.proposeMultiRoleAssignment) {
      setBusy('Proposing role grant');
      try {
        const proposed = await api.proposeMultiRoleAssignment({ targetAccountId: account.trim(), roles: SERVER_ROLES.filter((role) => grantRoles.includes(role)), ttlMs: Number(grantHours) * HOUR_MS, expectedRevision: expected, idempotencyKey: randomKey() });
        if (!proposed.ok) { setRoleMessage({ tone: 'error', text: `Refused by the server: ${proposed.error.code}. ${proposed.error.message}` }); return; }
        setRoleTransition(proposed.data);
        setRoleMessage({ tone: 'ok', text: `Role grant request revision ${proposed.data.revision} saved for ${proposed.data.request.targetAccountId}. A different global Jira administrator must confirm it.` });
      } finally { setBusy(''); }
      return;
    }
    setBusy('Assigning roles');
    try {
      const saved = await api.setMultiRoleAssignment({ targetAccountId: account.trim(), roles: SERVER_ROLES.filter((role) => grantRoles.includes(role)), ttlMs: Number(grantHours) * HOUR_MS, expectedRevision: expected, idempotencyKey: randomKey() });
      if (!saved.ok) { setRoleMessage({ tone: 'error', text: `Refused by the server: ${saved.error.code}. ${saved.error.message}` }); return; }
      remember(saved.data);
      setRoleMessage({ tone: 'ok', text: `Assigned ${saved.data.roles.map(roleText).join(', ')} to account ${saved.data.accountId} (revision ${saved.data.revision}), granted by account ${saved.data.grantedBy} as identified by the server.` });
    } finally { setBusy(''); }
  };

  const reviewRoleGrant = async () => {
    if (!api.getMultiRoleAssignmentTransition) return;
    setRoleMessage(null); setRoleTransitionConfirmed(false); setRoleTransition(null);
    const accountProblem = checkAccount();
    if (accountProblem) { setRoleMessage({ tone: 'error', text: `${accountProblem} Nothing was sent.` }); return; }
    setBusy('Checking for a pending role grant');
    try {
      const result = await api.getMultiRoleAssignmentTransition(account.trim());
      if (result.ok) {
        if (result.data?.status === 'pending') setRoleTransition(result.data);
        else setRoleMessage({ tone: 'ok', text: 'No role grant is awaiting confirmation for this account.' });
      } else setRoleMessage({ tone: 'error', text: `Refused by the server: ${result.error.code}. ${result.error.message}` });
    } finally { setBusy(''); }
  };

  const confirmRoleGrant = async () => {
    if (!lifecycleAllowed || !roleTransition || !roleTransition.canConfirm || !roleTransitionConfirmed || !api.confirmMultiRoleAssignment) return;
    setBusy('Confirming role grant'); setRoleMessage(null); setRoleTransitionConfirmed(false);
    try {
      const saved = await api.confirmMultiRoleAssignment({
        targetAccountId: roleTransition.request.targetAccountId,
        confirmationDigest: roleTransition.confirmationDigest,
        expectedTransitionRevision: roleTransition.revision,
        confirm: true,
        idempotencyKey: randomKey(),
      });
      if (!saved.ok) { setRoleMessage({ tone: 'error', text: `Refused by the server: ${saved.error.code}. ${saved.error.message}` }); return; }
      setRoleTransition(null);
      remember(saved.data);
      setRoleMessage({ tone: 'ok', text: `Assigned ${saved.data.roles.map(roleText).join(', ')} to account ${saved.data.accountId} (revision ${saved.data.revision}), confirmed by account ${saved.data.grantedBy} as identified by the server.` });
    } finally { setBusy(''); }
  };

  const cancelRoleGrant = async () => {
    if (!roleTransition || roleTransition.status !== 'pending' || !api.cancelMultiRoleAssignmentTransition) return;
    setBusy('Cancelling role grant request'); setRoleMessage(null); setRoleTransitionConfirmed(false);
    try {
      const result = await api.cancelMultiRoleAssignmentTransition({
        targetAccountId: roleTransition.request.targetAccountId,
        confirmationDigest: roleTransition.confirmationDigest,
        expectedTransitionRevision: roleTransition.revision,
        ...(reason.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
        idempotencyKey: randomKey(),
      });
      if (!result.ok) { setRoleMessage({ tone: 'error', text: `Refused by the server: ${result.error.code}. ${result.error.message}` }); return; }
      setRoleTransition(null);
      setRoleMessage({ tone: 'ok', text: `Cancelled role grant request revision ${result.data.revision}. Audit history preserved.` });
    } finally { setBusy(''); }
  };

  const revoke = async () => {
    setRoleMessage(null);
    const accountProblem = checkAccount();
    const expected = revisionOf(revision);
    if (accountProblem) { setRoleMessage({ tone: 'error', text: `${accountProblem} Nothing was sent.` }); return; }
    if (typeof expected !== 'number') { setRoleMessage({ tone: 'error', text: 'Revoking needs the assignment’s current revision. Nothing was sent.' }); return; }
    setBusy('Revoking roles');
    try {
      const saved = await api.revokeMultiRoleAssignment({ targetAccountId: account.trim(), expectedRevision: expected, ...(reason.trim() ? { reason: reason.trim().slice(0, 200) } : {}), idempotencyKey: randomKey() });
      if (!saved.ok) { setRoleMessage({ tone: 'error', text: `Refused by the server: ${saved.error.code}. ${saved.error.message}` }); return; }
      remember(saved.data);
      setRoleMessage({ tone: 'ok', text: `Roles revoked for account ${saved.data.accountId} (revision ${saved.data.revision}) by account ${saved.data.revokedBy ?? ''}, as identified by the server.` });
    } finally { setBusy(''); }
  };

  const off = Boolean(busy);
  const mutationOff = off || !lifecycleAllowed;
  const disabledPolicy = policy?.active === false;
  return <details className="governance-setup multirole-admin" data-testid="multirole-admin" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open && !loaded && !busy) void load(); }}>
    <summary>Multi-role policy and roles (Jira administrators)</summary>
    <p>Changes here are decided by the server: it checks that your Atlassian account has global Jira administration, and records your account from Forge, never from this page. Administrators cannot assign roles to themselves.</p>
    {!lifecycleAllowed && <p className="governance-blocked" data-testid="multirole-env-disabled">Policy creation, policy transitions, and role-grant mutations are disabled outside Development. Server-side authorization remains enforced. Immediate role revocation and transition cancellations remain available to authorized administrators.</p>}
    {busy && <p role="status" className="loading-strip"><span className="spinner" /> {busy}…</p>}
    {readError && <p role="alert" className="governance-blocked">{readError}</p>}
    {loaded && <>
      <h3>Policy</h3>
      {policy
        ? <p data-testid="multirole-policy-current">Revision {policy.revision}{disabledPolicy ? ' · Disabled' : ''}: {policy.requiredRoles.map(roleText).join(', ')}, from at least {policy.minDistinctApprovers} different people; approvals last {policy.maxApprovalTtlMs / 60_000} minutes. Saved by account {policy.updatedBy} on {new Date(policy.updatedAt).toLocaleString()}. Digest <code className="digest">{policy.policyDigest.slice(0, 16)}…</code></p>
        : <p data-testid="multirole-policy-current">No multi-role policy is configured for this site. The existing approval rules apply unchanged.</p>}
      {disabledPolicy && <p className="governance-blocked">The server is withholding new plan approvals, sign-offs and execution. Reactivation restores the saved rules and requires fresh sign-offs.</p>}
      {!disabledPolicy && <form onSubmit={(event) => void savePolicy(event)} noValidate>
        <RoleChecks legend="Required roles" value={roles} onChange={setRoles} disabled={mutationOff} />
        <div className="governance-actions">
          <label>Different people required <input type="number" min={1} max={10} step={1} value={minApprovers} onChange={(event) => setMinApprovers(event.target.value)} disabled={mutationOff} /></label>
          <label>Approval lifetime (hours) <input type="number" min={1} max={MAX_HOURS} step={1} value={policyHours} onChange={(event) => setPolicyHours(event.target.value)} disabled={mutationOff} /></label>
        </div>
        <label className="governance-confirm"><input type="checkbox" checked={policyConfirmed} onChange={(event) => setPolicyConfirmed(event.target.checked)} disabled={mutationOff} /> I understand that while a policy exists, the server refuses recovery-plan approval and governance execution until it is satisfied.</label>
        <button type="submit" className="button button-small" disabled={mutationOff || !policyConfirmed}>{policy ? `Save policy revision ${policy.revision + 1}` : 'Create policy'}</button>
      </form>}
      <Feedback message={policyMessage} />
      {policy && api.getMultiRolePolicyTransition && <>
        <h4>Policy lifecycle in Development</h4>
        <div className="governance-actions">
          <button type="button" className="button button-small" disabled={off} onClick={() => void reviewTransition()}>Review policy transition</button>
          <button type="button" className="button button-small" disabled={mutationOff} onClick={() => void requestTransition(disabledPolicy ? 'reactivate' : 'disable')}>{disabledPolicy ? 'Request reactivation' : 'Request policy disable'}</button>
          {!disabledPolicy && <button type="button" className="button button-small" disabled={mutationOff || !policyConfirmed} onClick={() => void requestTransition('replace')}>Request replacement with these rules</button>}
        </div>
        {transition && <div className="governance-setup">
          <h4>Proposed policy change</h4>
          <p>{transition.request.action === 'disable' ? 'Disable policy and withhold new approvals and execution' : transition.request.action === 'reactivate' ? 'Reactivate the saved rules with fresh sign-offs' : 'Replace active approval requirements'}. Revises policy {transition.request.expectedRevision}, requested by {transition.request.requestedBy}. Expires {new Date(transition.request.expiresAt).toLocaleString()}.</p>
          <p>{transition.request.rules.requiredRoles.map(roleText).join(', ')}, at least {transition.request.rules.minDistinctApprovers} distinct people, approvals last {transition.request.rules.maxApprovalTtlMs / 60_000} minutes.</p>
          {Boolean(transition.request.rules.conflictGroups?.length) && <p>Role conflicts: {transition.request.rules.conflictGroups?.map(pair => pair.map(roleText).join(' and ')).join(', ')}.</p>}
          <p>Request digest <code className="digest">{transition.confirmationDigest.slice(0, 16)}…</code></p>
          {transition.canConfirm && transition.request.expectedPolicyDigest === policy.policyDigest && <>
            <label className="governance-confirm"><input type="checkbox" checked={transitionConfirmed} onChange={event => setTransitionConfirmed(event.target.checked)} disabled={mutationOff} /> I confirm this exact policy change.</label>
            <button type="button" className="button button-small" disabled={mutationOff || !transitionConfirmed} onClick={() => void confirmTransition()}>Confirm policy transition</button>
          </>}
          {transition.status === 'pending' && api.cancelMultiRolePolicyTransition && <button type="button" className="button button-small" disabled={off} onClick={() => void cancelTransition()}>Cancel policy transition</button>}
        </div>}
        <Feedback message={transitionMessage} />
      </>}

      <h3>Role assignments</h3>
      <p>Role grants require two distinct global Jira administrators in Development; any single global Jira administrator can revoke roles immediately. Unavoidable trust assumption: two colluding global Jira administrators, or one person controlling two global-admin accounts, cannot be distinguished at the app layer.</p>
      <form onSubmit={(event) => void grant(event)} noValidate>
        <div className="governance-actions">
          <label>Atlassian account ID <input autoComplete="off" spellCheck={false} value={account} onChange={(event) => setAccount(event.target.value)} disabled={off} maxLength={128} /></label>
          <label>Current revision <input inputMode="numeric" autoComplete="off" value={revision} onChange={(event) => setRevision(event.target.value)} disabled={off} placeholder="blank if new" /></label>
        </div>
        <RoleChecks legend="Roles to assign" value={grantRoles} onChange={setGrantRoles} disabled={mutationOff} />
        <div className="governance-actions">
          <label>Assignment lifetime (hours) <input type="number" min={1} max={MAX_HOURS} step={1} value={grantHours} onChange={(event) => setGrantHours(event.target.value)} disabled={mutationOff} /></label>
          <button type="submit" className="button button-small" disabled={mutationOff || disabledPolicy}>{api.proposeMultiRoleAssignment ? 'Propose role grant' : 'Assign roles'}</button>
          {api.getMultiRoleAssignmentTransition && <button type="button" className="button button-small" disabled={off} onClick={() => void reviewRoleGrant()}>Review role grant</button>}
        </div>
        <div className="governance-actions">
          <label>Reason for revoking <input value={reason} onChange={(event) => setReason(event.target.value)} disabled={off} maxLength={200} /></label>
          <button type="button" className="button button-small" disabled={off} onClick={() => void revoke()}>Revoke this account’s roles</button>
        </div>
      </form>
      {roleTransition && <div className="governance-setup">
        <h4>Proposed role grant</h4>
        <p>{roleTransition.request.roles.map(roleText).join(', ')} for account {roleTransition.request.targetAccountId}. Requested by {roleTransition.request.requestedBy}. Expires {new Date(roleTransition.request.expiresAt).toLocaleString()}.</p>
        <p>Request digest <code className="digest">{roleTransition.confirmationDigest.slice(0, 16)}…</code></p>
        {roleTransition.canConfirm && <>
          <label className="governance-confirm"><input type="checkbox" checked={roleTransitionConfirmed} onChange={event => setRoleTransitionConfirmed(event.target.checked)} disabled={mutationOff} /> I confirm this exact role grant.</label>
          <button type="button" className="button button-small" disabled={mutationOff || !roleTransitionConfirmed} onClick={() => void confirmRoleGrant()}>Confirm role grant</button>
        </>}
        {roleTransition.status === 'pending' && api.cancelMultiRoleAssignmentTransition && <button type="button" className="button button-small" disabled={off} onClick={() => void cancelRoleGrant()}>Cancel role grant</button>}
      </div>}
      <Feedback message={roleMessage} />
      {assignments.length > 0 && <ol className="plan-history" aria-label="Assignments changed in this session">{assignments.map((item) => <li key={item.accountId}><span><b>{item.active ? 'Active' : 'Revoked'}</b> {item.roles.map(roleText).join(', ')}<small>Account {item.accountId} · revision {item.revision} · {item.active ? `expires ${new Date(item.expiresAt).toLocaleString()}` : `revoked ${item.revokedAt ? new Date(item.revokedAt).toLocaleString() : ''}`}</small></span></li>)}</ol>}
      <p className="panel-foot">The server has no list of assignments to read back, so this page shows only the ones changed in this session. To change an existing assignment, enter its current revision; a wrong revision is refused, never overwritten.</p>
    </>}
  </details>;
}
