import { AUTHORIZATION_BLOCKERS, GOVERNANCE_LIMITS } from './multi-role-governance';

/**
 * Collapsed read-only disclosure documenting the local Multi-role Governance evaluator boundary.
 * Plain text only (no `role="status"` collision). Client-side role evaluation is strictly advisory
 * and is never treated as server authorization.
 */
export function MultiRoleGovernanceStatus() {
  return (
    <details className="governance-setup" data-testid="multirole-governance-status">
      <summary>Intelligent multi-role governance (advisory evaluator; the server verdict is in each sign-off panel)</summary>
      <p>
        Boundary: <strong>Client-side role checks are advisory only and never grant server authorization or execution authority.</strong> Live Jira mutations remain enforced exclusively by the server workflow above (DEVELOPMENT sandbox only).
      </p>
      <p>
        Controls: distinct role separation · approval expiry (default {Math.round(GOVERNANCE_LIMITS.defaultApprovalTtlMs / 3_600_000)} h, max {Math.round(GOVERNANCE_LIMITS.maxApprovalTtlMs / 3_600_000)} h, {Math.round(GOVERNANCE_LIMITS.futureSkewMs / 60_000)} min clock skew) · SHA-256 canonical evidence binding · stale approval withdrawal on any change · explicit reapproval via <code>supersedesId</code> · conflict-of-interest &amp; delegation blocking · fail-closed policy evaluation.
      </p>
      <p><strong>Status and remaining blockers:</strong></p>
      <ol>
        {AUTHORIZATION_BLOCKERS.map((blocker) => (
          <li key={blocker}>{blocker}</li>
        ))}
      </ol>
    </details>
  );
}
