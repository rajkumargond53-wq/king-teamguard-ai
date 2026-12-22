import { describe, expect, it, vi } from 'vitest';
import {
  ACTIVATION_VARIABLE,
  ASSURANCE_KEY_PREFIXES,
  SCHEDULED_ASSURANCE_ENABLED,
  SCHEDULED_ASSURANCE_LIMITS,
  assertUnattendedIdentity,
  assuranceLeaseKey,
  assuranceOptInKey,
  assuranceWatchKey,
  createPersistentScheduledAssurance,
  createScheduledAssuranceCoordinator,
  detectSnapshotDrift,
  kvsAssuranceStore,
  scheduledAssuranceActivation,
  validateOptInPolicy,
} from '../../../../src/scheduled-assurance.js';
import { runTick } from '../../../../src/scheduled-assurance-handler.js';

const TENANT_A = 'tenant-aaa';
const TENANT_B = 'tenant-bbb';
const SITE_A = `ari:cloud:jira::site/${TENANT_A}`;
const SITE_B = `ari:cloud:jira::site/${TENANT_B}`;
const NOW_ISO = '2026-12-20T14:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const H4 = 'd'.repeat(64);
const H5 = 'e'.repeat(64);
const H6 = 'f'.repeat(64);

const adminA = { tenantId: TENANT_A, accountId: 'admin-a', verifiedGlobalAdmin: true };
const adminB = { tenantId: TENANT_B, accountId: 'admin-b', verifiedGlobalAdmin: true };
const projectAdminA = { tenantId: TENANT_A, accountId: 'proj-admin', verifiedGlobalAdmin: false };

function makeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT_A,
    sealedDigest: H1,
    receiptDigest: H2,
    dossierDigest: H3,
    forecastDigest: H4,
    accuracyDigest: H5,
    policyDigest: H6,
    calibrationState: 'reported',
    miscalibratedMethods: [],
    isSynthetic: false,
    runCount: 1000,
    capturedAt: NOW_ISO,
    ...overrides,
  };
}

describe('Phase D — Scheduled Autonomous Continuous Assurance (disabled by default)', () => {
  it('enforces default-OFF triple activation gate and refuses Staging/Production unconditionally', () => {
    expect(SCHEDULED_ASSURANCE_ENABLED).toBe(false);
    expect(SCHEDULED_ASSURANCE_LIMITS.asUserAllowedInTrigger).toBe(false);
    expect(SCHEDULED_ASSURANCE_LIMITS.asAppProductReadsAllowed).toBe(false);
    expect(SCHEDULED_ASSURANCE_LIMITS.autonomousExecutionAllowed).toBe(false);
    expect(SCHEDULED_ASSURANCE_LIMITS.expectedRunCount).toBe(1000);

    expect(scheduledAssuranceActivation({ env: {}, appContext: () => ({ environmentType: 'DEVELOPMENT' }) }).enabled).toBe(false);
    expect(scheduledAssuranceActivation({ env: { [ACTIVATION_VARIABLE]: 'true' }, appContext: () => ({ environmentType: 'DEVELOPMENT' }) }).enabled).toBe(false);
    expect(scheduledAssuranceActivation({ env: { [ACTIVATION_VARIABLE]: 'on' }, appContext: () => ({ environmentType: 'STAGING' }) }).enabled).toBe(false);
    expect(scheduledAssuranceActivation({ env: { [ACTIVATION_VARIABLE]: 'on' }, appContext: () => ({ environmentType: 'PRODUCTION' }) }).enabled).toBe(false);
    expect(scheduledAssuranceActivation({ env: { [ACTIVATION_VARIABLE]: 'on' }, appContext: () => { throw new Error('boom'); } }).enabled).toBe(false);
    expect(scheduledAssuranceActivation({ env: { [ACTIVATION_VARIABLE]: 'on' }, appContext: () => ({ environmentType: 'DEVELOPMENT' }) }).enabled).toBe(true);
  });

  it('refuses interactive asUser, unapproved asApp product reads, and invalid/mismatched tenant context in triggers', () => {
    expect(() => assertUnattendedIdentity({ installContext: SITE_A, usesAsUser: true })).toThrow(/UNATTENDED_AS_USER_FORBIDDEN|asUser/i);
    expect(() => assertUnattendedIdentity({ installContext: SITE_A, asUserClient: {} })).toThrow(/asUser/i);
    expect(() => assertUnattendedIdentity({ installContext: SITE_A, usesAsAppProductRead: true })).toThrow(/asApp/i);
    expect(() => assertUnattendedIdentity({ installContext: SITE_A, asAppClient: {} })).toThrow(/asApp/i);
    expect(() => assertUnattendedIdentity({ installContext: 'invalid' })).toThrow(/installContext/i);
    expect(() => assertUnattendedIdentity({ installContext: SITE_A, cloudId: TENANT_B })).toThrow(/installContext|match/i);

    expect(assertUnattendedIdentity({ installContext: SITE_A, cloudId: TENANT_A })).toEqual({
      tenantId: TENANT_A,
      executionMode: 'sealed-snapshot-only',
    });
  });

  it('requires verified global admin for opt-in and enforces project, interval, age, concurrency, and tenant caps', () => {
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: ['TG'] }, projectAdminA)).toThrow(/global Jira administrator/i);
    expect(() => validateOptInPolicy({ tenantId: TENANT_B, enabled: true, allowedProjectKeys: ['TG'] }, adminA)).toThrow(/match/i);
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: [] }, adminA)).toThrow(/at least one/i);
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: ['A', 'B', 'C', 'D', 'E', 'F'] }, adminA)).toThrow(/At most 5/i);
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: ['TG'], intervalMinutes: 5 }, adminA)).toThrow(/at least 60/i);
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: ['TG'], maxAgeHours: 500 }, adminA)).toThrow(/maxAgeHours/i);
    expect(() => validateOptInPolicy({ enabled: true, allowedProjectKeys: ['TG'], maxConcurrency: 2 }, adminA)).toThrow(/capped at 1/i);

    const valid = validateOptInPolicy({ enabled: true, allowedProjectKeys: ['TG', 'REL', 'TG'] }, adminA);
    expect(valid.allowedProjectKeys).toEqual(['REL', 'TG']);
    expect(valid.executionAuthorized).toBe(false);
  });

  it('stays disabled when platform gate is off or tenant has not opted in', async () => {
    const onAudit = vi.fn();
    const coord = createScheduledAssuranceCoordinator({
      activation: () => ({ enabled: false, environmentType: 'PRODUCTION' }),
      clock: () => NOW_MS,
      onAudit,
    });
    const res = await coord.runScheduledTick({ installContext: SITE_A });
    expect(res).toMatchObject({ ok: false, state: 'disabled', code: 'SCHEDULED_ASSURANCE_DISABLED', executionAuthorized: false });

    const devCoord = createScheduledAssuranceCoordinator({
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => NOW_MS,
      onAudit,
    });
    const noOptIn = await devCoord.runScheduledTick({ installContext: SITE_A });
    expect(noOptIn).toMatchObject({ ok: false, state: 'disabled', code: 'TENANT_OPT_IN_DISABLED', executionAuthorized: false });
  });

  it('deduplicates watches, rejects 10,000-iteration snapshots, enforces tenant isolation, and detects drift cleanly', async () => {
    const logs: unknown[] = [];
    let latest = makeSnapshot();
    const coord = createScheduledAssuranceCoordinator({
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => NOW_MS,
      readLatestSealedSnapshot: async () => latest,
      onAudit: (entry: unknown) => logs.push(entry),
    });

    coord.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'] });
    coord.configureOptIn(adminB, { enabled: true, allowedProjectKeys: ['TG'] });

    // Reject adaptive 10,000 iterations
    expect(() => coord.registerSealedWatch(adminA, { projectKey: 'TG', snapshot: makeSnapshot({ runCount: 10_000 }) })).toThrow(/1000-iteration/i);
    // Reject cross-tenant snapshot
    expect(() => coord.registerSealedWatch(adminA, { projectKey: 'TG', snapshot: makeSnapshot({ tenantId: TENANT_B }) })).toThrow(/match/i);

    const first = coord.registerSealedWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot() });
    const dup = coord.registerSealedWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot() });
    expect(first.deduplicated).toBe(false);
    expect(dup.deduplicated).toBe(true);
    expect(dup.watch.watchId).toBe(first.watch.watchId);

    // Tenant B cannot see or cancel Tenant A's watch
    expect(coord.getStatus(adminB).watchCount).toBe(0);
    expect(coord.cancelWatch(adminB, first.watch.watchId)).toEqual({ ok: false, code: 'WATCH_NOT_FOUND' });

    // Matching fresh snapshot -> current
    const okTick = await coord.runScheduledTick({ installContext: SITE_A });
    expect(okTick.ok).toBe(true);
    expect(okTick.results[0]).toMatchObject({ state: 'current', recommendationUsable: true, executionAuthorized: false });

    // Drift on receiptDigest + newly live miscalibration
    latest = makeSnapshot({ receiptDigest: '0'.repeat(64), miscalibratedMethods: ['hybrid'] });
    const driftTick = await coord.runScheduledTick({ installContext: SITE_A });
    expect(driftTick.results[0]).toMatchObject({
      state: 'drift-detected',
      recommendationUsable: false,
      executionAuthorized: false,
    });
    expect(driftTick.results[0].driftCodes).toEqual(expect.arrayContaining(['RECEIPT_DIGEST_DRIFT', 'NEW_LIVE_MISCALIBRATION']));

    // Synthetic miscalibration MUST NOT trigger drift
    expect(detectSnapshotDrift(makeSnapshot(), makeSnapshot({ isSynthetic: true, miscalibratedMethods: ['hybrid'] })).drifted).toBe(false);

    // Zero raw titles/secrets in structured logs
    expect(JSON.stringify(logs)).not.toContain('Bearer');
    expect(JSON.stringify(logs)).not.toContain('summary');
  });

  it('withdraws stale/future snapshots, enforces concurrency cap, applies exponential backoff, exhausts at 3 failures, and drops cancelled late ticks', async () => {
    let nowMs = NOW_MS;
    let mode: 'stale' | 'future' | 'fail' | 'slow-ok' = 'stale';
    let resolveSlow!: (v: Record<string, unknown> | null) => void;

    const coord = createScheduledAssuranceCoordinator({
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => nowMs,
      readLatestSealedSnapshot: async () => {
        if (mode === 'stale') return makeSnapshot({ capturedAt: '2026-12-01T00:00:00.000Z' });
        if (mode === 'future') return makeSnapshot({ capturedAt: '2026-12-20T15:00:00.000Z' });
        if (mode === 'fail') throw new Error('STORE_READ_ERROR');
        return new Promise((resolve) => { resolveSlow = resolve; }) as Promise<Record<string, unknown> | null>;
      },
      onAudit: () => {},
    });

    coord.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'], maxAgeHours: 24 });
    const { watch } = coord.registerSealedWatch(adminA, { projectKey: 'TG', snapshot: makeSnapshot() });

    const staleTick = await coord.runScheduledTick({ installContext: SITE_A });
    expect(staleTick.results[0]).toMatchObject({ state: 'withdrawn', driftCodes: ['STALE_LATEST'], recommendationUsable: false });

    mode = 'future';
    const futureTick = await coord.runScheduledTick({ installContext: SITE_A });
    expect(futureTick.results[0]).toMatchObject({ state: 'withdrawn', driftCodes: ['STALE_LATEST'], recommendationUsable: false });

    // Backoff 1 s -> 2 s -> exhausted at 3rd consecutive failure
    mode = 'fail';
    const f1 = await coord.runScheduledTick({ installContext: SITE_A });
    expect(f1.results[0]).toMatchObject({ state: 'backoff', consecutiveFailures: 1, nextRetryAtMs: NOW_MS + 1_000 });
    // Before backoff expires, stays in backoff without incrementing failures
    const f1Skip = await coord.runScheduledTick({ installContext: SITE_A });
    expect(f1Skip.results[0].consecutiveFailures).toBe(1);

    nowMs += 1_000;
    const f2 = await coord.runScheduledTick({ installContext: SITE_A });
    expect(f2.results[0]).toMatchObject({ state: 'backoff', consecutiveFailures: 2, nextRetryAtMs: nowMs + 2_000 });

    nowMs += 2_000;
    const f3 = await coord.runScheduledTick({ installContext: SITE_A });
    expect(f3.results[0]).toMatchObject({ state: 'exhausted', consecutiveFailures: 3, recommendationUsable: false });

    // Register fresh watch for concurrency + cancellation test
    const second = coord.registerSealedWatch(adminA, { projectKey: 'TG', kind: 'history', snapshot: makeSnapshot({ sealedDigest: '1'.repeat(64) }) });
    mode = 'slow-ok';
    const inFlight = coord.runScheduledTick({ installContext: SITE_A });
    // Second concurrent tick MUST be refused by concurrency cap = 1
    const busy = await coord.runScheduledTick({ installContext: SITE_A });
    expect(busy).toMatchObject({ ok: false, state: 'busy', code: 'CONCURRENCY_LIMIT_REACHED' });

    // Cancel while in flight; resolving late result MUST be dropped
    coord.cancelWatch(adminA, second.watch.watchId);
    resolveSlow(makeSnapshot({ sealedDigest: '1'.repeat(64) }));
    const finished = await inFlight;
    const cancelledWatch = finished.results.find((r: any) => r.watchId === second.watch.watchId);
    expect(cancelledWatch).toMatchObject({ state: 'cancelled', recommendationUsable: false, executionAuthorized: false });
    expect(watch.watchId).not.toBe(second.watch.watchId);
  });
});

function createMemoryKvs() {
  const map = new Map<string, { value: any; expiresAt: number | null }>();
  const client = {
    async get(key: string) {
      return map.get(key)?.value ?? undefined;
    },
    async set(key: string, value: any, opts?: any) {
      if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && map.has(key)) {
        throw new Error('KEY_ALREADY_EXISTS');
      }
      map.set(key, {
        value: structuredClone(value),
        expiresAt: opts?.ttl?.value ? Date.now() + opts.ttl.value * 1000 : null,
      });
    },
    async delete(key: string) {
      map.delete(key);
    },
    query() {
      let prefix = '';
      let lim = 100;
      const builder = {
        where(_field: string, cond: any) {
          prefix = cond.prefix;
          return builder;
        },
        limit(n: number) {
          lim = n;
          return builder;
        },
        cursor(_c: string) {
          return builder;
        },
        async getMany() {
          const results = [...map.entries()]
            .filter(([k]) => k.startsWith(prefix))
            .slice(0, lim)
            .map(([key, entry]) => ({ key, value: entry.value }));
          return { results, nextCursor: undefined };
        },
      };
      return builder;
    },
  };
  const where = { beginsWith: (prefix: string) => ({ prefix }) };
  return { map, store: kvsAssuranceStore(client as any, where as any) };
}

describe('Phase D persistent cross-invocation KVS infrastructure', () => {
  it('uses dedicated tenant-hashed namespaces, deduplicates persistently, and keeps hourly handler OFF by default', async () => {
    const { map, store } = createMemoryKvs();
    const inv1 = createPersistentScheduledAssurance({
      store,
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => NOW_MS,
      onAudit: () => {},
    });
    const inv2 = createPersistentScheduledAssurance({
      store,
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => NOW_MS,
      onAudit: () => {},
    });

    await inv1.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'] });
    // Separate invocation sees persisted opt-in under hashed namespace (no raw tenant ID in key!)
    const optKey = assuranceOptInKey(TENANT_A);
    expect(optKey.startsWith(ASSURANCE_KEY_PREFIXES.optIn)).toBe(true);
    expect(optKey).not.toContain(TENANT_A);
    expect((await inv2.getStatus(adminA)).tenantOptInEnabled).toBe(true);

    const w1 = await inv1.sealAndRegisterWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot() });
    const w2 = await inv2.sealAndRegisterWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot() });
    expect(w1.deduplicated).toBe(false);
    expect(w2.deduplicated).toBe(true);
    expect(w2.watch.watchId).toBe(w1.watch.watchId);

    // Non-admin CANNOT configure or disable opt-in
    await expect(inv2.configureOptIn(projectAdminA, { enabled: true, allowedProjectKeys: ['TG'] })).rejects.toThrow(/global Jira administrator/i);
    await expect(inv2.disableOptIn(projectAdminA)).rejects.toThrow(/global Jira administrator/i);

    // Tenant B cannot see or cancel Tenant A's persisted watch
    expect((await inv2.getStatus(adminB)).watchCount).toBe(0);
    expect(await inv2.cancelWatch(adminB, w1.watch.watchId)).toEqual({ ok: false, code: 'WATCH_NOT_FOUND' });

    // Oversized KVS value (> 200 KiB) refused fail-closed
    await expect(store.set('assurance-optin:oversize', { blob: 'x'.repeat(210 * 1024) })).rejects.toThrow(/exceeds/i);

    // Hourly trigger handler stays disabled by default with honest sealed-snapshot-only flags
    const handlerRes = await runTick({}, { installContext: SITE_A, cloudId: TENANT_A });
    expect(handlerRes).toMatchObject({
      ok: false,
      state: 'disabled',
      code: 'SCHEDULED_ASSURANCE_DISABLED',
      monitoringMode: 'sealed-snapshot-only',
      liveSourceDriftChecked: false,
      executionAuthorized: false,
    });
    expect([...map.keys()].every((k) => k.startsWith('assurance-'))).toBe(true);
  });

  it('enforces persistent concurrency leases, owner-token release, cross-invocation generation drop, persistent backoff/exhaustion, and honest freshness vs live drift', async () => {
    const { store } = createMemoryKvs();
    let nowMs = NOW_MS;
    let shouldFail = false;
    let releaseRead!: () => void;
    let blockRead = false;

    const makeService = () => createPersistentScheduledAssurance({
      store,
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => nowMs,
      readLatestSnapshotOverride: async () => {
        if (blockRead) {
          await new Promise<void>((resolve) => { releaseRead = resolve; });
        }
        if (shouldFail) throw new Error('TRANSIENT_FAILURE');
        return makeSnapshot();
      },
      onAudit: () => {},
    });

    const svcA = makeService();
    const svcB = makeService();

    await svcA.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'], maxAgeHours: 24 });
    const { watch } = await svcA.sealAndRegisterWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot() });

    // Owner-token lease protection: wrong token cannot release an active lease
    const leaseKey = assuranceLeaseKey(TENANT_A);
    expect(await store.createLease(leaseKey, { token: 'owner-1', tenantId: TENANT_A }, 120)).toBe(true);
    expect(await store.createLease(leaseKey, { token: 'owner-2', tenantId: TENANT_A }, 120)).toBe(false);
    expect(await store.releaseLease(leaseKey, 'wrong-token')).toBe(false);
    expect((await svcB.runScheduledTick({ installContext: SITE_A })).code).toBe('CONCURRENCY_LIMIT_REACHED');
    expect(await store.releaseLease(leaseKey, 'owner-1')).toBe(true);

    // Cross-invocation backoff (1 s -> 2 s -> exhausted at 3rd) persists across fresh instances
    shouldFail = true;
    const f1 = await svcA.runScheduledTick({ installContext: SITE_A });
    expect(f1.results[0]).toMatchObject({ state: 'backoff', consecutiveFailures: 1, nextRetryAtMs: NOW_MS + 1_000, liveSourceDriftChecked: false });

    nowMs += 1_000;
    const f2 = await svcB.runScheduledTick({ installContext: SITE_A });
    expect(f2.results[0]).toMatchObject({ state: 'backoff', consecutiveFailures: 2, nextRetryAtMs: nowMs + 2_000 });

    nowMs += 2_000;
    const f3 = await svcA.runScheduledTick({ installContext: SITE_A });
    expect(f3.results[0]).toMatchObject({ state: 'exhausted', consecutiveFailures: 3, recommendationUsable: false });

    // Reset after human review, then verify cross-invocation cancellation drops in-flight tick write
    shouldFail = false;
    expect((await svcB.resetWatchFailures(adminA, watch.watchId)).ok).toBe(true);
    blockRead = true;
    const inFlight = svcA.runScheduledTick({ installContext: SITE_A });
    // Cancel from separate invocation B while A is mid-tick
    await new Promise((r) => setTimeout(r, 10));
    const cancelled = await svcB.cancelWatch(adminA, watch.watchId);
    expect(cancelled.ok).toBe(true);
    releaseRead();
    const tickDone = await inFlight;
    expect(tickDone.droppedStaleGeneration).toBe(1);
    const persisted = await store.get(assuranceWatchKey(TENANT_A, watch.watchId));
    expect(persisted.state).toBe('cancelled');
    expect(tickDone.liveSourceDriftChecked).toBe(false);
    expect(tickDone.monitoringMode).toBe('sealed-snapshot-only');

    // Global-admin disable stops subsequent ticks immediately
    await svcB.disableOptIn(adminA);
    const afterDisable = await svcA.runScheduledTick({ installContext: SITE_A });
    expect(afterDisable).toMatchObject({ ok: false, state: 'disabled', code: 'TENANT_OPT_IN_DISABLED' });
  });

  it('formats sub-hour stale snapshot ages with two decimal places without changing threshold logic', async () => {
    const { store } = createMemoryKvs();
    let nowMs = NOW_MS;
    const svc = createPersistentScheduledAssurance({
      store,
      activation: () => ({ enabled: true, environmentType: 'DEVELOPMENT' }),
      clock: () => nowMs,
      onAudit: () => {},
    });
    await svc.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'], maxAgeHours: 0.05 });
    const sealed = await svc.sealAndRegisterWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot({ capturedAt: new Date(nowMs).toISOString() }) });
    // Advance 55 minutes (0.92 h < 1 h, > 0.05 h limit)
    nowMs += 55 * 60_000;
    await svc.runScheduledTick({ installContext: SITE_A });
    const subHour = await store.get(assuranceWatchKey(TENANT_A, sealed.watch.watchId));
    expect(subHour.freshnessStatus).toBe('stale');
    expect(subHour.reasons[0]).toContain('Snapshot is 0.92 h old (limit 0.05 h).');

    // Advance past 1 hour (2.05 h >= 1 h) → integer hours
    const sealed2 = await svc.sealAndRegisterWatch(adminA, { projectKey: 'TG', kind: 'dossier', snapshot: makeSnapshot({ capturedAt: new Date(nowMs).toISOString(), receiptDigest: 'b'.repeat(64) }) });
    nowMs += 123 * 60_000;
    await svc.runScheduledTick({ installContext: SITE_A });
    const multiHour = await store.get(assuranceWatchKey(TENANT_A, sealed2.watch.watchId));
    expect(multiHour.freshnessStatus).toBe('stale');
    expect(multiHour.reasons[0]).toContain('Snapshot is 2 h old (limit 0.05 h).');
  });
});
