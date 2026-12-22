import { describe, expect, it } from 'vitest';
import {
  SERVER_SEALABLE_KINDS,
  assuranceCancelKey,
  assuranceWatchKey,
  buildServerSealedSnapshot,
  createPersistentScheduledAssurance,
  kvsAssuranceStore,
} from '../../../../src/scheduled-assurance.js';

// Independent security verification of the Phase D persistent service (Phases A–D review).
const TENANT_A = 'tenant-aaa';
const SITE_A = `ari:cloud:jira::site/${TENANT_A}`;
const NOW_MS = Date.parse('2026-12-20T14:00:00.000Z');
const NOW_ISO = new Date(NOW_MS).toISOString();
const H = (c: string) => c.repeat(64);
const adminA = { tenantId: TENANT_A, accountId: 'admin-a', verifiedGlobalAdmin: true };
const userA = { tenantId: TENANT_A, accountId: 'user-a' };

function memoryKvs() {
  const map = new Map<string, any>();
  const client = {
    async get(key: string) { return map.has(key) ? structuredClone(map.get(key)) : undefined; },
    async set(key: string, value: any, opts?: any) {
      if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && map.has(key)) throw new Error('KEY_ALREADY_EXISTS');
      map.set(key, structuredClone(value));
    },
    async delete(key: string) { map.delete(key); },
    query() {
      let prefix = ''; let lim = 100;
      const b: any = {
        where(_f: string, c: any) { prefix = c.prefix; return b; },
        limit(n: number) { lim = n; return b; },
        cursor() { return b; },
        async getMany() { return { results: [...map.keys()].filter((k) => k.startsWith(prefix)).slice(0, lim).map((key) => ({ key })), nextCursor: undefined }; },
      };
      return b;
    },
  };
  return { map, store: kvsAssuranceStore(client as any, { beginsWith: (prefix: string) => ({ prefix }) } as any) };
}

const receiptReader = (digest = H('2')) => async () => ({ ok: true, receiptState: 'complete', receiptDigest: digest, capturedAt: NOW_ISO, runCount: 1000 });

async function sealedReceipt(projectKey = 'TG', digest = H('2')) {
  return buildServerSealedSnapshot({ tenantId: TENANT_A, projectKey, kind: 'receipt', readers: { readReceipt: receiptReader(digest) } });
}

describe('Phase D security — server-only sealing', () => {
  it('builds snapshots only from server reads, for receipt and history kinds only', async () => {
    expect(SERVER_SEALABLE_KINDS).toEqual(['receipt', 'history']);
    const a = await sealedReceipt();
    const b = await sealedReceipt();
    expect(a).toMatchObject({ tenantId: TENANT_A, projectKey: 'TG', kind: 'receipt', receiptDigest: H('2'), isSynthetic: false, sealedBy: 'server-asUser' });
    expect(a.sealedDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(a.sealedDigest).toBe(b.sealedDigest);
    // Digest is bound to tenant and project, so a snapshot cannot be replayed into another one.
    const other = await buildServerSealedSnapshot({ tenantId: 'tenant-bbb', projectKey: 'TG', kind: 'receipt', readers: { readReceipt: receiptReader() } });
    expect(other.sealedDigest).not.toBe(a.sealedDigest);

    // Page-built kinds (dossier/release/job) cannot be sealed: their digests come from the browser.
    for (const kind of ['dossier', 'release', 'job']) {
      await expect(buildServerSealedSnapshot({ tenantId: TENANT_A, projectKey: 'TG', kind, readers: {} })).rejects.toMatchObject({ code: 'KIND_NOT_SERVER_SEALABLE' });
    }
    // Incomplete or refused server evidence is never sealed.
    for (const r of [{ ok: false, code: 'PROJECT_ACCESS_DENIED' }, { ok: true, receiptState: 'partial', receiptDigest: H('2'), capturedAt: NOW_ISO }, { ok: true, receiptState: 'complete', receiptDigest: 'nope', capturedAt: NOW_ISO }]) {
      await expect(buildServerSealedSnapshot({ tenantId: TENANT_A, projectKey: 'TG', kind: 'receipt', readers: { readReceipt: async () => r } })).rejects.toMatchObject({ code: 'SERVER_EVIDENCE_UNAVAILABLE' });
    }
    // History seals only a computed, complete live read; partial or synthetic history abstains.
    for (const summary of [{ state: 'partial', capturedAt: NOW_ISO, forecastDigest: H('4') }, { state: 'synthetic', capturedAt: NOW_ISO, forecastDigest: H('4') }]) {
      await expect(buildServerSealedSnapshot({ tenantId: TENANT_A, projectKey: 'TG', kind: 'history', readers: { readHistory: async () => ({ ok: true, summary }) } })).rejects.toMatchObject({ code: 'SERVER_EVIDENCE_UNAVAILABLE' });
    }
    const hist = await buildServerSealedSnapshot({ tenantId: TENANT_A, projectKey: 'TG', kind: 'history', readers: { readHistory: async () => ({ ok: true, summary: {
      state: 'computed', capturedAt: NOW_ISO, forecastDigest: H('4'), accuracyDigest: H('5'), calibrationState: 'reported', miscalibratedMethods: ['hybrid'], runCount: 1000,
    } }) } });
    expect(hist).toMatchObject({ forecastDigest: H('4'), accuracyDigest: H('5'), calibrationState: 'reported', miscalibratedMethods: ['hybrid'], isSynthetic: false });
  });
});

describe('Phase D security — cancellation, authorization and status visibility', () => {
  it('a cancel that lands between the tick generation check and its write is not resurrected', async () => {
    const { store } = memoryKvs();
    const svcB = createPersistentScheduledAssurance({ store, activation: { enabled: true }, clock: () => NOW_MS, onAudit: () => {} });
    await svcB.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG'] });
    const { watch } = await svcB.sealAndRegisterWatch(userA, { projectKey: 'TG', kind: 'receipt', snapshot: await sealedReceipt() });
    const watchKey = assuranceWatchKey(TENANT_A, watch.watchId);

    // Tick A's store: on its own write of the watch, a concurrent cancel from invocation B completes first.
    let armed = true;
    const racing = {
      ...store,
      async set(key: string, value: any, ttl?: number) {
        if (armed && key === watchKey && value?.state !== 'cancelled') {
          armed = false;
          expect((await svcB.cancelWatch(userA, watch.watchId)).ok).toBe(true);
        }
        return store.set(key, value, ttl);
      },
    };
    const svcA = createPersistentScheduledAssurance({
      store: racing as any, activation: { enabled: true }, clock: () => NOW_MS, onAudit: () => {},
      readLatestSnapshotOverride: async () => sealedReceipt(),
    });
    const tick = await svcA.runScheduledTick({ installContext: SITE_A });
    expect(armed).toBe(false);
    const persisted = await store.get(watchKey);
    expect(persisted.state).toBe('cancelled');
    expect(tick.droppedStaleGeneration).toBe(1);
    expect(tick.results[0]).toMatchObject({ state: 'cancelled', recommendationUsable: false });
    // Later ticks skip it, and failure reset cannot revive it.
    const next = await svcA.runScheduledTick({ installContext: SITE_A });
    expect(next.results).toEqual([]);
    expect(await svcB.resetWatchFailures(userA, watch.watchId)).toEqual({ ok: false, code: 'WATCH_CANCELLED' });
    expect(await store.get(assuranceCancelKey(TENANT_A, watch.watchId))).toMatchObject({ watchId: watch.watchId });
  });

  it('cancel requires access to the watch project; status shows only projects the caller can browse', async () => {
    const { store } = memoryKvs();
    const svc = createPersistentScheduledAssurance({ store, activation: { enabled: false }, clock: () => NOW_MS, onAudit: () => {} });
    await svc.configureOptIn(adminA, { enabled: true, allowedProjectKeys: ['TG', 'HR'] });
    const tg = await svc.sealAndRegisterWatch(userA, { projectKey: 'TG', kind: 'receipt', snapshot: await sealedReceipt('TG') });
    const hr = await svc.sealAndRegisterWatch(userA, { projectKey: 'HR', kind: 'receipt', snapshot: await sealedReceipt('HR') });

    const denied = Object.assign(new Error('A selected project is no longer available to your Jira account.'), { code: 'PROJECT_ACCESS_DENIED' });
    const onlyTg = async (key: string) => { if (key !== 'TG') throw denied; };
    await expect(svc.cancelWatch(userA, hr.watch.watchId, { authorizeProject: onlyTg })).rejects.toMatchObject({ code: 'PROJECT_ACCESS_DENIED' });
    expect((await store.get(assuranceWatchKey(TENANT_A, hr.watch.watchId))).state).toBe('pending');
    expect(await store.get(assuranceCancelKey(TENANT_A, hr.watch.watchId))).toBeNull();
    expect((await svc.cancelWatch(userA, tg.watch.watchId, { authorizeProject: onlyTg })).ok).toBe(true);

    const checked: string[] = [];
    const status = await svc.getStatus(userA, { canViewProject: async (key: string) => { checked.push(key); return key === 'TG'; } });
    expect(status.watches.map((w: any) => w.projectKey)).toEqual(['TG']);
    expect(status.withheldWatchCount).toBe(1);
    expect(status.allowedProjectKeys).toEqual(['TG']);
    expect(status.withheldProjectKeyCount).toBe(1);
    expect(JSON.stringify(status)).not.toContain('HR');
    // One permission read per distinct project, not per watch.
    expect(checked.sort()).toEqual(['HR', 'TG']);
    // A failing permission read withholds rather than reveals.
    const failing = await svc.getStatus(userA, { canViewProject: async () => { throw new Error('Jira down'); } });
    expect(failing.watchCount).toBe(0);
    expect(failing.allowedProjectKeys).toEqual([]);
  });
});
