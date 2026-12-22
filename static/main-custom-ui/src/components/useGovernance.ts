import { useCallback, useEffect, useRef, useState } from 'react';
import { jiraApi } from '../lib/api';
import { useFeedback, type Notice } from './Feedback';
import type { ApiFailure, ApiResult } from '../types';

export type Capabilities = { liveExecutionEnabled: boolean; authorizationExpiresAt?: string | null; serverNow?: string; recoveryNamespace?: string; writeScopeActive: boolean; durableStorageEnabled: boolean; rollbackEnabled: boolean; blockers: string[] };
export type LeaseState = 'active' | 'expired' | 'revoked' | 'disabled' | 'unknown';
export type LeaseAssessment = {
  state: LeaseState;
  hasActiveLease: boolean;
  expiresAt: string | null;
  reason: string | null;
};

const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):?(\d{2}))$/;

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  if (match[9]) {
    const offsetHour = Number(match[10]);
    const offsetMinute = Number(match[11]);
    if (offsetHour > 23 || offsetMinute > 59) return null;
  }
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
  ) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Classify sandbox lease state from server capabilities without treating a
 * historical or malformed authorizationExpiresAt as an active lease.
 */
export function assessLease(
  capabilities: Capabilities | null,
  authorizationExpired = false,
  leaseRevoked = false,
): LeaseAssessment {
  if (!capabilities) {
    if (authorizationExpired) {
      return { state: 'expired', hasActiveLease: false, expiresAt: null, reason: 'Sandbox authorization expired or could not be confirmed.' };
    }
    return { state: 'unknown', hasActiveLease: false, expiresAt: null, reason: 'Sandbox authorization status is unknown until server status is confirmed.' };
  }

  const rawExpiry = capabilities.authorizationExpiresAt as unknown;
  const expiryMissing = rawExpiry === null || rawExpiry === undefined;

  if (capabilities.liveExecutionEnabled) {
    if (authorizationExpired) {
      return {
        state: 'expired',
        hasActiveLease: false,
        expiresAt: typeof rawExpiry === 'string' && parseTimestamp(rawExpiry) !== null ? rawExpiry : null,
        reason: 'Sandbox authorization expired.',
      };
    }
    const expiresMs = parseTimestamp(rawExpiry);
    const nowMs = parseTimestamp(capabilities.serverNow);
    if (expiresMs === null || nowMs === null) {
      return { state: 'unknown', hasActiveLease: false, expiresAt: null, reason: 'Authorization expiry metadata is missing or malformed.' };
    }
    if (expiresMs <= nowMs) {
      return { state: 'expired', hasActiveLease: false, expiresAt: rawExpiry as string, reason: 'Authorization lease has expired.' };
    }
    return { state: 'active', hasActiveLease: true, expiresAt: rawExpiry as string, reason: null };
  }

  if (expiryMissing) {
    if (leaseRevoked) {
      return { state: 'revoked', hasActiveLease: false, expiresAt: null, reason: 'Sandbox execution lease was revoked in this session.' };
    }
    if (authorizationExpired) {
      return { state: 'expired', hasActiveLease: false, expiresAt: null, reason: 'Sandbox authorization expired or could not be confirmed.' };
    }
    return { state: 'disabled', hasActiveLease: false, expiresAt: null, reason: null };
  }

  const expiresMs = parseTimestamp(rawExpiry);
  if (expiresMs === null) {
    return { state: 'unknown', hasActiveLease: false, expiresAt: null, reason: 'Reported authorization expiry is malformed and cannot be verified.' };
  }
  const nowMs = parseTimestamp(capabilities.serverNow);
  if (nowMs === null) {
    return { state: 'unknown', hasActiveLease: false, expiresAt: null, reason: 'Server timestamp is missing or malformed; lease expiry cannot be verified.' };
  }
  if (expiresMs <= nowMs) {
    return { state: 'expired', hasActiveLease: false, expiresAt: rawExpiry as string, reason: 'Historical authorization lease has expired (not active).' };
  }
  return {
    state: 'active',
    hasActiveLease: true,
    expiresAt: rawExpiry as string,
    reason: 'An unexpired server lease remains recorded while live execution is gated off.',
  };
}
export type SandboxIssue = { id: string; key: string; summary: string; eligible: boolean; annotationPresent: boolean; labelEditable: boolean };
type DiagnosticReceipt = { diagnosticId: string; status: string; elapsedMs: number; resolverElapsedMs: number; invocation1ElapsedMs: number; checks: Record<string, string>; expiresAt: string; hashKind: string; digest: string; cleanupVerified?: boolean };
export const decisionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Owns governance state for every workspace, so the header, Command Center and
 * Trust Center all report the same server-confirmed authorization.
 *
 * `projectContext` identifies the global Jira selection. Governance targets the
 * reserved sandbox rather than that selection, but consent given under one
 * context must never carry into the next.
 */
export function useGovernance(projectContext = '') {
  const { notify } = useFeedback();
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [statusFailure, setStatusFailure] = useState<ApiFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const [revalidating, setRevalidating] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<DiagnosticReceipt | null>(null);
  const [configured, setConfigured] = useState(false);
  const [activationConfirmed, setActivationConfirmed] = useState(false);
  const [revokeConfirmed, setRevokeConfirmed] = useState(false);
  const [executionConfirmed, setExecutionConfirmed] = useState(false);
  const [rollbackConfirmed, setRollbackConfirmed] = useState(false);
  const [issues, setIssues] = useState<SandboxIssue[]>([]);
  const [selectedIssue, setSelectedIssue] = useState('');
  const [proposal, setProposal] = useState<any>(null);
  const [proposalId, setProposalId] = useState('');
  const [dualApproval, setDualApproval] = useState(false);
  const recoveryKey = useRef<string | null>(null);
  const proposalRead = useRef(0);
  // Counts deliberate context switches. A reply started under an older count may
  // not fill the screen for the new context.
  const contextEpoch = useRef(0);
  const [identityEpoch, setIdentityEpoch] = useState(0);
  const [audit, setAudit] = useState<any>(null);
  const [authorizationExpired, setAuthorizationExpired] = useState(false);
  const [leaseRevoked, setLeaseRevoked] = useState(false);

  const generation = useRef(0);
  const expiry = useRef(0);
  const activeOperation = useRef(false);
  const hasCapabilitiesRef = useRef(false);
  const revalidatingRef = useRef(false);
  const [authorizationNotice, setAuthorizationNotice] = useState(false);

  const refreshCapabilities = useCallback(async (expired = false, background = false, markRevoked = false) => {
    const request = ++generation.current;
    const started = performance.now();
    expiry.current = 0;
    const keepMounted = background && !expired && hasCapabilitiesRef.current;
    if (keepMounted) {
      revalidatingRef.current = true;
      setRevalidating(true);
    } else {
      hasCapabilitiesRef.current = false;
      revalidatingRef.current = false;
      setCapabilities(null);
      setLoading(true);
      setRevalidating(false);
    }
    setAuthorizationNotice(false);
    setActivationConfirmed(false);
    setRevokeConfirmed(false);
    setExecutionConfirmed(false);
    setRollbackConfirmed(false);
    if (expired) {
      setAuthorizationExpired(true);
      setLeaseRevoked(false);
    }
    try {
      const result = await jiraApi.governanceCapabilities();
      if (request !== generation.current) return false;
      if (!result.ok) {
        hasCapabilitiesRef.current = false;
        setCapabilities(null);
        setStatusFailure(result.error);
        setLeaseRevoked(false);
        return false;
      }
      setStatusFailure(null);
      const data = result.data;
      if (data.liveExecutionEnabled) {
        const expiresMs = parseTimestamp(data.authorizationExpiresAt);
        const nowMs = parseTimestamp(data.serverNow);
        if (expiresMs === null || nowMs === null) {
          hasCapabilitiesRef.current = false;
          setCapabilities(null);
          setAuthorizationExpired(false);
          setLeaseRevoked(false);
          return false;
        }
        const duration = expiresMs - nowMs;
        // Use the request start conservatively so a delayed response cannot extend the server lease.
        if (!Number.isFinite(duration) || started + duration <= performance.now()) {
          hasCapabilitiesRef.current = false;
          setCapabilities(null);
          setAuthorizationExpired(true);
          setLeaseRevoked(false);
          return false;
        }
        expiry.current = started + duration;
        setAuthorizationExpired(false);
        setLeaseRevoked(false);
      } else {
        const assessed = assessLease(data, false, false);
        if (assessed.state === 'disabled' && markRevoked) {
          setAuthorizationExpired(false);
          setLeaseRevoked(true);
        } else if (assessed.state !== 'disabled') {
          setAuthorizationExpired(assessed.state === 'expired');
          setLeaseRevoked(false);
        }
      }
      hasCapabilitiesRef.current = true;
      setCapabilities(data);
      return data.liveExecutionEnabled;
    } catch {
      if (request === generation.current) {
        hasCapabilitiesRef.current = false;
        setCapabilities(null);
        setLeaseRevoked(false);
        setStatusFailure({ code: 'GOVERNANCE_STATUS_UNAVAILABLE', message: 'Governance capability status could not be loaded.', retryable: true });
      }
      return false;
    } finally {
      if (request === generation.current) {
        revalidatingRef.current = false;
        setLoading(false);
        setRevalidating(false);
      }
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void refreshCapabilities(false, true); };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    void refreshCapabilities();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      generation.current++;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshCapabilities]);

  useEffect(() => {
    if (!capabilities?.liveExecutionEnabled) return;
    const timer = window.setTimeout(() => { void refreshCapabilities(true); },
      Math.max(0, Math.min(expiry.current - performance.now(), 2_147_000_000)));
    return () => window.clearTimeout(timer);
  }, [capabilities, refreshCapabilities]);

  const whenAuthorized = (action: () => void) => {
    if (!revalidatingRef.current && capabilities?.liveExecutionEnabled && performance.now() < expiry.current) action();
    else void refreshCapabilities(true);
  };

  const perform = async <T,>(label: string, call: () => Promise<ApiResult<T>>, success: (data: T) => void | Promise<void>, outcome?: (data: T) => Pick<Notice, 'tone' | 'title' | 'detail'>) => {
    if (activeOperation.current) return;
    activeOperation.current = true;
    const scope = recoveryKey.current;
    const epoch = contextEpoch.current;
    const action = label.replace(/…$/, '');
    setBusy(label); setFailure(null); setNotice('');
    try {
      const result = await call();
      if (scope !== recoveryKey.current) return;
      if (epoch !== contextEpoch.current) {
        // The server may have recorded something, so say so and keep the proposal ID.
        const id = (result.ok ? result.data as any : null)?.envelope?.decisionId;
        if (typeof id === 'string' && decisionIdPattern.test(id)) rememberProposal(id);
        notify({ tone: 'neutral', title: `${action}: finished after you switched context`, detail: result.ok ? 'The reply is not shown here. Reopen the proposal to see its recorded state.' : result.error.message, scope: 'Governance' });
        return;
      }
      if (!result.ok) {
        setFailure(result.error); setNotice('');
        notify({ tone: 'critical', title: `${action}: refused`, detail: result.error.message, scope: 'Governance' });
        if (result.error.code === 'SANDBOX_NOT_AUTHORIZED') {
          void refreshCapabilities(true);
        }
        return;
      }
      await success(result.data);
      // A reply is not proof that Jira changed; the workflow panel shows the recorded state.
      // An action that returns a verdict reports that verdict instead.
      notify({ ...(outcome ? outcome(result.data) : { tone: 'neutral' as const, title: `${action}: server replied`, detail: 'Open Governance & Execution for the recorded state.' }), scope: 'Governance' });
    } catch {
      setFailure({ code: 'GOVERNANCE_REQUEST_FAILED', message: 'The Forge resolver request did not complete. No success is assumed.', retryable: true });
      notify({ tone: 'critical', title: `${action}: no reply`, detail: 'No success is assumed.', scope: 'Governance' });
    } finally { activeOperation.current = false; setBusy(''); }
  };

  const runDiagnostic = () => perform('Running separate Forge storage checks…', async () => {
    // These are two separate hosted resolver invocations by design. The second
    // invocation independently loads and verifies the persisted marker.
    const first = await jiraApi.beginGovernanceStorageDiagnostic();
    if (!first.ok) return first;
    const second = await jiraApi.completeGovernanceStorageDiagnostic(first.data.diagnosticId);
    return second.ok ? { ...second, data: { ...second.data, invocation1ElapsedMs: first.data.resolverElapsedMs } } : second;
  }, (data: DiagnosticReceipt) => { setReceipt(data); setNotice(`Live Forge storage diagnostic verified. Resolver latency: ${data.invocation1ElapsedMs} ms + ${data.resolverElapsedMs} ms (separate invocations). This does not authorize Jira execution.`); });

  const applyIssues = (data: { issues: SandboxIssue[]; retrievalState?: string; truncated?: boolean }) => {
    setIssues(data.issues); setSelectedIssue((current) => data.issues.some((issue) => issue.key === current) ? current : data.issues.find((issue) => issue.eligible)?.key ?? '');
    setNotice(data.truncated ? `Partial sandbox discovery: the first ${data.issues.length} authorized Jira issues were returned; additional results exist.` : `${data.issues.length} authorized sandbox issues retrieved from live Jira (${data.retrievalState ?? 'state unavailable'}).`);
  };
  const loadIssues = () => perform('Loading sandbox issues…', () => jiraApi.listGovernanceSandboxIssues(), applyIssues);
  const refreshIssues = async () => {
    const epoch = contextEpoch.current;
    const result = await jiraApi.listGovernanceSandboxIssues();
    if (epoch !== contextEpoch.current) return false;
    if (result.ok) applyIssues(result.data);
    else { setIssues([]); setFailure(result.error); }
    return result.ok;
  };
  /** Only the ID is kept, under a key derived from this tenant and user. */
  const rememberProposal = (id: string) => {
    setProposalId(id);
    if (recoveryKey.current && decisionIdPattern.test(id)) {
      try { sessionStorage.setItem(recoveryKey.current, id); } catch { /* Manual reopening remains available. */ }
    }
  };
  const showProposal = (record: any) => {
    setProposal(record);
    setExecutionConfirmed(false);
    setRollbackConfirmed(false);
    rememberProposal(record.envelope.decisionId);
  };
  const refreshProposal = async (decisionId: string) => {
    const request = ++proposalRead.current;
    const result = await jiraApi.getGovernanceProposal(decisionId);
    if (request !== proposalRead.current) return;
    if (result.ok) showProposal(result.data);
    else { setProposal(null); setFailure(result.error); }
  };
  const reopenProposal = (id: string) => perform('Reopening proposal…', () => jiraApi.getGovernanceProposal(id), showProposal);

  const namespace = capabilities?.recoveryNamespace;
  useEffect(() => {
    if (!namespace || !/^[a-f0-9]{64}$/.test(namespace)) return;
    const key = `teamguard:governance:proposal:${namespace}`;
    if (recoveryKey.current === key) return;
    if (recoveryKey.current) {
      setProposal(null); setProposalId(''); setExecutionConfirmed(false); setRollbackConfirmed(false); setLeaseRevoked(false);
      proposalRead.current++;
      // Another tenant or user: analysis inputs and results must go as well.
      setIdentityEpoch((value) => value + 1);
    }
    recoveryKey.current = key;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved && decisionIdPattern.test(saved)) void reopenProposal(saved);
    } catch { /* Manual reopening remains available. */ }
  }, [namespace]);

  /** Consent is a one-visit decision: leaving the module always withdraws it. */
  const clearConfirmations = useCallback(() => {
    setActivationConfirmed(false);
    setRevokeConfirmed(false);
    setExecutionConfirmed(false);
    setRollbackConfirmed(false);
  }, []);

  const previousContext = useRef(projectContext);
  const hadSelection = useRef(Boolean(projectContext));
  useEffect(() => {
    if (previousContext.current === projectContext) return;
    previousContext.current = projectContext;
    // The first automatic project selection is not a switch. Later changes are,
    // including choosing a project again after clearing the selection.
    if (!hadSelection.current) { hadSelection.current = true; return; }
    contextEpoch.current++;
    // Drop in-memory evidence. The proposal ID stays in its field, so the
    // proposal can be reopened from current server state.
    proposalRead.current++;
    setProposal(null); setIssues([]); setSelectedIssue('');
    setNotice(''); setFailure(null); setLeaseRevoked(false);
    // Clears confirmations and capabilities immediately, then asks the server again.
    void refreshCapabilities();
  }, [projectContext, refreshCapabilities]);

  const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const revokingRef = useRef(false);
  const revokeLease = () => {
    if (revokingRef.current || activeOperation.current || !revokeConfirmed) return;
    revokingRef.current = true;
    void perform('Revoking execution lease…', () => jiraApi.revokeGovernanceSandboxExecution(), async (data) => {
      setRevokeConfirmed(false);
      await refreshCapabilities(false, false, data.executionAuthorized === false);
      setNotice(`Sandbox execution lease revoked (project ${data.projectKey}, revision ${data.revision}, executionAuthorized: ${String(data.executionAuthorized)}). New authorized reservations are blocked immediately; already dispatched Jira requests cannot be cancelled.`);
    }, (data) => ({
      tone: 'positive',
      title: 'Execution lease revoked',
      detail: `Project ${data.projectKey}, revision ${data.revision}, executionAuthorized: ${String(data.executionAuthorized)}.`,
    })).finally(() => { revokingRef.current = false; });
  };

  const visibleFailure = failure ?? statusFailure;

  return {
    identityEpoch, capabilities, loading, revalidating, busy, notice, setNotice, receipt, configured, setConfigured, activationConfirmed, setActivationConfirmed, revokeConfirmed, setRevokeConfirmed, executionConfirmed, setExecutionConfirmed, rollbackConfirmed, setRollbackConfirmed, issues, setIssues, selectedIssue, setSelectedIssue, proposal, setProposal, proposalId, setProposalId, dualApproval, setDualApproval, audit, setAudit, authorizationExpired, leaseRevoked, authorizationNotice, setAuthorizationNotice, refreshCapabilities, whenAuthorized, perform, runDiagnostic, revokeLease, loadIssues, refreshIssues, showProposal, refreshProposal, reopenProposal, clearConfirmations, randomKey, visibleFailure,
  };
}

export type GovernanceController = ReturnType<typeof useGovernance>;
