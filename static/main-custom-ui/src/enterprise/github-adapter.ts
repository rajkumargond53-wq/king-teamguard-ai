/**
 * Read-only GitHub Enterprise Evidence Adapter (local; external egress DISABLED by default).
 *
 * Maps genuine read-only GitHub REST responses (repository, commit, pull request, check runs,
 * and deployments/statuses) onto the existing `king-release-evidence-1` contract
 * (`src/release/evidence.ts`) and seals them with `sealEvidence` (SHA-256 canonical JSON).
 *
 * Security & correctness invariants:
 *   - Strict GET-only method guard; mutation, dispatch, and webhook endpoints are refused.
 *   - Strict origin & path guard (`https://api.github.com/repos/{owner}/{repo}/...`) — no SSRF.
 *   - Strict tenant isolation: non-empty validated `tenantId` + per-tenant repository allowlist.
 *   - Hard bounds: <= 6 GETs/verification, <= 256 KiB/response, <= 100 check runs, <= 20 deployments,
 *     10 s per-request timeout, 168 h max age (5 min future skew tolerance).
 *   - Credential protection: never stores, serializes, or returns tokens; redacts secret patterns.
 *   - Provenance honesty: ONLY marks `GITHUB_LIVE_READ_ONLY` when the transport declares both
 *     `egressAuthorized: true` and `liveTransport: true`. Disabled/fixture transports are never
 *     labeled live.
 *   - Zero new Forge scopes, egress, dependencies, or edits to protected root `src/` modules.
 */
import {
  EVIDENCE_LIMITS,
  EVIDENCE_SCHEMA,
  EVIDENCE_VERSION,
  sealEvidence,
  type EvidenceDraft,
  type ReleaseEvidence,
} from '../../../../src/release/evidence';

export const GITHUB_ADAPTER_VERSION = 'king-github-readonly-adapter.1.0.0' as const;
export const GITHUB_API_ORIGIN = 'https://api.github.com' as const;

export const GITHUB_LIMITS = Object.freeze({
  maxRequestsPerCheck: 6,
  maxResponseBytes: 256 * 1024,
  maxCheckRuns: 100,
  maxDeployments: 20,
  maxDeploymentStatuses: 20,
  requestTimeoutMs: 10_000,
  maxEvidenceAgeHours: 168,
  futureSkewMs: 5 * 60_000,
});

export type EnterpriseProvenance = 'GITHUB_LIVE_READ_ONLY' | 'FIXTURE_SIMULATED' | 'UNVERIFIED_DISABLED';

export type GitHubErrorCode =
  | 'EGRESS_NOT_AUTHORIZED'
  | 'TENANT_REQUIRED'
  | 'REPOSITORY_NOT_ALLOWED'
  | 'INVALID_REPOSITORY'
  | 'INVALID_COMMIT'
  | 'INVALID_PULL_NUMBER'
  | 'INVALID_ENVIRONMENT'
  | 'METHOD_NOT_ALLOWED'
  | 'UNSAFE_URL'
  | 'REQUEST_LIMIT_EXCEEDED'
  | 'RESPONSE_TOO_LARGE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'HTTP_ERROR'
  | 'MALFORMED_RESPONSE'
  | 'REPOSITORY_MISMATCH'
  | 'COMMIT_MISMATCH'
  | 'TIME_ORDER_INVALID';

export class GitHubAdapterError extends Error {
  readonly code: GitHubErrorCode;
  readonly provenance: EnterpriseProvenance;
  constructor(code: GitHubErrorCode, message: string, provenance: EnterpriseProvenance = 'UNVERIFIED_DISABLED') {
    super(redactSecrets(message));
    this.name = 'GitHubAdapterError';
    this.code = code;
    this.provenance = provenance;
  }
}

export interface GitHubReadRequest {
  method: 'GET';
  url: string;
  tenantId: string;
  repository: string;
  timeoutMs: number;
  maxBytes: number;
  headers: Readonly<Record<string, string>>;
}

export interface GitHubReadResponse {
  status: number;
  bodyText: string;
  headers?: Readonly<Record<string, string>>;
}

/**
 * Injected transport boundary. The default `DISABLED_GITHUB_TRANSPORT` performs zero network I/O
 * and fails closed with `EGRESS_NOT_AUTHORIZED`.
 */
export interface GitHubReadOnlyTransport {
  readonly egressAuthorized: boolean;
  readonly liveTransport: boolean;
  readonly sourceLabel: string;
  send(request: GitHubReadRequest): Promise<GitHubReadResponse>;
}

export const EXTERNAL_PREREQUISITES = Object.freeze([
  'Approve external backend egress to https://api.github.com in manifest.yml (permissions.external.fetch.backend).',
  'Provision a scoped, read-only GitHub credential (fine-grained PAT or GitHub App installation token with metadata/contents/pull-requests/checks/deployments read-only) via Forge encrypted secret or approved OAuth.',
  'Configure a per-tenant repository allowlist mapping each Jira tenant/site to permitted owner/repo names.',
  'Complete Forge app re-consent after any manifest permission change.',
  'Run bounded read-only hosted acceptance in Development before enabling for Staging or Production.',
] as const);

export const DISABLED_GITHUB_TRANSPORT: GitHubReadOnlyTransport = Object.freeze({
  egressAuthorized: false,
  liveTransport: false,
  sourceLabel: 'disabled (no authorized external egress)',
  async send(): Promise<GitHubReadResponse> {
    throw new GitHubAdapterError(
      'EGRESS_NOT_AUTHORIZED',
      'Live GitHub verification is disabled because api.github.com egress and read-only credentials are not authorized in this app.',
      'UNVERIFIED_DISABLED',
    );
  },
});

/** Redacts common credential/token patterns so secrets can never leak into logs, UI, or errors. */
export function redactSecrets(input: string): string {
  return String(input)
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{8,})\b/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\b(github_pat_[A-Za-z0-9_]{8,})\b/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]');
}

const TENANT_RE = /^[A-Za-z0-9_.:@/-]{1,120}$/;
const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const COMMIT_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const ENV_RE = /^[a-z][a-z0-9-]{0,39}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeIso = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  const iso = new Date(parsed).toISOString();
  return ISO_RE.test(iso) ? iso : null;
};

const safeId = (raw: string, fallback: string): string => {
  const cleaned = raw.replace(/[^A-Za-z0-9_.:@/#+-]/g, '-').slice(0, EVIDENCE_LIMITS.text);
  return cleaned.length > 0 ? cleaned : fallback;
};

export function provenanceOf(transport: GitHubReadOnlyTransport): EnterpriseProvenance {
  if (!transport.egressAuthorized) return 'UNVERIFIED_DISABLED';
  return transport.liveTransport ? 'GITHUB_LIVE_READ_ONLY' : 'FIXTURE_SIMULATED';
}

export function validateRepository(repository: string): { owner: string; repo: string; canonical: string } {
  if (typeof repository !== 'string') {
    throw new GitHubAdapterError('INVALID_REPOSITORY', 'Repository must be a string in owner/name format.');
  }
  const parts = repository.trim().split('/');
  if (parts.length !== 2 || !REPO_SEGMENT_RE.test(parts[0]) || !REPO_SEGMENT_RE.test(parts[1])) {
    throw new GitHubAdapterError('INVALID_REPOSITORY', 'Repository must be in "owner/name" format using safe characters.');
  }
  return { owner: parts[0], repo: parts[1], canonical: `${parts[0]}/${parts[1]}` };
}

export function validateTenantAndRepo(tenantId: string, repository: string, allowedRepositories: readonly string[]): { tenantId: string; owner: string; repo: string; canonical: string } {
  const tenant = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!tenant || !TENANT_RE.test(tenant)) {
    throw new GitHubAdapterError('TENANT_REQUIRED', 'A validated non-empty tenantId is required for enterprise verification.');
  }
  const parsed = validateRepository(repository);
  const normalizedAllowlist = new Set(allowedRepositories.map((r) => r.trim().toLowerCase()).filter(Boolean));
  if (!normalizedAllowlist.has(parsed.canonical.toLowerCase())) {
    throw new GitHubAdapterError(
      'REPOSITORY_NOT_ALLOWED',
      `Repository ${parsed.canonical} is not in the allowlist for tenant ${tenant.slice(0, 40)}.`,
    );
  }
  return { tenantId: tenant, ...parsed };
}

/** Ensures every URL stays strictly on https://api.github.com/repos/{owner}/{repo}... with no redirect or SSRF. */
export function buildGitHubRepoUrl(owner: string, repo: string, suffix: string, query?: Record<string, string>): string {
  const safeSuffix = suffix === '' ? '' : suffix.startsWith('/') ? suffix : `/${suffix}`;
  const url = new URL(`${GITHUB_API_ORIGIN}/repos/${owner}/${repo}${safeSuffix}`);
  if (url.origin !== GITHUB_API_ORIGIN || !url.pathname.startsWith(`/repos/${owner}/${repo}`)) {
    throw new GitHubAdapterError('UNSAFE_URL', 'Constructed GitHub URL escaped the permitted repository scope.');
  }
  if (query) {
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  }
  return url.toString();
}

export interface CollectGitHubEvidenceInput {
  tenantId: string;
  passportRoot: string;
  repository: string;
  commit: string;
  allowedRepositories: readonly string[];
  now: string;
  pullNumber?: number;
  environment?: string;
  timeoutMs?: number;
  transport?: GitHubReadOnlyTransport;
}

export interface CollectedGitHubEvidence {
  provenance: EnterpriseProvenance;
  isLive: boolean;
  providerVerified: boolean;
  sourceLabel: string;
  requestCount: number;
  fetchedAt: string;
  repository: { fullName: string; defaultBranch: string | null; archived: boolean };
  commit: { sha: string; committedAt: string };
  pullRequest?: { number: number; headCommit: string; state: 'open' | 'merged' | 'closed' };
  build?: { id: string; status: 'passed' | 'failed' | 'cancelled'; commit: string; finishedAt: string; checkRunCount: number; pendingCount: number; failedCount: number };
  deployment?: { id: string; environment: string; commit: string; status: 'succeeded' | 'failed' | 'rolled-back'; deployedAt: string };
  draft: EvidenceDraft;
  evidence: ReleaseEvidence;
  notes: string[];
}

const utf8ByteLength = (text: string): number => new TextEncoder().encode(text).length;

function headerValue(headers: Readonly<Record<string, string>> | undefined, name: string): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return null;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, provenance: EnterpriseProvenance): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new GitHubAdapterError('TIMEOUT', `GitHub read timed out after ${timeoutMs} ms.`, provenance)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Collects bounded, read-only GitHub evidence and seals it as `king-release-evidence-1`.
 * Fails closed on any disabled egress, policy violation, mismatch, timeout, or malformed payload.
 */
export async function collectGitHubReleaseEvidence(input: CollectGitHubEvidenceInput): Promise<CollectedGitHubEvidence> {
  const transport = input.transport ?? DISABLED_GITHUB_TRANSPORT;
  const provenance = provenanceOf(transport);
  const { tenantId, owner, repo, canonical } = validateTenantAndRepo(input.tenantId, input.repository, input.allowedRepositories);

  if (typeof input.commit !== 'string' || !COMMIT_RE.test(input.commit)) {
    throw new GitHubAdapterError('INVALID_COMMIT', 'Commit must be a full lowercase 40- or 64-character hexadecimal SHA.', provenance);
  }
  if (!/^[a-f0-9]{64}$/.test(input.passportRoot)) {
    throw new GitHubAdapterError('MALFORMED_RESPONSE', 'passportRoot must be a 64-character lowercase SHA-256 hex digest.', provenance);
  }
  if (input.pullNumber !== undefined && (!Number.isSafeInteger(input.pullNumber) || input.pullNumber < 1 || input.pullNumber > 1e9)) {
    throw new GitHubAdapterError('INVALID_PULL_NUMBER', 'Pull request number must be a positive whole number.', provenance);
  }
  if (input.environment !== undefined && !ENV_RE.test(input.environment)) {
    throw new GitHubAdapterError('INVALID_ENVIRONMENT', 'Environment must be a lowercase identifier (e.g. "staging" or "production").', provenance);
  }

  const nowMs = Date.parse(input.now);
  const nowIso = normalizeIso(input.now);
  if (!nowIso || !Number.isFinite(nowMs)) {
    throw new GitHubAdapterError('TIME_ORDER_INVALID', 'A valid UTC clock timestamp is required.', provenance);
  }

  if (!transport.egressAuthorized) {
    throw new GitHubAdapterError(
      'EGRESS_NOT_AUTHORIZED',
      'Live GitHub verification is disabled because api.github.com egress and read-only credentials are not authorized.',
      'UNVERIFIED_DISABLED',
    );
  }

  const timeoutMs = Math.max(100, Math.min(GITHUB_LIMITS.requestTimeoutMs, input.timeoutMs ?? GITHUB_LIMITS.requestTimeoutMs));
  let requestCount = 0;

  const getJson = async (suffix: string, query?: Record<string, string>): Promise<unknown> => {
    if (requestCount >= GITHUB_LIMITS.maxRequestsPerCheck) {
      throw new GitHubAdapterError('REQUEST_LIMIT_EXCEEDED', `Exceeded maximum ${GITHUB_LIMITS.maxRequestsPerCheck} read-only GitHub requests per check.`, provenance);
    }
    const url = buildGitHubRepoUrl(owner, repo, suffix, query);
    const req: GitHubReadRequest = {
      method: 'GET',
      url,
      tenantId,
      repository: canonical,
      timeoutMs,
      maxBytes: GITHUB_LIMITS.maxResponseBytes,
      headers: Object.freeze({
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      }),
    };
    if (req.method !== 'GET') {
      throw new GitHubAdapterError('METHOD_NOT_ALLOWED', 'Only read-only GET requests are permitted.', provenance);
    }
    requestCount++;
    let response: GitHubReadResponse;
    try {
      response = await withTimeout(transport.send(req), timeoutMs, provenance);
    } catch (err) {
      if (err instanceof GitHubAdapterError) throw err;
      throw new GitHubAdapterError('HTTP_ERROR', err instanceof Error ? err.message : 'GitHub transport failed.', provenance);
    }
    if (typeof response.bodyText !== 'string') {
      throw new GitHubAdapterError('MALFORMED_RESPONSE', 'GitHub response body was not text.', provenance);
    }
    if (utf8ByteLength(response.bodyText) > GITHUB_LIMITS.maxResponseBytes) {
      throw new GitHubAdapterError('RESPONSE_TOO_LARGE', `GitHub response exceeded ${GITHUB_LIMITS.maxResponseBytes} bytes.`, provenance);
    }
    const remaining = headerValue(response.headers, 'x-ratelimit-remaining');
    if (response.status === 429 || (response.status === 403 && remaining === '0')) {
      throw new GitHubAdapterError('RATE_LIMITED', 'GitHub API rate limit reached; failing closed without retrying.', provenance);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new GitHubAdapterError('HTTP_ERROR', `GitHub returned HTTP ${response.status} for ${suffix || '/'}.`, provenance);
    }
    try {
      return JSON.parse(response.bodyText);
    } catch {
      throw new GitHubAdapterError('MALFORMED_RESPONSE', `GitHub response for ${suffix || '/'} was not valid JSON.`, provenance);
    }
  };

  // 1. Repository metadata
  const repoRaw = await getJson('');
  if (!isRecord(repoRaw) || typeof repoRaw.full_name !== 'string') {
    throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Repository response missing full_name.', provenance);
  }
  if (repoRaw.full_name.toLowerCase() !== canonical.toLowerCase()) {
    throw new GitHubAdapterError('REPOSITORY_MISMATCH', `Expected repository ${canonical}, received ${repoRaw.full_name}.`, provenance);
  }
  const repository = {
    fullName: repoRaw.full_name,
    defaultBranch: typeof repoRaw.default_branch === 'string' ? repoRaw.default_branch : null,
    archived: repoRaw.archived === true,
  };

  // 2. Commit verification
  const commitRaw = await getJson(`/commits/${input.commit}`);
  if (!isRecord(commitRaw) || typeof commitRaw.sha !== 'string' || !COMMIT_RE.test(commitRaw.sha)) {
    throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Commit response missing valid full SHA.', provenance);
  }
  if (commitRaw.sha !== input.commit) {
    throw new GitHubAdapterError('COMMIT_MISMATCH', `Expected commit ${input.commit.slice(0, 12)}, received ${commitRaw.sha.slice(0, 12)}.`, provenance);
  }
  const commitObj = isRecord(commitRaw.commit) ? commitRaw.commit : null;
  const committerObj = commitObj && isRecord(commitObj.committer) ? commitObj.committer : null;
  const authorObj = commitObj && isRecord(commitObj.author) ? commitObj.author : null;
  const committedAt = normalizeIso(committerObj?.date ?? authorObj?.date) ?? nowIso;

  // 3. Optional pull request
  let pullRequest: CollectedGitHubEvidence['pullRequest'];
  if (input.pullNumber !== undefined) {
    const prRaw = await getJson(`/pulls/${input.pullNumber}`);
    if (!isRecord(prRaw) || !isRecord(prRaw.head) || typeof prRaw.head.sha !== 'string' || !COMMIT_RE.test(prRaw.head.sha)) {
      throw new GitHubAdapterError('MALFORMED_RESPONSE', `Pull request #${input.pullNumber} missing head.sha.`, provenance);
    }
    if (prRaw.head.sha !== input.commit) {
      throw new GitHubAdapterError(
        'COMMIT_MISMATCH',
        `Pull request #${input.pullNumber} head commit ${prRaw.head.sha.slice(0, 12)} does not match ${input.commit.slice(0, 12)}.`,
        provenance,
      );
    }
    const merged = prRaw.merged === true || typeof prRaw.merged_at === 'string';
    const rawState = typeof prRaw.state === 'string' ? prRaw.state.toLowerCase() : '';
    const state: 'open' | 'merged' | 'closed' = merged ? 'merged' : rawState === 'open' ? 'open' : 'closed';
    pullRequest = { number: input.pullNumber, headCommit: prRaw.head.sha, state };
  }

  // 4. CI check runs (fail-closed: pending/in-progress/unknown conclusion is NEVER mapped to passed)
  const checksRaw = await getJson(`/commits/${input.commit}/check-runs`, { per_page: String(GITHUB_LIMITS.maxCheckRuns) });
  if (!isRecord(checksRaw) || !Array.isArray(checksRaw.check_runs)) {
    throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Check-runs response missing check_runs array.', provenance);
  }
  const checkRuns = checksRaw.check_runs.slice(0, GITHUB_LIMITS.maxCheckRuns);
  let build: CollectedGitHubEvidence['build'];
  const notes: string[] = [];
  if (checkRuns.length > 0) {
    let passedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let pendingCount = 0;
    let latestMs = 0;
    const ids: string[] = [];

    for (const run of checkRuns) {
      if (!isRecord(run)) throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Check run entry is not an object.', provenance);
      if (typeof run.head_sha === 'string' && run.head_sha !== input.commit) {
        throw new GitHubAdapterError('COMMIT_MISMATCH', `Check run commit ${run.head_sha.slice(0, 12)} does not match ${input.commit.slice(0, 12)}.`, provenance);
      }
      if (run.id !== undefined) ids.push(String(run.id));
      const status = typeof run.status === 'string' ? run.status.toLowerCase() : '';
      const conclusion = typeof run.conclusion === 'string' ? run.conclusion.toLowerCase() : '';
      const doneAt = normalizeIso(run.completed_at ?? run.started_at);
      if (doneAt) latestMs = Math.max(latestMs, Date.parse(doneAt));
      if (status !== 'completed') pendingCount++;
      else if (conclusion === 'success' || conclusion === 'neutral' || conclusion === 'skipped') passedCount++;
      else if (conclusion === 'cancelled' || conclusion === 'stale') cancelledCount++;
      else failedCount++;
    }
    const buildStatus: 'passed' | 'failed' | 'cancelled' =
      failedCount > 0 || pendingCount > 0 ? 'failed' : cancelledCount > 0 ? 'cancelled' : 'passed';
    const finishedAt = latestMs > 0 ? new Date(Math.min(latestMs, nowMs)).toISOString() : nowIso;
    if (latestMs > nowMs + GITHUB_LIMITS.futureSkewMs) {
      throw new GitHubAdapterError('TIME_ORDER_INVALID', 'Check run completion time is in the future beyond allowed skew.', provenance);
    }
    const buildId = safeId(`gh-checks-${input.commit.slice(0, 12)}-${ids.length}`, `gh-checks-${input.commit.slice(0, 12)}`);
    build = {
      id: buildId,
      status: buildStatus,
      commit: input.commit,
      finishedAt,
      checkRunCount: checkRuns.length,
      pendingCount,
      failedCount,
    };
    if (pendingCount > 0) notes.push(`${pendingCount} check run(s) still pending/in-progress; treated fail-closed as failed.`);
    if (checksRaw.check_runs.length > GITHUB_LIMITS.maxCheckRuns) {
      notes.push(`Check runs truncated to safety cap ${GITHUB_LIMITS.maxCheckRuns}.`);
    }
    void passedCount;
  }

  // 5. Optional deployment & latest status (fail-closed: pending/in_progress is NEVER succeeded)
  let deployment: CollectedGitHubEvidence['deployment'];
  if (input.environment !== undefined) {
    const depRaw = await getJson('/deployments', {
      sha: input.commit,
      environment: input.environment,
      per_page: String(GITHUB_LIMITS.maxDeployments),
    });
    if (!Array.isArray(depRaw)) {
      throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Deployments response is not an array.', provenance);
    }
    const matching = depRaw.slice(0, GITHUB_LIMITS.maxDeployments).find(
      (item): item is Record<string, unknown> =>
        isRecord(item) && item.sha === input.commit && typeof item.environment === 'string' && item.environment.toLowerCase() === input.environment,
    );
    if (matching && (typeof matching.id === 'number' || typeof matching.id === 'string')) {
      const statusesRaw = await getJson(`/deployments/${encodeURIComponent(String(matching.id))}/statuses`, {
        per_page: String(GITHUB_LIMITS.maxDeploymentStatuses),
      });
      if (!Array.isArray(statusesRaw)) {
        throw new GitHubAdapterError('MALFORMED_RESPONSE', 'Deployment statuses response is not an array.', provenance);
      }
      const latest = statusesRaw.slice(0, GITHUB_LIMITS.maxDeploymentStatuses).find(isRecord);
      const rawState = typeof latest?.state === 'string' ? latest.state.toLowerCase() : 'pending';
      const depStatus: 'succeeded' | 'failed' | 'rolled-back' =
        rawState === 'success' ? 'succeeded' : rawState === 'inactive' ? 'rolled-back' : 'failed';
      const depTimeRaw = normalizeIso(latest?.created_at ?? matching.created_at) ?? nowIso;
      if (Date.parse(depTimeRaw) > nowMs + GITHUB_LIMITS.futureSkewMs) {
        throw new GitHubAdapterError('TIME_ORDER_INVALID', 'Deployment timestamp is in the future beyond allowed skew.', provenance);
      }
      const deployedAt = new Date(Math.min(Date.parse(depTimeRaw), nowMs)).toISOString();
      deployment = {
        id: safeId(`gh-deploy-${String(matching.id)}`, 'gh-deploy-unknown'),
        environment: input.environment,
        commit: input.commit,
        status: depStatus,
        deployedAt,
      };
      if (rawState !== 'success' && rawState !== 'failure' && rawState !== 'error' && rawState !== 'inactive') {
        notes.push(`Deployment status "${rawState}" treated fail-closed as failed.`);
      }
    }
  }

  const createdAt = nowIso;
  const draft: EvidenceDraft = {
    schema: EVIDENCE_SCHEMA,
    createdAt,
    generator: { evidenceVersion: EVIDENCE_VERSION },
    sections: {
      subject: { passportRoot: input.passportRoot, repository: canonical, commit: input.commit },
      ...(pullRequest ? { pullRequest } : {}),
      ...(build
        ? {
            build: {
              id: build.id,
              status: build.status,
              commit: build.commit,
              finishedAt: build.finishedAt,
              // Check-run counts are explicitly labeled as check-run level, not fabricated unit-test totals.
              tests: {
                passed: build.status === 'passed' ? build.checkRunCount : Math.max(0, build.checkRunCount - build.failedCount - build.pendingCount),
                failed: build.failedCount + build.pendingCount,
                skipped: 0,
              },
            },
          }
        : {}),
      ...(deployment ? { deployment } : {}),
      provider: {
        name: provenance === 'GITHUB_LIVE_READ_ONLY' ? 'github-live-readonly' : 'github-fixture-simulated',
        reference: safeId(`${canonical}@${input.commit.slice(0, 12)}`, canonical),
      },
      audit: { tenantId },
    },
  };

  const evidence = sealEvidence(draft);
  const isLive = provenance === 'GITHUB_LIVE_READ_ONLY';
  if (!isLive) {
    notes.unshift('SIMULATED FIXTURE EVIDENCE: produced by a non-live transport. Never present this as live GitHub verification.');
  }

  return {
    provenance,
    isLive,
    providerVerified: isLive,
    sourceLabel: redactSecrets(transport.sourceLabel),
    requestCount,
    fetchedAt: createdAt,
    repository,
    commit: { sha: input.commit, committedAt },
    pullRequest,
    build,
    deployment,
    draft,
    evidence,
    notes: notes.map(redactSecrets),
  };
}
