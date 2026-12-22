/** The verdict in one line. "Valid" alone is not enough: the chain must also be read to its end. */
export function describeAudit(audit: { valid?: boolean; complete?: boolean; stopped?: boolean; sequence?: number; verifiedThrough?: number; issue?: string | null }) {
  const reason = audit.issue ? ` ${audit.issue}` : '';
  if (audit.valid === true && audit.complete === true) return { tone: 'positive' as const, title: 'Audit check: verified', detail: audit.sequence ? `All ${audit.sequence} recorded events are present and linked in order.` : 'The ledger holds no events yet.' };
  // A limit proves nothing either way. A broken link is a finding.
  if (audit.stopped || !audit.issue) return { tone: 'warning' as const, title: 'Audit check: not finished', detail: `${audit.verifiedThrough ?? 0} of ${audit.sequence ?? 'an unknown number of'} events were checked, so no conclusion is made about the rest.${reason}` };
  return { tone: 'critical' as const, title: 'Audit check: failed', detail: `${reason.trim()} Do not rely on the ledger until this is explained.` };
}
