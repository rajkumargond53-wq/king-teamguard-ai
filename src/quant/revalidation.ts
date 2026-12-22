/**
 * Evidence revalidation on open, version 1.0.0.
 *
 * When someone opens a saved math receipt, TeamGuard checks it again against Jira as that person, using only
 * checks that already exist:
 *   1. the receipt verifier (verifyMathReceipt, on the server, against the user's current authorized snapshot);
 *   2. a fresh receipt computed now, with the saved receipt's own projects, seed and deadline;
 *   3. the replay comparison (compareReceipts), which lists what changed: issues, estimates, links, deadline,
 *      time passed, entered assumptions or the engine.
 *
 * The rule is deliberately strict. A saved forecast, and any recommendation or plan built on it, is usable only when
 * the verdict is `current`. Anything the checks cannot confirm makes it `unsupported`; any change makes it `stale`.
 * Nothing here reads Jira, stores data or changes a decision: it only classifies what the checks returned.
 */
import type { MathReceiptV1, MathReceiptVerification } from './phase3b';
import { compareReceipts, type Replay } from './replay';

export const REVALIDATION_VERSION = 'king-revalidation.1.0.0';

export type RevalidationVerdict = 'current' | 'stale' | 'unsupported';

export interface Revalidation {
  algorithmVersion: typeof REVALIDATION_VERSION;
  verdict: RevalidationVerdict;
  /** True only for `current`. Recommendations and plans linked to the receipt must not be used otherwise. */
  recommendationUsable: boolean;
  reasons: string[];
  replay: Replay | null;
  /** The saved receipt's identity and age, for display. */
  savedHash: string | null;
  savedCapturedAt: string | null;
  checkedAt: string;
}

/** What the two existing server checks returned. `fresh` is null when no complete receipt could be built now. */
export interface RevalidationInputs {
  saved: MathReceiptV1;
  verification: MathReceiptVerification | null;
  fresh: MathReceiptV1 | null;
  /** Why no fresh receipt exists, when it does not (for example, Jira was read only in part). */
  freshProblem?: string | null;
  checkedAt: string;
}

/** The settings a fresh receipt must be computed with, so that only evidence can differ. */
export function savedSettings(saved: MathReceiptV1) {
  const input = saved?.normalizedInput;
  if (!input || !Array.isArray(input.projectKeys) || !Number.isSafeInteger(input.seed) || (input.deadline !== null && typeof input.deadline !== 'string')) return null;
  return { projectKeys: [...input.projectKeys], seed: input.seed >>> 0, deadline: input.deadline };
}

export function revalidate({ saved, verification, fresh, freshProblem = null, checkedAt }: RevalidationInputs): Revalidation {
  const base = { algorithmVersion: REVALIDATION_VERSION, savedHash: typeof saved?.mathematicalResultHash === 'string' ? saved.mathematicalResultHash : null,
    savedCapturedAt: typeof saved?.normalizedInput?.capturedAt === 'string' ? saved.normalizedInput.capturedAt : null, checkedAt } as const;
  const unsupported = (reasons: string[]): Revalidation => ({ ...base, verdict: 'unsupported', recommendationUsable: false, reasons, replay: null });
  if (!verification) return unsupported(['The saved receipt could not be checked against Jira. Nothing is concluded.']);
  if (verification.status !== 'verified') return unsupported([`The saved receipt was not accepted: ${verification.reason}`]);
  if (!fresh) return unsupported([`The current evidence could not be turned into a complete forecast${freshProblem ? `: ${freshProblem}` : '.'}`]);
  // A fresh receipt for other projects, seed or deadline would compare settings, not evidence. Refuse it.
  const settings = savedSettings(saved); const now = savedSettings(fresh);
  if (!settings || !now || settings.seed !== now.seed || settings.deadline !== now.deadline || settings.projectKeys.join() !== [...now.projectKeys].sort().join()) {
    return unsupported(['The current forecast was not computed with the saved receipt’s projects, seed and deadline, so the two cannot be compared.']);
  }
  const replay = compareReceipts(saved, fresh);
  if (replay.stale) return { ...base, verdict: 'stale', recommendationUsable: false, reasons: replay.changes.map((change) => change.title), replay };
  return { ...base, verdict: 'current', recommendationUsable: true, reasons: ['The same issues, estimates, links, deadline and engine give the same forecast.'], replay };
}
