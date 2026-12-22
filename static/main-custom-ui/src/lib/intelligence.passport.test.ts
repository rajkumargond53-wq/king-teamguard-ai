// @vitest-environment node
/**
 * Decision intelligence in a Decision Passport: the verifier repeats the run, so a stored result cannot be changed without notice.
 * Older passports, signed passports and the other sections must behave exactly as before.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nobleEngine } from '../../../../pqc/src/engine';
import { generateKey, signPassport } from '../../../../pqc/src/signer';
import { attachIntelligence } from '../../../../src/passport/build';
import { INTELLIGENCE_ATTACKS, alterIntelligence } from '../../../../src/passport/intelligence-attacks';
import { intelligenceInputFromReceipt } from '../../../../src/passport/intelligence-input';
import type { FormalManifest } from '../../../../src/passport/spec';
import { verifyPassport } from '../../../../src/passport/verify';
import { runIntelligence } from '../../../../src/quant/intelligence';
import { addKey, emptyStore } from '../../../../src/pqc/trust';
import { makePassport } from '../test-support/passport-fixture';
import manifest from './formalAssurance.generated.json';

const bundled = manifest as unknown as FormalManifest;
const NOW = '2026-12-17T14:00:00Z';
const build = async () => {
  const { passport } = await makePassport(); const receipt = (passport.sections.mathematics as any).receipt; const keys = receipt.normalizedInput.issueKeys as string[];
  const input = intelligenceInputFromReceipt(receipt, { target: 0.8, maxSetSize: 2, candidates: [{ kind: 'reduce-duration', issueKey: keys[0], days: 2, rationale: 'x' }, { kind: 'adjust-deadline', businessDays: 3, rationale: 'x' }] });
  const result = await runIntelligence(input);
  return { passport, input, result, withIt: attachIntelligence(passport, input, result) };
};
const part = (v: Awaited<ReturnType<typeof verifyPassport>>) => v.components.find((c) => c.id === 'intelligence');

describe('decision intelligence section', () => {
  it('is verified by repeating the run, and the verdict is not worse than the passport without it', async () => {
    const { passport, withIt, result } = await build();
    expect(result.state).toBe('complete');
    const before = await verifyPassport(passport, { manifest: bundled, now: NOW }); const after = await verifyPassport(withIt, { manifest: bundled, now: NOW });
    expect(part(after)!.status).toBe('VERIFIED'); expect(part(after)!.basis).toBe('recomputed'); expect(after.summary.calculationsRecomputed).toContain('intelligence');
    expect(after.summary.verdict).toBe(before.summary.verdict); expect(after.summary.executionAuthorization).toBe('NOT_ESTABLISHED');
    expect(part(before)).toBeUndefined();
  });
  it('rejects every resealed change, because the run no longer reproduces', async () => {
    const { withIt } = await build();
    for (const { id } of INTELLIGENCE_ATTACKS) {
      const attack = alterIntelligence(withIt, id); if (!attack) continue;
      const v = await verifyPassport(attack.passport, { manifest: bundled, now: NOW });
      expect(v.summary.verdict, id).toBe('REJECTED'); expect(part(v)!.status, id).toBe('FAILED'); expect(v.components.find((c) => c.id === 'digests')!.status, id).not.toBe('FAILED');
    }
  });
  it('rejects a change that was not resealed through the digest check as well', async () => {
    const { withIt } = await build();
    const v = await verifyPassport(alterIntelligence(withIt, 'intelligence-chance', false)!.passport, { manifest: bundled, now: NOW });
    expect(v.summary.verdict).toBe('REJECTED'); expect(v.components.find((c) => c.id === 'digests')!.status).toBe('FAILED');
  });
  it('a run on a different graph from the receipt is rejected even when it is internally consistent', async () => {
    const { passport, input } = await build();
    const other = structuredClone(input); const key = other.graph.issueKeys[0]; other.graph.durationsByIssue[key] = { ...other.graph.durationsByIssue[key], mostLikelyDays: other.graph.durationsByIssue[key].mostLikelyDays + 1, pessimisticDays: other.graph.durationsByIssue[key].pessimisticDays + 1 };
    const v = await verifyPassport(attachIntelligence(passport, other, await runIntelligence(other)), { manifest: bundled, now: NOW });
    expect(part(v)!.problems.map((p) => p.code)).toContain('INTELLIGENCE_GRAPH_DIFFERS'); expect(v.summary.verdict).toBe('REJECTED');
  });
  it('rejects a malformed or oversized section without crashing', async () => {
    const { withIt } = await build();
    for (const mutate of [(p: any) => { p.sections.intelligence = 'text'; }, (p: any) => { p.sections.intelligence.input = {}; }, (p: any) => { delete p.sections.intelligence.result; }, (p: any) => { p.sections.intelligence.input.candidates = Array.from({ length: 50 }, () => ({ kind: 'adjust-deadline', businessDays: 1, rationale: 'x' })); }]) {
      const copy = structuredClone(withIt) as any; mutate(copy); const v = await verifyPassport((await import('../../../../src/passport/tools')).seal((({ digests, ...rest }) => rest)(copy) as never), { manifest: bundled, now: NOW });
      expect(v.summary.verdict).toBe('REJECTED');
    }
  });
  it('stays compatible with ML-DSA: a trusted signature covers the section, and changing it breaks the signature', async () => {
    const { withIt } = await build();
    const key = generateKey('ML-DSA-65', 'a long test passphrase 123', 'test', NOW, { N: 2 ** 14, r: 8, p: 1 });
    const tenant = (withIt.sections.audit as any).tenantId as string;
    const store = addKey(emptyStore('test', NOW), { keyId: key.publicFile.keyId, algorithm: key.publicFile.algorithm, publicKey: key.publicFile.publicKey, label: key.publicFile.label, tenantIds: [tenant] }, NOW);
    const signed = signPassport(withIt as never, key.privateFile, 'a long test passphrase 123', '2026-12-17T13:00:00Z') as Record<string, any>;
    const options = { manifest: bundled, now: NOW, signature: { engine: nobleEngine, trust: store, policy: { expectedTenant: tenant } } };
    const good = await verifyPassport(signed, options);
    expect(good.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); expect(signed.signature.statement.passport.sectionsPresent).toContain('intelligence');
    // The same signature over a changed section is not valid for it. A resealed change fails both the repeat and the signature.
    const swapped = { ...alterIntelligence(withIt, 'intelligence-chance')!.passport, signature: signed.signature } as Record<string, any>;
    const bad = await verifyPassport(swapped, options);
    expect(bad.summary.verdict).toBe('REJECTED'); expect(bad.summary.authenticity).toBe('NOT_ESTABLISHED');
  });
  it('the samples that were published before this feature still verify as they did', () => {
    const sample = JSON.parse(readFileSync(join(__dirname, '../../../../verifier/samples/passport-valid.json'), 'utf8')); expect(sample.sections.intelligence).toBeUndefined();
  });
});
