// @vitest-environment node
/**
 * ML-DSA signatures on Decision Passports: official vectors, an independent implementation, and attacks.
 *
 * Three things are kept apart in every assertion: a signature that is cryptographically valid, a signer the verifier
 * trusts, and a passport whose content is right. None of them is execution authorization.
 */
import { createPublicKey, generateKeyPairSync, sign as osslSign, verify as osslVerify } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPLEMENTATIONS, nobleEngine } from '../../../../pqc/src/engine';
import { generateKey, readPrivateFile, signPassport, unlockSeed, writeNewFile, type PrivateKeyFile } from '../../../../pqc/src/signer';
import { canonical } from '../../../../src/passport/canonical';
import { seal } from '../../../../src/passport/tools';
import { verifyPassport } from '../../../../src/passport/verify';
import type { FormalManifest } from '../../../../src/passport/spec';
import { fromBase64, keyFingerprint, toBase64, buildStatement, signedMessage, fipsContext, withoutSignature } from '../../../../src/pqc/payload';
import { ALGORITHMS, FIPS204_CONTEXT, SIGN_DOMAIN, type AlgorithmId, type TrustStore } from '../../../../src/pqc/spec';
import { addKey, emptyStore, parseTrustStore, retireKey, revokeKey, trustProblem } from '../../../../src/pqc/trust';
import { SIGNATURE_ATTACKS, alterSigned } from '../../../../src/pqc/attacks';
import manifest from './formalAssurance.generated.json';

const root = join(__dirname, '../../../..');
const sampleText = readFileSync(join(root, 'verifier/samples/passport-valid.json'), 'utf8');
const solverText = readFileSync(join(root, 'verifier/samples/passport-solver.json'), 'utf8');
const bundled = manifest as unknown as FormalManifest;
const FAST = { N: 2 ** 14, r: 8, p: 1 };
const PASS = 'a long test passphrase 123';
const TENANT = JSON.parse(sampleText).sections.audit.tenantId as string;
const NOW = '2026-12-17T14:00:00Z';
const SIGNED_AT = '2026-12-17T13:00:00Z';
const hex = (value: string) => Uint8Array.from(Buffer.from(value, 'hex'));

/* One key per algorithm, made once. */
const keys = Object.fromEntries((Object.keys(ALGORITHMS) as AlgorithmId[]).map((algorithm) => [algorithm, generateKey(algorithm, PASS, `test ${algorithm}`, NOW, FAST)])) as Record<AlgorithmId, ReturnType<typeof generateKey>>;
const storeWith = (...entries: Array<{ key: ReturnType<typeof generateKey>; tenants?: string[]; mutate?: (store: TrustStore) => TrustStore }>): TrustStore => {
  let store = emptyStore('test', NOW);
  for (const { key, tenants } of entries) store = addKey(store, { keyId: key.publicFile.keyId, algorithm: key.publicFile.algorithm, publicKey: key.publicFile.publicKey, label: key.publicFile.label, tenantIds: tenants ?? [TENANT] }, NOW);
  return store;
};
const sign = (text: string, algorithm: AlgorithmId = 'ML-DSA-65', at = SIGNED_AT) => signPassport(JSON.parse(text), keys[algorithm].privateFile, PASS, at) as Record<string, any>;
const verify = (passport: unknown, store: TrustStore | null, policy: Record<string, unknown> = {}) =>
  verifyPassport(passport, { manifest: bundled, now: NOW, signature: { engine: nobleEngine, trust: store, policy: { expectedTenant: TENANT, ...policy } } });
const sigCode = (v: Awaited<ReturnType<typeof verify>>) => v.components.find((c) => c.id === 'signature')!.problems.map((p) => p.code);
const status = (v: Awaited<ReturnType<typeof verify>>) => v.components.find((c) => c.id === 'signature')?.status;
const clone = <T,>(value: T): T => structuredClone(value);

describe('Official NIST vectors (ACVP-Server, ML-DSA FIPS 204)', () => {
  const vectors = JSON.parse(readFileSync(join(root, 'pqc/vectors/acvp-ml-dsa-subset.json'), 'utf8'));
  it('names its source and covers every parameter set', () => {
    expect(vectors.source).toContain('usnistgov/ACVP-Server'); expect(vectors.sourceCommit).toMatch(/^[a-f0-9]{40}$/);
    for (const kind of ['keyGen', 'sigGen', 'sigVer']) for (const set of Object.keys(ALGORITHMS)) expect(vectors[kind].some((t: any) => t.set === set)).toBe(true);
  });
  it('key generation from a seed gives the NIST public and secret keys', () => {
    for (const t of vectors.keyGen) { const { publicKey, secretKey } = IMPLEMENTATIONS[t.set as AlgorithmId].keygen(hex(t.seed)); expect(Buffer.from(publicKey).toString('hex').toUpperCase()).toBe(t.pk.toUpperCase()); expect(Buffer.from(secretKey).toString('hex').toUpperCase()).toBe(t.sk.toUpperCase()); }
  });
  it('deterministic signing reproduces the NIST signature byte for byte', () => {
    for (const t of vectors.sigGen) { const sig = IMPLEMENTATIONS[t.set as AlgorithmId].sign(hex(t.message), hex(t.sk), { context: hex(t.context), extraEntropy: false }); expect(Buffer.from(sig).toString('hex').toUpperCase()).toBe(t.signature.toUpperCase()); }
  });
  it('verification agrees with NIST on valid and altered signatures, in the library and in OpenSSL', () => {
    let rejected = 0;
    for (const t of vectors.sigVer) {
      const algorithm = t.set as AlgorithmId;
      expect(IMPLEMENTATIONS[algorithm].verify(hex(t.signature), hex(t.message), hex(t.pk), { context: hex(t.context) })).toBe(t.testPassed);
      const publicKey = createPublicKey({ key: Buffer.from(t.pk, 'hex'), format: 'raw-public', asymmetricKeyType: algorithm.toLowerCase().replace('-dsa-', '-dsa-') as never } as never);
      expect(osslVerify(null, Buffer.from(t.message, 'hex'), { key: publicKey, context: Buffer.from(t.context, 'hex') } as never, Buffer.from(t.signature, 'hex'))).toBe(t.testPassed);
      if (!t.testPassed) rejected++;
    }
    expect(rejected).toBeGreaterThanOrEqual(9);
  });
});

describe('Independent implementation: OpenSSL (node:crypto) against the pinned library', () => {
  for (const algorithm of Object.keys(ALGORITHMS) as AlgorithmId[]) {
    it(`${algorithm}: same seed gives the same public key, and each verifies the other's signatures with a context`, () => {
      const name = algorithm.toLowerCase();
      const pair = generateKeyPairSync(name as never); // OpenSSL makes the key
      const jwk = pair.privateKey.export({ format: 'jwk' }) as { priv: string; pub: string }; const seed = Buffer.from(jwk.priv, 'base64url'); expect(seed.length).toBe(32); // in FIPS 204 the seed is the private key
      const priv = pair.privateKey; const ossl = pair.publicKey.export({ format: 'raw-public' }) as Buffer;
      const noble = IMPLEMENTATIONS[algorithm].keygen(seed); // the library derives the key from OpenSSL's seed
      expect(Buffer.from(noble.publicKey).equals(ossl)).toBe(true);
      const message = Buffer.from('KING interop message'); const context = Buffer.from(FIPS204_CONTEXT);
      const nobleSig = IMPLEMENTATIONS[algorithm].sign(message, noble.secretKey, { context });
      expect(osslVerify(null, message, { key: pair.publicKey, context } as never, Buffer.from(nobleSig))).toBe(true);
      const osslSig = osslSign(null, message, { key: priv, context } as never);
      expect(IMPLEMENTATIONS[algorithm].verify(osslSig, message, noble.publicKey, { context })).toBe(true);
      expect(IMPLEMENTATIONS[algorithm].verify(osslSig, message, noble.publicKey, { context: Buffer.from('other') })).toBe(false);
      expect(name).toContain('ml-dsa');
    });
  }
  it('the passport check accepts a signature made by OpenSSL and not by the library', async () => {
    const algorithm: AlgorithmId = 'ML-DSA-65'; const pair = generateKeyPairSync('ml-dsa-65'); const priv = pair.privateKey;
    const publicKey = new Uint8Array(pair.publicKey.export({ format: 'raw-public' }) as Buffer);
    const fingerprint = keyFingerprint(algorithm, publicKey); const passport = JSON.parse(sampleText);
    const statement = buildStatement(passport, algorithm, fingerprint, SIGNED_AT);
    const signature = osslSign(null, Buffer.from(signedMessage(statement)), { key: priv, context: Buffer.from(fipsContext()) } as never);
    const signed = { ...passport, signature: { schema: 'king-passport-signature-1', algorithm, keyId: fingerprint, publicKey: toBase64(publicKey), statement, signature: toBase64(new Uint8Array(signature)) } };
    const store = addKey(emptyStore('ossl', NOW), { keyId: fingerprint, algorithm, publicKey: toBase64(publicKey), label: 'openssl', tenantIds: [TENANT] }, NOW);
    const result = await verify(signed, store); expect(status(result)).toBe('VERIFIED'); expect(result.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
  });
});

describe('Signed passports: what a valid signature does and does not establish', () => {
  it('a trusted signer is verified, while execution authorization stays not established', async () => {
    const signed = sign(sampleText); const result = await verify(signed, storeWith({ key: keys['ML-DSA-65'] }));
    expect(result.summary.verdict).toBe('ACCEPTED_WITH_LIMITS'); expect(status(result)).toBe('VERIFIED');
    expect(result.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); expect(result.summary.signer?.fingerprint).toBe(keys['ML-DSA-65'].publicFile.keyId);
    expect(result.summary.executionAuthorization).toBe('NOT_ESTABLISHED');
    // the other components are exactly what the unsigned passport gets
    const plain = await verifyPassport(JSON.parse(sampleText), { manifest: bundled, now: NOW });
    expect(result.components.filter((c) => c.id !== 'signature').map((c) => [c.id, c.status])).toEqual(plain.components.map((c) => [c.id, c.status]));
    expect(result.passportRoot).toBe(plain.passportRoot);
  });
  it('all three algorithms sign and verify; sizes match FIPS 204', async () => {
    for (const algorithm of Object.keys(ALGORITHMS) as AlgorithmId[]) {
      const signed = sign(sampleText, algorithm); expect(fromBase64(signed.signature.signature, 9999)!.length).toBe(ALGORITHMS[algorithm].signatureBytes);
      const result = await verify(signed, storeWith({ key: keys[algorithm] }), { minimumAlgorithm: 'ML-DSA-44' }); expect(result.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
    }
  });
  it('a valid signature with no trust store, or an unlisted key, does not establish the signer', async () => {
    const signed = sign(sampleText);
    for (const store of [null, emptyStore('empty', NOW), storeWith({ key: keys['ML-DSA-87'] })]) {
      const result = await verify(signed, store);
      expect(status(result)).toBe('NOT_ESTABLISHED'); expect(result.summary.authenticity).toBe('SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED'); expect(result.summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
      expect(result.components.find((c) => c.id === 'signature')!.notes.join(' ')).toMatch(/not (established|trusted)|not in the trust store|No trust store/);
    }
  });
  it('an unsigned passport is unchanged, and --require-signature rejects it (a stripped signature is caught)', async () => {
    const plain = await verifyPassport(JSON.parse(sampleText), { manifest: bundled, now: NOW });
    expect(plain.components.some((c) => c.id === 'signature')).toBe(false); expect(plain.summary.authenticity).toBe('NOT_ESTABLISHED'); expect(plain.summary.signer).toBeNull();
    const stripped = await verify(withoutSignature(sign(sampleText)), storeWith({ key: keys['ML-DSA-65'] }), { requireSignature: true });
    expect(stripped.summary.verdict).toBe('REJECTED'); expect(sigCode(stripped)).toEqual(['SIGNATURE_REQUIRED']);
  });
  it('binds the passport sections, schema versions, audit head and solver evidence into the signed statement', () => {
    const passport = JSON.parse(solverText); const statement = buildStatement(passport, 'ML-DSA-65', keys['ML-DSA-65'].publicFile.keyId, SIGNED_AT);
    expect(statement.domain).toBe(SIGN_DOMAIN); expect(statement.passport.sectionsPresent).toEqual(expect.arrayContaining(['mathematics', 'policy', 'formal', 'temporal', 'audit', 'solver']));
    for (const name of statement.passport.sectionsPresent) expect(statement.passport.sectionDigests[name]).toBe(passport.digests.sections[name]);
    expect(statement.passport.root).toBe(passport.digests.root); expect(statement.passport.tenantId).toBe(TENANT);
    expect(statement.passport.auditHead).toEqual(passport.sections.audit.head); expect(statement.versions.kdplVersion).toBe(passport.generator.kdplVersion);
    expect(statement.solverEvidence).toEqual({ schema: passport.sections.solver.evidence.schema, encoding: passport.sections.solver.evidence.encoding.version, queriesDigest: passport.sections.solver.evidence.encoding.queriesDigest, inputDigest: passport.sections.solver.evidence.inputDigest });
    expect(statement.signedAt).toBe(SIGNED_AT);
  });
  it('signs a passport that carries Z3 solver evidence, and altering that evidence breaks it even when re-sealed', async () => {
    const signed = sign(solverText); const store = storeWith({ key: keys['ML-DSA-65'] });
    const ok = await verify(signed, store); expect(ok.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); expect(ok.components.find((c) => c.id === 'solver')?.status).not.toBe('FAILED');
    const forged = clone(signed); forged.sections.solver.evidence.statuses = (forged.sections.solver.evidence.statuses[0] === 'S' ? 'U' : 'S') + forged.sections.solver.evidence.statuses.slice(1);
    const { signature, ...body } = forged; const { digests: _d, ...unsealed } = body; const resealed = { ...seal(unsealed as never), signature };
    const result = await verify(resealed, store); expect(result.summary.verdict).toBe('REJECTED'); expect(sigCode(result)).toContain('STATEMENT_DIFFERS');
  });
  it('the signature covers the audit head: a cut audit tail, re-sealed, is a different statement', async () => {
    const signed = sign(sampleText); const forged = clone(signed); forged.sections.audit.head.sequence += 1;
    const { signature, digests: _d, ...unsealed } = forged; const resealed = { ...seal(unsealed as never), signature };
    expect(sigCode(await verify(resealed, storeWith({ key: keys['ML-DSA-65'] })))).toContain('STATEMENT_DIFFERS');
  });
});

describe('Attacks on signed passports', () => {
  const store = () => storeWith({ key: keys['ML-DSA-65'] });
  it('a trusted key that signs content failing other checks never shows a trusted signer next to a rejection', async () => {
    const bad = JSON.parse(sampleText); bad.sections.mathematics.forecast.p50Days += 1; const { digests: _d, ...unsealed } = bad;
    const signedBad = signPassport(seal(unsealed as never) as never, keys['ML-DSA-65'].privateFile, PASS, SIGNED_AT) as Record<string, any>;
    const result = await verify(signedBad, store());
    expect(result.components.find((c) => c.id === 'signature')!.status).toBe('VERIFIED'); // the key really signed it...
    expect(result.summary.verdict).toBe('REJECTED'); expect(result.summary.authenticity).toBe('NOT_ESTABLISHED'); expect(result.summary.signer).toBeNull(); // ...and the label does not soften the rejection
  });
  it('no forged, altered, revoked, untrusted or unsigned passport ever reports a trusted signer', async () => {
    const signed = sign(sampleText); const good = await verify(signed, store()); expect(good.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
    expect((await verify(JSON.parse(sampleText), store())).summary.authenticity).toBe('NOT_ESTABLISHED');
    expect((await verify(signed, null)).summary.authenticity).not.toBe('TRUSTED_SIGNER_VERIFIED');
    for (const attack of SIGNATURE_ATTACKS) {
      const made = alterSigned(signed, store(), attack.id, keys['ML-DSA-44'].publicFile.publicKey); expect(made, attack.id).not.toBeNull();
      const result = await verifyPassport(made!.passport, { manifest: manifest as never, signature: { engine: nobleEngine, trust: made!.store, policy: { ...made!.policy, now: NOW } } });
      expect(result.summary.authenticity, attack.id).not.toBe('TRUSTED_SIGNER_VERIFIED'); expect(result.summary.verdict, attack.id).toBe('REJECTED');
    }
  });
  it('altering any byte of the signature is rejected', async () => {
    const signed = sign(sampleText); const bytes = fromBase64(signed.signature.signature, 4000)!;
    for (const index of [0, 1, 32, 100, 1000, bytes.length - 1]) { const copy = clone(signed); const edited = Uint8Array.from(bytes); edited[index] ^= 1; copy.signature.signature = toBase64(edited); expect(sigCode(await verify(copy, store()))).toEqual(['SIGNATURE_INVALID']); }
  });
  it('editing the passport without re-sealing is rejected twice (digests and signature)', async () => {
    const signed = sign(sampleText); const copy = clone(signed); copy.sections.mathematics.forecast.p50Days += 1; const result = await verify(copy, store());
    expect(result.summary.verdict).toBe('REJECTED'); expect(result.components.find((c) => c.id === 'digests')!.status).toBe('FAILED'); expect(sigCode(result)).toContain('STATEMENT_DIFFERS');
  });
  it('re-sealing a forged passport (digests recomputed) keeps the old signature, which no longer fits', async () => {
    const signed = sign(sampleText); const forged = clone(signed); forged.sections.mathematics.forecast.p50Days += 1;
    const { signature, digests: _d, ...unsealed } = forged; const resealed = { ...seal(unsealed as never), signature };
    const result = await verify(resealed, store());
    expect(result.components.find((c) => c.id === 'digests')!.status).not.toBe('FAILED'); // the forger fixed the digests...
    expect(result.summary.verdict).toBe('REJECTED'); expect(sigCode(result)).toContain('STATEMENT_DIFFERS'); // ...but cannot fix the signature
  });
  it('a signature taken from another passport does not fit this one', async () => {
    const other = JSON.parse(solverText); const signedOther = sign(solverText); const moved = { ...JSON.parse(sampleText), signature: signedOther.signature };
    expect(other.digests.root).not.toBe(moved.digests.root); expect(sigCode(await verify(moved, store()))).toEqual(['STATEMENT_DIFFERS']);
  });
  it('an attacker who signs a forged passport with their own key is valid but not trusted', async () => {
    const attacker = generateKey('ML-DSA-65', PASS, 'attacker', NOW, FAST); const forged = JSON.parse(sampleText); forged.sections.mathematics.forecast.p50Days += 1;
    const { digests: _d, ...unsealed } = forged; const sealed = seal(unsealed as never);
    const signed = signPassport(sealed as never, attacker.privateFile, PASS, SIGNED_AT) as Record<string, any>;
    const result = await verify(signed, store()); // the verifier trusts only the real key
    expect(result.summary.verdict).toBe('REJECTED'); expect(result.summary.authenticity).toBe('NOT_ESTABLISHED'); expect(status(result)).toBe('NOT_ESTABLISHED'); expect(result.summary.signer).toBeNull();
    // The same key signing honest content is shown as valid but not trusted (see the untrusted-key sample tests).
    const honest = await verify(signPassport(JSON.parse(sampleText), attacker.privateFile, PASS, SIGNED_AT) as never, store());
    expect(honest.summary.authenticity).toBe('SIGNATURE_VALID_SIGNER_NOT_ESTABLISHED'); expect(honest.summary.signer?.fingerprint).toBe(attacker.publicFile.keyId); expect(honest.summary.signer?.fingerprint).not.toBe(keys['ML-DSA-65'].publicFile.keyId);
  });
  it('putting the attacker key under the victim key id fails the fingerprint check; swapping the key with the same id fails the store check', async () => {
    const attacker = generateKey('ML-DSA-65', PASS, 'attacker', NOW, FAST); const signed = sign(sampleText);
    const relabeled = clone(signed); relabeled.signature.publicKey = attacker.publicFile.publicKey; expect(sigCode(await verify(relabeled, store()))).toEqual(['KEY_ID_MISMATCH']);
    // a store entry whose public key was swapped under the same id is not even a legal store
    const bad = clone(store()); bad.keys[0].publicKey = attacker.publicFile.publicKey; expect(trustProblem(bad)).toMatch(/fingerprint/); expect(parseTrustStore(JSON.stringify(bad)).store).toBeNull();
  });
  it('algorithm downgrade and unknown algorithms are refused', async () => {
    const signed = sign(sampleText, 'ML-DSA-65');
    for (const name of ['none', 'ml-dsa-65', 'ML-DSA-65 ', 'ED25519', '', 'ML-DSA-2', null, 65]) { const copy = clone(signed); copy.signature.algorithm = name; expect(sigCode(await verify(copy, store()))).toEqual(['ALGORITHM_UNSUPPORTED']); }
    const swapped = clone(signed); swapped.signature.algorithm = 'ML-DSA-44'; expect(sigCode(await verify(swapped, store(), { minimumAlgorithm: 'ML-DSA-44' }))).toEqual(['KEY_MALFORMED']); // wrong key length for the claimed set
    expect(sigCode(await verify(swapped, store()))).toEqual(['ALGORITHM_BELOW_POLICY']);
    // a genuine ML-DSA-44 signature by a key the verifier trusts is still below the default policy
    const small = sign(sampleText, 'ML-DSA-44'); const r = await verify(small, storeWith({ key: keys['ML-DSA-44'] })); expect(sigCode(r)).toEqual(['ALGORITHM_BELOW_POLICY']); expect(r.summary.verdict).toBe('REJECTED');
    // the store pins a key to one algorithm: relabeling the same key bytes cannot move it to another
    const pinned = storeWith({ key: keys['ML-DSA-65'] }); pinned.keys[0].algorithm = 'ML-DSA-87'; expect(trustProblem(pinned)).not.toBeNull();
  });
  it('malformed keys and signatures are refused without being used', async () => {
    const signed = sign(sampleText);
    const cases: Array<[string, (e: any) => void, string]> = [
      ['short key', (e) => { e.publicKey = toBase64(fromBase64(e.publicKey, 5000)!.slice(1)); }, 'KEY_MALFORMED'],
      ['key with whitespace', (e) => { e.publicKey = `${e.publicKey.slice(0, 8)}\n${e.publicKey.slice(8)}`; }, 'KEY_MALFORMED'],
      ['url-safe base64 key', (e) => { e.publicKey = e.publicKey.replace(/\+/g, '-').replace(/\//g, '_'); if (e.publicKey === signed.signature.publicKey) e.publicKey = 'AAAA'; }, 'KEY_MALFORMED'],
      ['key not a string', (e) => { e.publicKey = [1, 2, 3]; }, 'KEY_MALFORMED'],
      ['empty key', (e) => { e.publicKey = ''; }, 'KEY_MALFORMED'],
      ['long signature', (e) => { e.signature = toBase64(new Uint8Array(ALGORITHMS['ML-DSA-65'].signatureBytes + 3)); }, 'SIGNATURE_LENGTH'],
      ['short signature', (e) => { e.signature = toBase64(new Uint8Array(100)); }, 'SIGNATURE_LENGTH'],
      ['non-canonical padding', (e) => { e.signature = e.signature.slice(0, -1) + (e.signature.endsWith('=') ? 'A' : '='); }, 'SIGNATURE_LENGTH'],
      ['bad key id', (e) => { e.keyId = e.keyId.toUpperCase(); }, 'KEY_ID_MISMATCH'],
      ['wrong schema', (e) => { e.schema = 'king-passport-signature-2'; }, 'SIGNATURE_SCHEMA'],
      ['extra field', (e) => { e.extra = 1; }, 'SIGNATURE_MALFORMED'],
      ['statement missing', (e) => { delete e.statement; }, 'STATEMENT_MALFORMED'],
      ['statement with another domain', (e) => { e.statement.domain = 'KING-OTHER-v1'; }, 'STATEMENT_DIFFERS'],
      ['statement with another key', (e) => { e.statement.key.fingerprint = '0'.repeat(64); }, 'STATEMENT_DIFFERS'],
      ['statement with another time', (e) => { e.statement.signedAt = '2026-12-17T13:00:01Z'; }, 'SIGNATURE_INVALID'],
    ];
    for (const [label, change, code] of cases) { const copy = clone(signed); change(copy.signature); const result = await verify(copy, store()); expect(sigCode(result), label).toEqual([code]); expect(result.summary.verdict, label).toBe('REJECTED'); }
    for (const bad of [null, 'text', 7, [], true]) { const copy = clone(signed); copy.signature = bad; expect((await verify(copy, store())).summary.verdict).toBe('REJECTED'); }
  });
  it('domain separation: the signature does not verify under another domain tag, another context, or without them', () => {
    const passport = JSON.parse(sampleText); const key = keys['ML-DSA-65']; const impl = IMPLEMENTATIONS['ML-DSA-65'];
    const seed = unlockSeed(key.privateFile, PASS); const { secretKey, publicKey } = impl.keygen(seed);
    const statement = buildStatement(passport, 'ML-DSA-65', key.publicFile.keyId, SIGNED_AT); const good = signedMessage(statement); const text = canonical(statement);
    const variants: Array<[Uint8Array, Uint8Array]> = [[new TextEncoder().encode(text), fipsContext()], [good, new Uint8Array(0)], [good, new TextEncoder().encode('king.other')], [new TextEncoder().encode(`KING-OTHER-v1\0${text}`), fipsContext()]];
    const matching = impl.sign(good, secretKey, { context: fipsContext() }); expect(impl.verify(matching, good, publicKey, { context: fipsContext() })).toBe(true);
    for (const [message, context] of variants) { const other = impl.sign(message, secretKey, { context }); expect(nobleEngine.verify('ML-DSA-65', publicKey, good, other, fipsContext())).toBe(false); }
  });
  it('revoked keys reject every signature, whatever time it claims', async () => {
    const revoked = revokeKey(storeWith({ key: keys['ML-DSA-65'] }), keys['ML-DSA-65'].publicFile.keyId, '2026-12-17T12:30:00Z', 'laptop lost');
    for (const at of ['2026-12-17T12:10:00Z', SIGNED_AT]) { /* before and after the revocation time */ const result = await verify(sign(sampleText, 'ML-DSA-65', at), revoked); expect(sigCode(result)).toEqual(['KEY_REVOKED']); expect(result.summary.verdict).toBe('REJECTED'); expect(result.summary.authenticity).not.toBe('TRUSTED_SIGNER_VERIFIED'); }
    expect(() => retireKey(revoked, keys['ML-DSA-65'].publicFile.keyId, NOW)).toThrow(/final/);
    expect(() => addKey(revoked, { keyId: keys['ML-DSA-65'].publicFile.keyId, algorithm: 'ML-DSA-65', publicKey: keys['ML-DSA-65'].publicFile.publicKey, label: 'again', tenantIds: [TENANT] }, NOW)).toThrow(/already/);
  });
  it('rotation: a retired key accepts only signatures claimed before its retirement; the successor takes over', async () => {
    const next = generateKey('ML-DSA-65', PASS, 'successor', NOW, FAST);
    let store = storeWith({ key: keys['ML-DSA-65'] }, { key: next }); store = retireKey(store, keys['ML-DSA-65'].publicFile.keyId, '2026-12-17T12:30:00Z', next.publicFile.keyId);
    const before = await verify(sign(sampleText, 'ML-DSA-65', '2026-12-17T12:10:00Z'), store); expect(before.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); expect(before.components.find((c) => c.id === 'signature')!.notes.join(' ')).toMatch(/retired/);
    expect(sigCode(await verify(sign(sampleText, 'ML-DSA-65', '2026-12-17T12:45:00Z'), store))).toEqual(['KEY_RETIRED']);
    const newer = signPassport(JSON.parse(sampleText), next.privateFile, PASS, SIGNED_AT); expect((await verify(newer, store)).summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
  });
  it('validity windows, signing times and tenants are enforced', async () => {
    const base = storeWith({ key: keys['ML-DSA-65'] });
    const early = clone(base); early.keys[0].notBefore = '2026-12-18T00:00:00Z'; expect(sigCode(await verify(sign(sampleText), early))).toEqual(['KEY_NOT_YET_VALID']);
    const late = clone(base); late.keys[0].notAfter = '2026-12-01T00:00:00Z'; expect(sigCode(await verify(sign(sampleText), late))).toEqual(['KEY_EXPIRED']);
    expect(sigCode(await verify(sign(sampleText, 'ML-DSA-65', '2026-12-17T20:00:00Z'), base))).toEqual(['SIGNED_IN_FUTURE']);
    expect(sigCode(await verify(sign(sampleText, 'ML-DSA-65', '2026-12-16T00:00:00Z'), base))).toEqual(['SIGNED_BEFORE_CREATED']);
  });
  it('cross-tenant evidence: a key trusted for another tenant, or a verifier expecting another tenant, rejects', async () => {
    const signed = sign(sampleText);
    expect(sigCode(await verify(signed, storeWith({ key: keys['ML-DSA-65'], tenants: ['tenant-other'] })))).toEqual(['KEY_NOT_FOR_TENANT']);
    expect(sigCode(await verify(signed, storeWith({ key: keys['ML-DSA-65'] }), { expectedTenant: 'tenant-other' }))).toEqual(['TENANT_MISMATCH']);
    const noTenant = storeWith({ key: keys['ML-DSA-65'], tenants: [] }); expect(sigCode(await verify(signed, noTenant))).toEqual(['KEY_NOT_FOR_TENANT']);
    const bare = sign(JSON.stringify((() => { const p = JSON.parse(sampleText); const { digests: _d, ...rest } = p; delete rest.sections.audit; delete rest.sections.temporal; delete rest.sections.authorization; return seal(rest as never); })()));
    expect(sigCode(await verify(bare, storeWith({ key: keys['ML-DSA-65'] }), { expectedTenant: undefined }))).toEqual(['TENANT_UNBOUND']);
  });
  it('replay: a genuine signed passport verifies again, and the verifier can pin the root, the age and the audit head', async () => {
    const signed = sign(sampleText); const first = await verify(signed, store()); const again = await verify(signed, store());
    expect(first.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); expect(again.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED'); // a signature cannot, by itself, show freshness
    const opts = (extra: Record<string, unknown>) => verifyPassport(signed, { manifest: bundled, now: '2027-03-01T00:00:00Z', signature: { engine: nobleEngine, trust: store(), policy: { expectedTenant: TENANT } }, ...extra });
    expect((await opts({ maxAgeHours: 24 })).summary.verdict).toBe('REJECTED'); // an old passport replayed later
    expect((await opts({ expectRoot: '0'.repeat(64) })).summary.verdict).toBe('REJECTED'); // not the file the verifier expected
    expect((await opts({ expectRoot: signed.digests.root })).summary.pinnedRoot).toBe('MATCHES');
    expect((await opts({ expectHead: '0'.repeat(64) })).summary.verdict).not.toBe('ACCEPTED_WITH_LIMITS');
  });
  it('oversized envelopes, trust stores and passports are refused before any cryptography', async () => {
    const signed = sign(sampleText); const big = clone(signed); big.signature.padding = 'x'.repeat(20_000); let calls = 0;
    const counting = { verify: (...args: Parameters<typeof nobleEngine.verify>) => { calls++; return nobleEngine.verify(...args); } };
    const result = await verifyPassport(big, { manifest: bundled, now: NOW, signature: { engine: counting, trust: store() } }); expect(sigCode(result)[0]).toMatch(/SIGNATURE_(TOO_LARGE|MALFORMED)/); expect(calls).toBe(0);
    const huge = JSON.stringify({ schema: 'king-trust-store-1', name: 'x'.repeat(300_000), updatedAt: NOW, keys: [] }); expect(parseTrustStore(huge).problem).toMatch(/limit/);
    const tooMany = clone(store()); tooMany.keys = Array.from({ length: 65 }, () => tooMany.keys[0]); expect(trustProblem(tooMany)).toMatch(/at most 64/);
  });
  it('a verifier with no ML-DSA library leaves the signature unchecked and never trusted', async () => {
    const result = await verifyPassport(sign(sampleText), { manifest: bundled, now: NOW, signature: { engine: null, trust: store() } });
    expect(status(result)).toBe('NOT_VERIFIED'); expect(result.summary.authenticity).toBe('NOT_ESTABLISHED'); expect(result.summary.verdict).toBe('INCOMPLETE');
  });
  it('is deterministic about its statement and ignores key order in the file', async () => {
    const signed = sign(sampleText); const flip = (v: any): any => Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().reverse().map((k) => [k, flip(v[k])])) : v; const reordered = { ...signed, signature: flip(signed.signature) }; // only the signature envelope: the receipt itself has a strict field order
    const r = await verify(reordered, store()); expect(r.summary.verdict).not.toBe('REJECTED');
    expect(r.summary.authenticity).toBe('TRUSTED_SIGNER_VERIFIED');
    expect(canonical(buildStatement(signed, 'ML-DSA-65', keys['ML-DSA-65'].publicFile.keyId, SIGNED_AT))).toBe(canonical(signed.signature.statement));
  });
});

describe('Trust store rules', () => {
  const valid = () => storeWith({ key: keys['ML-DSA-65'] });
  it('accepts a good store and gives it a stable digest', () => { const a = parseTrustStore(JSON.stringify(valid())); expect(a.store).not.toBeNull(); expect(a.digest).toMatch(/^[a-f0-9]{64}$/); expect(parseTrustStore(JSON.stringify(valid())).digest).toBe(a.digest); });
  it('refuses unknown fields, bad statuses, missing times, wrong lengths, duplicates and fake ids', () => {
    const mutate = (change: (s: any) => void) => { const s: any = clone(valid()); change(s); return trustProblem(s); };
    expect(mutate((s) => { s.extra = 1; })).toMatch(/unexpected/); expect(mutate((s) => { s.keys[0].status = 'TRUSTED'; })).toMatch(/status/);
    expect(mutate((s) => { s.keys[0].status = 'REVOKED'; })).toMatch(/revocation time/); expect(mutate((s) => { s.keys[0].status = 'RETIRED'; })).toMatch(/retirement time/);
    expect(mutate((s) => { s.keys[0].publicKey = 'AAAA'; })).toMatch(/wrong form/); expect(mutate((s) => { s.keys.push(clone(s.keys[0])); })).toMatch(/repeats/);
    expect(mutate((s) => { s.keys[0].keyId = '0'.repeat(64); })).toMatch(/fingerprint/); expect(mutate((s) => { s.keys[0].algorithm = 'ML-DSA-87'; })).toMatch(/wrong form/);
    expect(mutate((s) => { s.keys[0].tenantIds = 'all'; })).toMatch(/tenant/); expect(mutate((s) => { s.keys[0].notBefore = 'yesterday-ish'; })).toMatch(/notBefore/);
    expect(parseTrustStore('{').problem).toMatch(/JSON/); expect(parseTrustStore('[]').problem).toMatch(/king-trust-store-1/);
  });
});

describe('Private key protection', () => {
  it('stores only an encrypted seed: no plaintext seed, secret key or passphrase appears in either file', () => {
    const key = generateKey('ML-DSA-65', PASS, 'protect', NOW, FAST); const seed = unlockSeed(key.privateFile, PASS); const text = JSON.stringify(key.privateFile) + JSON.stringify(key.publicFile);
    for (const needle of [seed.toString('hex'), seed.toString('base64'), PASS, toBase64(IMPLEMENTATIONS['ML-DSA-65'].keygen(seed).secretKey).slice(0, 64)]) expect(text).not.toContain(needle);
    expect(key.privateFile.cipher.name).toBe('aes-256-gcm'); expect(key.privateFile.kdf.name).toBe('scrypt'); expect(Object.keys(key.publicFile)).not.toContain('cipher');
  });
  it('a wrong passphrase, a changed header or a swapped key id does not unlock it', () => {
    const key = generateKey('ML-DSA-87', PASS, 'protect', NOW, FAST);
    expect(() => unlockSeed(key.privateFile, 'not the passphrase!!')).toThrow(/could not be unlocked/);
    const moved: PrivateKeyFile = { ...clone(key.privateFile), keyId: keys['ML-DSA-65'].privateFile.keyId }; expect(() => unlockSeed(moved, PASS)).toThrow(/could not be unlocked/); // the key id is authenticated
    const flipped = clone(key.privateFile); const ct = Buffer.from(flipped.cipher.ciphertext, 'base64'); ct[0] ^= 1; flipped.cipher.ciphertext = ct.toString('base64'); expect(() => unlockSeed(flipped, PASS)).toThrow();
    expect(() => generateKey('ML-DSA-65', 'short', 'x', NOW, FAST)).toThrow(/at least 12/);
  });
  it('refuses a key file with unreasonable key-derivation settings, a wrong id, or a wrong size; never overwrites; writes mode 600', async () => {
    const { mkdtempSync, writeFileSync, statSync: st } = await import('node:fs'); const { tmpdir } = await import('node:os'); const dir = mkdtempSync(join(tmpdir(), 'king-pqc-test-'));
    const key = generateKey('ML-DSA-44', PASS, 'files', NOW, FAST); const path = join(dir, 'k.kingkey'); writeNewFile(path, JSON.stringify(key.privateFile), true);
    expect(st(path).mode & 0o777).toBe(0o600); expect(() => writeNewFile(path, 'x', true)).toThrow(/EEXIST/); expect(readPrivateFile(path).keyId).toBe(key.privateFile.keyId);
    const secret = (name: string, text: string) => writeNewFile(join(dir, name), text, true);
    const open644 = join(dir, 'open.kingkey'); writeFileSync(open644, JSON.stringify(key.privateFile), { mode: 0o644 }); expect(() => readPrivateFile(open644)).toThrow(/read by other users/);
    const hostile = clone(key.privateFile); hostile.kdf.N = 2 ** 28; secret('h.json', JSON.stringify(hostile)); expect(() => readPrivateFile(join(dir, 'h.json'))).toThrow(/outside the accepted range/);
    const wrongId = clone(key.privateFile); wrongId.keyId = '1'.repeat(64); secret('w.json', JSON.stringify(wrongId)); expect(() => readPrivateFile(join(dir, 'w.json'))).toThrow(/does not match/);
    secret('big.json', 'x'.repeat(20_000)); expect(() => readPrivateFile(join(dir, 'big.json'))).toThrow(/too large/);
  });
  it('signing leaves the unlocked key out of the result and signs only what is given', () => {
    const signed = sign(sampleText); const text = JSON.stringify(signed); const seed = unlockSeed(keys['ML-DSA-65'].privateFile, PASS);
    expect(text).not.toContain(seed.toString('hex')); expect(text).not.toContain(seed.toString('base64')); expect(withoutSignature(signed)).toEqual(JSON.parse(sampleText));
  });
});

describe('Where signing code and private keys can and cannot be', () => {
  const list = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return name === 'node_modules' ? [] : statSync(path).isDirectory() ? list(path) : [path]; });
  it('no app, resolver, governance or engine file imports signing, and nothing in the repository holds a private key file', () => {
    const files = list(join(root, 'src')).filter((f) => /\.(ts|js|mjs)$/.test(f));
    const importers = files.filter((f) => /from ['"][^'"]*(pqc\/|\.\/signer|signer')/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1)).sort();
    // Release evidence (src/release) checks signatures like the Passport verifier does. It may reach only the verification
    // modules, never the signer or the payload builder, and no resolver imports it.
    const verifyOnly = (f: string) => f.startsWith('src/release/') && [...readFileSync(join(root, f), 'utf8').matchAll(/from ['"]([^'"]*pqc\/[^'"]*)['"]/g)].every(([, path]) => /\/pqc\/(verify|spec)$/.test(path));
    expect(importers.filter((f) => !f.startsWith('src/pqc/') && f !== 'src/passport/verify.ts' && !verifyOnly(f))).toEqual([]);
    expect(importers.filter((f) => f.startsWith('src/release/'))).toEqual(['src/release/check.ts', 'src/release/evidence.ts']);
    for (const f of files.filter((name) => /jira-admin-page|governance\/|rovo|mcp/.test(name))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/release\/(evidence|check|revalidate)/);
    const resolverFiles = files.filter((f) => /jira-admin-page|governance\//.test(f)); for (const f of resolverFiles) expect(readFileSync(f, 'utf8')).not.toMatch(/pqc\//);
    for (const f of [...list(join(root, 'pqc')), ...list(join(root, 'verifier')), ...list(join(root, 'docs'))]) expect(f).not.toMatch(/\.kingkey|private-key/);
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toMatch(/\*\.kingkey/);
  });
  it('the ML-DSA library is in neither the Forge package nor the UI package, and the manifest is unchanged', () => {
    for (const path of ['package.json', 'static/main-custom-ui/package.json']) expect(readFileSync(join(root, path), 'utf8')).not.toMatch(/noble|post-quantum/);
    expect(JSON.parse(readFileSync(join(root, 'pqc/package.json'), 'utf8')).dependencies).toEqual({ '@noble/post-quantum': '0.8.0' });
    const manifestText = readFileSync(join(root, 'manifest.yml'), 'utf8'); expect(manifestText).toMatch(/memoryMB: 256/); expect(manifestText).toMatch(/read:jira-work/); expect(manifestText).not.toMatch(/pqc|noble/);
  });
  it('the ML-DSA package is pinned to one version and one registry hash', () => {
    const lock = JSON.parse(readFileSync(join(root, 'pqc/package-lock.json'), 'utf8')).packages; const entry = lock['node_modules/@noble/post-quantum'];
    expect(entry.version).toBe('0.8.0'); expect(entry.resolved).toBe('https://registry.npmjs.org/@noble/post-quantum/-/post-quantum-0.8.0.tgz');
    expect(entry.integrity).toBe('sha512-9ce7fJde2iItyW7zUS4GH3d3xhOshmLs9+a7Lv1nKyNELuLs0ylq9+wT6ASuERGjac0wH0MqaNlMcCAJRDYAtw==');
    expect(lock['node_modules/@noble/hashes'].version).toBe('2.5.0'); expect(lock['node_modules/@noble/curves'].version).toBe('2.5.0');
  });
  it('the verifier builds hold no signing or key-file code', () => {
    for (const file of ['verifier/dist/king-verify.mjs', 'verifier/dist/king-verify.html']) { const text = readFileSync(join(root, file), 'utf8'); expect(text).not.toContain('KING-TEAMGUARD-PRIVATE-KEY-v1'); expect(text).not.toContain('king-private-key-1'); expect(text).not.toContain('scryptSync'); }
  });
});
