import { describe, expect, it } from 'vitest';
import { ForgeStorageDiagnosticService } from '../../../src/governance/storage-diagnostics';
import type { GovernanceActor } from '../../../src/governance/contracts';

type Row = { tenantId: string; recordType: string; revision?: number; payload: Record<string, unknown> };
class DiagnosticStore {
  rows = new Map<string, Row>();
  operations = 0;
  failAt: number | null = null;
  entity<T>() { return { get: async (key: string) => structuredClone((this.rows.get(key) ?? null) as T | null) }; }
  transact() {
    const ops: Array<{ kind: 'set' | 'check' | 'delete'; key: string; value?: Row; condition?: any }> = [];
    const tx: any = {
      set: (key: string, value: Row, condition: any, _ttl?: any) => { ops.push({ kind: 'set', key, value: structuredClone(value), condition }); return tx; },
      check: (key: string, condition: any) => { ops.push({ kind: 'check', key, condition }); return tx; },
      delete: (key: string, condition?: any) => { ops.push({ kind: 'delete', key, condition }); return tx; },
      execute: async () => {
        this.operations++;
        if (this.operations === this.failAt) throw new Error('storage failure fixture');
        for (const op of ops) {
          const current = this.rows.get(op.key); const clauses = op.condition?.conditions?.filters?.() ?? [];
          for (const clause of clauses) {
            const actual = current?.[clause.property as keyof Row];
            if (clause.condition === 'NOT_EXISTS' && actual !== undefined) throw new Error('condition conflict');
            if (clause.condition === 'EQUAL_TO' && actual !== clause.values[0]) throw new Error('condition conflict');
          }
        }
        const next = new Map(this.rows);
        for (const op of ops) {
          if (op.kind === 'set') next.set(op.key, structuredClone(op.value!));
          if (op.kind === 'delete') next.delete(op.key);
        }
        this.rows = next;
      },
    };
    return tx;
  }
}

const actor: GovernanceActor = { tenantId: 'tenant-a', accountId: 'admin-a' };
const binding = { tenantId: 'tenant-a', accountId: 'admin-a', environmentId: 'development', installationId: 'installation-a', installContext: 'ari:cloud:ecosystem::installation/example' };

describe('live storage diagnostic protocol', () => {
  it('persists a bounded marker across two invocations, verifies it, and removes only diagnostic artifacts', async () => {
    const store = new DiagnosticStore(); store.rows.set('unrelated:record', { tenantId: 'tenant-a', recordType: 'business-record', revision: 1, payload: { retained: true } }); const service = new ForgeStorageDiagnosticService(store as never);
    const started = await service.begin(actor, binding); expect(started.state).toBe('awaiting-independent-read');
    expect([...store.rows.values()].filter((row) => row.recordType.startsWith('diagnostic-'))).toHaveLength(6);
    const receipt = await service.complete(actor, binding, started.diagnosticId);
    expect(receipt).toMatchObject({ status: 'verified', tenantId: 'tenant-a', environmentId: 'development', installationId: 'installation-a' });
    expect(Object.keys(receipt.checks)).toHaveLength(13);
    expect(await service.getVerifiedReceipt(binding, started.diagnosticId)).toEqual(receipt);
    expect(store.rows.size).toBe(3); // expiring rate bucket, retained receipt, and unrelated record
    expect(store.rows.get('unrelated:record')?.payload.retained).toBe(true);
    expect([...store.rows.values()].filter((row) => row.recordType.startsWith('diagnostic-') && !['diagnostic-session', 'diagnostic-rate'].includes(row.recordType))).toHaveLength(0);
  });

  it('rejects receipt forgery, tenant/install substitution, replay, and incomplete second invocations', async () => {
    const store = new DiagnosticStore(); const service = new ForgeStorageDiagnosticService(store as never);
    await expect(service.complete(actor, binding, '00000000-0000-0000-0000-000000000000')).rejects.toMatchObject({ code: 'DIAGNOSTIC_RECORD_MISSING' });
    const started = await service.begin(actor, binding); const receipt = await service.complete(actor, binding, started.diagnosticId);
    expect(await service.getVerifiedReceipt({ ...binding, installationId: 'other-install' }, receipt.diagnosticId)).toBeNull();
    await expect(service.complete(actor, binding, started.diagnosticId)).rejects.toMatchObject({ code: 'DIAGNOSTIC_INCOMPLETE' });
  });

  it('rejects concurrent starts under the installation rate limiter', async () => {
    const service = new ForgeStorageDiagnosticService(new DiagnosticStore() as never);
    const results = await Promise.allSettled([service.begin(actor, binding), service.begin(actor, binding)]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((item) => item.status === 'rejected')).toHaveLength(1);
  });

  it('fails closed when records are changed between invocations', async () => {
    const store = new DiagnosticStore(); const service = new ForgeStorageDiagnosticService(store as never);
    const started = await service.begin(actor, binding);
    const session = [...store.rows].find(([, row]) => row.recordType === 'diagnostic-session')!;
    session[1].payload.state = 'tampered'; store.rows.set(session[0], session[1]);
    await expect(service.complete(actor, binding, started.diagnosticId)).rejects.toMatchObject({ code: 'DIAGNOSTIC_INCOMPLETE' });
  });

  it('rejects expired diagnostic sessions and expired receipts', async () => {
    let now = new Date('2026-12-13T00:00:00.000Z'); const store = new DiagnosticStore();
    const service = new ForgeStorageDiagnosticService(store as never, () => new Date(now), () => now.getTime());
    const started = await service.begin(actor, binding); now = new Date(now.getTime() + 11 * 60_000);
    await expect(service.complete(actor, binding, started.diagnosticId)).rejects.toMatchObject({ code: 'DIAGNOSTIC_BINDING_MISMATCH' });
    const next = await service.begin(actor, binding); const receipt = await service.complete(actor, binding, next.diagnosticId);
    now = new Date(now.getTime() + 16 * 60_000);
    expect(await service.getVerifiedReceipt(binding, receipt.diagnosticId)).toBeNull();
  });

  it('never issues a receipt after a storage failure during a diagnostic batch', async () => {
    const store = new DiagnosticStore(); store.failAt = 4; const service = new ForgeStorageDiagnosticService(store as never);
    await expect(service.begin(actor, binding)).rejects.toMatchObject({ code: 'DIAGNOSTIC_CHECK_FAILED' });
    const session = [...store.rows.values()].find((row) => row.recordType === 'diagnostic-session');
    expect(session?.payload.state).toBe('running');
  });

  it('detects receipt field tampering and rejects cross-tenant lookup', async () => {
    const store = new DiagnosticStore(); const service = new ForgeStorageDiagnosticService(store as never);
    const started = await service.begin(actor, binding); const receipt = await service.complete(actor, binding, started.diagnosticId);
    const sessionEntry = [...store.rows].find(([, row]) => row.recordType === 'diagnostic-session')!;
    const tampered = sessionEntry[1]; ((tampered.payload.receipt as any).elapsedMs as number) += 1; store.rows.set(sessionEntry[0], tampered);
    expect(await service.getVerifiedReceipt(binding, receipt.diagnosticId)).toBeNull();
    expect(await service.getVerifiedReceipt({ ...binding, tenantId: 'tenant-b' }, receipt.diagnosticId)).toBeNull();
  });
});

it('passes TTL in Forge transaction options and withholds a receipt if cleanup leaves a diagnostic record', async () => {
  const store = new DiagnosticStore();
  const service = new ForgeStorageDiagnosticService(store as never);
  const original = store.transact.bind(store);
  const ttls: unknown[] = [];
  let skipDeletion = false;
  store.transact = () => {
    const tx = original();
    const set = tx.set;
    const remove = tx.delete;
    tx.set = (key: string, value: Row, entity: unknown, options?: { ttl?: unknown }) => {
      ttls.push(options?.ttl);
      return set(key, value, entity, options);
    };
    tx.delete = (key: string, options: unknown) =>
      skipDeletion && key.startsWith('storage-diagnostic:claim:') ? tx : remove(key, options);
    return tx;
  };
  const started = await service.begin(actor, binding);
  expect(ttls).toContainEqual({ unit: 'MINUTES', value: 10 });
  expect(ttls).toContainEqual({ unit: 'HOURS', value: 24 });
  skipDeletion = true;
  await expect(service.complete(actor, binding, started.diagnosticId)).rejects.toMatchObject({ code: 'DIAGNOSTIC_CLEANUP_UNVERIFIED' });
  expect(await service.getVerifiedReceipt(binding, started.diagnosticId)).toBeNull();
});
