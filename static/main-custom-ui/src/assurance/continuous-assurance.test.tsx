import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture } from '../immune/test-fixture';
import { verifyMathReceipt } from '../../../../src/quant/phase3b';
import type { ReleaseEvidence, ReleasePolicy } from '../../../../src/release/evidence';
import { ASSURANCE_LIMITS, AssuranceError, createContinuousAssurance } from './continuous-assurance';
import { ContinuousAssuranceStatus } from './ContinuousAssuranceStatus';

afterEach(() => { cleanup(); vi.useRealTimers(); });

function makeRelease(root: string, commit: string, buildId: string, status: 'passed' | 'failed' = 'passed'): ReleaseEvidence {
  return {
    schema: 'king-release-evidence-1',
    createdAt: '2026-12-20T00:00:00.000Z',
    digests: { root, content: root },
    sections: {
      subject: { passportRoot: 'p'.repeat(64), tenantId: 'tenant-a', repository: 'example/repo', commit },
      build: { id: buildId, status, tests: { passed: status === 'passed' ? 10 : 9, failed: status === 'passed' ? 0 : 1 }, url: null },
      approvals: [{ approver: 'alice', role: 'reviewer', approvedAt: '2026-12-20T00:00:00.000Z', status: 'approved' }],
      deployment: { id: 'dep-1', environment: 'staging', commit, status: 'succeeded' },
      pullRequest: null,
    },
  } as unknown as ReleaseEvidence;
}

const releasePolicy: ReleasePolicy = { required: ['build', 'approval'], minApprovals: 1 };

describe('Local Continuous Assurance (bounded, isolated, fail-closed)', () => {
  it('keeps scheduled monitoring disabled, background jobs unrequested, and execution unauthorized', () => {
    const controller = createContinuousAssurance({});
    expect(controller.scheduledMonitoringEnabled).toBe(false);
    expect(controller.backgroundJobsRequested).toBe(false);
    expect(ASSURANCE_LIMITS.scheduledMonitoringEnabled).toBe(false);
    expect(ASSURANCE_LIMITS.backgroundJobsRequested).toBe(false);
    render(<ContinuousAssuranceStatus />);
    expect(screen.getByTestId('continuous-assurance-status')).toHaveTextContent('scheduled monitoring disabled');
    expect(screen.getByTestId('continuous-assurance-status')).toHaveTextContent('Never authorized');
    expect(screen.queryByRole('button', { name: /enable|execute|approve|schedule/i })).not.toBeInTheDocument();
  });

  it('enforces strict tenant isolation and rejects invalid tenant identifiers', async () => {
    const data = await fixture();
    const receipt = data.phase3b.result;
    const withdrawn: string[] = [];
    const controller = createContinuousAssurance({
      verifyReceipt: vi.fn(async (_t, r) => verifyMathReceipt(r, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN'])),
      fetchFreshReceipt: vi.fn(async () => ({ receipt })),
    }, { now: () => Date.parse('2026-12-20T01:00:00.000Z'), onWithdraw: (s) => withdrawn.push(s.tenantId) });

    expect(() => controller.register('', { kind: 'receipt', saved: receipt })).toThrow(AssuranceError);
    expect(() => controller.register('bad tenant', { kind: 'receipt', saved: receipt })).toThrow(AssuranceError);

    const a = controller.register('tenant-a', { kind: 'receipt', saved: receipt });
    const b = controller.register('tenant-b', { kind: 'receipt', saved: receipt });
    expect(a.snapshot.watchId).not.toBe(b.snapshot.watchId);
    expect(controller.get('tenant-b', a.snapshot.watchId)).toBeNull();
    expect(controller.cancelWatch('tenant-b', a.snapshot.watchId)).toBeNull();
    expect(controller.removeWatch('tenant-b', a.snapshot.watchId)).toBe(false);
    await expect(controller.revalidateWatch('tenant-b', a.snapshot.watchId)).rejects.toMatchObject({ code: 'ASSURANCE_NOT_FOUND' });

    const outA = await controller.revalidateWatch('tenant-a', a.snapshot.watchId);
    expect(outA.snapshot.state).toBe('current');
    expect(outA.snapshot.recommendationUsable).toBe(true);
    expect(controller.get('tenant-b', b.snapshot.watchId)?.state).toBe('pending');
    expect(controller.get('tenant-b', b.snapshot.watchId)?.recommendationUsable).toBe(false);

    expect(controller.cancelTenant('tenant-b')).toBe(1);
    expect(controller.get('tenant-a', a.snapshot.watchId)?.state).toBe('current');
    expect(withdrawn).toEqual(['tenant-b']);
  });

  it('deduplicates registration and shares one in-flight revalidation promise', async () => {
    const data = await fixture();
    const receipt = data.phase3b.result;
    let resolveVerify!: (value: Awaited<ReturnType<typeof verifyMathReceipt>>) => void;
    const verifyReceipt = vi.fn(() => new Promise<Awaited<ReturnType<typeof verifyMathReceipt>>>((res) => { resolveVerify = res; }));
    const fetchFreshReceipt = vi.fn(async () => ({ receipt }));
    const controller = createContinuousAssurance({ verifyReceipt, fetchFreshReceipt }, { now: () => Date.parse('2026-12-20T01:00:00.000Z') });

    const first = controller.register('tenant-a', { kind: 'receipt', saved: receipt });
    const dup = controller.register('tenant-a', { kind: 'receipt', saved: receipt });
    expect(first.deduplicated).toBe(false);
    expect(dup.deduplicated).toBe(true);
    expect(controller.list('tenant-a')).toHaveLength(1);

    const p1 = controller.revalidateWatch('tenant-a', first.snapshot.watchId);
    const p2 = controller.revalidateWatch('tenant-a', first.snapshot.watchId);
    resolveVerify(await verifyMathReceipt(receipt, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(verifyReceipt).toHaveBeenCalledTimes(1);
    expect(fetchFreshReceipt).toHaveBeenCalledTimes(1);
    expect(r1.snapshot.state).toBe('current');
    expect(r2.deduplicated).toBe(true);
  });

  it('withdraws receipt recommendations on stale snapshot drift or excessive age', async () => {
    const data = await fixture(1, false);
    const drifted = await fixture(1, true);
    const saved = data.phase3b.result;
    const onWithdraw = vi.fn();
    const controller = createContinuousAssurance({
      verifyReceipt: async (_t, r) => verifyMathReceipt(r, data.retrieval, ['SYN-1', 'SYN-2'], ['SYN']),
      fetchFreshReceipt: async () => ({ receipt: drifted.phase3b.result }),
    }, { now: () => Date.parse('2026-12-20T01:00:00.000Z'), onWithdraw });

    const { snapshot } = controller.register('tenant-a', { kind: 'receipt', saved });
    const out = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(out.snapshot.state).toBe('withdrawn');
    expect(out.snapshot.recommendationUsable).toBe(false);
    expect(out.snapshot.executionAuthorized).toBe(false);
    expect(out.receipt?.verdict).toBe('stale');
    expect(onWithdraw).toHaveBeenCalledTimes(1);

    const aged = createContinuousAssurance({}, { now: () => Date.parse('2027-01-20T00:00:00.000Z') });
    const reg = aged.register('tenant-a', { kind: 'receipt', saved, maxSnapshotAgeHours: 24 });
    const agedOut = await aged.revalidateWatch('tenant-a', reg.snapshot.watchId);
    expect(agedOut.snapshot.state).toBe('withdrawn');
    expect(agedOut.snapshot.reasons[0]).toMatch(/hours old/);
  });

  it('reuses revalidateRelease and reports CURRENT_EVIDENCE_REJECTED without claiming missing', async () => {
    const prev = makeRelease('r1', 'aaa1111111111111', 'build-1');
    const cur = makeRelease('r2', 'bbb2222222222222', 'build-2');
    const controller = createContinuousAssurance({
      checkRelease: vi.fn()
        .mockResolvedValueOnce({ current: prev })
        .mockResolvedValueOnce({ current: null, currentRejected: [{ code: 'COMMIT_MISMATCH', explanation: 'bad commit' } as any] })
        .mockResolvedValueOnce({ current: cur }),
    }, { now: () => Date.parse('2026-12-20T02:00:00.000Z') });

    const { snapshot } = controller.register('tenant-a', { kind: 'release', previous: prev, passportCreatedAt: '2026-12-20T00:00:00.000Z', policy: releasePolicy });
    const ok = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(ok.snapshot.state).toBe('current');
    expect(ok.release?.recommendation.status).toBe('STANDS');

    const rejected = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(rejected.snapshot.state).toBe('withdrawn');
    expect(rejected.snapshot.reasons.join(' ')).toContain('CURRENT_EVIDENCE_REJECTED');
    expect(rejected.snapshot.reasons.join(' ')).not.toContain('MANDATORY_EVIDENCE_MISSING');

    const changed = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(changed.snapshot.state).toBe('withdrawn');
    expect(changed.snapshot.reasons.join(' ')).toContain('COMMIT_CHANGED');
  });

  it('monitors job snapshots read-only and withdraws on non-complete state or digest mismatch', async () => {
    const readJobStatus = vi.fn()
      .mockResolvedValueOnce({ state: 'complete', snapshotDigest: 'dig-1', resultDigest: 'res-1' })
      .mockResolvedValueOnce({ state: 'complete', snapshotDigest: 'dig-2', resultDigest: 'res-2' })
      .mockResolvedValueOnce({ state: 'partial', snapshotDigest: 'dig-1', resultDigest: null });
    const controller = createContinuousAssurance({ readJobStatus }, { now: () => Date.parse('2026-12-20T01:00:00.000Z') });
    const { snapshot } = controller.register('tenant-a', { kind: 'job', jobId: 'job-1', expectedSnapshotDigest: 'dig-1', capturedAt: '2026-12-20T00:00:00.000Z' });

    expect((await controller.revalidateWatch('tenant-a', snapshot.watchId)).snapshot.state).toBe('current');
    expect((await controller.revalidateWatch('tenant-a', snapshot.watchId)).snapshot.state).toBe('withdrawn');
    expect((await controller.revalidateWatch('tenant-a', snapshot.watchId)).snapshot.state).toBe('withdrawn');
  });

  it('applies exponential backoff, skips during window, exhausts at 3 failures, and resets explicitly', async () => {
    let clock = 1_000_000;
    const readJobStatus = vi.fn(async () => { throw new Error('upstream unavailable'); });
    const controller = createContinuousAssurance({ readJobStatus }, { now: () => clock, baseBackoffMs: 1_000, maxBackoffMs: 4_000, maxConsecutiveFailures: 3 });
    const { snapshot } = controller.register('tenant-a', { kind: 'job', jobId: 'job-x', expectedSnapshotDigest: 'd1', capturedAt: new Date(clock).toISOString() });

    const f1 = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(f1.snapshot.state).toBe('backoff');
    expect(f1.snapshot.nextRetryAtMs).toBe(clock + 1_000);
    expect(f1.snapshot.recommendationUsable).toBe(false);

    const skipped = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(skipped.skippedReason).toBe('BACKOFF_ACTIVE');
    expect(readJobStatus).toHaveBeenCalledTimes(1);

    clock += 1_000;
    const f2 = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(f2.snapshot.state).toBe('backoff');
    expect(f2.snapshot.nextRetryAtMs).toBe(clock + 2_000);

    clock += 2_000;
    const f3 = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(f3.snapshot.state).toBe('exhausted');

    const exhausted = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(exhausted.skippedReason).toBe('EXHAUSTED');
    expect(readJobStatus).toHaveBeenCalledTimes(3);

    expect(controller.resetWatch('tenant-a', snapshot.watchId)?.state).toBe('pending');
    expect(controller.get('tenant-a', snapshot.watchId)?.consecutiveFailures).toBe(0);
  });

  it('keeps backoff enforced when the injected jitter is not a finite number', async () => {
    const clock = 5_000_000;
    const readJobStatus = vi.fn(async () => { throw new Error('upstream unavailable'); });
    const controller = createContinuousAssurance({ readJobStatus }, { now: () => clock, jitter: () => Number.NaN });
    const { snapshot } = controller.register('tenant-a', { kind: 'job', jobId: 'job-j', expectedSnapshotDigest: 'd1', capturedAt: new Date(clock).toISOString() });
    const first = await controller.revalidateWatch('tenant-a', snapshot.watchId);
    expect(first.snapshot.state).toBe('backoff');
    expect(Number.isFinite(first.snapshot.nextRetryAtMs)).toBe(true);
    expect(first.snapshot.nextRetryAtMs).toBe(clock + 1_000);
    expect((await controller.revalidateWatch('tenant-a', snapshot.watchId)).skippedReason).toBe('BACKOFF_ACTIVE');
    expect(readJobStatus).toHaveBeenCalledTimes(1);
  });

  it('drops late cancelled responses and times out hung checks fail-closed', async () => {
    let finish!: (value: { state: string; snapshotDigest: string | null; resultDigest: string | null }) => void;
    const controller = createContinuousAssurance({
      readJobStatus: () => new Promise((res) => { finish = res; }),
    }, { now: () => Date.parse('2026-12-20T01:00:00.000Z'), checkTimeoutMs: 25 });

    const { snapshot } = controller.register('tenant-a', { kind: 'job', jobId: 'job-c', expectedSnapshotDigest: 'd1', capturedAt: '2026-12-20T00:00:00.000Z' });
    const pending = controller.revalidateWatch('tenant-a', snapshot.watchId);
    controller.cancelWatch('tenant-a', snapshot.watchId);
    finish({ state: 'complete', snapshotDigest: 'd1', resultDigest: 'r1' });
    const cancelled = await pending;
    expect(cancelled.skippedReason).toBe('CANCELLED');
    expect(cancelled.snapshot.state).toBe('cancelled');
    expect(cancelled.snapshot.recommendationUsable).toBe(false);

    const timedOut = createContinuousAssurance({
      readJobStatus: () => new Promise(() => {}),
    }, { now: () => Date.parse('2026-12-20T01:00:00.000Z'), checkTimeoutMs: 20 });
    const reg = timedOut.register('tenant-a', { kind: 'job', jobId: 'job-t', expectedSnapshotDigest: 'd1', capturedAt: '2026-12-20T00:00:00.000Z' });
    const res = await timedOut.revalidateWatch('tenant-a', reg.snapshot.watchId);
    expect(res.snapshot.state).toBe('backoff');
    expect(res.snapshot.reasons[0]).toMatch(/exceeded 20 ms deadline/);
  });

  it('enforces hard watch, tenant, and batch bounds fail-closed', async () => {
    const controller = createContinuousAssurance({}, { maxWatchesPerTenant: 2, maxTenants: 2, maxBatchSize: 1 });
    controller.register('t1', { kind: 'job', jobId: 'j1', expectedSnapshotDigest: 'd1', capturedAt: '2026-12-20T00:00:00.000Z' });
    controller.register('t1', { kind: 'job', jobId: 'j2', expectedSnapshotDigest: 'd2', capturedAt: '2026-12-20T00:00:00.000Z' });
    expect(() => controller.register('t1', { kind: 'job', jobId: 'j3', expectedSnapshotDigest: 'd3', capturedAt: '2026-12-20T00:00:00.000Z' })).toThrow(/Maximum tracked watches/);
    controller.register('t2', { kind: 'job', jobId: 'j1', expectedSnapshotDigest: 'd1', capturedAt: '2026-12-20T00:00:00.000Z' });
    expect(() => controller.register('t3', { kind: 'job', jobId: 'j1', expectedSnapshotDigest: 'd1', capturedAt: '2026-12-20T00:00:00.000Z' })).toThrow(/Maximum tracked tenants/);
    await expect(controller.revalidateBatch('t1')).rejects.toMatchObject({ code: 'ASSURANCE_BATCH_LIMIT' });
  });
});
