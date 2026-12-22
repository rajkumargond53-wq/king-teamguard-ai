import { randomUUID } from 'node:crypto';
import { Filter, FilterConditions } from '@forge/kvs';
import { canonicalDigest, GovernanceError, verifyLedger } from './core';
import type { AuditEvent, AuditLedger, GovernanceActor } from './contracts';

export const STORAGE_DIAGNOSTIC_VERSION = 'forge-storage-diagnostic-1.1.0';
export const STORAGE_IMPLEMENTATION_VERSION = 'forge-custom-entity-cas-2.0.0';
const ENTITY = 'governance';
// SDK 2.1.x takes set options separately from entity transaction conditions.
const SESSION_TTL = { unit: 'HOURS' as const, value: 24 };
const TEMP_TTL = { unit: 'MINUTES' as const, value: 10 };
const MAX_INVOCATION_MS = 4_500;
const REQUIRED_CHECKS = [
  'writeReadIntegrity', 'conditionalWrite', 'conditionalRejection', 'atomicity', 'failClosed',
  'concurrentConflict', 'duplicateReplayRejection', 'auditSequenceAndHashChain',
  'checkPresentMatch', 'checkAbsentNotExists', 'checkStaleRejection', 'checkCompoundCondition', 'conditionalDeleteRejection',
] as const;
type Entity = { tenantId: string; recordType: string; revision?: number; eventHash?: string; payload: Record<string, unknown> };
type Storage = {
  entity<T>(name: string): { get(key: string): Promise<T | null> };
  transact(): {
    set(key: string, value: unknown, entity: unknown, options?: { ttl: typeof TEMP_TTL | typeof SESSION_TTL }): any;
    check(key: string, options?: unknown): any;
    delete(key: string, options?: unknown): any;
    execute(): Promise<unknown>;
  };
};
export interface DiagnosticBinding { tenantId: string; accountId: string; environmentId: string; installationId: string; installContext: string }
export interface DiagnosticReceipt {
  schemaVersion: 'phase4b-storage-diagnostic-1.0.0'; diagnosticId: string; status: 'verified'; tenantId: string;
  environmentId: string; installationId: string; installContext: string; administratorId: string;
  diagnosticVersion: string; storageImplementationVersion: string; completedAt: string; expiresAt: string;
  elapsedMs: number; checks: Record<string, 'passed'>; digest: string; hashKind: 'unsigned SHA-256 integrity digest; not a digital signature';
}

const digestText = (s: string) => canonicalDigest(s);
const key = (kind: string, scope: string, id: string) => `storage-diagnostic:${kind}:${scope}:${id}`;
const absent = { entityName: ENTITY, conditions: new Filter<Entity>().and('revision', FilterConditions.notExists()) };
const revisionIs = (revision: number) => ({ entityName: ENTITY, conditions: new Filter<Entity>().and('revision', FilterConditions.equalTo(revision)) });
const stored = (binding: DiagnosticBinding, recordType: string, revision: number, payload: Record<string, unknown>, eventHash?: string): Entity => ({ tenantId: binding.tenantId, recordType, revision, ...(eventHash ? { eventHash } : {}), payload });
function assertBinding(value: unknown, binding: DiagnosticBinding, type: string): asserts value is Entity {
  if (!value || typeof value !== 'object') throw new GovernanceError('DIAGNOSTIC_RECORD_MISSING', 'Storage diagnostic record is unavailable.');
  const row = value as Entity;
  if (row.tenantId !== binding.tenantId || row.recordType !== type) throw new GovernanceError('DIAGNOSTIC_BINDING_MISMATCH', 'Storage diagnostic record binding is invalid.');
}
function assertWithinDeadline(started: number, clock: () => number): void {
  if (clock() - started > MAX_INVOCATION_MS) throw new GovernanceError('DIAGNOSTIC_DEADLINE', 'Storage diagnostic exceeded its safe execution deadline; no success receipt was issued.');
}

/** Two-invocation live KVS check. This never calls Jira mutation APIs or activates execution. */
export class ForgeStorageDiagnosticService {
  constructor(private readonly storage: Storage, private readonly now = () => new Date(), private readonly clock = () => Date.now()) {}

  async begin(actor: GovernanceActor, binding: DiagnosticBinding): Promise<{ diagnosticId: string; state: 'awaiting-independent-read' }> {
    const started = this.clock();
    this.validate(actor, binding);
    const scope = canonicalDigest({ tenantId: binding.tenantId, installationId: binding.installationId, environmentId: binding.environmentId, installContext: binding.installContext }).slice(0, 24);
    const diagnosticId = randomUUID();
    const sessionKey = key('session', scope, diagnosticId);
    const rateKey = key('rate', scope, Math.floor(this.now().getTime() / (10 * 60_000)).toString());
    const slotKey = key('slot', scope, diagnosticId);
    const probeKey = key('probe', scope, diagnosticId);
    const absentKey = key('absent', scope, diagnosticId);
    const claimKey = key('claim', scope, diagnosticId);
    const auditKey = key('audit', scope, diagnosticId);
    const bindHash = canonicalDigest({ ...binding, diagnosticId, diagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, storageImplementationVersion: STORAGE_IMPLEMENTATION_VERSION });
    const checks: Record<string, 'passed'> = {};
    try {
      await this.storage.transact().set(rateKey, stored(binding, 'diagnostic-rate', 1, { createdAt: this.now().toISOString() }), absent, { ttl: TEMP_TTL }).execute();
    } catch { throw new GovernanceError('DIAGNOSTIC_RATE_LIMIT', 'A storage diagnostic was already started for this installation in the current ten-minute window.'); }
    await this.storage.transact().set(sessionKey, stored(binding, 'diagnostic-session', 1, { diagnosticId, bindHash, state: 'running', startedAt: this.now().toISOString(), administratorId: actor.accountId }), absent, { ttl: SESSION_TTL }).execute();
    try {
      assertWithinDeadline(started, this.clock);
      const initial = stored(binding, 'diagnostic-slot', 0, { value: 'initial' });
      await this.storage.transact().set(slotKey, initial, absent, { ttl: TEMP_TTL }).execute();
      const read = await this.storage.entity<Entity>(ENTITY).get(slotKey);
      assertBinding(read, binding, 'diagnostic-slot');
      if (read.payload.value !== 'initial') throw new Error('read-back mismatch');
      checks.writeReadIntegrity = 'passed';
      assertWithinDeadline(started, this.clock);

      await this.storage.transact().set(slotKey, stored(binding, 'diagnostic-slot', 1, { value: 'updated' }), revisionIs(0), { ttl: TEMP_TTL }).execute();
      checks.conditionalWrite = 'passed';
      let staleRejected = false;
      try { await this.storage.transact().set(slotKey, stored(binding, 'diagnostic-slot', 2, { value: 'stale' }), revisionIs(0), { ttl: TEMP_TTL }).execute(); } catch { staleRejected = true; }
      const afterStale = await this.storage.entity<Entity>(ENTITY).get(slotKey);
      if (!staleRejected || afterStale?.revision !== 1 || afterStale.payload.value !== 'updated') throw new Error('stale conditional write was not rejected');
      checks.conditionalRejection = 'passed';

      let atomicRejected = false;
      try {
        await this.storage.transact()
          .set(slotKey, stored(binding, 'diagnostic-slot', 2, { value: 'must-not-commit' }), revisionIs(1), { ttl: TEMP_TTL })
          .set(sessionKey, stored(binding, 'diagnostic-session', 2, { diagnosticId, bindHash, state: 'must-not-commit' }), revisionIs(99), { ttl: SESSION_TTL })
          .execute();
      } catch { atomicRejected = true; }
      const afterAtomic = await this.storage.entity<Entity>(ENTITY).get(slotKey);
      const session = await this.storage.entity<Entity>(ENTITY).get(sessionKey);
      if (!atomicRejected || afterAtomic?.revision !== 1 || session?.revision !== 1) throw new Error('failed transaction was not all-or-nothing');
      checks.atomicity = 'passed'; checks.failClosed = 'passed';

      assertWithinDeadline(started, this.clock);
      const contenders = await Promise.allSettled([0, 1].map((index) => this.storage.transact().set(slotKey, stored(binding, 'diagnostic-slot', 2, { winner: index }), revisionIs(1), { ttl: TEMP_TTL }).execute()));
      const concurrent = await this.storage.entity<Entity>(ENTITY).get(slotKey);
      if (contenders.filter((result) => result.status === 'fulfilled').length !== 1 || contenders.filter((result) => result.status === 'rejected').length !== 1 || concurrent?.revision !== 2) throw new Error('concurrent CAS did not yield exactly one winner');
      checks.concurrentConflict = 'passed';

      await this.storage.transact().set(claimKey, stored(binding, 'diagnostic-claim', 1, { operationId: diagnosticId }), absent, { ttl: TEMP_TTL }).execute();
      let replayRejected = false;
      try { await this.storage.transact().set(claimKey, stored(binding, 'diagnostic-claim', 1, { operationId: diagnosticId }), absent, { ttl: TEMP_TTL }).execute(); } catch { replayRejected = true; }
      if (!replayRejected) throw new Error('duplicate operation was accepted');
      checks.duplicateReplayRejection = 'passed';

      // Verify transaction.check() semantics (present, absent, stale, compound) and conditional delete().
      // A no-op check(), a compound filter that drops attributes, or an unconditional delete() MUST fail.
      assertWithinDeadline(started, this.clock);
      const compoundHash = digestText(`compound:${diagnosticId}`);
      await this.storage.transact().set(slotKey, stored(binding, 'diagnostic-slot', 3, { winner: 'compound' }, compoundHash), revisionIs(2), { ttl: TEMP_TTL }).execute();
      const slotCompoundOk = {
        entityName: ENTITY,
        conditions: new Filter<Entity>()
          .and('revision', FilterConditions.equalTo(3))
          .and('tenantId', FilterConditions.equalTo(binding.tenantId))
          .and('recordType', FilterConditions.equalTo('diagnostic-slot'))
          .and('eventHash', FilterConditions.equalTo(compoundHash)),
      };
      await this.storage.transact()
        .check(slotKey, slotCompoundOk)
        .set(probeKey, stored(binding, 'diagnostic-probe', 1, { step: 'present-match' }), absent, { ttl: TEMP_TTL })
        .execute();
      const probe1 = await this.storage.entity<Entity>(ENTITY).get(probeKey);
      if (probe1?.revision !== 1) throw new Error('check() present match did not allow commit');
      checks.checkPresentMatch = 'passed';

      await this.storage.transact()
        .check(absentKey, absent)
        .set(probeKey, stored(binding, 'diagnostic-probe', 2, { step: 'absent-match' }), revisionIs(1), { ttl: TEMP_TTL })
        .execute();
      let presentRejectedAsAbsent = false;
      try {
        await this.storage.transact()
          .check(slotKey, absent)
          .set(probeKey, stored(binding, 'diagnostic-probe', 3, { step: 'must-fail-present' }), revisionIs(2), { ttl: TEMP_TTL })
          .execute();
      } catch { presentRejectedAsAbsent = true; }
      const probeAfterAbsent = await this.storage.entity<Entity>(ENTITY).get(probeKey);
      if (!presentRejectedAsAbsent || probeAfterAbsent?.revision !== 2) throw new Error('check() notExists did not reject a present key');
      checks.checkAbsentNotExists = 'passed';

      let staleCheckRejected = false;
      try {
        await this.storage.transact()
          .check(slotKey, revisionIs(2))
          .set(probeKey, stored(binding, 'diagnostic-probe', 3, { step: 'must-fail-stale' }), revisionIs(2), { ttl: TEMP_TTL })
          .execute();
      } catch { staleCheckRejected = true; }
      const probeAfterStaleCheck = await this.storage.entity<Entity>(ENTITY).get(probeKey);
      if (!staleCheckRejected || probeAfterStaleCheck?.revision !== 2) throw new Error('stale check() was not rejected (possible no-op check)');
      checks.checkStaleRejection = 'passed';

      let badHashRejected = false;
      try {
        await this.storage.transact()
          .check(slotKey, {
            entityName: ENTITY,
            conditions: new Filter<Entity>()
              .and('revision', FilterConditions.equalTo(3))
              .and('tenantId', FilterConditions.equalTo(binding.tenantId))
              .and('recordType', FilterConditions.equalTo('diagnostic-slot'))
              .and('eventHash', FilterConditions.equalTo('0'.repeat(64))),
          })
          .set(probeKey, stored(binding, 'diagnostic-probe', 3, { step: 'must-fail-hash' }), revisionIs(2), { ttl: TEMP_TTL })
          .execute();
      } catch { badHashRejected = true; }
      let badTenantRejected = false;
      try {
        await this.storage.transact()
          .check(slotKey, {
            entityName: ENTITY,
            conditions: new Filter<Entity>()
              .and('revision', FilterConditions.equalTo(3))
              .and('eventHash', FilterConditions.equalTo(compoundHash))
              .and('recordType', FilterConditions.equalTo('diagnostic-slot'))
              .and('tenantId', FilterConditions.equalTo(`${binding.tenantId}-other`)),
          })
          .set(probeKey, stored(binding, 'diagnostic-probe', 3, { step: 'must-fail-tenant' }), revisionIs(2), { ttl: TEMP_TTL })
          .execute();
      } catch { badTenantRejected = true; }
      const probeAfterCompound = await this.storage.entity<Entity>(ENTITY).get(probeKey);
      if (!badHashRejected || !badTenantRejected || probeAfterCompound?.revision !== 2) throw new Error('compound check() did not reject mismatched attribute');
      checks.checkCompoundCondition = 'passed';

      let staleDeleteRejected = false;
      try {
        await this.storage.transact().delete(probeKey, revisionIs(999)).execute();
      } catch { staleDeleteRejected = true; }
      const probeAfterDelete = await this.storage.entity<Entity>(ENTITY).get(probeKey);
      if (!staleDeleteRejected || probeAfterDelete?.revision !== 2) throw new Error('conditional delete() allowed stale deletion');
      checks.conditionalDeleteRejection = 'passed';

      const eventOne = { sequence: 1, tenantId: binding.tenantId, decisionId: diagnosticId, operationId: diagnosticId, actorAccountId: actor.accountId, eventType: 'DIAGNOSTIC_STARTED', occurredAt: this.now().toISOString(), policyVersion: STORAGE_DIAGNOSTIC_VERSION, algorithmVersion: STORAGE_IMPLEMENTATION_VERSION, inputHash: bindHash, planHash: bindHash, before: null, after: null, outcome: 'passed', previousHash: '0'.repeat(64) };
      const one: AuditEvent = { ...eventOne, eventHash: canonicalDigest(eventOne) };
      const eventTwoBody = { ...eventOne, sequence: 2, eventType: 'DIAGNOSTIC_CHECKS_PASSED', previousHash: one.eventHash };
      const two: AuditEvent = { ...eventTwoBody, eventHash: canonicalDigest(eventTwoBody) };
      const ledger: AuditLedger = { tenantId: binding.tenantId, sequence: 2, headHash: two.eventHash };
      const journal = stored(binding, 'diagnostic-audit', 1, { ledger, events: [one, two] });
      await this.storage.transact().set(auditKey, journal, absent, { ttl: TEMP_TTL }).execute();
      const rereadJournal = await this.storage.entity<Entity>(ENTITY).get(auditKey);
      assertBinding(rereadJournal, binding, 'diagnostic-audit');
      const verification = verifyLedger(rereadJournal.payload.ledger as AuditLedger, rereadJournal.payload.events as AuditEvent[]);
      if (!verification.valid) throw new Error('diagnostic audit chain is invalid');
      checks.auditSequenceAndHashChain = 'passed';
      assertWithinDeadline(started, this.clock);

      const latest = await this.storage.entity<Entity>(ENTITY).get(sessionKey);
      if (!latest || latest.revision !== 1 || latest.payload.bindHash !== bindHash) throw new Error('diagnostic session changed during execution');
      await this.storage.transact().set(sessionKey, stored(binding, 'diagnostic-session', 2, { diagnosticId, bindHash, state: 'awaiting-independent-read', startedAt: latest.payload.startedAt, administratorId: actor.accountId, checks, elapsedMs: this.clock() - started }), revisionIs(1), { ttl: SESSION_TTL }).execute();
      return { diagnosticId, state: 'awaiting-independent-read' };
    } catch (error) {
      await this.cleanupTemporary(binding, [[slotKey, 'diagnostic-slot'], [probeKey, 'diagnostic-probe'], [claimKey, 'diagnostic-claim'], [auditKey, 'diagnostic-audit']]).catch(() => undefined);
      const sanitized = error instanceof GovernanceError ? error.code : 'DIAGNOSTIC_CHECK_FAILED';
      throw new GovernanceError(sanitized, 'Storage verification did not complete. Live execution remains disabled; no success receipt was issued.');
    }
  }

  async complete(actor: GovernanceActor, binding: DiagnosticBinding, diagnosticId: string): Promise<DiagnosticReceipt> {
    const started = this.clock(); this.validate(actor, binding);
    if (!/^[0-9a-f-]{36}$/i.test(diagnosticId)) throw new GovernanceError('INVALID_DIAGNOSTIC_ID', 'Storage diagnostic identifier is invalid.');
    const scope = canonicalDigest({ tenantId: binding.tenantId, installationId: binding.installationId, environmentId: binding.environmentId, installContext: binding.installContext }).slice(0, 24);
    const sessionKey = key('session', scope, diagnosticId); const slotKey = key('slot', scope, diagnosticId); const probeKey = key('probe', scope, diagnosticId); const claimKey = key('claim', scope, diagnosticId); const auditKey = key('audit', scope, diagnosticId);
    const row = await this.storage.entity<Entity>(ENTITY).get(sessionKey);
    assertBinding(row, binding, 'diagnostic-session');
    if (row.revision !== 2 || row.payload.state !== 'awaiting-independent-read' || row.payload.diagnosticId !== diagnosticId || row.payload.administratorId !== actor.accountId) throw new GovernanceError('DIAGNOSTIC_INCOMPLETE', 'No completed first-invocation diagnostic is available for this administrator.');
    const expectedBinding = canonicalDigest({ ...binding, diagnosticId, diagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, storageImplementationVersion: STORAGE_IMPLEMENTATION_VERSION });
    const startedAtMs = Date.parse(String(row.payload.startedAt));
    if (row.payload.bindHash !== expectedBinding || !Number.isFinite(startedAtMs) || startedAtMs > this.now().getTime() || startedAtMs < this.now().getTime() - 10 * 60_000) throw new GovernanceError('DIAGNOSTIC_BINDING_MISMATCH', 'Storage diagnostic expired or its installation binding changed.');
    const [slot, probe, claim, journal] = await Promise.all([slotKey, probeKey, claimKey, auditKey].map((recordKey) => this.storage.entity<Entity>(ENTITY).get(recordKey)));
    assertBinding(slot, binding, 'diagnostic-slot'); assertBinding(probe, binding, 'diagnostic-probe'); assertBinding(claim, binding, 'diagnostic-claim'); assertBinding(journal, binding, 'diagnostic-audit');
    if (slot.revision !== 3 || probe.revision !== 2 || claim.payload.operationId !== diagnosticId) throw new GovernanceError('DIAGNOSTIC_INCOMPLETE', 'Storage diagnostic state did not survive between Forge invocations.');
    const ledger = journal.payload.ledger as AuditLedger; const events = journal.payload.events as AuditEvent[];
    const chain = verifyLedger(ledger, events);
    const checks = row.payload.checks as Record<string, string> | undefined;
    if (!chain.valid || !checks || Object.keys(checks).length !== REQUIRED_CHECKS.length || REQUIRED_CHECKS.some((name) => checks[name] !== 'passed')) throw new GovernanceError('DIAGNOSTIC_INTEGRITY_FAILURE', 'Storage diagnostic evidence is incomplete or failed integrity verification.');
    assertWithinDeadline(started, this.clock);
    await this.storage.transact()
      .set(sessionKey, stored(binding, 'diagnostic-session', 3, { state: 'checking-cleanup', diagnosticId }), revisionIs(2), { ttl: SESSION_TTL })
      .delete(slotKey, revisionIs(slot.revision!))
      .delete(probeKey, revisionIs(probe.revision!))
      .delete(claimKey, revisionIs(claim.revision!))
      .delete(auditKey, revisionIs(journal.revision!))
      .execute();
    if (!await this.recordsAbsent([slotKey, probeKey, claimKey, auditKey])) throw new GovernanceError('DIAGNOSTIC_CLEANUP_UNVERIFIED', 'Temporary diagnostic records were not confirmed absent.');
    assertWithinDeadline(started, this.clock);
    const completedAt = this.now();
    const receiptBody = {
      schemaVersion: 'phase4b-storage-diagnostic-1.0.0' as const, diagnosticId, status: 'verified' as const, tenantId: binding.tenantId,
      environmentId: binding.environmentId, installationId: binding.installationId, installContext: binding.installContext,
      administratorId: actor.accountId, diagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, storageImplementationVersion: STORAGE_IMPLEMENTATION_VERSION,
      completedAt: completedAt.toISOString(), expiresAt: new Date(completedAt.getTime() + 15 * 60_000).toISOString(),
      elapsedMs: Number(row.payload.elapsedMs) + this.clock() - started, checks: row.payload.checks as Record<string, 'passed'>,
      hashKind: 'unsigned SHA-256 integrity digest; not a digital signature' as const,
    };
    const receipt: DiagnosticReceipt = { ...receiptBody, digest: canonicalDigest(receiptBody) };
    await this.storage.transact()
      .set(sessionKey, stored(binding, 'diagnostic-session', 4, { state: 'verified', diagnosticId, bindHash: expectedBinding, receipt }), revisionIs(3), { ttl: SESSION_TTL })
      .execute();
    return receipt;
  }

  async getVerifiedReceipt(binding: DiagnosticBinding, diagnosticId: string): Promise<DiagnosticReceipt | null> {
    const scope = canonicalDigest({ tenantId: binding.tenantId, installationId: binding.installationId, environmentId: binding.environmentId, installContext: binding.installContext }).slice(0, 24);
    const row = await this.storage.entity<Entity>(ENTITY).get(key('session', scope, diagnosticId));
    if (!row || row.tenantId !== binding.tenantId || row.recordType !== 'diagnostic-session' || (row.revision !== 3 && row.revision !== 4) || row.payload.state !== 'verified') return null;
    const receipt = row.payload.receipt as DiagnosticReceipt | undefined;
    if (!receipt || receipt.diagnosticId !== diagnosticId || receipt.administratorId !== binding.accountId) return null;
    if (row.revision === 3 && !await this.recordsAbsent(['slot', 'probe', 'claim', 'audit'].map(kind => key(kind, scope, diagnosticId)))) return null;
    const { digest, ...body } = receipt;
    const expiresAt = Date.parse(receipt.expiresAt);
    if (receipt.schemaVersion !== 'phase4b-storage-diagnostic-1.0.0' || receipt.status !== 'verified' || receipt.tenantId !== binding.tenantId || receipt.environmentId !== binding.environmentId || receipt.installationId !== binding.installationId || receipt.installContext !== binding.installContext || receipt.diagnosticVersion !== STORAGE_DIAGNOSTIC_VERSION || receipt.storageImplementationVersion !== STORAGE_IMPLEMENTATION_VERSION || !Number.isFinite(expiresAt) || expiresAt <= this.now().getTime() || REQUIRED_CHECKS.some((name) => receipt.checks?.[name] !== 'passed') || Object.keys(receipt.checks ?? {}).length !== REQUIRED_CHECKS.length || canonicalDigest(body) !== digest) return null;
    return receipt;
  }

  private validate(actor: GovernanceActor, binding: DiagnosticBinding): void {
    if (!actor?.accountId || !binding?.tenantId || actor.tenantId !== binding.tenantId || !binding.environmentId || !binding.installationId || !binding.installContext) throw new GovernanceError('DIAGNOSTIC_CONTEXT_UNAVAILABLE', 'Trusted tenant, environment, installation and user context are required.');
  }
  private async recordsAbsent(keys: string[]): Promise<boolean> {
    const records = await Promise.all(keys.map(recordKey => this.storage.entity<Entity>(ENTITY).get(recordKey)));
    return records.every(record => record == null);
  }
  private async cleanupTemporary(binding: DiagnosticBinding, keys: Array<[string, string]>): Promise<void> {
    for (const [recordKey, type] of keys) {
      const row = await this.storage.entity<Entity>(ENTITY).get(recordKey);
      if (row?.tenantId === binding.tenantId && row.recordType === type && Number.isSafeInteger(row.revision)) await this.storage.transact().delete(recordKey, revisionIs(row.revision ?? 0)).execute();
    }
  }
}
