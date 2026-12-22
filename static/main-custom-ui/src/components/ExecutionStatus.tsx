import { assessLease, type GovernanceController } from './useGovernance';

export type ExecutionState = { tone: 'positive' | 'neutral' | 'warning'; label: string; detail: string };

/**
 * Describe execution authorization strictly from the latest server response.
 * "Disabled" is a current status, not a promise: an administrator can authorize
 * the sandbox later, so this never claims permanent read-only protection.
 */
export function describeExecution({ capabilities, loading, authorizationExpired, leaseRevoked }: Pick<GovernanceController, 'capabilities' | 'loading' | 'authorizationExpired'> & Partial<Pick<GovernanceController, 'leaseRevoked'>>): ExecutionState {
  if (loading) return { tone: 'neutral', label: 'Checking execution status', detail: 'Waiting for the server to report current authorization.' };
  const lease = assessLease(capabilities, authorizationExpired, leaseRevoked);
  if (!capabilities) return lease.state === 'expired'
    ? { tone: 'warning', label: 'Execution authorization expired', detail: 'Authorization expired or could not be confirmed. Execution controls are disabled.' }
    : { tone: 'warning', label: 'Execution status unknown', detail: 'The server did not confirm authorization. Execution controls are disabled until it does.' };
  if (lease.state === 'active' && capabilities.liveExecutionEnabled) {
    const until = lease.expiresAt ? ` until ${new Date(lease.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
    return { tone: 'positive', label: `Execution authorized${until}`, detail: 'An administrator authorized the sandbox annotation. Each change still needs an approved proposal and explicit confirmation.' };
  }
  if (lease.state === 'active') {
    const until = lease.expiresAt ? ` until ${new Date(lease.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
    return { tone: 'warning', label: `Lease active (execution gated)${until}`, detail: 'An unexpired server lease remains recorded while live execution is gated off. Emergency revocation remains available in Governance & Execution.' };
  }
  if (lease.state === 'expired') {
    return { tone: 'warning', label: 'Lease expired', detail: 'The recorded sandbox authorization lease has expired and is not active. Execution controls are disabled.' };
  }
  if (lease.state === 'revoked') {
    return { tone: 'neutral', label: 'Lease revoked', detail: 'Sandbox execution authorization was revoked in this session. Execution controls are disabled.' };
  }
  if (lease.state === 'unknown') {
    return { tone: 'warning', label: 'Execution status unknown', detail: lease.reason ?? 'Authorization expiry could not be verified. Execution controls are disabled.' };
  }
  return { tone: 'neutral', label: 'Execution disabled', detail: 'The server reports no current authorization. A Jira administrator can authorize the sandbox in Governance & Execution.' };
}

export function ExecutionPill({ governance, onOpen }: { governance: GovernanceController; onOpen: () => void }) {
  const state = describeExecution(governance);
  return <button type="button" className={`status-pill status-${state.tone}`} title={state.detail} onClick={onOpen}><i aria-hidden="true" /><span>{state.label}</span></button>;
}
