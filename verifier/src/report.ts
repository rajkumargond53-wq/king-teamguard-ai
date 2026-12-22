/** Turns a verification into plain text. Shared by the command line and the browser page. */
import type { Component, Verification } from '../../src/passport/verify';

const WORDS: Record<string, string> = {
  VERIFIED: 'VERIFIED (recomputed)', KERNEL_REPLAYED: 'KERNEL REPLAYED HERE', INTEGRITY_ONLY: 'INTEGRITY ONLY', REFERENCED: 'REFERENCED (not re-proved)', NOT_VERIFIED: 'NOT VERIFIED',
  MISSING: 'MISSING', VIOLATION: 'VIOLATION FOUND', FAILED: 'FAILED', NOT_ESTABLISHED: 'NOT ESTABLISHED',
};
export const statusWord = (status: string) => WORDS[status] ?? status;

export function renderComponent(c: Component): string[] {
  const lines = [`[${statusWord(c.status)}] ${c.title}`, `    how: ${c.basis}`];
  for (const item of c.checked) lines.push(`    ok: ${item}`);
  for (const problem of c.problems) lines.push(`    ${c.status === 'FAILED' ? 'FAILED' : 'note'} ${problem.code}: ${problem.explanation}`);
  for (const note of c.notes) lines.push(`    note: ${note}`);
  return lines;
}

export function renderText(result: Verification): string {
  const { summary } = result; const lines: string[] = [];
  lines.push('KING Decision Passport verification', '');
  lines.push(`Verdict: ${summary.verdict.replace(/_/g, ' ')}`, `  ${summary.verdictMeaning}`, '');
  lines.push(`Root digest: ${result.passportRoot ?? 'not readable'}`);
  lines.push(`Describes history as of: ${summary.asOf.createdAt ?? 'unknown'}${summary.asOf.auditSequence !== null ? `, audit sequence ${summary.asOf.auditSequence}` : ''}. It does not show the present state.`, '');
  for (const component of result.components) lines.push(...renderComponent(component), '');
  lines.push('Kept apart:');
  lines.push(`  Calculations recomputed here: ${summary.calculationsRecomputed.length ? summary.calculationsRecomputed.join(', ') : 'none'}`);
  lines.push(`  Evidence integrity: ${summary.evidenceIntegrity}`);
  lines.push(`  Formal proofs: ${summary.referencedProofs.policyAuthorizationTheorems} policy/authorization theorems and ${summary.referencedProofs.temporalModelTheorems} temporal model theorems, ${summary.referencedProofs.kernelReplayedHere ? 'kernel replayed on this machine' : 'referenced only; the Lean kernel was not run here'}`);
  lines.push(`  Missing or undecided: ${summary.missingEvidence.length ? summary.missingEvidence.join(', ') : 'nothing'}`);
  lines.push(`  Pinned root digest: ${summary.pinnedRoot.replace(/_/g, ' ')}`);
  const signed = result.components.some((item) => item.id === 'signature'); const signer = summary.signer;
  lines.push(`  Authenticity: ${summary.authenticity === 'TRUSTED_SIGNER_VERIFIED' && signer ? `TRUSTED SIGNER VERIFIED (${signer.algorithm}, key ${signer.fingerprint.slice(0, 16)}…${signer.label ? ` "${signer.label}"` : ''}; signing time ${signer.signedAt} is claimed by the signer)`
    : summary.authenticity === 'SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED' && signer ? `NOT ESTABLISHED (the ${signer.algorithm} signature is valid for the key in the file, key ${signer.fingerprint.slice(0, 16)}…, but no trust store vouches for that key)`
    : signed ? 'NOT ESTABLISHED (the signature check did not pass)' : 'NOT ESTABLISHED (the passport is unsigned)'}`);
  // Present when the check ran under a trust requirement (src/passport/trust-policy.ts). Signature, signer and acceptance are shown apart.
  const policy = (summary as { trustPolicy?: { requirement: string; signature: string; signer: string; satisfied: boolean; acceptedUnderPolicy: boolean; explanation: string } }).trustPolicy;
  if (policy) {
    const required = policy.requirement === 'TRUSTED_SIGNER' ? 'a trusted signer' : policy.requirement === 'SIGNATURE_PRESENT' ? 'a signature (not a trusted signer)' : 'nothing';
    lines.push(`  Trust policy: required ${required}. Signature ${policy.signature.replace(/_/g, ' ')}; signer ${policy.signer.replace(/_/g, ' ')}; requirement ${policy.satisfied ? 'met' : 'NOT MET'}; accepted under this policy: ${policy.acceptedUnderPolicy ? 'yes' : 'NO'}.`);
    lines.push(`    ${policy.explanation}`);
  }
  lines.push('  Execution authorization: NOT ESTABLISHED (a passport records history; the server decides live)', '');
  lines.push('Limitations:'); for (const item of result.limitations) lines.push(`  - ${item}`);
  return lines.join('\n');
}
