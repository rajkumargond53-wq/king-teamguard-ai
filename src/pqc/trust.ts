/**
 * The trust store: the only place a verifier learns which keys to believe.
 *
 * A store is a file the person running the verifier chooses. It is not inside any passport. Keys are named by fingerprint,
 * pinned to one algorithm and the tenants they may sign for, and have a lifecycle:
 *   ACTIVE   trusted inside its validity window.
 *   RETIRED  rotated out. Signatures claimed at or before `retiredAt` are still accepted. Later ones are not.
 *   REVOKED  every signature by it is rejected, whatever time it claims. (A forger can claim any time, so a revoked key cannot
 *            safely keep any old signatures.)
 * The store itself is not signed. Protect it as you protect the verifier: file permissions, or pin its SHA-256 out of band.
 */
import { fromBase64, hex, keyFingerprint } from './payload';
import { sha256Bytes } from '../passport/sha256';
import { canonical } from '../passport/canonical';
import { ALGORITHMS, SIGNATURE_LIMITS, TRUST_STORE_SCHEMA, isAlgorithm, type TrustStore, type TrustedKey } from './spec';

const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown) => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const KEY_FIELDS = ['keyId', 'algorithm', 'publicKey', 'label', 'tenantIds', 'status', 'notBefore', 'notAfter', 'retiredAt', 'successor', 'revokedAt', 'reason'];

export interface ParsedTrust { store: TrustStore | null; problem: string | null; digest: string | null }

export function parseTrustStore(text: string): ParsedTrust {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > SIGNATURE_LIMITS.trustStoreBytes) return { store: null, problem: `The trust store is ${bytes} bytes. The limit is ${SIGNATURE_LIMITS.trustStoreBytes}.`, digest: null };
  let value: unknown; try { value = JSON.parse(text); } catch { return { store: null, problem: 'The trust store is not valid JSON.', digest: null }; }
  const problem = trustProblem(value);
  return problem ? { store: null, problem, digest: null } : { store: value as TrustStore, problem: null, digest: hex(sha256Bytes(new TextEncoder().encode(canonical(value)))) };
}

/** A reason the store cannot be used, or null. Every key is checked, so one bad entry cannot hide behind good ones. */
export function trustProblem(value: unknown): string | null {
  if (!isRecord(value) || value.schema !== TRUST_STORE_SCHEMA) return `The trust store must be a ${TRUST_STORE_SCHEMA} file.`;
  for (const key of Object.keys(value)) if (!['schema', 'name', 'updatedAt', 'keys'].includes(key)) return `The trust store has an unexpected field "${key.slice(0, 40)}".`;
  if (typeof value.name !== 'string' || value.name.length > SIGNATURE_LIMITS.text || !isTime(value.updatedAt)) return 'The trust store needs a name and an update time.';
  if (!Array.isArray(value.keys) || value.keys.length > SIGNATURE_LIMITS.keys) return `The trust store must list at most ${SIGNATURE_LIMITS.keys} keys.`;
  const seen = new Set<string>();
  for (const [index, entry] of value.keys.entries()) {
    const where = `Key ${index + 1}`;
    if (!isRecord(entry)) return `${where} is not an object.`;
    for (const field of Object.keys(entry)) if (!KEY_FIELDS.includes(field)) return `${where} has an unexpected field "${field.slice(0, 40)}".`;
    if (!isAlgorithm(entry.algorithm)) return `${where} names an algorithm this verifier does not support.`;
    const publicKey = fromBase64(entry.publicKey, ALGORITHMS[entry.algorithm].publicKeyBytes);
    if (!publicKey || publicKey.length !== ALGORITHMS[entry.algorithm].publicKeyBytes) return `${where} has a public key of the wrong form or length for ${entry.algorithm}.`;
    if (entry.keyId !== keyFingerprint(entry.algorithm, publicKey)) return `${where} has a key id that is not the fingerprint of its public key.`;
    if (seen.has(entry.keyId)) return `${where} repeats a key id.`; seen.add(entry.keyId);
    if (typeof entry.label !== 'string' || entry.label.length > SIGNATURE_LIMITS.text) return `${where} needs a short label.`;
    if (!Array.isArray(entry.tenantIds) || entry.tenantIds.length > SIGNATURE_LIMITS.ids || entry.tenantIds.some((id: unknown) => typeof id !== 'string' || !id || id.length > SIGNATURE_LIMITS.text)) return `${where} needs a list of tenant ids.`;
    if (!['ACTIVE', 'RETIRED', 'REVOKED'].includes(entry.status)) return `${where} has an unknown status.`;
    for (const field of ['notBefore', 'notAfter', 'retiredAt', 'revokedAt']) if (entry[field] !== undefined && !isTime(entry[field])) return `${where} has an unreadable ${field}.`;
    if (entry.status === 'RETIRED' && entry.retiredAt === undefined) return `${where} is retired without a retirement time.`;
    if (entry.status === 'REVOKED' && entry.revokedAt === undefined) return `${where} is revoked without a revocation time.`;
    if (entry.successor !== undefined && (typeof entry.successor !== 'string' || !/^[a-f0-9]{64}$/.test(entry.successor))) return `${where} has a successor that is not a key id.`;
    if (entry.reason !== undefined && (typeof entry.reason !== 'string' || entry.reason.length > SIGNATURE_LIMITS.text)) return `${where} has a reason that is too long.`;
  }
  return null;
}

export const emptyStore = (name: string, updatedAt: string): TrustStore => ({ schema: TRUST_STORE_SCHEMA, name, updatedAt, keys: [] });

/** Adds an ACTIVE key. Returns a new store; refuses a key that is already present. */
export function addKey(store: TrustStore, key: Pick<TrustedKey, 'keyId' | 'algorithm' | 'publicKey' | 'label' | 'tenantIds'> & Partial<TrustedKey>, at: string): TrustStore {
  if (store.keys.some((item) => item.keyId === key.keyId)) throw new Error('That key is already in the trust store.');
  const next: TrustStore = { ...store, updatedAt: at, keys: [...store.keys, { ...key, status: 'ACTIVE' } as TrustedKey] };
  const problem = trustProblem(next); if (problem) throw new Error(problem); return next;
}
/** Marks a key REVOKED. A revoked key stays in the store as a tombstone, so it cannot be quietly re-added as active. */
export function revokeKey(store: TrustStore, keyId: string, at: string, reason: string): TrustStore {
  if (!store.keys.some((item) => item.keyId === keyId)) throw new Error('No such key in the trust store.');
  const next = { ...store, updatedAt: at, keys: store.keys.map((item) => item.keyId === keyId ? { ...item, status: 'REVOKED' as const, revokedAt: at, reason: reason.slice(0, SIGNATURE_LIMITS.text) } : item) };
  const problem = trustProblem(next); if (problem) throw new Error(problem); return next;
}
/** Rotation: the old key becomes RETIRED at a time and may name its successor. */
export function retireKey(store: TrustStore, keyId: string, at: string, successor?: string): TrustStore {
  const found = store.keys.find((item) => item.keyId === keyId);
  if (!found) throw new Error('No such key in the trust store.');
  if (found.status === 'REVOKED') throw new Error('A revoked key cannot be retired. Revocation is final.');
  const next = { ...store, updatedAt: at, keys: store.keys.map((item) => item.keyId === keyId ? { ...item, status: 'RETIRED' as const, retiredAt: at, ...(successor ? { successor } : {}) } : item) };
  const problem = trustProblem(next); if (problem) throw new Error(problem); return next;
}
