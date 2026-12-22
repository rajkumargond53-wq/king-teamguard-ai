/**
 * Pieces that the passport builder and the verifier share.
 *
 * `independentTools` computes the decision digest and the approval count with
 * the passport's own canonical JSON and SHA-256, not with the code that the
 * governance service uses. When the two agree on real records, two separate
 * implementations agree. A test checks this on records the real service wrote.
 */
import type { AuditEvent } from '../governance/contracts';
import type { BoundRecord, DecisionEvidence, EvidenceTools } from '../governance/evidence';
import { isAdministrativeEvent } from '../governance/temporal';
import { canonical, CANONICAL_ID } from './canonical';
import { sha256Hex } from './sha256';
import type { AuthorizationClaim, Passport } from './spec';

export const independentTools: EvidenceTools = {
  digestOf: (envelope) => sha256Hex(canonical(envelope)),
  requiredApprovals: (envelope) => envelope.approvalMode === 'dual' || envelope.policyOutcome === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1,
};

export const digestOfValue = (value: unknown): string => sha256Hex(canonical(value));

/** What the recorded approvals look like for each decision. A summary of evidence, never a grant. */
export function deriveAuthorization(events: AuditEvent[], records: BoundRecord[], evidence: DecisionEvidence[]): AuthorizationClaim[] {
  return evidence.map((item): AuthorizationClaim => {
    const record = records.find((candidate) => candidate.envelope.decisionId === item.decisionId);
    const own = events.filter((event) => !isAdministrativeEvent(event) && event.decisionId === item.decisionId);
    const approvers = own.filter((event) => event.eventType === 'APPROVAL_RECORDED').map((event) => event.actorAccountId ?? '');
    return {
      decisionId: item.decisionId, status: item.status,
      requiredApprovals: item.context?.requiredApprovals ?? null, approvalsRecorded: approvers.length, approvers,
      proposer: own.find((event) => event.eventType === 'PROPOSED')?.actorAccountId ?? record?.envelope.proposedByAccountId ?? null,
      expiresAt: item.context?.expiresAt ?? null,
    };
  });
}

type Unsealed = Omit<Passport, 'digests'>;
/** Adds the section digests and the root digest. The root covers everything, including the section digests. */
export function seal(draft: Unsealed): Passport {
  const sections: Record<string, string> = {};
  for (const [name, value] of Object.entries(draft.sections)) sections[name] = digestOfValue(value);
  const header = { algorithm: 'sha256' as const, canonicalization: CANONICAL_ID, sections };
  return { ...draft, digests: { ...header, root: digestOfValue({ ...draft, digests: header }) } };
}
