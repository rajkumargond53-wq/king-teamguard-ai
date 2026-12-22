/**
 * The finite abstraction of the governance workflow used for infinite-trace checks.
 *
 * It is built from LIFECYCLE in src/governance/temporal.ts, the same table the
 * audit-trace verifier uses. On top of the table it adds three things the table
 * cannot say: how many approvals are recorded (capped at two), whether the
 * approval window has closed, and the environment's own steps (time passing, or
 * nothing happening). These extras are written as guards below and are checked
 * against the real services by the bounded exploration (see `abstractTransition`
 * in explore.ts and the simulation check in run.ts), so an unsound guard is
 * found rather than trusted.
 */
import { LIFECYCLE, TERMINAL_STATUSES, type Family, type Rollback, type Transition } from '../../src/governance/temporal.ts';
import type { Fairness, Kripke, Props } from './buchi.ts';

export interface Abs { status: string; rollback: Rollback; approvals: number; late: boolean; last: string; prev: string }
export const absKey = (s: Abs) => [s.status, s.rollback, s.approvals, s.late ? 'late' : 'open', s.last, s.prev].join('|');

export interface SystemOptions {
  family: Family;
  required: 1 | 2;
  /** Rows of the transition table. A mutated copy is used to test the checker. */
  table?: Transition[];
  /** Environment may let time pass. Turning this off removes the clock for the unfair run. */
  clock?: boolean;
  /** Approval and execution are refused once the window closed. False models an implementation that forgot the check. */
  windowGuards?: boolean;
}

/** Guards the table cannot express. `late` means the approval window has closed. */
function enabled(family: Family, row: Transition, s: Abs, windowGuards = true): boolean {
  const e = row.event;
  if (e === 'APPROVAL_RECORDED' || e === 'PLAN_APPROVAL_RECORDED' || e === 'EXECUTION_INTENT') return !windowGuards || !s.late;
  if (e === 'EXPIRED' || e === 'PLAN_EXPIRED') return s.late;
  // The sandbox rejects only a live proposal. The plan workflow rejects any pending plan.
  if (e === 'REJECTED') return family === 'plan' || !s.late;
  // Stale evidence is found while approving, which a closed window refuses first.
  if (e === 'PLAN_STALE') return !s.late;
  return true;
}

export function buildSystem(options: SystemOptions): Kripke<Abs> {
  const table = (options.table ?? LIFECYCLE).filter((row) => row.family === options.family);
  const initial: Abs = { status: 'NONE', rollback: 'none', approvals: 0, late: false, last: 'INIT', prev: 'NONE' };
  const succ = (s: Abs): Abs[] => {
    const next: Abs[] = [];
    const move = (patch: Partial<Abs>) => next.push({ ...s, prev: s.status, ...patch });
    for (const row of table) {
      const fromOk = row.from === 'INITIAL' ? s.status === 'NONE' : row.from.includes(s.status);
      if (!fromOk || (row.rollbackFrom && !row.rollbackFrom.includes(s.rollback)) || !enabled(options.family, row, s, options.windowGuards)) continue;
      const isApproval = row.event === 'APPROVAL_RECORDED' || row.event === 'PLAN_APPROVAL_RECORDED';
      for (const target of row.keeps ? [s.status] : row.to) {
        if (isApproval) {
          const count = Math.min(s.approvals + 1, 2);
          // Only the outcome that matches the count is a possible result of the real code.
          if ((target === 'APPROVED') !== (count >= options.required)) continue;
          move({ status: target, approvals: count, last: row.event });
        } else {
          move({ status: target, last: row.event, rollback: row.event === 'ROLLBACK_RESULT' ? (target === 'ROLLED_BACK' ? 'verified' : 'partial') : row.rollbackTo ?? s.rollback });
        }
      }
    }
    if (options.clock !== false && !s.late) next.push({ ...s, prev: s.status, late: true, last: 'TICK' });
    next.push({ ...s, prev: s.status, last: 'IDLE' });
    return next;
  };
  return { init: [initial], succ, key: absKey, label: (s) => labels(options, s) };
}

export function labels(options: Pick<SystemOptions, 'family' | 'required'>, s: Abs): Props {
  const set = new Set<string>([`status:${s.status}`, `last:${s.last}`]);
  const terminal = TERMINAL_STATUSES[options.family];
  if (s.status === 'PENDING_APPROVAL') set.add('pending');
  if (s.status === 'EXECUTING') set.add('executing');
  if (s.rollback === 'pending') set.add('rollbackPending');
  if (s.late) set.add('late');
  if (terminal.includes(s.status)) set.add('terminal');
  if (s.approvals >= options.required) set.add('enoughApprovals');
  // The status changed although the previous status was final.
  if (terminal.includes(s.prev) && s.prev !== s.status) set.add('escapedTerminal');
  // An approval was recorded while the previous status was closed.
  if ((s.last === 'APPROVAL_RECORDED' || s.last === 'PLAN_APPROVAL_RECORDED') && ['EXPIRED', 'STALE', 'REJECTED', 'NONE', 'APPROVED', 'EXECUTING', 'EXECUTED', 'ROLLED_BACK', 'FAILED', 'PARTIAL', 'CONFLICT'].includes(s.prev)) set.add('approvedAfterClosed');
  if (s.status === 'ROLLED_BACK' && s.rollback !== 'verified') set.add('rolledBackWithoutVerifiedIntent');
  if (['EXECUTING', 'EXECUTED', 'ROLLED_BACK'].includes(s.status) && s.approvals < options.required) set.add('progressWithoutApproval');
  if (s.last === 'ROLLBACK_INTENT' && !['EXECUTED', 'PARTIAL'].includes(s.prev)) set.add('rollbackFromBadStatus');
  return set;
}

export interface Assumption { id: string; text: string }
/**
 * Weak fairness of an action: if it stays enabled it is eventually taken. Encoded
 * as: infinitely often the action is disabled or has just been taken.
 */
export function weakFairness(options: SystemOptions, id: string, actions: string[], text: string): Fairness<Abs> & Assumption {
  const system = buildSystem(options);
  const cache = new Map<string, boolean>();
  const anyEnabled = (s: Abs) => { const k = absKey(s); if (!cache.has(k)) cache.set(k, system.succ(s).some((t) => actions.includes(t.last))); return cache.get(k)!; };
  return { id, name: id, assumption: text, text, holds: (s) => actions.includes(s.last) || !anyEnabled(s) };
}
