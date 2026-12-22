import { afterEach, describe, expect, it, vi } from 'vitest';
// The release evidence panel now holds the Confluence read control, which uses the Forge bridge.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  buildGitHubRepoUrl,
  collectGitHubReleaseEvidence,
  DISABLED_GITHUB_TRANSPORT,
  EXTERNAL_PREREQUISITES,
  GITHUB_LIMITS,
  GitHubAdapterError,
  redactSecrets,
  validateRepository,
  validateTenantAndRepo,
  type GitHubReadOnlyTransport,
  type GitHubReadRequest,
  type GitHubReadResponse,
} from './github-adapter';
import { createEnterpriseReleaseAssuranceAdapter, verifyEnterpriseRelease } from './enterprise-verifier';
import { EnterpriseIntegrationStatus } from './EnterpriseIntegrationStatus';
import { createContinuousAssurance } from '../assurance/continuous-assurance';
import type { PassportFacts } from '../../../../src/release/evidence';

afterEach(() => cleanup());

const TENANT = 'tenant-acme';
const REPO = 'acme/payments-service';
const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const OTHER_COMMIT = 'ffffffffffffffffffffffffffffffffffffffff';
const PASSPORT_ROOT = '1'.repeat(64);
const NOW = '2026-12-20T10:00:00.000Z';
const PASSPORT: PassportFacts = {
  root: PASSPORT_ROOT,
  tenantId: TENANT,
  createdAt: '2026-12-20T08:00:00.000Z',
  intact: true,
};

function makeFixtureTransport(options: {
  live?: boolean;
  repoFullName?: string;
  commitSha?: string;
  prHeadSha?: string;
  prState?: 'open' | 'closed';
  prMerged?: boolean;
  checkRuns?: Array<Record<string, unknown>>;
  deployments?: Array<Record<string, unknown>>;
  deploymentStatuses?: Array<Record<string, unknown>>;
  override?: (req: GitHubReadRequest) => GitHubReadResponse | Promise<GitHubReadResponse> | undefined;
} = {}): { transport: GitHubReadOnlyTransport; requests: GitHubReadRequest[] } {
  const requests: GitHubReadRequest[] = [];
  const transport: GitHubReadOnlyTransport = {
    egressAuthorized: true,
    liveTransport: options.live === true,
    sourceLabel: options.live ? 'authorized-live-test-double' : 'local-fixture-simulated',
    async send(req) {
      requests.push(req);
      const overridden = await options.override?.(req);
      if (overridden) return overridden;
      const url = new URL(req.url);
      if (url.pathname === `/repos/${REPO}`) {
        return json(200, { full_name: options.repoFullName ?? REPO, default_branch: 'main', archived: false });
      }
      if (url.pathname === `/repos/${REPO}/commits/${COMMIT}`) {
        return json(200, { sha: options.commitSha ?? COMMIT, commit: { committer: { date: '2026-12-20T09:00:00Z' } } });
      }
      if (url.pathname === `/repos/${REPO}/pulls/42`) {
        return json(200, {
          number: 42,
          state: options.prState ?? 'closed',
          merged: options.prMerged ?? true,
          head: { sha: options.prHeadSha ?? COMMIT },
        });
      }
      if (url.pathname === `/repos/${REPO}/commits/${COMMIT}/check-runs`) {
        return json(200, {
          check_runs: options.checkRuns ?? [
            { id: 101, head_sha: COMMIT, status: 'completed', conclusion: 'success', completed_at: '2026-12-20T09:30:00Z' },
            { id: 102, head_sha: COMMIT, status: 'completed', conclusion: 'success', completed_at: '2026-12-20T09:31:00Z' },
          ],
        });
      }
      if (url.pathname === `/repos/${REPO}/deployments`) {
        return json(200, options.deployments ?? [{ id: 7001, sha: COMMIT, environment: 'staging', created_at: '2026-12-20T09:40:00Z' }]);
      }
      if (url.pathname === `/repos/${REPO}/deployments/7001/statuses`) {
        return json(200, options.deploymentStatuses ?? [{ state: 'success', created_at: '2026-12-20T09:45:00Z' }]);
      }
      return json(404, { message: 'Not Found' });
    },
  };
  return { transport, requests };
}

function json(status: number, body: unknown, headers?: Record<string, string>): GitHubReadResponse {
  return { status, bodyText: JSON.stringify(body), headers };
}

describe('Live Enterprise Integration — GitHub read-only adapter', () => {
  it('fails closed with zero calls on default DISABLED_GITHUB_TRANSPORT', async () => {
    const result = await verifyEnterpriseRelease({
      tenantId: TENANT,
      passport: PASSPORT,
      repository: REPO,
      commit: COMMIT,
      allowedRepositories: [REPO],
      now: NOW,
    });
    expect(result.decision).toBe('FAIL');
    expect(result.provenance).toBe('UNVERIFIED_DISABLED');
    expect(result.isLive).toBe(false);
    expect(result.providerVerified).toBe(false);
    expect(result.requestCount).toBe(0);
    expect(result.reasons[0]?.code).toBe('EGRESS_NOT_AUTHORIZED');
    await expect(DISABLED_GITHUB_TRANSPORT.send({
      method: 'GET',
      url: `https://api.github.com/repos/${REPO}`,
      tenantId: TENANT,
      repository: REPO,
      timeoutMs: 1000,
      maxBytes: 1024,
      headers: {},
    })).rejects.toMatchObject({ code: 'EGRESS_NOT_AUTHORIZED' });
  });

  it('collects read-only GitHub evidence into canonical king-release-evidence-1 and never labels fixtures as live', async () => {
    const { transport, requests } = makeFixtureTransport({ live: false });
    const collected = await collectGitHubReleaseEvidence({
      tenantId: TENANT,
      passportRoot: PASSPORT_ROOT,
      repository: REPO,
      commit: COMMIT,
      allowedRepositories: [REPO],
      now: NOW,
      pullNumber: 42,
      environment: 'staging',
      transport,
    });
    expect(requests.length).toBe(6);
    expect(requests.length).toBeLessThanOrEqual(GITHUB_LIMITS.maxRequestsPerCheck);
    expect(requests.every((r) => r.method === 'GET')).toBe(true);
    expect(requests.every((r) => r.url.startsWith(`https://api.github.com/repos/${REPO}`))).toBe(true);
    expect(collected.provenance).toBe('FIXTURE_SIMULATED');
    expect(collected.isLive).toBe(false);
    expect(collected.providerVerified).toBe(false);
    expect(collected.evidence.schema).toBe('king-release-evidence-1');
    expect(collected.evidence.digests.root).toMatch(/^[a-f0-9]{64}$/);
    expect(collected.pullRequest).toEqual({ number: 42, headCommit: COMMIT, state: 'merged' });
    expect(collected.build?.status).toBe('passed');
    expect(collected.deployment?.status).toBe('succeeded');
    expect(collected.notes[0]).toMatch(/SIMULATED FIXTURE EVIDENCE/);
  });

  it('verifies end-to-end with existing verifyReleaseEvidence, releaseGate, and revalidateRelease', async () => {
    const { transport } = makeFixtureTransport({ live: false });
    const res = await verifyEnterpriseRelease({
      tenantId: TENANT,
      passport: PASSPORT,
      repository: REPO,
      commit: COMMIT,
      allowedRepositories: [REPO],
      now: NOW,
      pullNumber: 42,
      environment: 'staging',
      policy: { required: ['pull-request', 'build', 'deployment'], minApprovals: 0 },
      transport,
    });
    expect(res.decision).toBe('PASS');
    expect(res.isLive).toBe(false);
    expect(res.providerVerified).toBe(false);
    expect(res.verification?.verdict).toBe('ACCEPTED');
    expect(res.gate?.decision).toBe('PASS');

    // Revalidate against a failed build: must withdraw via existing revalidateRelease.
    const failedFixture = makeFixtureTransport({
      live: false,
      checkRuns: [{ id: 201, head_sha: COMMIT, status: 'completed', conclusion: 'failure', completed_at: '2026-12-20T09:50:00Z' }],
    });
    const revalidated = await verifyEnterpriseRelease({
      tenantId: TENANT,
      passport: PASSPORT,
      repository: REPO,
      commit: COMMIT,
      allowedRepositories: [REPO],
      now: NOW,
      pullNumber: 42,
      environment: 'staging',
      policy: { required: ['build'], minApprovals: 0 },
      previousEvidence: res.collected!.evidence,
      transport: failedFixture.transport,
    });
    expect(revalidated.decision).toBe('FAIL');
    expect(revalidated.revalidation?.status).toBe('INVALIDATED');
    expect(revalidated.revalidation?.recommendation.status).toBe('WITHDRAWN_PENDING_REVALIDATION');
    expect(revalidated.revalidation?.invalidations.map((i) => i.code)).toContain('BUILD_FAILED');
  });

  it('enforces strict tenant isolation and per-tenant repository allowlist', () => {
    expect(() => validateTenantAndRepo('', REPO, [REPO])).toThrow(GitHubAdapterError);
    expect(() => validateTenantAndRepo(TENANT, 'other-org/secret-repo', [REPO])).toThrow(/allowlist/i);
    expect(() => validateRepository('../evil/repo')).toThrow(GitHubAdapterError);
    expect(() => validateRepository('owner/repo?foo=bar')).toThrow(GitHubAdapterError);
    expect(buildGitHubRepoUrl('acme', 'payments-service', '/commits/' + COMMIT)).toBe(
      `https://api.github.com/repos/acme/payments-service/commits/${COMMIT}`,
    );
  });

  it('treats pending check runs and non-success deployment states fail-closed', async () => {
    const { transport } = makeFixtureTransport({
      checkRuns: [{ id: 301, head_sha: COMMIT, status: 'in_progress', conclusion: null }],
      deploymentStatuses: [{ state: 'pending', created_at: '2026-12-20T09:45:00Z' }],
    });
    const collected = await collectGitHubReleaseEvidence({
      tenantId: TENANT,
      passportRoot: PASSPORT_ROOT,
      repository: REPO,
      commit: COMMIT,
      allowedRepositories: [REPO],
      now: NOW,
      environment: 'staging',
      transport,
    });
    expect(collected.build?.status).toBe('failed');
    expect(collected.deployment?.status).toBe('failed');
    expect(collected.notes.some((n) => /pending\/in-progress/i.test(n))).toBe(true);
    expect(collected.notes.some((n) => /treated fail-closed as failed/i.test(n))).toBe(true);
  });

  it('rejects commit mismatches, oversized payloads, rate limits, timeouts, and redacts secrets', async () => {
    const mismatch = makeFixtureTransport({ prHeadSha: OTHER_COMMIT });
    await expect(collectGitHubReleaseEvidence({
      tenantId: TENANT, passportRoot: PASSPORT_ROOT, repository: REPO, commit: COMMIT,
      allowedRepositories: [REPO], now: NOW, pullNumber: 42, transport: mismatch.transport,
    })).rejects.toMatchObject({ code: 'COMMIT_MISMATCH' });

    const oversized = makeFixtureTransport({
      override: () => ({ status: 200, bodyText: 'x'.repeat(GITHUB_LIMITS.maxResponseBytes + 1) }),
    });
    await expect(collectGitHubReleaseEvidence({
      tenantId: TENANT, passportRoot: PASSPORT_ROOT, repository: REPO, commit: COMMIT,
      allowedRepositories: [REPO], now: NOW, transport: oversized.transport,
    })).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });

    const rateLimited = makeFixtureTransport({
      override: () => json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }),
    });
    await expect(collectGitHubReleaseEvidence({
      tenantId: TENANT, passportRoot: PASSPORT_ROOT, repository: REPO, commit: COMMIT,
      allowedRepositories: [REPO], now: NOW, transport: rateLimited.transport,
    })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(rateLimited.requests.length).toBe(1);

    const slow = makeFixtureTransport({
      override: () => new Promise<GitHubReadResponse>(() => {}),
    });
    await expect(collectGitHubReleaseEvidence({
      tenantId: TENANT, passportRoot: PASSPORT_ROOT, repository: REPO, commit: COMMIT,
      allowedRepositories: [REPO], now: NOW, timeoutMs: 100, transport: slow.transport,
    })).rejects.toMatchObject({ code: 'TIMEOUT' });

    const leaked = 'Error with ghp_1234567890abcdef and github_pat_1234567890abcdef and Bearer secret.jwt.token';
    const clean = redactSecrets(leaked);
    expect(clean).not.toContain('ghp_1234567890abcdef');
    expect(clean).not.toContain('github_pat_1234567890abcdef');
    expect(clean).not.toContain('secret.jwt.token');
    expect(clean).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(clean).toContain('Bearer [REDACTED]');
  });

  it('integrates cleanly with Continuous Assurance release watches and withdraws on disabled egress', async () => {
    const { transport } = makeFixtureTransport({ live: false });
    const seed = await collectGitHubReleaseEvidence({
      tenantId: TENANT, passportRoot: PASSPORT_ROOT, repository: REPO, commit: COMMIT,
      allowedRepositories: [REPO], now: NOW, pullNumber: 42, environment: 'staging', transport,
    });
    const withdrawn = vi.fn();
    const adapter = createEnterpriseReleaseAssuranceAdapter({
      allowedRepositoriesByTenant: { [TENANT]: [REPO] },
      transport: DISABLED_GITHUB_TRANSPORT,
      now: () => NOW,
    });
    const coordinator = createContinuousAssurance(adapter, { onWithdraw: withdrawn, now: () => Date.parse(NOW) });
    const watch = coordinator.register(TENANT, {
      kind: 'release',
      previous: seed.evidence,
      passportCreatedAt: PASSPORT.createdAt,
      policy: { required: ['build'], minApprovals: 0 },
    });
    const outcome = await coordinator.revalidateWatch(TENANT, watch.snapshot.watchId);
    expect(outcome.snapshot.state).toBe('withdrawn');
    expect(outcome.snapshot.recommendationUsable).toBe(false);
    expect(outcome.snapshot.executionAuthorized).toBe(false);
    expect(outcome.snapshot.reasons.join(' ')).toMatch(/EGRESS_NOT_AUTHORIZED/);
    expect(withdrawn).toHaveBeenCalledTimes(1);
  });

  it('renders read-only UI disclosure listing bounds and external prerequisites with no role="status" collision', () => {
    render(<EnterpriseIntegrationStatus />);
    const panel = screen.getByTestId('enterprise-integration-status') as HTMLDetailsElement;
    // Lazy progressive disclosure: open before inspecting details.
    fireEvent.click(panel.querySelector('summary')!);
    expect(panel.textContent).toMatch(/Disabled — external egress not authorized/);
    expect(panel.textContent).toMatch(/never labeled as live/i);
    expect(panel.querySelector('[role="status"]')).toBeNull();
    for (const prereq of EXTERNAL_PREREQUISITES) {
      expect(panel.textContent).toContain(prereq);
    }
  });
});
