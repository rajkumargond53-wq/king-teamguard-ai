import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../../../src/quant/engine';
import { canonicalDigest, decisionDigest } from '../../../src/governance/core';
import { canonical, CanonicalError } from '../../../src/passport/canonical';
import { sha256Hex } from '../../../src/passport/sha256';
import { verifyPassport } from '../../../src/passport/verify';
import { independentTools } from '../../../src/passport/tools';
import { makePassport, manifest } from './test-support/passport-fixture';

describe('the passport\'s own SHA-256 and canonical JSON', () => {
  it('equals node:crypto on empty, short, block-boundary and long input', () => {
    for (const text of ['', 'a', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), 'x'.repeat(65), 'é€𝄞'.repeat(40), 'long '.repeat(5000)]) expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
  });
  it('writes the same text as the engine and the governance code for every value they accept', () => {
    const values = [null, true, 'a"b\\c\n', 0, -0, 1.5, 1e21, 123456789.123456789, [], {}, [1, [2, { b: 1, a: [null] }]], { z: 1, a: { y: [], x: 'é' }, 'k k': 0 }];
    for (const value of values) { expect(canonical(value)).toBe(canonicalJson(value)); expect(sha256Hex(canonical(value))).toBe(canonicalDigest(value)); }
  });
  it('refuses what has no single JSON form', () => {
    for (const value of [undefined, NaN, Infinity, () => 1, Symbol('x'), 1n, new Date(0), new Map(), { a: undefined }]) expect(() => canonical(value)).toThrow(CanonicalError);
    let deep: unknown = 1; for (let i = 0; i < 60; i++) deep = [deep];
    expect(() => canonical(deep)).toThrow(CanonicalError);
  });
  it('computes decision digests and approval counts as the governance service does', async () => {
    const { inputs } = await makePassport();
    for (const record of inputs.audit.records) {
      expect(independentTools.digestOf(record.envelope)).toBe(decisionDigest(record.envelope)); expect(independentTools.digestOf(record.envelope)).toBe(record.decisionDigest);
    }
    expect(inputs.audit.records.map((record) => independentTools.requiredApprovals(record.envelope)).sort()).toEqual([1, 2]);
  });
});

describe('an honest passport', () => {
  it('verifies, with every component labeled by how it is known', async () => {
    const { passport } = await makePassport();
    const result = await verifyPassport(JSON.parse(JSON.stringify(passport)), { manifest });
    const status = Object.fromEntries(result.components.map((item) => [item.id, item.status]));
    expect(status).toEqual({ structure: 'VERIFIED', digests: 'INTEGRITY_ONLY', mathematics: 'VERIFIED', forecast: 'VERIFIED', policy: 'VERIFIED', recovery: 'INTEGRITY_ONLY', formal: 'REFERENCED', audit: 'VERIFIED', temporal: 'VERIFIED', approvals: 'VERIFIED' });
    expect(result.summary).toMatchObject({ verdict: 'ACCEPTED_WITH_LIMITS', evidenceIntegrity: 'INTACT', authenticity: 'NOT_ESTABLISHED', executionAuthorization: 'NOT_ESTABLISHED', pinnedRoot: 'NOT_PROVIDED',
      referencedProofs: { policyAuthorizationTheorems: 16, temporalModelTheorems: 10, kernelReplayedHere: false } });
    expect(result.summary.calculationsRecomputed).toEqual(['mathematics', 'forecast', 'policy', 'temporal', 'approvals']);
  });
  it('is canonical: the same inputs give the same bytes and the same root', async () => {
    const [a, b] = [await makePassport(), await makePassport()];
    expect(canonical(a.passport)).toBe(canonical(b.passport)); expect(a.passport.digests.root).toBe(b.passport.digests.root);
  });
  it('never calls a manifest claim kernel-verified, and carries the 16 and 10 theorems apart', async () => {
    const { passport } = await makePassport();
    expect(passport.sections.formal!.policyTheorems).toHaveLength(16); expect(passport.sections.formal!.temporalTheorems).toHaveLength(10);
    expect(passport.sections.formal!.policyTheorems.every((theorem) => theorem.family === 'policy-authorization')).toBe(true);
    expect(passport.sections.formal!.temporalTheorems.every((theorem) => theorem.family === 'temporal-model')).toBe(true);
    expect(JSON.stringify(passport)).not.toMatch(/"status":"kernel-checked"/);
  });
  it('carries no Jira summaries and no email addresses', async () => {
    const { passport } = await makePassport(); const text = JSON.stringify(passport);
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i); expect(text).not.toContain('synthetic"');
  });
});
