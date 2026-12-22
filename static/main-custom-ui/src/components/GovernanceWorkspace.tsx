import { useEffect, useRef, useState } from 'react';
import { MultiRoleApprovals, MultiRoleAuditLedger } from '../governance/MultiRoleApprovals';
import { MultiRoleAdmin } from '../governance/MultiRoleAdmin';
import { MultiRoleGovernanceStatus } from '../governance/MultiRoleGovernanceStatus';
import { describeAudit } from '../lib/audit';
import { jiraApi } from '../lib/api';
import type { ApiFailure } from '../types';
import { assessLease, decisionIdPattern, useGovernance, type GovernanceController } from './useGovernance';

const messageFor = (error: ApiFailure) => error.message || 'The governance operation failed.';

/** Self-contained module: useful wherever governance does not share a workspace shell. */
export function GovernanceWorkspace() {
  return <GovernanceView governance={useGovernance()} />;
}

export function GovernanceView({ governance }: { governance: GovernanceController }) {
  const {
    clearConfirmations, capabilities, loading, revalidating, busy, notice, setNotice, receipt, configured, setConfigured, activationConfirmed, setActivationConfirmed, revokeConfirmed, setRevokeConfirmed, executionConfirmed, setExecutionConfirmed, rollbackConfirmed, setRollbackConfirmed, issues, setIssues, selectedIssue, setSelectedIssue, proposal, setProposal, proposalId, setProposalId, dualApproval, setDualApproval, authorizationExpired, leaseRevoked, authorizationNotice, setAuthorizationNotice, refreshCapabilities, whenAuthorized, perform, runDiagnostic, revokeLease, loadIssues, refreshIssues, showProposal, refreshProposal, reopenProposal, randomKey, visibleFailure,
  } = governance;
  const controlsBlocked = Boolean(busy) || revalidating;
  const lease = assessLease(capabilities, authorizationExpired, leaseRevoked);
  const liveAuthorized = Boolean(capabilities?.liveExecutionEnabled) && lease.state === 'active' && !revalidating;
  const hasActiveLease = lease.hasActiveLease;
  const lifecycleAllowed = Boolean(capabilities) && !capabilities!.blockers.some((blocker) => blocker.startsWith('Jira writes are disabled in this environment.'));

  useEffect(() => clearConfirmations, [clearConfirmations]);

  return <section className="panel governance-panel" id="governance-execution" aria-labelledby="governance-title">
    <div className="panel-heading"><div><div className="section-overline">Sandbox workflow</div><h2 id="governance-title">Administrator controlled workflow</h2></div><span className="panel-tag">Server enforced</span></div>
    <p className="panel-description">The only live mutation is the reversible <code>teamguard-deferral-candidate</code> governance annotation. It does not remove work from a sprint or defer scope. Every step is separately authorized on the server.</p>
    <dl className="governance-boundary" aria-label="Advisory versus authorized execution boundaries">
      <div><dt>Advisory recommendation</dt><dd>Forecasts, rescue plans and Rovo/MCP outputs. Read-only; never mutates Jira.</dd></div>
      <div><dt>Recorded approval</dt><dd>Server-verified decision record (self-approval blocked). Still does not change Jira.</dd></div>
      <div><dt>Authorized sandbox annotation</dt><dd>Requires Development env, dispatch flag, single-issue scope, 13-check storage receipt, active lease and explicit confirmation.</dd></div>
      <div><dt>Rollback &amp; revocation</dt><dd>Rollback removes only TeamGuard&rsquo;s own label. Emergency lease revocation uses the server-enforced revoke resolver (verified live in Development Windows A and B; blocks new reservations immediately).</dd></div>
    </dl>
    {loading && <p role="status" className="governance-status">Checking server execution capabilities…</p>}
    {visibleFailure && <div role="alert" aria-live="polite" className="governance-blocked"><strong>{visibleFailure.code}</strong><p>{messageFor(visibleFailure)}</p></div>}
    {notice && <p role="status" aria-live="polite" className="governance-status">{notice}</p>}
    {authorizationNotice && liveAuthorized && <p role="status">Sandbox authorization succeeded. Jira execution requires an approved proposal and explicit confirmation.</p>}
    {authorizationExpired && !capabilities && <p role="alert">Sandbox authorization expired or could not be confirmed. Execution controls are disabled. Refresh server status; an authorized Jira administrator must explicitly reauthorize.</p>}
    {!loading && !capabilities && !authorizationExpired && <p role="alert">Sandbox authorization status is unknown. Execution controls are disabled until server status is confirmed.</p>}
    {capabilities && <>
      {!capabilities.liveExecutionEnabled && <details className="governance-setup"><summary>Setting up governance on a fresh Jira site</summary>
        <p>Analysis works without this setup. The governed annotation also needs a dedicated sandbox.</p>
        <ol>
          <li>A Jira administrator creates a project with the exact key <code>TGEXEC</code>.</li>
          <li>Add at least one test issue. The account needs Browse Projects and Edit Issues there, and Labels must be on the edit screen.</li>
          <li>Run the storage self-check, configure the sandbox, then authorize it in steps 1 and 2 below.</li>
        </ol>
        <p>TeamGuard never creates this project for you.</p>
      </details>}
      <div className="governance-status" role="status"><span className={`governance-indicator ${liveAuthorized ? 'governance-indicator-live' : ''}`} /> {revalidating ? 'Revalidating execution status… (controls paused)' : liveAuthorized ? `Sandbox execution separately authorized${lease.expiresAt ? ` until ${new Date(lease.expiresAt).toLocaleTimeString()}` : ''}` : 'Live execution disabled'}</div>
      {!revalidating && lease.state === 'expired' && <p role="status" className="governance-status" data-testid="lease-state-notice" data-lease-state="expired">Lease expired: historical authorization expired{lease.expiresAt ? ` at ${new Date(lease.expiresAt).toLocaleString()}` : ''}. This lease is not active.</p>}
      {!revalidating && lease.state === 'revoked' && <p role="status" className="governance-status" data-testid="lease-state-notice" data-lease-state="revoked">Lease revoked: sandbox execution authority was revoked in this session.</p>}
      {!revalidating && lease.state === 'unknown' && <p role="alert" data-testid="lease-state-notice" data-lease-state="unknown">Authorization state unknown: {lease.reason ?? 'Lease expiry could not be verified.'} Execution controls are disabled.</p>}
      {!revalidating && lease.state === 'active' && !capabilities.liveExecutionEnabled && <p role="alert" data-testid="lease-state-notice" data-lease-state="active">Active lease recorded{lease.expiresAt ? ` until ${new Date(lease.expiresAt).toLocaleTimeString()}` : ''} while live execution is gated off. Emergency revocation remains available below.</p>}
      <ol className="governance-steps">
        <li><h3>1. Verify live Forge storage</h3><p>Runs bounded conditional writes, atomicity and concurrent-update checks in two distinct backend invocations. No Jira issue is modified.</p>
          <button type="button" disabled={controlsBlocked} onClick={runDiagnostic}>{busy || 'Run live storage self-check'}</button>
          {receipt && <div className="governance-result"><strong>Storage checks verified</strong><span>{Object.keys(receipt.checks).length} checks{receipt.cleanupVerified && ' · temporary cleanup verified'} · resolver latency {receipt.invocation1ElapsedMs} ms + {receipt.resolverElapsedMs} ms (two invocations) · receipt expires {new Date(receipt.expiresAt).toLocaleTimeString()}</span><small>Resolver latency is measured in the Forge handler. Receipt elapsed time is the diagnostic work measurement. Integrity digest only; not a digital signature. Storage verification does not enable execution.</small><details><summary>Diagnostic evidence</summary><pre>{JSON.stringify(receipt, null, 2)}</pre></details></div>}
        </li>
        <li><h3>2. Configure and separately authorize the sandbox</h3><p>Configuration resolves the reserved sandbox project through the current Jira account. Authorization consumes a current, server-stored diagnostic receipt and remains a separate administrator action.</p>
          <button type="button" disabled={controlsBlocked} onClick={() => perform('Configuring sandbox…', () => jiraApi.configureGovernanceSandbox(), () => { setConfigured(true); setProposal(null); setIssues([]); setNotice('Sandbox project configured by Jira. Execution remains disabled until separately authorized.'); })}>Configure authorized sandbox</button>
          <label className="governance-confirm"><input type="checkbox" checked={activationConfirmed} disabled={revalidating} onChange={(event) => setActivationConfirmed(event.target.checked)} /> I separately authorize the configured sandbox for the reversible TeamGuard annotation workflow.</label>
          <button type="button" disabled={controlsBlocked || !activationConfirmed || !receipt} onClick={() => perform('Authorizing sandbox…', () => jiraApi.authorizeGovernanceSandboxExecution(receipt!.diagnosticId), async () => { setActivationConfirmed(false); setConfigured(true); setAuthorizationNotice(await refreshCapabilities()); })}>Authorize sandbox execution</button>
          {hasActiveLease && <div className="governance-setup" data-testid="emergency-revoke-panel">
            <h4>Emergency lease revocation</h4>
            <p>Revocation prevents new authorized reservations immediately, but cannot guarantee cancellation of already dispatched Jira requests.</p>
            <label className="governance-confirm"><input type="checkbox" checked={revokeConfirmed} disabled={controlsBlocked} onChange={(event) => setRevokeConfirmed(event.target.checked)} /> I confirm immediate revocation of the active sandbox execution lease.</label>
            <button type="button" disabled={controlsBlocked || !revokeConfirmed} onClick={revokeLease}>Revoke sandbox execution lease</button>
          </div>}
        </li>
        <li><h3>3. Select a live sandbox issue</h3><p>Issue options are retrieved dynamically from the configured immutable project ID. No issue key is embedded in the UI.</p>
          <button type="button" disabled={controlsBlocked} onClick={loadIssues}>Load eligible sandbox issues</button>
          {issues.length > 0 && <label className="governance-field">Eligible issue<select value={selectedIssue} disabled={revalidating} onChange={(event) => setSelectedIssue(event.target.value)}><option value="">Choose an eligible issue</option>{issues.map((issue) => <option key={issue.id} value={issue.key} disabled={!issue.eligible}>{issue.key} · {issue.summary}{issue.annotationPresent ? ' · already annotated' : issue.eligible ? '' : ' · not editable'}</option>)}</select></label>}
          {selectedIssue && issues.find((issue) => issue.key === selectedIssue) && <p className="governance-readback" role="status">Jira read-back · {selectedIssue} · governance annotation {issues.find((issue) => issue.key === selectedIssue)?.annotationPresent ? 'present' : 'absent'} · {issues.find((issue) => issue.key === selectedIssue)?.eligible ? 'editable' : 'not currently eligible'}</p>}
          {issues.length === 0 && configured && <p className="governance-muted">No issues loaded. Use the control above; empty or failed Jira results are not treated as success.</p>}
          <label className="governance-confirm"><input type="checkbox" checked={dualApproval} disabled={revalidating} onChange={(event) => setDualApproval(event.target.checked)} /> Require two distinct approvers.</label>
          <button type="button" disabled={controlsBlocked || !selectedIssue || !issues.some((issue) => issue.key === selectedIssue && issue.eligible) || !liveAuthorized} onClick={() => perform('Creating trusted proposal…', () => jiraApi.proposeGovernanceAnnotation(selectedIssue, dualApproval), (data: any) => { showProposal(data); setNotice(`Trusted proposal ${data.envelope?.decisionId ?? ''} created for ${selectedIssue}.`); })}>Create annotation proposal</button>
        </li>
        <li><h3>Reopen a saved proposal</h3>
          <label className="governance-field">Proposal ID<input value={proposalId} maxLength={36} onChange={(event) => setProposalId(event.target.value)} /></label>
          <button type="button" disabled={controlsBlocked || !decisionIdPattern.test(proposalId.trim())}
            onClick={() => { setProposal(null); setExecutionConfirmed(false); setRollbackConfirmed(false); void reopenProposal(proposalId.trim()); }}>Reopen proposal</button>
        </li>
        {proposal && <li><h3>4. Approve, execute and verify</h3><div className="governance-result"><strong>{proposal.status}</strong><span>{proposal.envelope?.changes?.[0]?.issueKey} · add label <code>teamguard-deferral-candidate</code></span><small>Proposer: {proposal.envelope?.proposedByAccountId ?? 'recorded'} · approvals: {proposal.approvals?.length ?? 0}/{proposal.envelope?.approvalMode === 'dual' ? 2 : 1} · digest: {proposal.decisionDigest?.slice(0, 16)}…</small>
            <details><summary>Exact proposed before/after state and evidence</summary><pre>{JSON.stringify({ changes: proposal.envelope?.changes, projectIds: proposal.envelope?.projectIds, issueIds: proposal.envelope?.issueIds, snapshotHash: proposal.envelope?.snapshotHash, policyVersion: proposal.envelope?.policyVersion, decisionDigest: proposal.decisionDigest }, null, 2)}</pre></details></div>
          <MultiRoleApprovals key={proposal.envelope.decisionId} subjectType="governance" subjectId={proposal.envelope.decisionId} />
          <button type="button" disabled={controlsBlocked || proposal.status !== 'PENDING_APPROVAL'} onClick={() => perform('Recording approval…', () => jiraApi.approveGovernanceProposal(proposal.envelope.decisionId, randomKey()), async (data: any) => { setProposal(data); await refreshProposal(data.envelope.decisionId); setNotice(`Server recorded approval. Current proposal state: ${data.status}.`); })}>Approve proposal under server policy</button>
          <label className="governance-confirm"><input type="checkbox" checked={executionConfirmed} disabled={revalidating} onChange={(event) => setExecutionConfirmed(event.target.checked)} /> I confirm the exact before/after governance label change shown above.</label>
          <button type="button" disabled={controlsBlocked || !liveAuthorized || !executionConfirmed || proposal.status !== 'APPROVED'} onClick={() => whenAuthorized(() => void perform('Executing Jira annotation…', () => jiraApi.executeGovernanceProposal(proposal.envelope.decisionId, proposal.decisionDigest, randomKey()), async (data: any) => { setProposal(data); setExecutionConfirmed(false); await refreshProposal(data.envelope.decisionId); if (await refreshIssues()) setNotice(`Jira operation returned state ${data.status}; live state was re-read for verification.`); }))}>Execute approved annotation</button>
          {proposal.status === 'EXECUTING' && <button type="button" disabled={controlsBlocked || !liveAuthorized}
            onClick={() => whenAuthorized(() => void perform('Reconciling execution…', () => jiraApi.reconcileGovernanceProposal(proposal.envelope.decisionId), async (data: any) => {
              showProposal(data);
              await refreshProposal(data.envelope.decisionId);
            }))}>Reconcile recorded execution</button>}
          {proposal.rollbackRequiresManualReconciliation === true && <p role="status">Label ownership requires manual reconciliation. Review Jira issue history with an authorized administrator before removing the annotation.</p>}
          {proposal.rollbackEligible === true && <><label className="governance-confirm"><input type="checkbox" checked={rollbackConfirmed} disabled={revalidating} onChange={(event) => setRollbackConfirmed(event.target.checked)} /> I confirm rollback may remove only the annotation introduced by this operation when the current Jira state still matches.</label><button type="button" disabled={controlsBlocked || !rollbackConfirmed || !capabilities.rollbackEnabled || authorizationExpired || revalidating} onClick={() => whenAuthorized(() => void perform('Rolling back annotation…', () => jiraApi.rollbackGovernanceProposal(proposal.envelope.decisionId, proposal.decisionDigest), async (data: any) => { setProposal(data); setRollbackConfirmed(false); await refreshProposal(data.envelope.decisionId); if (await refreshIssues()) setNotice(`Rollback returned state ${data.status}; current Jira state was re-read.`); }))}>Safely roll back annotation</button></>}
        </li>}
      </ol>
    </>}
    <AuditLedger governance={governance} />
    <DispatchOwnershipCheck key={governance.identityEpoch} />
    <MultiRoleAuditLedger />
    <MultiRoleAdmin lifecycleAllowed={lifecycleAllowed} />
    {capabilities && <>
      <GovernanceControls governance={governance} />
      <ul className="governance-blockers">{capabilities.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>
    </>}
    <MultiRoleGovernanceStatus />
  </section>;
}

/** Verify the tenant audit chain on demand and show the evidence returned by the server. */
export function AuditLedger({ governance }: { governance: GovernanceController }) {
  const { busy, audit, setAudit, perform } = governance;
  return <>
      <div className="governance-actions"><button type="button" disabled={!!busy} onClick={() => perform('Verifying audit ledger…', () => jiraApi.verifyGovernanceAuditLedger(), setAudit, describeAudit)}>Verify audit integrity</button>
        {audit && <div role="status" className={audit.valid ? 'governance-result' : 'governance-blocked'}><strong>{audit.valid && audit.complete ? 'Audit chain verified' : 'Audit verification incomplete or failed'}</strong><span>Sequence {audit.sequence} · {audit.issue ?? 'bounded tenant ledger verified'}</span><details><summary>Audit evidence</summary><pre>{JSON.stringify(audit, null, 2)}</pre></details></div>}
      </div>
  </>;
}

/** Read-only, admin-only P15 diagnostic reporting only owned/unowned for one sandbox issue ID. */
export function DispatchOwnershipCheck() {
  const [issueId, setIssueId] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'owned' | 'unowned' | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [validationError, setValidationError] = useState('');
  const requestRef = useRef(0);

  useEffect(() => () => { requestRef.current += 1; }, []);

  const checkOwnership = async () => {
    const trimmed = issueId.trim();
    if (!/^[1-9][0-9]{0,31}$/.test(trimmed)) {
      setState(null);
      setError(null);
      setValidationError('Enter a numeric Jira issue ID (digits only, no leading zero).');
      return;
    }
    const reqId = ++requestRef.current;
    setBusy(true);
    setState(null);
    setError(null);
    setValidationError('');
    try {
      const result = await jiraApi.getGovernanceDispatchOwnership(trimmed);
      if (reqId !== requestRef.current) return;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.data?.state === 'owned' || result.data?.state === 'unowned') {
        setState(result.data.state);
      } else {
        setError({ code: 'DISPATCH_OWNERSHIP_UNVERIFIED', message: 'Dispatch ownership response was invalid.', retryable: false });
      }
    } catch {
      if (reqId === requestRef.current) {
        setError({ code: 'DISPATCH_OWNERSHIP_UNVERIFIED', message: 'Dispatch ownership check did not complete.', retryable: true });
      }
    } finally {
      if (reqId === requestRef.current) setBusy(false);
    }
  };

  return <details className="governance-setup" data-testid="dispatch-ownership-panel">
    <summary>Dispatch ownership check (read-only, administrators only)</summary>
    <p>Checks whether the server currently holds a dispatch-owner record for one numeric sandbox issue ID. Returns only <code>owned</code> or <code>unowned</code>; works with dispatch OFF and exposes no raw records.</p>
    <label className="governance-field">Jira issue ID<input value={issueId} maxLength={32} inputMode="numeric" placeholder="Numeric issue ID (e.g. 66409)" onChange={(event) => { setIssueId(event.target.value); setValidationError(''); }} /></label>
    <button type="button" disabled={busy} onClick={() => void checkOwnership()}>{busy ? 'Checking ownership…' : 'Check dispatch ownership'}</button>
    {validationError && <p role="alert" data-testid="dispatch-ownership-validation">{validationError}</p>}
    {error && <div role="alert" className="governance-blocked" data-testid="dispatch-ownership-error"><strong>{error.code}</strong><p>{messageFor(error)}</p></div>}
    {state && <p role="status" className="governance-status" data-testid="dispatch-ownership-result" data-ownership-state={state}>Dispatch ownership: <strong>{state}</strong></p>}
  </details>;
}

/** Server-reported control state. Unverified controls are always labelled as unverified. */
export function GovernanceControls({ governance }: { governance: GovernanceController }) {
  const { capabilities, receipt, audit } = governance;
  if (!capabilities) return null;
  return <>
      <div className="governance-grid"><article><span>Jira write permission</span><strong>{capabilities.writeScopeActive ? 'Configured' : 'Not authorized'}</strong><small>Requires independent administrator approval and fresh authorization checks.</small></article><article><span>Durable storage</span><strong>{receipt ? 'Self-check verified' : 'Not verified'}</strong><small>Receipt is tenant, environment, installation and implementation bound.</small></article><article><span>Rollback</span><strong>{capabilities.rollbackEnabled ? 'Available after verified execution' : 'Disabled'}</strong><small>Conflict-aware; unrelated concurrent edits are preserved.</small></article><article><span>Audit ledger</span><strong>{audit?.valid && audit?.complete ? 'Verified' : 'Not verified'}</strong><small>Unsigned SHA-256 chain; no absolute immutability claim.</small></article></div>
  </>;
}
