/**
 * Server-Side Governance Integration Bridge (local, fail-closed, zero edits to locked src/governance/).
 *
 * Reconciles:
 *   - Real server-reported governance capabilities & audit verification (`GovernanceWorkspace` / `useGovernance`)
 *   - Atlassian-native Jira evidence freshness & tenant binding (`atlassian-native-adapter.ts`)
 *   - Optional client-side Multi-role Governance advisory evaluation (`multi-role-governance.ts`)
 *
 * NON-NEGOTIABLE SECURITY INVARIANTS:
 *   - Client-side role evaluations are NEVER promoted to server authorization.
 *   - Simulated/synthetic/incomplete/stale evidence NEVER satisfies server governance checks.
 *   - Non-DEVELOPMENT environments ALWAYS refuse server-verified write eligibility.
 *   - `writeAuthorizedNow` is ALWAYS `false` in this read-only bridge (writes occur only via explicit
 *     user confirmation in the server-enforced DEVELOPMENT sandbox workflow).
 */
import type { MultiRoleEvaluation } from '../governance/multi-role-governance';
import type { AtlassianNativeEvidence } from './atlassian-native-adapter';

export const SERVER_GOVERNANCE_BRIDGE_VERSION = 'king-server-governance-bridge.1.0.0' as const;

export interface ServerGovernanceCapabilities {
  writeScopeActive: boolean;
  liveExecutionEnabled: boolean;
  rollbackEnabled?: boolean;
  authorizationExpiresAt?: string | null;
  blockers?: readonly string[];
}

export interface ServerGovernanceBridgeInput {
  expectedTenant: string;
  environment: 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION' | 'UNKNOWN';
  capabilities: ServerGovernanceCapabilities | null;
  auditChainVerified: boolean;
  evidence: AtlassianNativeEvidence;
  /** Optional local advisory evaluation. NEVER grants server authorization by itself. */
  advisoryMultiRole?: MultiRoleEvaluation | null;
  nowIso: string;
}

export type BridgeStatus = 'SERVER_VERIFIED_READ_ONLY' | 'BLOCKED_ENVIRONMENT' | 'BLOCKED_EVIDENCE' | 'BLOCKED_AUTHORIZATION';

export interface ServerGovernanceBridgeResult {
  bridgeVersion: typeof SERVER_GOVERNANCE_BRIDGE_VERSION;
  status: BridgeStatus;
  /** True ONLY when server capabilities, environment, audit chain, and live fresh Jira evidence all pass. */
  serverAuthorizationVerified: boolean;
  /** Always false in this read-only bridge (no implicit or automated write). */
  writeAuthorizedNow: false;
  /** Reflects the local advisory evaluator only — never substitutes for serverAuthorizationVerified. */
  advisoryMultiRoleSatisfied: boolean;
  reasons: string[];
  approvalRequiredChanges: readonly string[];
}

export const GOVERNANCE_APPROVAL_REQUIRED_CHANGES = Object.freeze([
  'Server multi-role enforcement (stored assignments and approvals, gated execute and plan approval) is deployed in Development 5.0.0. Only its audit-chain check has hosted evidence; policy, role and approval writes still need separate approval to exercise on a hosted site.',
  'Confluence evidence retrieval is granted and re-consented in Development 5.0.0 only. No live read has been recorded on a hosted site, and Staging and Production lack the scope.',
  'Enabling live GitHub egress (api.github.com) forfeits Runs on Atlassian eligibility and requires explicit approval.',
] as const);

export function evaluateServerGovernanceBridge(input: ServerGovernanceBridgeInput): ServerGovernanceBridgeResult {
  const reasons: string[] = [];
  const advisorySatisfied = Boolean(input.advisoryMultiRole?.authorized === true);
  const nowMs = Date.parse(input.nowIso);

  const fail = (status: BridgeStatus): ServerGovernanceBridgeResult => ({
    bridgeVersion: SERVER_GOVERNANCE_BRIDGE_VERSION,
    status,
    serverAuthorizationVerified: false,
    writeAuthorizedNow: false,
    advisoryMultiRoleSatisfied: advisorySatisfied,
    reasons,
    approvalRequiredChanges: GOVERNANCE_APPROVAL_REQUIRED_CHANGES,
  });

  if (!input.expectedTenant?.trim()) {
    reasons.push('Expected tenant is required.');
    return fail('BLOCKED_AUTHORIZATION');
  }

  // 1. Environment guard (mirrors src/jira-write-environment.ts strictly)
  if (input.environment !== 'DEVELOPMENT') {
    reasons.push(`Environment "${input.environment}" does not permit governed write authorization (DEVELOPMENT only).`);
    return fail('BLOCKED_ENVIRONMENT');
  }

  // 2. Evidence freshness, live provenance, and tenant isolation
  if (!input.evidence.isLiveAtlassian) {
    reasons.push(`Evidence source "${input.evidence.source}" is not live Atlassian Jira evidence.`);
    return fail('BLOCKED_EVIDENCE');
  }
  if (!input.evidence.fresh) {
    reasons.push('Atlassian evidence is stale or failed clock-skew validation.');
    return fail('BLOCKED_EVIDENCE');
  }
  if (input.evidence.tenantId !== input.expectedTenant.trim()) {
    reasons.push(`Evidence tenant "${input.evidence.tenantId ?? '(none)'}" does not match expected tenant "${input.expectedTenant.trim()}".`);
    return fail('BLOCKED_EVIDENCE');
  }

  // 3. Real server-side capabilities and expiry
  if (!input.capabilities) {
    reasons.push('Server governance capabilities have not been loaded or confirmed.');
    return fail('BLOCKED_AUTHORIZATION');
  }
  if (!input.capabilities.liveExecutionEnabled) {
    reasons.push('Server reported liveExecutionEnabled is false.');
    return fail('BLOCKED_AUTHORIZATION');
  }
  if (!input.capabilities.authorizationExpiresAt || !Number.isFinite(nowMs) || !(Date.parse(input.capabilities.authorizationExpiresAt) > nowMs)) {
    reasons.push('Server sandbox authorization is missing or expired.');
    return fail('BLOCKED_AUTHORIZATION');
  }
  if (!input.auditChainVerified) {
    reasons.push('Server audit ledger integrity has not been verified.');
    return fail('BLOCKED_AUTHORIZATION');
  }

  // Advisory multi-role status is surfaced honestly but never grants or overrides server authority.
  if (input.advisoryMultiRole && !input.advisoryMultiRole.authorized) {
    reasons.push(`Advisory multi-role check is "${input.advisoryMultiRole.status}" (informational only; server policy governs).`);
  }

  return {
    bridgeVersion: SERVER_GOVERNANCE_BRIDGE_VERSION,
    status: 'SERVER_VERIFIED_READ_ONLY',
    serverAuthorizationVerified: true,
    writeAuthorizedNow: false,
    advisoryMultiRoleSatisfied: advisorySatisfied,
    reasons,
    approvalRequiredChanges: GOVERNANCE_APPROVAL_REQUIRED_CHANGES,
  };
}
