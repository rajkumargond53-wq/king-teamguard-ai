import api, { route, type APIResponse } from '@forge/api';
import kvs, { Filter, FilterConditions, Sort, WhereConditions } from '@forge/kvs';
import { createHash, randomUUID } from 'node:crypto';
import { ALGORITHM_VERSION, analyzeGraph } from '../quant/runtime/engine.js';
import type {
  AuditEvent, AuditLedger, DecisionRecord, GovernanceActor, GovernanceAuthorizer,
  GovernanceRepository, JiraEditMetadata, JiraExecutionAdapter, JiraFieldValue,
  JiraIssueState, ReversibleField, SandboxConfiguration, SandboxAdministrationAdapter, TenantTransaction, GovernancePolicy, DecisionEnvelope, DispatchOutcome, DispatchState, BeforeJiraWrite,
} from './contracts.js';
import type { PlanRecord, PlanRepository, PlanTransaction } from './plan-approvals';
import { canonicalDigest, GovernanceError, GovernanceService, GOVERNANCE_ALGORITHM_VERSION } from './core';
import { STORAGE_DIAGNOSTIC_VERSION, STORAGE_IMPLEMENTATION_VERSION, type DiagnosticBinding, type DiagnosticReceipt } from './storage-diagnostics';
import { authorizationSubjectKey, roleHeadKey, rolePolicyKey } from './authorization-keys';

const ENTITY = 'governance';
const AUDIT_INDEX = 'by-tenant-type-sequence';
const MAX_RECORD_BYTES = 192 * 1024; // Below Forge's 240 KiB raw-value ceiling.
const MAX_TRANSACTION_BYTES = 3 * 1024 * 1024; // Reserve space below Forge's 4 MB transaction ceiling.
const MAX_TRANSACTION_OPERATIONS = 20; // Leave headroom below Forge's 25-operation ceiling.
const MAX_AUDIT_PAGE = 100;
const SAFE_KEY = /^[a-zA-Z0-9:._\s-#]+$/;
export const STORAGE_COMPATIBILITY_VERSION = 2 as const;
const VALID_DISPATCH_OUTCOMES = new Set<DispatchState>(['reserved', 'not-sent', 'rejected', 'acknowledged', 'ambiguous']);

function tagDispatchError<T extends Error>(error: T, dispatchOutcome: DispatchOutcome): T & { dispatchOutcome: DispatchOutcome } {
  return Object.assign(error, { dispatchOutcome });
}

export function hasCurrentSandboxLease(config: SandboxConfiguration | null, tenantId: string): config is SandboxConfiguration {
  return !!config && config.tenantId === tenantId && config.projectKey === 'TGEXEC' && /^\d+$/.test(config.projectId)
    && config.executionAuthorized === true && !!config.authorizedBy && Number.isFinite(Date.parse(config.storageValidatedAt ?? ''))
    && config.storageDiagnosticVersion === STORAGE_DIAGNOSTIC_VERSION && config.storageImplementationVersion === STORAGE_IMPLEMENTATION_VERSION
    && config.storageCompatibilityVersion === STORAGE_COMPATIBILITY_VERSION
    && /^[a-f0-9]{64}$/.test(config.storageDiagnosticDigest ?? '') && Date.parse(config.storageDiagnosticExpiresAt ?? '') > Date.now();
}

type StoredEntity = {
  tenantId: string;
  recordType: string;
  revision?: number;
  sequence?: number;
  eventHash?: string;
  payload: Record<string, unknown>;
};
type StagedSet = { key: string; value: StoredEntity; condition: ReturnType<Filter<StoredEntity>['and']> };

function assertDispatchDeadline(validBefore: number | void): void {
  if (validBefore !== undefined && (!Number.isFinite(validBefore) || Date.now() >= validBefore)) {
    throw new GovernanceError('DECISION_EXPIRED', 'The dispatch reservation expired before the Jira request.');
  }
}

function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function tenantKey(tenantId: string): string { return digest(tenantId); }
function boundedJson(value: unknown, max = MAX_RECORD_BYTES): string {
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > max) throw new GovernanceError('STORAGE_VALUE_LIMIT', 'Governance record exceeds the configured storage size bound.');
  return encoded;
}
function issueRecordKey(tenantId: string, id: string): string { return authorizationSubjectKey(tenantId, { kind: 'governance', id }); }
function planRecordKey(tenantId: string, id: string): string { return authorizationSubjectKey(tenantId, { kind: 'plan', id }); }
function headRecordKey(tenantId: string): string { return `head:${tenantKey(tenantId)}`; }
function auditRecordKey(tenantId: string, seq: number): string { return `event:${tenantKey(tenantId)}:${String(seq).padStart(12, '0')}`; }
function uniqueRecordKey(tenantId: string, kind: 'replay' | 'idempotency', key: string): string { return `unique:${kind}:${tenantKey(tenantId)}:${digest(key)}`; }
function sandboxRecordKey(tenantId: string): string { return `sandbox:${tenantKey(tenantId)}`; }
function storageCompatKey(tenantId: string): string { return `storage-compat:${tenantKey(tenantId)}`; }
function dispatchRecordKey(tenantId: string, key: string): string { return `dispatch:${tenantKey(tenantId)}:${digest(key)}`; }
function dispatchOwnerKey(tenantId: string, issueId: string): string { return `dispatch-owner:${tenantKey(tenantId)}:${digest(issueId)}`; }
function absent(attribute: keyof StoredEntity = 'revision') { return new Filter<StoredEntity>().and(attribute, FilterConditions.notExists()); }
function equals(attribute: keyof StoredEntity, value: string | number) { return new Filter<StoredEntity>().and(attribute, FilterConditions.equalTo(value)); }

/**
 * Conditional Custom Entity Store adapter. Each decision, uniqueness claim,
 * audit event, and head pointer occupies its own bounded entity key. The
 * entity transaction atomically compare-and-sets revisions and the ledger
 * sequence; plain KVS read-then-write operations are never used for locks.
 */
export class ForgeGovernanceRepository implements GovernanceRepository, PlanRepository {
  readonly durable = true;
  readonly requiresAuthorizationFence = true;
  constructor(private readonly storage: typeof kvs = kvs) {}

  async transact<T>(tenantId: string, work: (transaction: PlanTransaction) => Promise<T>): Promise<T> {
    if (!tenantId) throw new GovernanceError('TENANT_REQUIRED', 'Forge tenant context is required for storage access.');
    const decisionWrites = new Map<string, { record: DecisionRecord; expected: number | null }>();
    const planWrites = new Map<string, { record: PlanRecord; expected: number | null }>();
    const claims = new Map<string, 'replay' | 'idempotency'>();
    const checks = new Map<string, StagedSet['condition']>();
    const dispatchWrites: StagedSet[] = [];
    const dispatchReleases = new Map<string, StagedSet['condition']>();
    let validBefore = Infinity;
    let ledgerWrite: { head: AuditLedger; event: AuditEvent; expected: number } | null = null;

    const transaction: PlanTransaction = {
      expectRoleAuthorization: (authorization) => {
        const { actor, head, policyRevision } = authorization;
        if (actor.tenantId !== tenantId || head.tenantId !== tenantId || !Number.isFinite(authorization.validBefore)
          || !Number.isSafeInteger(head.sequence) || head.sequence < 0 || !/^[a-f0-9]{64}$/.test(head.headHash)
          || (head.sequence === 0 && (policyRevision !== null || head.headHash !== '0'.repeat(64)))) {
          throw new GovernanceError('AUTHORIZATION_FENCE_INVALID', 'The role authorization fence is invalid.');
        }
        checks.set(roleHeadKey(tenantId), head.sequence === 0 ? absent('sequence') :
          equals('sequence', head.sequence).and('eventHash', FilterConditions.equalTo(head.headHash))
            .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('role-head')));
        checks.set(rolePolicyKey(tenantId), policyRevision === null ? absent() : equals('revision', policyRevision)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('role-policy')));
        validBefore = Math.min(validBefore, authorization.validBefore);
      },
      expectSubject: async (subject) => {
        const key = authorizationSubjectKey(tenantId, subject);
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(key);
        if (!stored || stored.tenantId !== tenantId || stored.recordType !== (subject.kind === 'plan' ? 'plan' : 'decision')
          || stored.revision !== subject.revision || stored.payload[subject.kind === 'plan' ? 'digest' : 'decisionDigest'] !== subject.digest) {
          throw new GovernanceError('CONCURRENT_CHANGE', 'The authorized subject changed.');
        }
        const condition = equals('revision', subject.revision).and('tenantId', FilterConditions.equalTo(tenantId))
          .and('recordType', FilterConditions.equalTo(stored.recordType));
        if (stored.eventHash !== undefined) {
          if (stored.eventHash !== subject.digest) throw new GovernanceError('PROPOSAL_CORRUPTED', 'Subject digest metadata is inconsistent.');
          condition.and('eventHash', FilterConditions.equalTo(subject.digest));
        }
        checks.set(key, condition);
      },
      expectSandbox: async (config) => {
        if (!hasCurrentSandboxLease(config, tenantId) || !Number.isSafeInteger(config.revision)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'The sandbox lease is no longer valid.');
        checks.set(sandboxRecordKey(tenantId), equals('revision', config.revision)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('sandbox')));
        const compatKey = storageCompatKey(tenantId);
        const marker = await this.storage.entity<StoredEntity>(ENTITY).get(compatKey);
        if (marker?.tenantId !== tenantId || marker.recordType !== 'storage-compat' || !Number.isSafeInteger(marker.revision) || marker.revision! < 1
          || marker.payload?.schemaVersion !== STORAGE_COMPATIBILITY_VERSION
          || marker.payload.implementationVersion !== STORAGE_IMPLEMENTATION_VERSION
          || marker.payload.diagnosticVersion !== STORAGE_DIAGNOSTIC_VERSION) {
          throw new GovernanceError('STORAGE_COMPAT_REQUIRED', 'A current tenant-bound storage marker is required. Run storage verification and explicitly reauthorize the sandbox.');
        }
        checks.set(compatKey, equals('revision', marker.revision!)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('storage-compat')));
        validBefore = Math.min(validBefore, Date.parse(config.storageDiagnosticExpiresAt!));
      },
      reserveDispatch: async (key, issueId, operationId) => {
        const ownerKey = dispatchOwnerKey(tenantId, issueId);
        const holder = await this.storage.entity<StoredEntity>(ENTITY).get(ownerKey);
        if (holder) {
          if (holder.tenantId !== tenantId || holder.recordType !== 'dispatch-owner' || holder.eventHash !== operationId
            || holder.payload?.issueId !== issueId) throw new GovernanceError('DISPATCH_ALREADY_PENDING', 'Another operation owns dispatch for this issue.');
          checks.set(ownerKey, equals('eventHash', operationId).and('tenantId', FilterConditions.equalTo(tenantId))
            .and('recordType', FilterConditions.equalTo('dispatch-owner')));
        } else {
          dispatchWrites.push({ key: ownerKey, condition: absent('revision'), value: {
            tenantId, recordType: 'dispatch-owner', revision: 1, eventHash: operationId, payload: { issueId },
          } });
        }
        dispatchWrites.push({ key: dispatchRecordKey(tenantId, key), condition: absent(), value: {
          tenantId, recordType: 'dispatch', revision: 1, payload: { key, state: 'reserved' },
        } });
      },
      releaseDispatch: async (issueId, operationId) => {
        const key = dispatchOwnerKey(tenantId, issueId);
        const holder = await this.storage.entity<StoredEntity>(ENTITY).get(key);
        if (holder?.tenantId === tenantId && holder.recordType === 'dispatch-owner' && holder.eventHash === operationId
          && holder.payload?.issueId === issueId) {
          dispatchReleases.set(key, equals('eventHash', operationId).and('tenantId', FilterConditions.equalTo(tenantId))
            .and('recordType', FilterConditions.equalTo('dispatch-owner')));
        }
      },
      acknowledgeDispatch: (key) => {
        dispatchWrites.push({ key: dispatchRecordKey(tenantId, key), condition: equals('revision', 1)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('dispatch')), value: {
          tenantId, recordType: 'dispatch', revision: 2, payload: { key, state: 'acknowledged' },
        } });
      },
      markDispatchOutcome: (key, state) => {
        if (state !== 'acknowledged' && state !== 'not-sent' && state !== 'rejected' && state !== 'ambiguous') {
          throw new GovernanceError('DISPATCH_CORRUPTED', 'Unsupported dispatch outcome state.');
        }
        dispatchWrites.push({ key: dispatchRecordKey(tenantId, key), condition: equals('revision', 1)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('dispatch')), value: {
          tenantId, recordType: 'dispatch', revision: 2, payload: { key, state },
        } });
      },
      getDispatch: async (key) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(dispatchRecordKey(tenantId, key));
        if (!stored) return null;
        const state = stored.payload?.state as DispatchState;
        if (stored.tenantId !== tenantId || stored.recordType !== 'dispatch' || stored.payload?.key !== key
          || !VALID_DISPATCH_OUTCOMES.has(state) || stored.revision !== (state === 'reserved' ? 1 : 2)) {
          throw new GovernanceError('DISPATCH_CORRUPTED', 'Stored dispatch evidence is inconsistent.');
        }
        return state;
      },
      expectDispatch: (key, state: DispatchState | null) => {
        checks.set(dispatchRecordKey(tenantId, key), state === null ? absent() : equals('revision', state === 'reserved' ? 1 : 2)
          .and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('dispatch')));
      },
      // Modeled plans have their own key prefix and record type, so the sandbox
      // executor, which loads only 'decision' records, can never load one.
      getPlan: async (id) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(planRecordKey(tenantId, id));
        if (!stored || stored.tenantId !== tenantId || stored.recordType !== 'plan') return null;
        const record = stored.payload as unknown as PlanRecord;
        if (record?.envelope?.planId !== id || record.envelope.tenantId !== tenantId || record.revision !== stored.revision || record.sequence !== stored.sequence) {
          throw new GovernanceError('PROPOSAL_CORRUPTED', 'A saved plan does not match its tenant, identifier or revision.');
        }
        return record;
      },
      putPlan: async (record, expectedRevision) => {
        if (record.envelope.tenantId !== tenantId || record.revision !== (expectedRevision ?? 0) + 1) throw new GovernanceError('TENANT_MISMATCH', 'Plan tenant or revision is invalid.');
        boundedJson(record);
        planWrites.set(planRecordKey(tenantId, record.envelope.planId), { record, expected: expectedRevision });
      },
      getDecision: async (id) => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(issueRecordKey(tenantId, id));
        if (!stored || stored.tenantId !== tenantId || stored.recordType !== 'decision') return null;
        const record = stored.payload as unknown as DecisionRecord;
        if (record?.envelope?.decisionId !== id || record?.envelope?.tenantId !== tenantId
          || !Number.isSafeInteger(stored.revision) || record.revision !== stored.revision) {
          throw new GovernanceError('PROPOSAL_CORRUPTED', 'Persisted proposal does not match its tenant, identifier or revision.');
        }
        return record;
      },
      putDecision: async (record, expectedRevision) => {
        if (record.envelope.tenantId !== tenantId || !Number.isSafeInteger(record.revision) || record.revision !== (expectedRevision ?? 0) + 1) throw new GovernanceError('TENANT_MISMATCH', 'Decision tenant or revision is invalid.');
        boundedJson(record);
        decisionWrites.set(issueRecordKey(tenantId, record.envelope.decisionId), { record, expected: expectedRevision });
      },
      claimReplayKey: async (replayHash) => {
        const key = uniqueRecordKey(tenantId, 'replay', replayHash);
        if (claims.has(key)) return false;
        if (await this.storage.entity<StoredEntity>(ENTITY).get(key)) return false;
        claims.set(key, 'replay');
        return true;
      },
      claimIdempotencyKey: async (idempotencyHash) => {
        const key = uniqueRecordKey(tenantId, 'idempotency', idempotencyHash);
        if (claims.has(key)) return false;
        if (await this.storage.entity<StoredEntity>(ENTITY).get(key)) return false;
        claims.set(key, 'idempotency');
        return true;
      },
      getLedger: async () => {
        const stored = await this.storage.entity<StoredEntity>(ENTITY).get(headRecordKey(tenantId));
        if (!stored) return { tenantId, sequence: 0, headHash: '0'.repeat(64) };
        if (stored.tenantId !== tenantId || stored.recordType !== 'head') throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Audit ledger head does not belong to this installation tenant.');
        const head = stored.payload as unknown as AuditLedger;
        if (head?.tenantId !== tenantId || head.sequence !== stored.sequence || head.headHash !== stored.eventHash
          || !Number.isSafeInteger(head.sequence) || head.sequence <= 0 || !/^[a-f0-9]{64}$/.test(head.headHash)) {
          throw new GovernanceError('LEDGER_HEAD_INVALID', 'Stored audit head metadata is inconsistent.');
        }
        return head;
      },
      putLedger: async (head, event, expectedSequence) => {
        if (head.tenantId !== tenantId || event.tenantId !== tenantId || head.sequence !== expectedSequence + 1 || event.sequence !== head.sequence || event.eventHash !== head.headHash) throw new GovernanceError('INVALID_LEDGER_APPEND', 'Audit event and compact ledger head are inconsistent.');
        boundedJson(event);
        ledgerWrite = { head, event, expected: expectedSequence };
      },
    };

    const result = await work(transaction);
    const operations: StagedSet[] = [...dispatchWrites];
    for (const [key, write] of decisionWrites) {
      operations.push({ key, value: { tenantId, recordType: 'decision', revision: write.record.revision, eventHash: write.record.decisionDigest, payload: write.record as unknown as Record<string, unknown> }, condition: checks.get(key) ?? (write.expected === null ? absent() : equals('revision', write.expected)) });
      checks.delete(key); // Fuse the read condition into the write, one operation per key.
    }
    for (const [key, { record, expected }] of planWrites) {
      operations.push({ key, value: { tenantId, recordType: 'plan', revision: record.revision, sequence: record.sequence, eventHash: record.digest, payload: record as unknown as Record<string, unknown> }, condition: checks.get(key) ?? (expected === null ? absent() : equals('revision', expected)) });
      checks.delete(key);
    }
    for (const [key, kind] of claims) operations.push({ key, value: { tenantId, recordType: kind, revision: 1, payload: { claimed: true } }, condition: absent() });
    const pendingLedger = ledgerWrite as { head: AuditLedger; event: AuditEvent; expected: number } | null;
    if (pendingLedger) {
      const { head, event, expected } = pendingLedger;
      const eventKey = auditRecordKey(tenantId, event.sequence);
      operations.push({ key: eventKey, value: { tenantId, recordType: 'event', sequence: event.sequence, eventHash: event.eventHash, payload: event as unknown as Record<string, unknown> }, condition: absent('sequence') });
      const headFilter = expected === 0 ? absent('sequence') : equals('sequence', expected);
      operations.push({ key: headRecordKey(tenantId), value: { tenantId, recordType: 'head', sequence: head.sequence, eventHash: head.headHash, payload: head as unknown as Record<string, unknown> }, condition: headFilter });
    }
    if (operations.length + checks.size + dispatchReleases.size > MAX_TRANSACTION_OPERATIONS) throw new GovernanceError('STORAGE_TRANSACTION_LIMIT', 'Governance transaction exceeds the configured operation limit.');
    const transactionBytes = operations.reduce((sum, item) => sum + Buffer.byteLength(boundedJson(item.value), 'utf8'), 0)
      + Buffer.byteLength(JSON.stringify([...checks].map(([key, condition]) => [key, condition.filters()])), 'utf8');
    if (transactionBytes > MAX_TRANSACTION_BYTES) throw new GovernanceError('STORAGE_TRANSACTION_LIMIT', 'Governance transaction exceeds the configured payload bound.');
    if (operations.length || checks.size || dispatchReleases.size) {
      let commit = this.storage.transact();
      const seen = new Set<string>();
      for (const item of operations) {
        if (!SAFE_KEY.test(item.key) || item.key.length > 500 || seen.has(item.key)) throw new GovernanceError('INVALID_STORAGE_KEY', 'Governance transaction contains an invalid or duplicate key.');
        seen.add(item.key);
        commit = commit.set(item.key, item.value, { entityName: ENTITY, conditions: item.condition });
      }
      for (const [key, conditions] of checks) {
        if (!SAFE_KEY.test(key) || key.length > 500 || seen.has(key)) throw new GovernanceError('INVALID_STORAGE_KEY', 'Governance transaction contains an invalid or duplicate key.');
        seen.add(key);
        commit = commit.check(key, { entityName: ENTITY, conditions });
      }
      for (const [key, conditions] of dispatchReleases) {
        if (!SAFE_KEY.test(key) || key.length > 500 || seen.has(key)) throw new GovernanceError('INVALID_STORAGE_KEY', 'Governance transaction contains an invalid or duplicate key.');
        commit = commit.delete(key, { entityName: ENTITY, conditions });
      }
      if (Date.now() >= validBefore) throw new GovernanceError('DECISION_EXPIRED', 'Authorization expired before submission to storage.');
      // A failed condition rejects the entire transaction; the caller surfaces
      // failure and must not continue into Jira mutation.
      await commit.execute();
    }
    return result;
  }

  /** Newest first. The index partition keeps every query inside one tenant. */
  async listPlans(tenantId: string, limit: number): Promise<PlanRecord[]> {
    if (!tenantId || !Number.isInteger(limit) || limit < 1 || limit > MAX_AUDIT_PAGE) throw new GovernanceError('INVALID_PLAN_PAGE', 'A plan list must be bounded to one tenant.');
    const page = await this.storage.entity<StoredEntity>(ENTITY).query().index(AUDIT_INDEX, { partition: [tenantId, 'plan'] }).sort(Sort.DESC).limit(limit).getMany();
    return page.results.filter((row) => row.value.tenantId === tenantId && row.value.recordType === 'plan').map((row) => row.value.payload as unknown as PlanRecord);
  }

  async listAuditEvents(tenantId: string, afterSequence: number, limit: number): Promise<{ events: AuditEvent[]; nextSequence: number | null }> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 || !Number.isInteger(limit) || limit < 1 || limit > MAX_AUDIT_PAGE) throw new GovernanceError('INVALID_AUDIT_PAGE', 'Audit page must be bounded to 1–100 events.');
    const page = await this.storage.entity<StoredEntity>(ENTITY).query().index(AUDIT_INDEX, { partition: [tenantId, 'event'] })
      .where(WhereConditions.greaterThan(afterSequence)).sort(Sort.ASC).limit(limit).getMany();
    const events = page.results.map((row) => row.value.payload as unknown as AuditEvent);
    if (events.some((event) => event.tenantId !== tenantId)) throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Audit query returned an event from another tenant.');
    return { events, nextSequence: page.nextCursor && events.length ? events.at(-1)!.sequence : null };
  }

  /** Only a resolved, authorized issue from the server-side diagnostic may reach this exact-key read. */
  async getDispatchOwnership(tenantId: string, issueId: string): Promise<'owned' | 'unowned'> {
    if (!tenantId || !/^[1-9][0-9]{0,31}$/.test(issueId)) throw new GovernanceError('INVALID_ISSUE_ID', 'A valid Jira issue ID is required.');
    const row = await this.storage.entity<StoredEntity>(ENTITY).get(dispatchOwnerKey(tenantId, issueId));
    if (!row) return 'unowned';
    if (row.tenantId !== tenantId || row.recordType !== 'dispatch-owner' || row.revision !== 1
      || row.payload?.issueId !== issueId || !/^[a-f0-9]{64}$/.test(row.eventHash ?? '')) {
      throw new GovernanceError('DISPATCH_OWNERSHIP_UNVERIFIED', 'Dispatch ownership could not be verified.');
    }
    return 'owned';
  }

  async getSandboxConfiguration(tenantId: string): Promise<SandboxConfiguration | null> {
    const stored = await this.storage.entity<StoredEntity>(ENTITY).get(sandboxRecordKey(tenantId));
    if (!stored) return null;
    if (stored.tenantId !== tenantId || stored.recordType !== 'sandbox') throw new GovernanceError('SANDBOX_TENANT_MISMATCH', 'Sandbox configuration is not tenant-bound.');
    return stored.payload as unknown as SandboxConfiguration;
  }

  async setSandboxConfiguration(config: SandboxConfiguration, expectedRevision: number | null): Promise<void> {
    if (!config.tenantId || config.projectKey !== 'TGEXEC' || !/^\d+$/.test(config.projectId) || !config.configuredBy || !Number.isInteger(config.revision) || config.revision !== (expectedRevision ?? 0) + 1) throw new GovernanceError('INVALID_SANDBOX_CONFIG', 'Sandbox configuration failed validation.');
    const diagnosticExpiry = Date.parse(config.storageDiagnosticExpiresAt ?? '');
    if (config.executionAuthorized && (!config.authorizedBy || !config.storageValidatedAt || !config.storageDiagnosticId || !/^[a-f0-9]{64}$/.test(config.storageDiagnosticDigest ?? '') || config.storageDiagnosticVersion !== STORAGE_DIAGNOSTIC_VERSION || config.storageImplementationVersion !== STORAGE_IMPLEMENTATION_VERSION || !Number.isFinite(diagnosticExpiry) || diagnosticExpiry <= Date.now())) throw new GovernanceError('INVALID_SANDBOX_CONFIG', 'Execution authorization requires a current verified diagnostic receipt and implementation binding.');
    const stored: StoredEntity = { tenantId: config.tenantId, recordType: 'sandbox', revision: config.revision, payload: config as unknown as Record<string, unknown> };
    boundedJson(stored);
    await this.storage.transact().set(sandboxRecordKey(config.tenantId), stored, { entityName: ENTITY, conditions: expectedRevision === null ? absent() : equals('revision', expectedRevision) }).execute();
  }

  /** Atomically consumes a current diagnostic receipt and opens the independent sandbox gate. */
  async activateSandboxWithDiagnostic(config: SandboxConfiguration, expectedRevision: number, binding: DiagnosticBinding, receipt: DiagnosticReceipt, actor: GovernanceActor): Promise<void> {
    const receiptExpiry = Date.parse(receipt.expiresAt);
    if (config.tenantId !== binding.tenantId || actor.tenantId !== binding.tenantId || receipt.tenantId !== binding.tenantId || receipt.environmentId !== binding.environmentId || receipt.installationId !== binding.installationId || receipt.installContext !== binding.installContext || receipt.administratorId !== actor.accountId || receipt.schemaVersion !== 'phase4b-storage-diagnostic-1.0.0' || receipt.status !== 'verified' || receipt.diagnosticVersion !== STORAGE_DIAGNOSTIC_VERSION || receipt.storageImplementationVersion !== STORAGE_IMPLEMENTATION_VERSION || !Number.isFinite(receiptExpiry) || receiptExpiry <= Date.now()) throw new GovernanceError('DIAGNOSTIC_RECEIPT_INVALID', 'A current administrator-bound storage diagnostic receipt is required.');
    const { digest: receiptDigest, ...receiptBody } = receipt;
    if (canonicalDigest(receiptBody) !== receiptDigest || receipt.diagnosticId !== config.storageDiagnosticId || receiptDigest !== config.storageDiagnosticDigest) throw new GovernanceError('DIAGNOSTIC_RECEIPT_INVALID', 'Storage diagnostic receipt integrity or activation binding failed.');
    const scope = canonicalDigest({ tenantId: binding.tenantId, installationId: binding.installationId, environmentId: binding.environmentId, installContext: binding.installContext }).slice(0, 24);
    const diagnosticKey = `storage-diagnostic:session:${scope}:${receipt.diagnosticId}`;
    const current = await this.storage.entity<StoredEntity>(ENTITY).get(diagnosticKey);
    if (!current || current.tenantId !== binding.tenantId || current.recordType !== 'diagnostic-session' || (current.revision !== 3 && current.revision !== 4) || current.payload.state !== 'verified' || canonicalDigest(current.payload.receipt) !== canonicalDigest(receipt)) throw new GovernanceError('DIAGNOSTIC_RECEIPT_REPLAYED', 'Storage diagnostic is missing, already consumed, or does not match the server-persisted receipt.');
    const sessionNext: StoredEntity = { tenantId: binding.tenantId, recordType: 'diagnostic-session', revision: current.revision + 1, payload: { state: 'consumed-for-activation', diagnosticId: receipt.diagnosticId, consumedBy: actor.accountId, consumedAt: new Date().toISOString(), receiptDigest } };
    const sandboxNext: StoredEntity = { tenantId: config.tenantId, recordType: 'sandbox', revision: config.revision, payload: config as unknown as Record<string, unknown> };
    const headKey = headRecordKey(binding.tenantId);
    const oldHead = await this.storage.entity<StoredEntity>(ENTITY).get(headKey);
    if (oldHead && (oldHead.tenantId !== binding.tenantId || oldHead.recordType !== 'head')) throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Audit ledger head is not tenant-bound.');
    const ledger: AuditLedger = oldHead ? oldHead.payload as unknown as AuditLedger : { tenantId: binding.tenantId, sequence: 0, headHash: '0'.repeat(64) };
    const eventBody = { sequence: ledger.sequence + 1, tenantId: binding.tenantId, decisionId: 'sandbox-authorization', operationId: receipt.diagnosticId, actorAccountId: actor.accountId, eventType: 'SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED', occurredAt: new Date().toISOString(), policyVersion: 'phase4b-sandbox-activation-1.0.0', algorithmVersion: GOVERNANCE_ALGORITHM_VERSION, inputHash: receipt.digest, planHash: canonicalDigest({ projectId: config.projectId, diagnosticId: receipt.diagnosticId }), before: null, after: null, outcome: 'current storage diagnostic receipt consumed; Jira execution remains explicit', previousHash: ledger.headHash };
    const event: AuditEvent = { ...eventBody, eventHash: canonicalDigest(eventBody) };
    const nextLedger: AuditLedger = { tenantId: binding.tenantId, sequence: event.sequence, headHash: event.eventHash };
    const eventKey = auditRecordKey(binding.tenantId, event.sequence);
    const compatKey = storageCompatKey(binding.tenantId);
    const existingCompat = await this.storage.entity<StoredEntity>(ENTITY).get(compatKey);
    if (existingCompat && (existingCompat.tenantId !== binding.tenantId || existingCompat.recordType !== 'storage-compat')) {
      throw new GovernanceError('STORAGE_COMPAT_CORRUPTED', 'Storage compatibility marker is not tenant-bound.');
    }
    const compatNext: StoredEntity = {
      tenantId: binding.tenantId, recordType: 'storage-compat', revision: (existingCompat?.revision ?? 0) + 1,
      payload: { schemaVersion: STORAGE_COMPATIBILITY_VERSION, implementationVersion: STORAGE_IMPLEMENTATION_VERSION, diagnosticVersion: STORAGE_DIAGNOSTIC_VERSION, updatedAt: new Date().toISOString() },
    };
    let tx = this.storage.transact()
      .set(sandboxRecordKey(binding.tenantId), sandboxNext, { entityName: ENTITY, conditions: equals('revision', expectedRevision) })
      .set(compatKey, compatNext, { entityName: ENTITY, conditions: existingCompat ? equals('revision', existingCompat.revision!) : absent() })
      .set(diagnosticKey, sessionNext, { entityName: ENTITY, conditions: equals('revision', current.revision) }, { ttl: { unit: 'HOURS', value: 24 } })
      .set(eventKey, { tenantId: binding.tenantId, recordType: 'event', sequence: event.sequence, eventHash: event.eventHash, payload: event as unknown as Record<string, unknown> }, { entityName: ENTITY, conditions: absent('sequence') as any })
      .set(headKey, { tenantId: binding.tenantId, recordType: 'head', sequence: nextLedger.sequence, eventHash: nextLedger.headHash, payload: nextLedger as unknown as Record<string, unknown> }, { entityName: ENTITY, conditions: (ledger.sequence === 0 ? absent('sequence') : equals('sequence', ledger.sequence)) as any });
    await tx.execute();
  }

  /** Atomically revoke sandbox execution authority and log SANDBOX_EXECUTION_REVOKED. */
  async revokeSandboxAtomically(config: SandboxConfiguration, expectedRevision: number, actor: GovernanceActor): Promise<void> {
    if (config.tenantId !== actor.tenantId || config.revision !== expectedRevision + 1 || config.executionAuthorized !== false) {
      throw new GovernanceError('INVALID_SANDBOX_CONFIG', 'Sandbox revocation payload is invalid.');
    }
    const headKey = headRecordKey(actor.tenantId);
    const oldHead = await this.storage.entity<StoredEntity>(ENTITY).get(headKey);
    if (oldHead && (oldHead.tenantId !== actor.tenantId || oldHead.recordType !== 'head')) throw new GovernanceError('LEDGER_TENANT_MISMATCH', 'Audit ledger head is not tenant-bound.');
    const ledger: AuditLedger = oldHead ? oldHead.payload as unknown as AuditLedger : { tenantId: actor.tenantId, sequence: 0, headHash: '0'.repeat(64) };
    const eventBody = {
      sequence: ledger.sequence + 1, tenantId: actor.tenantId, decisionId: 'sandbox-authorization', operationId: null,
      actorAccountId: actor.accountId, eventType: 'SANDBOX_EXECUTION_REVOKED', occurredAt: new Date().toISOString(),
      policyVersion: 'phase4b-sandbox-activation-1.0.0', algorithmVersion: GOVERNANCE_ALGORITHM_VERSION,
      inputHash: canonicalDigest({ expectedRevision }), planHash: canonicalDigest({ projectId: config.projectId, revision: config.revision, executionAuthorized: false }),
      before: null, after: null, outcome: 'sandbox execution lease revoked', previousHash: ledger.headHash,
    };
    const event: AuditEvent = { ...eventBody, eventHash: canonicalDigest(eventBody) };
    const nextLedger: AuditLedger = { tenantId: actor.tenantId, sequence: event.sequence, headHash: event.eventHash };
    const eventKey = auditRecordKey(actor.tenantId, event.sequence);
    const sandboxRow: StoredEntity = { tenantId: actor.tenantId, recordType: 'sandbox', revision: config.revision, payload: config as unknown as Record<string, unknown> };
    await this.storage.transact()
      .set(sandboxRecordKey(actor.tenantId), sandboxRow, { entityName: ENTITY, conditions: equals('revision', expectedRevision) })
      .set(eventKey, { tenantId: actor.tenantId, recordType: 'event', sequence: event.sequence, eventHash: event.eventHash, payload: event as unknown as Record<string, unknown> }, { entityName: ENTITY, conditions: absent('sequence') as any })
      .set(headKey, { tenantId: actor.tenantId, recordType: 'head', sequence: nextLedger.sequence, eventHash: nextLedger.headHash, payload: nextLedger as unknown as Record<string, unknown> }, { entityName: ENTITY, conditions: (ledger.sequence === 0 ? absent('sequence') : equals('sequence', ledger.sequence)) as any })
      .execute();
  }

  /** Prove the deployed Custom Entity transaction conditions (including check() and conditional delete()) are enforced. */
  async validateConditionalTransactions(tenantId: string): Promise<void> {
    if (!tenantId) throw new GovernanceError('TENANT_REQUIRED', 'Forge tenant context is required for the storage validation.');
    const key = `validation:${tenantKey(tenantId)}:${randomUUID()}`;
    const probeKey = `validation-probe:${tenantKey(tenantId)}:${randomUUID()}`;
    const absentKey = `validation-absent:${tenantKey(tenantId)}:${randomUUID()}`;
    const hash = digest(key);
    const initial: StoredEntity = { tenantId, recordType: 'validation', revision: 0, eventHash: hash, payload: { created: true } };
    await this.storage.transact().set(key, initial, { entityName: ENTITY, conditions: absent() }).execute();
    const advanced: StoredEntity = { ...initial, revision: 1, payload: { created: true, advanced: true } };
    await this.storage.transact().set(key, advanced, { entityName: ENTITY, conditions: equals('revision', 0) }).execute();
    let staleWriteRejected = false;
    try {
      await this.storage.transact().set(key, { ...advanced, revision: 2 }, { entityName: ENTITY, conditions: equals('revision', 0) }).execute();
    } catch { staleWriteRejected = true; }
    // Verify check() on present compound condition, absent key, stale key, and conditional delete().
    const probeInitial: StoredEntity = { tenantId, recordType: 'validation-probe', revision: 1, payload: { ok: true } };
    const probeBad: StoredEntity = { tenantId, recordType: 'validation-probe', revision: 2, payload: { bad: true } };
    await this.storage.transact()
      .check(key, { entityName: ENTITY, conditions: equals('revision', 1).and('tenantId', FilterConditions.equalTo(tenantId)).and('recordType', FilterConditions.equalTo('validation')).and('eventHash', FilterConditions.equalTo(hash)) })
      .check(absentKey, { entityName: ENTITY, conditions: absent() })
      .set(probeKey, probeInitial, { entityName: ENTITY, conditions: absent() })
      .execute();
    let staleCheckRejected = false;
    try {
      await this.storage.transact()
        .check(key, { entityName: ENTITY, conditions: equals('revision', 0) })
        .set(probeKey, probeBad, { entityName: ENTITY, conditions: equals('revision', 1) })
        .execute();
    } catch { staleCheckRejected = true; }
    let compoundCheckRejected = false;
    try {
      await this.storage.transact()
        .check(key, { entityName: ENTITY, conditions: equals('revision', 1).and('eventHash', FilterConditions.equalTo('0'.repeat(64))) })
        .set(probeKey, probeBad, { entityName: ENTITY, conditions: equals('revision', 1) })
        .execute();
    } catch { compoundCheckRejected = true; }
    let staleDeleteRejected = false;
    try {
      await this.storage.transact().delete(probeKey, { entityName: ENTITY, conditions: equals('revision', 999) }).execute();
    } catch { staleDeleteRejected = true; }
    const current = await this.storage.entity<StoredEntity>(ENTITY).get(key);
    const probe = await this.storage.entity<StoredEntity>(ENTITY).get(probeKey);
    if (current) await this.storage.transact().delete(key, { entityName: ENTITY, conditions: equals('revision', current.revision ?? -1) }).execute();
    if (probe) await this.storage.transact().delete(probeKey, { entityName: ENTITY, conditions: equals('revision', probe.revision ?? -1) }).execute();
    if (!staleWriteRejected || !staleCheckRejected || !compoundCheckRejected || !staleDeleteRejected || current?.tenantId !== tenantId || current.revision !== 1 || probe?.revision !== 1) {
      throw new GovernanceError('STORAGE_CONCURRENCY_UNAVAILABLE', 'Custom Entity conditional-write/check validation failed; execution remains disabled.');
    }
  }
}

export class ForgeJiraExecutionAdapter implements SandboxAdministrationAdapter {
  readonly enabled = true;
  async isExecutionAuthorized(): Promise<boolean> { return false; }

  async resolveProjectAsUser(actor: GovernanceActor, projectId: string): Promise<{ id: string; key: string }> {
    this.assertActor(actor);
    const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectId}`);
    const project = await this.json(response);
    if (String(project.id) !== projectId || typeof project.key !== 'string') throw new GovernanceError('SANDBOX_PROJECT_INVALID', 'Jira project identity did not match its stored immutable ID.');
    return { id: String(project.id), key: project.key };
  }

  async resolveProjectByKeyAsUser(actor: GovernanceActor, projectKey: 'TGEXEC'): Promise<{ id: string; key: string }> {
    this.assertActor(actor);
    const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`);
    const project = await this.json(response);
    if (String(project.key) !== projectKey || !/^\d+$/.test(String(project.id))) throw new GovernanceError('SANDBOX_PROJECT_INVALID', 'Jira project key did not resolve to a valid project ID.');
    return { id: String(project.id), key: project.key };
  }

  async hasPermission(actor: GovernanceActor, projectKey: string, permission: 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS'): Promise<boolean> {
    this.assertActor(actor);
    const params = new URLSearchParams({ permissions: permission, projectKey });
    const response = await api.asUser().requestJira(route`/rest/api/3/mypermissions?${params}`);
    const body = await this.json(response);
    return body.permissions?.[permission]?.havePermission === true;
  }

  async hasGlobalAdminPermission(actor: GovernanceActor): Promise<boolean> {
    this.assertActor(actor);
    const params = new URLSearchParams({ permissions: 'ADMINISTER' });
    const response = await api.asUser().requestJira(route`/rest/api/3/mypermissions?${params}`);
    const body = await this.json(response);
    return body.permissions?.ADMINISTER?.havePermission === true;
  }

  async readIssueAsUser(actor: GovernanceActor, issueKey: string): Promise<JiraIssueState> {
    this.assertActor(actor);
    const params = new URLSearchParams({ fields: 'project,labels,priority,duedate,updated' });
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?${params}`);
    const body = await this.json(response); const fields = body.fields ?? {};
    if (body.key !== issueKey || !/^\d+$/.test(String(body.id)) || !/^\d+$/.test(String(fields.project?.id))
      || !fields.project?.key || !Number.isFinite(Date.parse(fields.updated))
      || !Array.isArray(fields.labels) || fields.labels.some((label: unknown) => typeof label !== 'string' || label.length === 0 || label.length > 255)
      || new Set(fields.labels).size !== fields.labels.length) throw new GovernanceError('JIRA_RESPONSE_INVALID', 'Jira issue response omitted required execution evidence.');
    return {
      issueKey: String(body.key), issueId: String(body.id), projectKey: String(fields.project.key), projectId: String(fields.project.id), updatedAt: String(fields.updated),
      fields: {
        labels: fields.labels,
        priority: fields.priority?.id == null ? null : String(fields.priority.id),
        duedate: typeof fields.duedate === 'string' ? fields.duedate : null,
      },
    };
  }

  async readEditMetadataAsUser(actor: GovernanceActor, issueKey: string): Promise<JiraEditMetadata> {
    this.assertActor(actor);
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/editmeta`);
    const body = await this.json(response);
    const fields: JiraEditMetadata['fields'] = {};
    for (const field of ['labels', 'priority', 'duedate'] as const) {
      const meta = body.fields?.[field];
      if (meta) fields[field] = { editable: Array.isArray(meta.operations) && meta.operations.length > 0, operations: Array.isArray(meta.operations) ? meta.operations.filter((item: unknown): item is string => typeof item === 'string') : [] };
    }
    return { fields };
  }

  async updateFieldsAsUser(actor: GovernanceActor, issueKey: string, changes: Partial<Record<ReversibleField, JiraFieldValue>>, beforeWrite?: BeforeJiraWrite): Promise<void> {
    this.assertActor(actor);
    const fieldKeys = Object.keys(changes);
    if (!fieldKeys.length || fieldKeys.some((field) => !['labels', 'priority', 'duedate'].includes(field))) throw tagDispatchError(new GovernanceError('UNSUPPORTED_MUTATION', 'Only allowlisted Jira fields can be updated.'), 'not-sent');
    const fields: Record<string, unknown> = {};
    if (Object.hasOwn(changes, 'labels')) fields.labels = changes.labels;
    if (Object.hasOwn(changes, 'priority')) fields.priority = changes.priority === null ? null : { id: changes.priority };
    if (Object.hasOwn(changes, 'duedate')) fields.duedate = changes.duedate;
    if (beforeWrite) {
      try { assertDispatchDeadline(await beforeWrite()); }
      catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
    });
    if (!response.ok) {
      throw tagDispatchError(new GovernanceError(response.status === 409 ? 'JIRA_CONFLICT' : response.status === 403 ? 'PERMISSION_DENIED' : 'JIRA_UPDATE_FAILED', `Jira rejected the field update (HTTP ${response.status}).`), 'ambiguous');
    }
  }

  async addLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    await this.updateLabelOperation(actor, issueKey, label, 'add', beforeWrite);
  }

  async removeLabelAsUser(actor: GovernanceActor, issueKey: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    await this.updateLabelOperation(actor, issueKey, label, 'remove', beforeWrite);
  }

  private async updateLabelOperation(actor: GovernanceActor, issueKey: string, label: string, operation: 'add' | 'remove', beforeWrite?: BeforeJiraWrite): Promise<void> {
    this.assertActor(actor);
    if (label !== 'teamguard-deferral-candidate') throw tagDispatchError(new GovernanceError('UNSUPPORTED_MUTATION', 'Only the fixed governance annotation can use Jira label add/remove operations.'), 'not-sent');
    let meta: JiraEditMetadata;
    try { meta = await this.readEditMetadataAsUser(actor, issueKey); }
    catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    if (meta.fields.labels?.editable !== true || !meta.fields.labels.operations.includes(operation)) throw tagDispatchError(new GovernanceError('FIELD_NOT_EDITABLE', `Jira editmeta does not permit label ${operation} for this issue.`), 'not-sent');
    if (beforeWrite) {
      try { assertDispatchDeadline(await beforeWrite()); }
      catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ update: { labels: [{ [operation]: label }] } }),
    });
    if (!response.ok) {
      throw tagDispatchError(new GovernanceError(response.status === 409 ? 'JIRA_CONFLICT' : response.status === 403 ? 'PERMISSION_DENIED' : 'JIRA_UPDATE_FAILED', `Jira rejected the label ${operation} (HTTP ${response.status}).`), 'ambiguous');
    }
  }

  private assertActor(actor: GovernanceActor): void { if (!actor?.tenantId || !actor.accountId) throw new GovernanceError('CONTEXT_UNAVAILABLE', 'Forge user and tenant context are required.'); }
  private async json(response: APIResponse): Promise<any> {
    if (!response.ok) throw new GovernanceError(response.status === 403 ? 'PERMISSION_DENIED' : response.status === 404 ? 'JIRA_NOT_FOUND' : `JIRA_HTTP_${response.status}`, `Jira request failed (HTTP ${response.status}).`);
    try { return await response.json(); } catch { throw new GovernanceError('JIRA_RESPONSE_INVALID', 'Jira returned an unreadable response.'); }
  }
}

/** Gate every read and write against a dynamically resolved administrator allowlist entry. */
export class AllowlistedJiraExecutionAdapter implements JiraExecutionAdapter {
  readonly enabled: boolean;
  constructor(private readonly repository: GovernanceRepository, private readonly inner: JiraExecutionAdapter) { this.enabled = inner.enabled && repository.durable; }
  async resolveProjectAsUser(actor: GovernanceActor, id: string) { return this.inner.resolveProjectAsUser(actor, id); }
  async isExecutionAuthorized(actor: GovernanceActor): Promise<boolean> {
    const config = await this.repository.getSandboxConfiguration(actor.tenantId);
    if (!this.enabled || !actor.accountId || !hasCurrentSandboxLease(config, actor.tenantId)) return false;
    const project = await this.inner.resolveProjectAsUser(actor, config.projectId);
    const current = await this.repository.getSandboxConfiguration(actor.tenantId);
    return hasCurrentSandboxLease(current, actor.tenantId) && current.revision === config.revision
      && project.id === current.projectId && project.key === current.projectKey;
  }
  async hasPermission(actor: GovernanceActor, key: string, permission: 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS'): Promise<boolean> {
    const allowed = await this.requireAllowlistedProject(actor, key);
    if (!allowed) return false;
    return this.inner.hasPermission(actor, key, permission);
  }
  async readIssueAsUser(actor: GovernanceActor, key: string): Promise<JiraIssueState> {
    const config = await this.requireAllowlistedProject(actor, key.split('-').slice(0, -1).join('-'));
    if (!config) throw new GovernanceError('PROJECT_NOT_ALLOWLISTED', 'Issue is outside the administrator-configured sandbox project.');
    const issue = await this.inner.readIssueAsUser(actor, key);
    if (issue.issueKey !== key || issue.projectKey !== config.projectKey || issue.projectId !== config.projectId) throw new GovernanceError('PROJECT_NOT_ALLOWLISTED', 'Issue is outside the administrator-configured sandbox project.');
    return issue;
  }
  async readEditMetadataAsUser(actor: GovernanceActor, key: string): Promise<JiraEditMetadata> { await this.readIssueAsUser(actor, key); return this.inner.readEditMetadataAsUser(actor, key); }
  private async assertMutationLease(actor: GovernanceActor, projectId: string) {
    const config = await this.repository.getSandboxConfiguration(actor.tenantId);
    if (!this.enabled || !actor.accountId || !hasCurrentSandboxLease(config, actor.tenantId) || config.projectId !== projectId) {
      throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'The sandbox lease expired or changed before the Jira write.');
    }
  }
  async updateFieldsAsUser(actor: GovernanceActor, key: string, changes: Partial<Record<ReversibleField, JiraFieldValue>>, beforeWrite?: BeforeJiraWrite): Promise<void> {
    let issue: JiraIssueState;
    try {
      issue = await this.readIssueAsUser(actor, key);
      await this.assertMutationLease(actor, issue.projectId);
    } catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    return this.inner.updateFieldsAsUser(actor, issue.issueId, changes, beforeWrite && (() => beforeWrite(issue)));
  }
  async addLabelAsUser(actor: GovernanceActor, key: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    let issue: JiraIssueState;
    const verify = () => this.assertMutationLease(actor, issue.projectId);
    try {
      issue = await this.readIssueAsUser(actor, key);
      await verify();
    } catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    return this.inner.addLabelAsUser(actor, issue.issueId, label, beforeWrite && (async () => { await verify(); return beforeWrite(issue); }));
  }
  async removeLabelAsUser(actor: GovernanceActor, key: string, label: string, beforeWrite?: BeforeJiraWrite): Promise<void> {
    let issue: JiraIssueState;
    const verify = () => this.assertMutationLease(actor, issue.projectId);
    try {
      issue = await this.readIssueAsUser(actor, key);
      await verify();
    } catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
    return this.inner.removeLabelAsUser(actor, issue.issueId, label, beforeWrite && (async () => { await verify(); return beforeWrite(issue); }));
  }
  get removeOwnedLabelAsUser(): JiraExecutionAdapter['removeOwnedLabelAsUser'] {
    const remove = this.inner.removeOwnedLabelAsUser;
    if (!remove) return undefined;
    return async (actor, key, label, operationId, beforeWrite) => {
      let issue: JiraIssueState;
      const verify = () => this.assertMutationLease(actor, issue.projectId);
      try {
        issue = await this.readIssueAsUser(actor, key);
        await verify();
      } catch (error) { throw error instanceof Error ? tagDispatchError(error, 'not-sent') : error; }
      return remove.call(this.inner, actor, issue.issueId, label, operationId, async () => { await verify(); return beforeWrite(issue); });
    };
  }

  private async requireAllowlistedProject(actor: GovernanceActor, projectKey: string): Promise<SandboxConfiguration | null> {
    if (actor.tenantId.length < 1 || projectKey !== 'TGEXEC') return null;
    const config = await this.repository.getSandboxConfiguration(actor.tenantId);
    if (!config || config.tenantId !== actor.tenantId || config.projectKey !== 'TGEXEC') return null;
    const resolved = await this.inner.resolveProjectAsUser(actor, config.projectId);
    if (resolved.id !== config.projectId || resolved.key !== config.projectKey) throw new GovernanceError('SANDBOX_IDENTITY_CHANGED', 'The allowlisted sandbox project no longer matches its configured Jira ID.');
    return config;
  }
}

export class ForgeGovernanceAuthorizer implements GovernanceAuthorizer {
  constructor(private readonly jira: JiraExecutionAdapter) {}
  async isAuthorized(actor: GovernanceActor, decision: DecisionEnvelope, action: 'view' | 'approve' | 'reject' | 'execute' | 'rollback'): Promise<boolean> {
    if (actor.tenantId !== decision.tenantId || !actor.accountId || decision.projectKeys.length !== 1 || decision.projectKeys[0] !== 'TGEXEC') return false;
    const permission = action === 'execute' || action === 'rollback' ? 'EDIT_ISSUES' : action === 'view' ? 'BROWSE_PROJECTS' : 'ADMINISTER_PROJECTS';
    for (const key of decision.projectKeys) if (!await this.jira.hasPermission(actor, key, permission)) return false;
    if (action === 'view' || action === 'approve' || action === 'reject') {
      for (const [index, key] of decision.issueKeys.entries()) {
        const issue = await this.jira.readIssueAsUser(actor, key);
        if (issue.issueKey !== key || issue.issueId !== decision.issueIds[index] || issue.projectId !== decision.projectIds[0]) return false;
      }
    }
    return true;
  }
}

const ANNOTATION_LABEL = 'teamguard-deferral-candidate';
const ANNOTATION_POLICY_VERSION = 'phase4b-annotation-policy-1.0.0';

/** Fixed, deny-by-default policy: this action is only a visible Jira annotation. */
export class GovernanceAnnotationPolicy implements GovernancePolicy {
  readonly version = ANNOTATION_POLICY_VERSION;
  allowsSelfApproval(envelope: DecisionEnvelope): boolean { return envelope.actionKind === 'governance-annotation' && envelope.approvalMode === 'single'; }
  evaluate(envelope: DecisionEnvelope) {
    const validAnnotation = envelope.actionKind === 'governance-annotation'
      && envelope.projectKeys.length === 1 && envelope.projectKeys[0] === 'TGEXEC'
      && envelope.changes.length === 1 && envelope.changes[0].operation === 'add-label'
      && envelope.changes[0].field === 'labels'
      && (envelope.changes[0].after as string[]).includes(ANNOTATION_LABEL)
      && envelope.mathematicalEvidence.forecastProduced === false
      && envelope.utilityAssumptions.kind === 'none';
    const policyHash = canonicalDigest({ version: this.version, tenantId: envelope.tenantId, projectIds: envelope.projectIds, issueIds: envelope.issueIds, actionKind: envelope.actionKind, snapshotHash: envelope.snapshotHash, changes: envelope.changes, mathInputHash: envelope.mathematicalEvidence.inputHash });
    return { outcome: validAnnotation ? envelope.approvalMode === 'dual' ? 'REQUIRE_DUAL_APPROVAL' as const : 'REQUIRE_APPROVAL' as const : 'DENY' as const, policyHash };
  }
}

export function createForgeGovernanceService(repository: GovernanceRepository, jira: SandboxAdministrationAdapter): GovernanceService {
  const restricted = new AllowlistedJiraExecutionAdapter(repository, jira);
  return new GovernanceService(repository, restricted, new GovernanceAnnotationPolicy(), new ForgeGovernanceAuthorizer(restricted));
}

/** Build the only production proposal from freshly authorized TGEXEC data. */
export async function proposeGovernanceAnnotation(actor: GovernanceActor, issueKey: string, repository: GovernanceRepository, jira: SandboxAdministrationAdapter, requireDualApproval = false): Promise<DecisionRecord> {
  if (!/^TGEXEC-\d+$/.test(issueKey)) throw new GovernanceError('PROJECT_NOT_ALLOWLISTED', 'Governance annotations can target only an issue in the reserved TGEXEC sandbox.');
  const service = createForgeGovernanceService(repository, jira);
  const restricted = new AllowlistedJiraExecutionAdapter(repository, jira);
  if (!await restricted.isExecutionAuthorized(actor)) throw new GovernanceError('SANDBOX_NOT_AUTHORIZED', 'Proposal creation is disabled until a Jira administrator authorizes TGEXEC and live conditional storage validation succeeds.');
  if (!await restricted.hasPermission(actor, 'TGEXEC', 'BROWSE_PROJECTS') || !await restricted.hasPermission(actor, 'TGEXEC', 'EDIT_ISSUES')) throw new GovernanceError('PERMISSION_DENIED', 'Current Jira permissions do not allow this sandbox annotation.');
  const issue = await restricted.readIssueAsUser(actor, issueKey);
  const metadata = await restricted.readEditMetadataAsUser(actor, issueKey);
  const labels = issue.fields.labels as string[];
  if (labels.includes(ANNOTATION_LABEL)) throw new GovernanceError('ANNOTATION_ALREADY_PRESENT', 'The governance annotation already exists; no duplicate proposal was created.');
  if (labels.length >= 50 || metadata.fields.labels?.editable !== true || !metadata.fields.labels.operations.includes('add')) throw new GovernanceError('FIELD_NOT_EDITABLE', 'Jira editmeta does not allow adding the governance label to this issue.');

  const capturedAt = new Date().toISOString();
  const snapshotId = randomUUID();
  const mathInput = {
    schemaVersion: '1.0.0', tenantSnapshotId: snapshotId, capturedAt, projectKeys: ['TGEXEC'],
    issues: [{ issueKey, projectKey: 'TGEXEC', summary: '', status: 'Unknown', statusCategory: 'unknown', priority: 'unknown', dueDate: null, updatedAt: issue.updatedAt, provenance: { state: 'live', source: 'jira', permissionMode: 'asUser', fetchedAt: capturedAt, snapshotId } }],
    dependencies: [], durationsByIssue: {}, deadline: null,
  };
  const math = await analyzeGraph(mathInput, {
    seed: 0, retrieval: { state: 'complete', issueCount: 1, pageCount: 1, warning: null },
    evidence: [{ id: issue.issueId, key: issue.issueKey, projectKey: issue.projectKey, summary: '', estimateSeconds: null, durationSource: 'missing', durationDays: null, durationAssumptionId: null }],
  });
  const mathematicalEvidence = { engineVersion: ALGORITHM_VERSION, inputHash: math.inputHash, graphDigest: canonicalDigest(math.graph), state: math.state, forecastProduced: math.monteCarlo !== null, warnings: math.validationIssues.map((item) => item.code) };
  const snapshot = { tenantId: actor.tenantId, actorAccountId: actor.accountId, projectId: issue.projectId, projectKey: issue.projectKey, issueId: issue.issueId, issueKey: issue.issueKey, updatedAt: issue.updatedAt, labels, mathInputHash: math.inputHash, mathGraphDigest: mathematicalEvidence.graphDigest };
  const envelope: DecisionEnvelope = {
    schemaVersion: 'phase4b-decision-1.1.0', decisionId: randomUUID(), proposalVersion: 1, tenantId: actor.tenantId,
    proposedByAccountId: actor.accountId, actionKind: 'governance-annotation', projectKeys: ['TGEXEC'], projectIds: [issue.projectId], issueKeys: [issue.issueKey], issueIds: [issue.issueId],
    snapshotId, snapshotHash: canonicalDigest(snapshot), policyVersion: ANNOTATION_POLICY_VERSION, policyHash: '0'.repeat(64),
    algorithmVersion: GOVERNANCE_ALGORITHM_VERSION, mathematicalEvidence, utilityAssumptions: { kind: 'none', units: null, description: 'Annotation only; no schedule, cost, utility, or scope-change estimate is claimed.' },
    policyOutcome: requireDualApproval ? 'REQUIRE_DUAL_APPROVAL' : 'REQUIRE_APPROVAL', approvalMode: requireDualApproval ? 'dual' : 'single', expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    changes: [{ issueKey: issue.issueKey, projectKey: issue.projectKey, field: 'labels', operation: 'add-label', before: [...labels], after: [...labels, ANNOTATION_LABEL] }],
    advisoryReferences: [{ issueKey: issue.issueKey, interventionKind: 'governance-annotation-only; no sprint removal or scope deferral' }],
  };
  envelope.policyHash = new GovernanceAnnotationPolicy().evaluate(envelope).policyHash;
  return service.propose(actor, envelope);
}

/** Configure only the reserved TGEXEC project after checking the caller's global Jira-admin permission. */
export async function configureSandbox(actor: GovernanceActor, repository: GovernanceRepository, jira: SandboxAdministrationAdapter): Promise<SandboxConfiguration> {
  if (!await jira.hasGlobalAdminPermission(actor)) throw new GovernanceError('SANDBOX_ADMIN_REQUIRED', 'Only a Jira administrator can configure the execution sandbox.');
  const project = await jira.resolveProjectByKeyAsUser(actor, 'TGEXEC');
  if (project.key !== 'TGEXEC' || !/^\d+$/.test(String(project.id))) throw new GovernanceError('SANDBOX_PROJECT_INVALID', 'Jira did not return the expected TGEXEC project identity.');
  const previous = await repository.getSandboxConfiguration(actor.tenantId);
  const config: SandboxConfiguration = { tenantId: actor.tenantId, projectKey: 'TGEXEC', projectId: String(project.id), configuredBy: actor.accountId, configuredAt: new Date().toISOString(), revision: (previous?.revision ?? 0) + 1, executionAuthorized: false, authorizedBy: null, storageValidatedAt: null };
  await repository.setSandboxConfiguration(config, previous?.revision ?? null);
  return config;
}

/** Require a separate administrator action and prove storage CAS before any mutation service can pass its gate. */
export async function authorizeSandboxExecution(actor: GovernanceActor, repository: GovernanceRepository, jira: SandboxAdministrationAdapter, diagnostic: { getVerifiedReceipt(binding: DiagnosticBinding, id: string): Promise<DiagnosticReceipt | null> }, binding: DiagnosticBinding, diagnosticId: string): Promise<SandboxConfiguration> {
  if (!await jira.hasGlobalAdminPermission(actor)) throw new GovernanceError('SANDBOX_ADMIN_REQUIRED', 'Only a Jira administrator can authorize the execution sandbox.');
  const config = await repository.getSandboxConfiguration(actor.tenantId);
  if (!config || config.tenantId !== actor.tenantId || config.projectKey !== 'TGEXEC') throw new GovernanceError('SANDBOX_NOT_CONFIGURED', 'Configure the reserved sandbox project before authorizing execution.');
  const resolved = await jira.resolveProjectAsUser(actor, config.projectId);
  if (resolved.id !== config.projectId || resolved.key !== 'TGEXEC') throw new GovernanceError('SANDBOX_IDENTITY_CHANGED', 'The configured sandbox project no longer matches its immutable Jira ID.');
  if (!await jira.hasPermission(actor, 'TGEXEC', 'BROWSE_PROJECTS') || !await jira.hasPermission(actor, 'TGEXEC', 'EDIT_ISSUES')) throw new GovernanceError('PERMISSION_DENIED', 'Current Jira permissions do not allow use of the authorized sandbox.');
  const receipt = await diagnostic.getVerifiedReceipt(binding, diagnosticId);
  if (!receipt) throw new GovernanceError('DIAGNOSTIC_RECEIPT_REQUIRED', 'Run a complete live storage self-check and provide its current server-stored receipt before separately authorizing execution.');
  const timestamp = new Date().toISOString();
  const authorized: SandboxConfiguration = { ...config, revision: config.revision + 1, executionAuthorized: true, authorizedBy: actor.accountId, storageValidatedAt: timestamp, storageDiagnosticId: receipt.diagnosticId, storageDiagnosticDigest: receipt.digest, storageDiagnosticVersion: receipt.diagnosticVersion, storageImplementationVersion: receipt.storageImplementationVersion, storageDiagnosticExpiresAt: receipt.expiresAt, storageCompatibilityVersion: STORAGE_COMPATIBILITY_VERSION };
  const productionRepository = repository as GovernanceRepository & { activateSandboxWithDiagnostic?: typeof ForgeGovernanceRepository.prototype.activateSandboxWithDiagnostic };
  if (!productionRepository.activateSandboxWithDiagnostic) throw new GovernanceError('STORAGE_ATOMIC_ACTIVATION_UNAVAILABLE', 'Atomic storage receipt consumption is unavailable; execution remains disabled.');
  await productionRepository.activateSandboxWithDiagnostic(authorized, config.revision, binding, receipt, actor);
  return authorized;
}

/** Revoke sandbox execution authority atomically (global Jira ADMINISTER required; safe rollback prerequisite). */
export async function revokeSandboxExecution(actor: GovernanceActor, repository: GovernanceRepository, jira: SandboxAdministrationAdapter): Promise<SandboxConfiguration> {
  if (!await jira.hasGlobalAdminPermission(actor)) throw new GovernanceError('SANDBOX_ADMIN_REQUIRED', 'Only a Jira administrator can revoke sandbox execution.');
  const config = await repository.getSandboxConfiguration(actor.tenantId);
  if (!config || config.tenantId !== actor.tenantId || config.projectKey !== 'TGEXEC') throw new GovernanceError('SANDBOX_NOT_CONFIGURED', 'Sandbox project is not configured.');
  const revoked: SandboxConfiguration = {
    ...config, revision: config.revision + 1, executionAuthorized: false, authorizedBy: null,
    storageValidatedAt: null, storageDiagnosticId: null, storageDiagnosticDigest: null,
    storageDiagnosticVersion: null, storageImplementationVersion: null, storageDiagnosticExpiresAt: null,
    storageCompatibilityVersion: STORAGE_COMPATIBILITY_VERSION,
  };
  const productionRepository = repository as GovernanceRepository & { revokeSandboxAtomically?: typeof ForgeGovernanceRepository.prototype.revokeSandboxAtomically };
  if (!productionRepository.revokeSandboxAtomically) {
    await repository.setSandboxConfiguration(revoked, config.revision);
    return revoked;
  }
  await productionRepository.revokeSandboxAtomically(revoked, config.revision, actor);
  return revoked;
}
