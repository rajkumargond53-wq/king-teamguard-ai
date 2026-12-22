import { expect, it, vi } from 'vitest';
import { canonicalDigest, verifyPagedLedger } from '../../../src/governance/core';
import type { AuditEvent, AuditLedger, GovernanceRepository } from '../../../src/governance/contracts';

function fixture(count = 131) {
  const tenantId = 'ledger-fixture';
  const events: AuditEvent[] = [];
  for (let index = 0; index < count; index++) {
    const body = { tenantId, sequence: index + 1, previousHash: events.at(-1)?.eventHash ?? '0'.repeat(64),
      decisionId: 'fixture', operationId: null, actorAccountId: null, eventType: 'PROPOSED', occurredAt: '2026-12-14T00:00:00.000Z',
      policyVersion: 'fixture', algorithmVersion: 'fixture', inputHash: 'a'.repeat(64), planHash: 'b'.repeat(64),
      before: null, after: null, outcome: 'fixture' };
    events.push({ ...body, eventHash: canonicalDigest(body) });
  }
  const head: AuditLedger = { tenantId, sequence: count, headHash: events.at(-1)?.eventHash ?? '0'.repeat(64) };
  const readHead = vi.fn(() => ({ ...head }));
  const list = vi.fn(async (tenant: string, cursor: number, limit: number) => {
    expect(tenant).toBe(tenantId);
    expect(limit).toBeLessThanOrEqual(25);
    const page = events.filter(event => event.sequence > cursor).slice(0, limit);
    return { events: page, nextSequence: page.length === limit ? page.at(-1)!.sequence : null };
  });
  const repository = {
    transact: async (tenant: string, fn: (tx: { getLedger: () => AuditLedger }) => Promise<unknown>) => {
      expect(tenant).toBe(tenantId);
      return fn({ getLedger: readHead });
    },
    listAuditEvents: list,
  } as unknown as GovernanceRepository;
  return { events, head, repository, list, readHead };
}

it('verifies more than 100 events across bounded pages with a stable head and a tail probe', async () => {
  const { head, repository, list, readHead } = fixture();
  expect(await verifyPagedLedger(repository, head.tenantId)).toMatchObject({
    valid: true, complete: true, sequence: 131, verifiedThrough: 131, headHash: head.headHash,
  });
  expect(list.mock.calls.map(([, cursor]) => cursor)).toEqual([0, 25, 50, 75, 100, 125, 131]);
  expect(readHead).toHaveBeenCalledTimes(2);
});

it('withholds verification for a changed head, a broken chain, or an over-budget scan', async () => {
  const changed = fixture();
  changed.readHead.mockReturnValueOnce(changed.head).mockReturnValue({ ...changed.head, sequence: changed.head.sequence + 1 });
  expect(await verifyPagedLedger(changed.repository, changed.head.tenantId)).toMatchObject({
    valid: false, complete: false, issue: expect.stringContaining('head changed'),
  });

  const tampered = fixture();
  tampered.events[25].outcome = 'changed after append';
  expect(await verifyPagedLedger(tampered.repository, tampered.head.tenantId)).toMatchObject({ valid: false, complete: false, verifiedThrough: 25 });

  const slow = fixture();
  const times = [0, 10_001];
  expect(await verifyPagedLedger(slow.repository, slow.head.tenantId, () => times.shift() ?? 10_001)).toMatchObject({
    valid: false, complete: false, verifiedThrough: 0, issue: expect.stringContaining('time budget'),
  });
  expect(slow.list).not.toHaveBeenCalled();

  const tooLong = fixture(1001);
  expect(await verifyPagedLedger(tooLong.repository, tooLong.head.tenantId)).toMatchObject({ valid: false, complete: false });
  expect(tooLong.list).not.toHaveBeenCalled();
});
