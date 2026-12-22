/**
 * Mutation tests for the temporal checks.
 *
 * Each mutation removes or weakens one real guard in a private copy of the
 * governance source, then runs the bounded exploration against the copy. The
 * checks must report a counterexample. A mutation that survives means the checks
 * could not see that guard being removed. The repository files are never edited.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decisionMachine, explore, planMachine, type ExplorationCounterexample } from './explore.ts';

export interface Mutation { id: string; description: string; file: string; edits: Array<{ contains?: string; from: string; to: string }>; workflows: Array<'decision-single' | 'decision-dual' | 'decision-multi' | 'plan-single' | 'plan-dual'>;
  /** Set only when the mutation changes no behavior reachable through the action set. The reason is an argument, not a proof. */
  equivalent?: string }

export const MUTATIONS: Mutation[] = [
  { id: 'decision-self-approval', description: 'Drop the proposer check when approving a sandbox decision.', file: 'governance/core.ts', workflows: ['decision-dual'],
    edits: [{ from: "if (actor.accountId === r.envelope.proposedByAccountId && (r.envelope.approvalMode === 'dual' || this.policy.allowsSelfApproval?.(r.envelope) !== true)) throw", to: "if (false) throw" }] },
  { id: 'decision-duplicate-reviewer', description: 'Allow the same account to approve twice with a fresh replay key.', file: 'governance/core.ts', workflows: ['decision-dual'],
    edits: [{ from: "if (r.approvals.some((a) => a.accountId === actor.accountId) || !await tx.claimReplayKey(replayHash))", to: "if (!await tx.claimReplayKey(replayHash))" }] },
  { id: 'decision-dual-as-single', description: 'Mark a dual-approval decision approved after one approval.', file: 'governance/core.ts', workflows: ['decision-dual'],
    edits: [{ from: "if (r.approvals.length >= required) r.status = 'APPROVED';", to: "if (r.approvals.length >= 1) r.status = 'APPROVED';" }] },
  { id: 'decision-approval-after-expiry', description: 'Accept an approval after the proposal expired.', file: 'governance/core.ts', workflows: ['decision-single'],
    edits: [{ contains: "'approval expired')); return { expired: true as const }", from: "if (Date.parse(r.envelope.expiresAt) <= this.now().getTime())", to: "if (false)" }] },
  { id: 'decision-execute-after-expiry', description: 'Start execution after approval expired.', file: 'governance/core.ts', workflows: ['decision-single'],
    edits: [
      { contains: 'Date.parse(prepared.record.envelope.expiresAt)', from: 'if (Date.parse(prepared.record.envelope.expiresAt) <= this.now().getTime())', to: 'if (false)' },
      { contains: "'approval expired during preflight'", from: 'if (Date.parse(r.envelope.expiresAt) <= this.now().getTime())', to: 'if (false)' },
    ] },
  { id: 'decision-silent-approval', description: 'Approve without writing the audit event.', file: 'governance/core.ts', workflows: ['decision-single'],
    edits: [{ from: "await appendAuditEvent(tx, this.event(r, actor.accountId, 'APPROVAL_RECORDED', r.status));", to: "" }] },
  { id: 'decision-rollback-any-status', description: 'Allow rollback from any status that has an execution record.', file: 'governance/core.ts', workflows: ['decision-multi'],
    edits: [{ from: "if (!['EXECUTED', 'PARTIAL'].includes(record.status) || !record.execution", to: "if (!record.execution" }] },
  { id: 'decision-rollback-twice', description: 'Allow a second rollback after a verified one.', file: 'governance/core.ts', workflows: ['decision-single'],
    edits: [{ from: "!['EXECUTED', 'PARTIAL'].includes(record.status) || ", to: '' }, { from: ' || record.rollbackStatus) return [];', to: ') return [];' }] },
  { id: 'plan-duplicate-approver', description: 'Drop the duplicate-approver rule for plans.', file: 'governance/plan-rules.ts', workflows: ['plan-dual'],
    edits: [{ from: "if (plan.approvedBy.includes(actor)) return", to: "if (false) return" }] },
  { id: 'plan-self-approval', description: 'Drop the proposer rule for plans.', file: 'governance/plan-rules.ts', workflows: ['plan-single'],
    edits: [{ from: "if (actor === plan.proposedBy) return", to: "if (false) return" }] },
  { id: 'plan-approval-after-expiry', description: 'Drop the expiry rule for plans.', file: 'governance/plan-rules.ts', workflows: ['plan-single'],
    edits: [{ from: "if (!(Date.parse(plan.expiresAt) > now)) return", to: "if (false) return" }] },
  { id: 'plan-approval-after-close', description: 'Allow approving a plan that is no longer pending.', file: 'governance/plan-rules.ts', workflows: ['plan-single'],
    edits: [{ from: "if (plan.status !== 'PENDING_APPROVAL') return", to: "if (false) return" }] },
  { id: 'plan-approve-on-stale-evidence', description: 'Record an approval even when current evidence differs.', file: 'governance/plan-approvals.ts', workflows: ['plan-single'],
    edits: [{ from: "if (!verdict.current) { record.status = 'STALE'; return ['PLAN_STALE', verdict.reason]; }", to: "" }] },
  { id: 'plan-dual-as-single', description: 'Mark a dual-approval plan approved after one approval.', file: 'governance/plan-approvals.ts', workflows: ['plan-dual'],
    edits: [{ from: "if (record.approvals.length >= needed) record.status = 'APPROVED';", to: "if (record.approvals.length >= 1) record.status = 'APPROVED';" }] },
];

/** Replace `from` once, optionally only on the line that contains `contains`. */
function apply(source: string, edit: Mutation['edits'][number], where: string): string {
  if (edit.contains) {
    const lines = source.split('\n');
    const hits = lines.map((line, index) => line.includes(edit.contains!) && line.includes(edit.from) ? index : -1).filter((index) => index >= 0);
    if (hits.length !== 1) throw new Error(`${where}: expected one line containing the marker, found ${hits.length}`);
    lines[hits[0]] = lines[hits[0]].replace(edit.from, edit.to);
    return lines.join('\n');
  }
  const parts = source.split(edit.from);
  if (parts.length !== 2) throw new Error(`${where}: expected one occurrence, found ${parts.length - 1}`);
  return parts.join(edit.to);
}

export interface MutationOutcome { id: string; description: string; equivalent: string | null; killed: boolean; workflow: string | null; invariant: string | null; actions: string[] | null; explanation: string | null; counterexample: ExplorationCounterexample | null }

export async function runMutations(sourceDir: string, depth: number, only?: string[]): Promise<MutationOutcome[]> {
  const outcomes: MutationOutcome[] = [];
  for (const mutation of MUTATIONS.filter((m) => !only || only.includes(m.id))) {
    const temp = mkdtempSync(join(tmpdir(), 'teamguard-mutant-'));
    try {
      cpSync(sourceDir, join(temp, 'src'), { recursive: true });
      const path = join(temp, 'src', mutation.file);
      let text = readFileSync(path, 'utf8');
      for (const edit of mutation.edits) text = apply(text, edit, mutation.id);
      writeFileSync(path, text);
      let found: ExplorationCounterexample | null = null;
      for (const workflow of mutation.workflows) {
        const dual = workflow.endsWith('dual');
        const machine = workflow.startsWith('plan') ? await planMachine(join(temp, 'src'), dual) : await decisionMachine(join(temp, 'src'), dual, workflow === 'decision-multi');
        const result = await explore(machine, { depth, maxStates: 4000 });
        if (result.counterexample) { found = result.counterexample; break; }
      }
      outcomes.push({ id: mutation.id, description: mutation.description, equivalent: mutation.equivalent ?? null, killed: !!found, workflow: found?.workflow ?? null, invariant: found?.invariant ?? null, actions: found?.actions ?? null, explanation: found?.explanation ?? null, counterexample: found });
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  return outcomes;
}
