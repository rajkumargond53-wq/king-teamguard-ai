import type { MathReceiptV1 } from '../../../../src/quant/phase3b';

export type AlterationId = 'estimate' | 'result' | 'link' | 'digest';
export type Alteration = { id: AlterationId; label: string; detail: string; receipt: MathReceiptV1 };

const days = (value: number) => `${Math.round(value * 100) / 100} days`;

/**
 * Make one small, realistic change to a COPY of a receipt. The original object is
 * never touched. Null means this receipt has nothing of that kind to change. The
 * outcome is not decided here: the verifier judges each copy.
 */
export function alterReceipt(original: MathReceiptV1, id: AlterationId): Alteration | null {
  const receipt = structuredClone(original); const { normalizedInput, result } = receipt;
  if (id === 'estimate') {
    const entry = Object.entries(normalizedInput.durationsByIssue).map(([key, duration]) => ({ key, duration: duration as { pessimisticDays?: number } })).find((item) => typeof item.duration?.pessimisticDays === 'number');
    if (!entry) return null;
    const before = entry.duration.pessimisticDays!; entry.duration.pessimisticDays = before + 1;
    return { id, label: 'Change one estimate', detail: `The pessimistic estimate of ${entry.key} was changed from ${days(before)} to ${days(before + 1)}.`, receipt };
  }
  if (id === 'result') {
    const outcome = result.monteCarlo?.completionDays; if (!outcome) return null;
    const before = outcome.p80Days; outcome.p80Days = Math.max(0, before - 1);
    return before > 0 ? { id, label: 'Make the forecast look better', detail: `The reported P80 finish was changed from ${days(before)} to ${days(outcome.p80Days)}.`, receipt } : null;
  }
  if (id === 'link') {
    const removed = normalizedInput.dependencies.pop(); if (!removed) return null;
    return { id, label: 'Remove a dependency', detail: `The link from ${removed.predecessor} to ${removed.successor} was removed.`, receipt };
  }
  const first = receipt.mathematicalResultHash[0] === '0' ? '1' : '0'; receipt.mathematicalResultHash = first + receipt.mathematicalResultHash.slice(1);
  return { id, label: 'Change the recorded hash', detail: 'The first character of the receipt hash was changed.', receipt };
}
