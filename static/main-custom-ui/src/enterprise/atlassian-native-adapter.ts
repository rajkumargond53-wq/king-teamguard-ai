/**
 * Atlassian-Native Enterprise Connectivity Adapter (local, zero new scopes, zero egress).
 *
 * Prioritizes genuine Atlassian-native evidence paths that preserve Runs on Atlassian eligibility:
 *   - Jira REST (`asUser()`, existing `read:jira-work` scope) — ELIGIBLE & ACTIVE
 *   - Teamwork Graph Early Access (`asUser()`, existing `read:graph:*` scopes) — ELIGIBLE (rate-limited)
 *   - Confluence REST (`asUser()`, requires approved Confluence read scope) — DISABLED (fail-closed)
 *   - External GitHub REST (`api.github.com` egress) — NOT ELIGIBLE for Runs on Atlassian (kept OFF)
 *
 * Zero-copy / bounded-memory design: retains only canonical digests, counts, timestamps, and
 * provenance metadata. Never clones full Jira issue arrays or dependency graphs.
 * Never labels synthetic scenarios or disabled/fixture reads as live evidence.
 */
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import type { DecisionAnalysisResponseV1 } from '../types';

export const ATLASSIAN_NATIVE_ADAPTER_VERSION = 'king-atlassian-native-adapter.1.0.0' as const;
export const DEFAULT_MAX_EVIDENCE_AGE_HOURS = 168;
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;

export type AtlassianEvidenceSource =
  | 'ATLASSIAN_JIRA_NATIVE_READ_ONLY'
  | 'SYNTHETIC_SCENARIO'
  | 'INCOMPLETE_OR_STALE'
  | 'CONFLUENCE_DISABLED';

export interface AtlassianNativeEvidence {
  adapterVersion: typeof ATLASSIAN_NATIVE_ADAPTER_VERSION;
  source: AtlassianEvidenceSource;
  /** True ONLY for complete, fresh, tenant-bound live Jira `asUser()` evidence. */
  isLiveAtlassian: boolean;
  fresh: boolean;
  tenantId: string | null;
  projectKeys: readonly string[];
  issueCount: number;
  edgeCount: number;
  capturedAt: string | null;
  inputHash: string | null;
  receiptHash: string | null;
  graphSnapshotSha256: string | null;
  reasons: string[];
}

export interface BuildJiraEvidenceInput {
  analysis: DecisionAnalysisResponseV1 | null;
  receipt: MathReceiptV1 | null;
  tenantId: string;
  projectKeys: readonly string[];
  isScenario: boolean;
  nowIso: string;
  maxAgeHours?: number;
}

const HEX64 = /^[a-f0-9]{64}$/;
const TENANT_RE = /^[A-Za-z0-9_.:@/-]{1,120}$/;

/**
 * Extracts a bounded, zero-copy evidence summary from an existing `asUser()` Jira analysis response.
 * Fails closed on synthetic mode, missing tenant, incomplete retrieval, stale age, or clock skew.
 */
export function buildAtlassianJiraEvidenceSnapshot(input: BuildJiraEvidenceInput): AtlassianNativeEvidence {
  const tenant = typeof input.tenantId === 'string' && TENANT_RE.test(input.tenantId.trim()) ? input.tenantId.trim() : null;
  const maxAgeHours = input.maxAgeHours ?? DEFAULT_MAX_EVIDENCE_AGE_HOURS;
  const nowMs = Date.parse(input.nowIso);
  const reasons: string[] = [];

  if (!input.analysis) {
    return emptyEvidence('INCOMPLETE_OR_STALE', tenant, input.projectKeys, ['No analysis response is currently available.']);
  }

  const capturedAt = typeof input.analysis.capturedAt === 'string' ? input.analysis.capturedAt : null;
  const capturedMs = capturedAt ? Date.parse(capturedAt) : NaN;
  const inputHash = typeof input.analysis.inputHash === 'string' && HEX64.test(input.analysis.inputHash) ? input.analysis.inputHash : null;
  const receiptHash = input.receipt && HEX64.test(input.receipt.mathematicalResultHash) ? input.receipt.mathematicalResultHash : null;
  const graphSnapshotSha256 = input.receipt && HEX64.test(input.receipt.graphSnapshotSha256) ? input.receipt.graphSnapshotSha256 : null;

  // Bounded scalar extraction only — zero cloning of issue arrays or dependency graphs.
  const issueCount = Array.isArray(input.analysis.evidence?.issues) ? input.analysis.evidence.issues.length : 0;
  const edgeCount = Array.isArray(input.analysis.evidence?.dependencies) ? input.analysis.evidence.dependencies.length : 0;

  // Freshness & clock skew check
  let fresh = false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(capturedMs) || !(maxAgeHours > 0)) {
    reasons.push('Evidence timestamp or verifier clock is invalid.');
  } else if (capturedMs > nowMs + MAX_FUTURE_SKEW_MS) {
    reasons.push('Evidence capturedAt timestamp is in the future beyond the 5-minute skew limit.');
  } else if (nowMs - capturedMs > maxAgeHours * 3_600_000) {
    reasons.push(`Evidence is ${Math.floor((nowMs - capturedMs) / 3_600_000)} hours old (limit ${maxAgeHours}).`);
  } else {
    fresh = true;
  }

  if (input.isScenario) {
    return {
      adapterVersion: ATLASSIAN_NATIVE_ADAPTER_VERSION,
      source: 'SYNTHETIC_SCENARIO',
      isLiveAtlassian: false,
      fresh,
      tenantId: tenant,
      projectKeys: Object.freeze([...input.projectKeys]),
      issueCount,
      edgeCount,
      capturedAt,
      inputHash,
      receiptHash,
      graphSnapshotSha256,
      reasons: ['Synthetic scenario data is active. Never present simulated results as live Jira evidence.', ...reasons],
    };
  }

  if (!tenant) reasons.push('A validated non-empty tenantId is required for live Atlassian evidence.');
  if (input.analysis.state !== 'complete' || input.analysis.retrieval?.state !== 'complete') {
    reasons.push(`Jira retrieval/analysis is not complete (${String(input.analysis.state)} / ${String(input.analysis.retrieval?.state ?? 'unknown')}).`);
  }
  if (!inputHash) reasons.push('Missing valid SHA-256 inputHash on Jira analysis response.');

  const isLiveAtlassian = Boolean(tenant && fresh && inputHash && input.analysis.state === 'complete' && input.analysis.retrieval?.state === 'complete');

  return {
    adapterVersion: ATLASSIAN_NATIVE_ADAPTER_VERSION,
    source: isLiveAtlassian ? 'ATLASSIAN_JIRA_NATIVE_READ_ONLY' : 'INCOMPLETE_OR_STALE',
    isLiveAtlassian,
    fresh,
    tenantId: tenant,
    projectKeys: Object.freeze([...input.projectKeys]),
    issueCount,
    edgeCount,
    capturedAt,
    inputHash,
    receiptHash,
    graphSnapshotSha256,
    reasons,
  };
}

function emptyEvidence(source: AtlassianEvidenceSource, tenantId: string | null, projectKeys: readonly string[], reasons: string[]): AtlassianNativeEvidence {
  return {
    adapterVersion: ATLASSIAN_NATIVE_ADAPTER_VERSION,
    source,
    isLiveAtlassian: false,
    fresh: false,
    tenantId,
    projectKeys: Object.freeze([...projectKeys]),
    issueCount: 0,
    edgeCount: 0,
    capturedAt: null,
    inputHash: null,
    receiptHash: null,
    graphSnapshotSha256: null,
    reasons,
  };
}

/** Where Confluence evidence stands. Each line says only what has been done and where. */
export const CONFLUENCE_PREREQUISITES = Object.freeze([
  'Done: the read-only scope read:page:confluence is in manifest.yml.',
  'Done in Development 5.0.0 only: the site administrator re-consented. Staging and Production do not have the scope.',
  'Enforced on the server: api.asUser() reads, a numeric page ID, an explicit numeric space-ID allowlist, the page\'s reported space checked against it, and this site\'s tenant only.',
  'Not yet done: a live read on a hosted site. Until then, Confluence evidence has no hosted acceptance.',
] as const);

export interface ConfluenceEvidenceResult {
  ok: false;
  code: 'CONFLUENCE_SCOPE_NOT_AUTHORIZED';
  source: 'CONFLUENCE_DISABLED';
  requestCount: 0;
  message: string;
}

/** Fail-closed stand-in where the live resolver is not wired (tests and environments without the scope): zero calls are made. */
export const DISABLED_CONFLUENCE_ADAPTER = Object.freeze({
  enabled: false as const,
  async fetchPageEvidence(): Promise<ConfluenceEvidenceResult> {
    return {
      ok: false,
      code: 'CONFLUENCE_SCOPE_NOT_AUTHORIZED',
      source: 'CONFLUENCE_DISABLED',
      requestCount: 0,
      message: 'Confluence evidence retrieval is not available here, so no Confluence call was made.',
    };
  },
});

/**
 * Connects the UI to the live `readConfluenceReleaseEvidence` Forge resolver (`api.asUser()`).
 * Preserves fail-closed semantics: any error or non-live response returns `isLiveAtlassian: false`.
 */
export function createLiveConfluenceAdapter(
  invokeResolver: (input: { pageId: string; allowedSpaceIds: string[]; maxAgeHours?: number }) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } }>,
) {
  return {
    enabled: true as const,
    async fetchPageEvidence(input: { pageId: string; allowedSpaceIds: string[]; maxAgeHours?: number }) {
      const response = await invokeResolver(input);
      if (!response.ok || !response.data || response.data.isLiveAtlassian !== true) {
        return {
          ok: false as const,
          code: response.error?.code ?? 'CONFLUENCE_UNVERIFIED',
          source: 'CONFLUENCE_UNVERIFIED' as const,
          isLiveAtlassian: false as const,
          message: response.error?.message ?? 'Confluence evidence could not be verified.',
        };
      }
      return {
        ok: true as const,
        source: 'ATLASSIAN_CONFLUENCE_NATIVE_READ_ONLY' as const,
        isLiveAtlassian: true as const,
        data: response.data,
      };
    },
  };
}

export interface ConnectivityEligibilityRow {
  connector: 'jira_native_rest' | 'teamwork_graph_ea' | 'confluence_native_rest' | 'github_external_rest';
  label: string;
  runsOnAtlassianEligible: boolean;
  egressRequired: boolean;
  activeToday: boolean;
  recommendation: string;
}

/**
 * Explicit evaluation of Enterprise Connectivity options with respect to Runs on Atlassian eligibility.
 * External GitHub egress (`api.github.com`) is evaluated separately because it forfeits eligibility.
 */
export function evaluateRunsOnAtlassianEligibility(): readonly ConnectivityEligibilityRow[] {
  return Object.freeze([
    {
      connector: 'jira_native_rest',
      label: 'Atlassian Jira REST (asUser, read:jira-work)',
      runsOnAtlassianEligible: true,
      egressRequired: false,
      activeToday: true,
      recommendation: 'Primary live evidence path. Preserves Runs on Atlassian eligibility with zero external egress.',
    },
    {
      connector: 'teamwork_graph_ea',
      label: 'Teamwork Graph Early Access (asUser, read:graph:*)',
      runsOnAtlassianEligible: true,
      egressRequired: false,
      activeToday: true,
      recommendation: 'Optional supplemental read-only path; subject to Atlassian Early Access permission-service rate limits.',
    },
    {
      connector: 'confluence_native_rest',
      label: 'Atlassian Confluence REST (asUser, read:page:confluence)',
      runsOnAtlassianEligible: true,
      egressRequired: false,
      activeToday: true,
      recommendation: 'Read-only, on request, for one page in spaces you list. Granted in Development 5.0.0 only; no hosted read has been recorded yet.',
    },
    {
      connector: 'github_external_rest',
      label: 'External GitHub REST (api.github.com)',
      runsOnAtlassianEligible: false,
      egressRequired: true,
      activeToday: false,
      recommendation: 'Keep disabled to preserve Runs on Atlassian eligibility; prefer offline signed king-release-evidence-1 CI artifacts.',
    },
  ]);
}
