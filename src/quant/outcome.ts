/** What really happened to the work that an earlier, verified receipt covers. */
import { elapsedWeekdays, stateAt, type HistoryIssue } from './history.js';
import type { MathReceiptV1 } from './phase3b';

export interface ObservedOutcome {
  state: 'finished' | 'not-finished' | 'unknown'; reason: string;
  scope: number; done: number; openAtSnapshot: number;
  finishedAt: string | null; actualDays: number | null; metDeadline: boolean | null;
  /** Set only when the forecast and the result describe the same work. */
  comparison: { position: string; deadlineProbability: number | null } | null; comparisonWithheld: string | null;
}

/** Put the real finish beside an old forecast. It never says why the two differ. */
export function observeOutcome(receipt: MathReceiptV1, issues: HistoryIssue[], asOf: string): ObservedOutcome {
  const input = receipt.normalizedInput; const captured = Date.parse(input.capturedAt); const now = Date.parse(asOf);
  const known = new Map(issues.map((issue) => [issue.key, issue])); const scope = input.issueKeys.length;
  const base = { scope, done: 0, openAtSnapshot: 0, finishedAt: null, actualDays: null, metDeadline: null, comparison: null, comparisonWithheld: null };
  const missing = input.issueKeys.filter((key) => !known.has(key));
  if (missing.length) return { ...base, state: 'unknown', reason: `Jira did not return ${missing.length} of the ${scope} issues, so the outcome is unknown.` };
  const today = input.issueKeys.map((key) => stateAt(known.get(key)!, now)!); const then = input.issueKeys.map((key) => stateAt(known.get(key)!, captured));
  const unclear = today.filter((item) => item.exclusion && item.exclusion !== 'no-start');
  if (unclear.length) return { ...base, state: 'unknown', reason: `The history of ${unclear.length} issues is incomplete or contradicts itself.` };
  const done = today.filter((item) => item.state === 'done').length; const openAtSnapshot = then.filter((item) => item && item.state !== 'done').length;
  if (done < scope) return { ...base, done, openAtSnapshot, state: 'not-finished', reason: `${done} of ${scope} issues are done.` };
  if (today.some((item) => item.finishedAt === null)) return { ...base, done, openAtSnapshot, state: 'unknown', reason: 'Some finished issues have no recorded completion date.' };
  const last = Math.max(...today.map((item) => item.finishedAt!));
  if (last <= captured) return { ...base, done, openAtSnapshot, state: 'unknown', reason: 'The work was already finished when the forecast was made.' };
  const actualDays = elapsedWeekdays(captured, last);
  // A receipt forecasts every issue in full. That matches the real finish only if
  // no issue had begun when the snapshot was taken.
  const begun = then.filter((item) => !item || item.state !== 'open').length; const forecast = receipt.result.monteCarlo?.completionDays;
  const position = !forecast ? '' : actualDays <= forecast.p50Days ? 'at or before the P50 finish' : actualDays <= forecast.p80Days ? 'between the P50 and P80 finish' : actualDays <= forecast.p95Days ? 'between the P80 and P95 finish' : 'after the P95 finish';
  return { ...base, state: 'finished', reason: `All ${scope} issues are done.`, done, openAtSnapshot, finishedAt: new Date(last).toISOString(), actualDays, metDeadline: input.deadline === null ? null : last <= Date.parse(input.deadline),
    comparison: forecast && !begun ? { position, deadlineProbability: receipt.result.monteCarlo!.deadlineSuccessProbability ?? null } : null,
    comparisonWithheld: !forecast ? 'The receipt holds no forecast.' : begun ? `${begun} issues had already started, or did not exist, when the forecast was made. The forecast counts all work in full, so the two cannot be compared fairly.` : null };
}
