import type { MathReceiptV1, MathReceiptVerification } from '../../../../src/quant/phase3b';
import type { ApiResult, DecisionAnalysisResponseV1 } from '../types';
import { receiptOf } from '../immune/coordinator';
import type { AssuranceAdapters, JobReadStatus } from './continuous-assurance';

/**
 * The existing read-only services Decision Immune already uses. Nothing here calls Jira directly:
 * each member is the same function the assessment calls, so Jira permissions, issue security and
 * the server-side analysis path apply unchanged.
 */
export interface LiveAssuranceServices {
  /** Same call as the Decision Immune receipt check (`lab.runReceiptVerification('current', …)`). */
  verify: (receipt: MathReceiptV1) => Promise<MathReceiptVerification | null>;
  /** Same call as the Decision Immune fresh snapshot (`lab.analyze(…, { mode: 'receipt' })`). */
  fresh: (receipt: MathReceiptV1) => Promise<DecisionAnalysisResponseV1 | null>;
  /** Optional read-only job status (`getAnalysisJobStatus`). Never starts, advances or deletes a job. */
  jobStatus?: (jobId: string) => Promise<ApiResult<{ state: string; snapshotDigest: string | null }>>;
}

/** Maps existing services onto the coordinator. A missing service leaves its adapter absent, which fails closed. */
export function createLiveAdapters(services: LiveAssuranceServices): AssuranceAdapters {
  const { jobStatus } = services;
  return {
    verifyReceipt: (_tenant, saved) => services.verify(saved),
    fetchFreshReceipt: async (_tenant, saved) => {
      const data = await services.fresh(saved);
      const receipt = receiptOf(data);
      if (receipt) return { receipt };
      return { receipt: null, problem: data ? `A fresh receipt was not produced (${String(data.phase3b?.completion ?? data.retrieval?.state ?? 'incomplete')}).` : 'The fresh snapshot could not be read.' };
    },
    ...(jobStatus ? {
      readJobStatus: async (_tenant: string, jobId: string): Promise<JobReadStatus | null> => {
        const result = await jobStatus(jobId);
        if (!result.ok) {
          // An expired or unknown job is a definite answer; anything else is an unavailable read and must back off.
          if (/NOT_FOUND|EXPIRED/i.test(result.error.code)) return null;
          throw new Error(result.error.message || 'Job status could not be read.');
        }
        return { state: result.data.state, snapshotDigest: result.data.snapshotDigest, resultDigest: null };
      },
    } : {}),
  };
}
