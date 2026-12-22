/**
 * Replay: is an old decision still based on today's facts?
 *
 * The comparison only reads. The old receipt stays exactly as it was.
 * The caller must have verified it first, because a receipt is not signed.
 */
import { businessDaysRemaining } from './calendar.js';
import type { MathReceiptV1 } from './phase3b';

export const REPLAY_VERSION = 'king-replay.1.0.0';
export interface ReplayChange { kind: 'scope' | 'estimates' | 'dependencies' | 'deadline' | 'assumptions' | 'calendar' | 'engine'; title: string; items: string[]; total: number }
export interface Replay {
  algorithmVersion: string; stale: boolean; changes: ReplayChange[];
  before: { capturedAt: string; deadlineProbability: number | null; p80Days: number | null };
  after: { capturedAt: string; deadlineProbability: number | null; p80Days: number | null };
}
const LIMIT = 8;
type Duration = { optimisticDays: number; mostLikelyDays: number; pessimisticDays: number; source: string };
const days = (item: Duration) => [...new Set([item.optimisticDays, item.mostLikelyDays, item.pessimisticDays])].map((value) => Math.round(value * 100) / 100).join('/');

export function compareReceipts(old: MathReceiptV1, fresh: MathReceiptV1): Replay {
  const a = old.normalizedInput; const b = fresh.normalizedInput; const changes: ReplayChange[] = [];
  const add = (kind: ReplayChange['kind'], title: string, items: string[]) => { if (items.length) changes.push({ kind, title, items: items.slice(0, LIMIT), total: items.length }); };
  const before = new Set(a.issueKeys); const after = new Set(b.issueKeys);
  add('scope', 'Issues changed', [...b.issueKeys.filter((key) => !before.has(key)).map((key) => `${key} was added.`),
    // Jira gives one answer for "deleted", "moved" and "hidden from you".
    ...a.issueKeys.filter((key) => !after.has(key)).map((key) => `${key} is no longer returned to your account.`)]);
  const shared = a.issueKeys.filter((key) => after.has(key)); const estimates: string[] = []; const assumptions: string[] = [];
  for (const key of shared) {
    const was = a.durationsByIssue[key] as unknown as Duration; const is = b.durationsByIssue[key] as unknown as Duration;
    if (!was || !is || (days(was) === days(is) && was.source === is.source)) continue;
    const text = `${key}: ${days(was)} to ${days(is)} days${was.source === is.source ? '' : ` (${was.source === 'human-estimate' ? 'entered by a person' : 'Jira'} before, ${is.source === 'human-estimate' ? 'entered by a person' : 'Jira'} now)`}.`;
    // A value typed into TeamGuard is an assumption. Jira did not change.
    (was.source === 'human-estimate' || is.source === 'human-estimate' ? assumptions : estimates).push(text);
  }
  add('estimates', 'Jira estimates changed', estimates); add('assumptions', 'Entered assumptions changed', assumptions);
  const links = (input: typeof a) => new Set(input.dependencies.filter((edge) => edge.relation === 'blocks').map((edge) => `${edge.predecessor} blocks ${edge.successor}`));
  const wasLinked = links(a); const isLinked = links(b);
  add('dependencies', 'Blocking links changed', [...[...isLinked].filter((item) => !wasLinked.has(item)).map((item) => `${item} was added.`), ...[...wasLinked].filter((item) => !isLinked.has(item)).map((item) => `${item} was removed.`)]);
  if (a.deadline !== b.deadline) add('deadline', 'Deadline changed', [`${a.deadline?.slice(0, 10) ?? 'None'} to ${b.deadline?.slice(0, 10) ?? 'none'}.`]);
  const left = [a, b].map((input) => businessDaysRemaining(input.capturedAt, input.deadline));
  if (a.deadline === b.deadline && left[0] !== left[1]) add('calendar', 'Time passed', [`${left[0]} working days were left then, and ${left[1]} are left now.`]);
  if (old.engineVersion !== fresh.engineVersion || a.seed !== b.seed) add('engine', 'Calculation changed', [old.engineVersion !== fresh.engineVersion ? `Engine ${old.engineVersion} to ${fresh.engineVersion}.` : '', a.seed !== b.seed ? `Seed ${a.seed} to ${b.seed}.` : ''].filter(Boolean));
  const outcome = (receipt: MathReceiptV1) => ({ capturedAt: receipt.normalizedInput.capturedAt, deadlineProbability: receipt.result.monteCarlo?.deadlineSuccessProbability ?? null, p80Days: receipt.result.monteCarlo?.completionDays?.p80Days ?? null });
  return { algorithmVersion: REPLAY_VERSION, stale: changes.length > 0, changes, before: outcome(old), after: outcome(fresh) };
}
