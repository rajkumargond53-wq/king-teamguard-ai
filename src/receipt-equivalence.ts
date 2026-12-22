/**
 * Semantic equivalence of two Math Receipts (king-phase3b receipts, src/quant/phase3b.ts).
 *
 * A receipt's `mathematicalResultHash` covers `normalizedInput.capturedAt`, the moment Jira was read. Two reads
 * of unchanged Jira with the same seed, deadline and engine therefore carry different hashes, by design: the hash
 * identifies one specific capture. Comparing those hashes cannot tell "Jira or the inputs changed" from "read at
 * a different second".
 *
 * `receiptSemanticDigest` answers the narrower question "same analysis?". It is the SHA-256 of the canonical JSON
 * of every receipt field that defines the analysis: schema, algorithm and engine versions, the normalized input
 * WITHOUT capturedAt (project and issue keys, dependencies, durations, deadline, seed, run count, calendar,
 * percentile method), the graph snapshot hash and the full result (state, CPM, Monte Carlo) except three
 * capture-bound identity hashes: `cpm.inputHash`, `monteCarlo.inputHash` and `monteCarlo.resultHash`. The locked
 * engine (src/quant/engine.ts analyzeGraph) hashes `capturedAt` into `inputHash`, and `resultHash` covers it, so they
 * name the capture, not the analysis. Every computed value they stand for (durations, critical path, node timings,
 * percentiles, deadline probability, seed, run count, versions) stays in the comparison.
 *
 * It never replaces or rewrites the receipt: `mathematicalResultHash`, `capturedAt` and receipt verification are
 * untouched and stay the integrity and provenance record. It is a comparison key only. It does not verify a
 * receipt; callers compare it only between receipts that were each produced or verified by the server.
 */
import { canonical } from './passport/canonical';
import { sha256Hex } from './passport/sha256';

export const RECEIPT_SEMANTIC_ID = 'king-receipt-semantic-1';
const HEX64 = /^[a-f0-9]{64}$/;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function receiptSemanticDigest(receipt: unknown): string | null {
  if (!isObject(receipt)) return null;
  const { schemaVersion, algorithmVersion, engineVersion, normalizedInput, graphSnapshotSha256, result } = receipt;
  if (typeof schemaVersion !== 'string' || typeof algorithmVersion !== 'string' || typeof engineVersion !== 'string') return null;
  if (!isObject(normalizedInput) || !isObject(result) || typeof graphSnapshotSha256 !== 'string' || !HEX64.test(graphSnapshotSha256)) return null;
  const { capturedAt: _capturedAt, ...inputWithoutCapture } = normalizedInput;
  const withoutCaptureHashes = (part: unknown, keys: string[]) => {
    if (!isObject(part)) return part ?? null;
    const copy: Record<string, unknown> = { ...part };
    for (const key of keys) delete copy[key];
    return copy;
  };
  const semanticResult = { ...result, cpm: withoutCaptureHashes(result.cpm, ['inputHash']), monteCarlo: withoutCaptureHashes(result.monteCarlo, ['inputHash', 'resultHash']) };
  try {
    return sha256Hex(canonical({ id: RECEIPT_SEMANTIC_ID, schemaVersion, algorithmVersion, engineVersion, normalizedInput: inputWithoutCapture, graphSnapshotSha256, result: semanticResult }));
  } catch {
    return null;
  }
}
