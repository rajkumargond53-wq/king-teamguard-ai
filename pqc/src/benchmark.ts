/**
 * Benchmark for ML-DSA: key generation, signing and verification, in the pinned library and in OpenSSL (node:crypto) for comparison.
 *   node pqc/dist/king-pqc-benchmark.mjs <ML-DSA-44|65|87> [iterations] [passport.json]
 * Prints one JSON line. Wrap it in `/usr/bin/time -l` for CPU and peak memory of the whole process.
 * The message is a real signed statement for the given passport (about 1 KB); the passport check includes the full verifier.
 */
import { generateKeyPairSync, sign as osslSign, verify as osslVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import manifest from '../../static/main-custom-ui/src/lib/formalAssurance.generated.json';
import { verifyPassport } from '../../src/passport/verify';
import type { FormalManifest } from '../../src/passport/spec';
import { buildStatement, fipsContext, keyFingerprint, signedMessage, toBase64 } from '../../src/pqc/payload';
import { ALGORITHMS, isAlgorithm } from '../../src/pqc/spec';
import { addKey, emptyStore } from '../../src/pqc/trust';
import { IMPLEMENTATIONS, nobleEngine } from './engine';
import { generateKey, signPassport } from './signer';

const [algorithm, iterationsText = '200', passportPath = 'verifier/samples/passport-valid.json'] = process.argv.slice(2);
if (!isAlgorithm(algorithm)) { console.error('Usage: king-pqc-benchmark <ML-DSA-44|ML-DSA-65|ML-DSA-87> [iterations] [passport.json]'); process.exit(64); }
const iterations = Math.max(5, Number(iterationsText) || 200); const impl = IMPLEMENTATIONS[algorithm];
const time = (n: number, fn: () => void) => { const samples: number[] = []; for (let i = 0; i < n; i++) { const t = process.hrtime.bigint(); fn(); samples.push(Number(process.hrtime.bigint() - t) / 1e6); } samples.sort((a, b) => a - b); return { medianMs: +samples[Math.floor(n / 2)].toFixed(3), p95Ms: +samples[Math.floor(n * 0.95)].toFixed(3), meanMs: +(samples.reduce((a, b) => a + b, 0) / n).toFixed(3) }; };
const passportText = readFileSync(passportPath, 'utf8'); const passport = JSON.parse(passportText);
const seed = new Uint8Array(32).map((_, i) => i + 1); const { publicKey, secretKey } = impl.keygen(seed); // fixed seed: this key never leaves the benchmark and signs nothing real
const fingerprint = keyFingerprint(algorithm, publicKey); const statement = buildStatement(passport, algorithm, fingerprint, new Date(Date.parse(passport.createdAt) + 3600_000).toISOString());
const message = signedMessage(statement); const context = fipsContext(); const signature = impl.sign(message, secretKey, { context });
const cpuBefore = process.cpuUsage();
const out: Record<string, unknown> = { algorithm, level: ALGORITHMS[algorithm].level, node: process.version, iterations, messageBytes: message.length, publicKeyBytes: publicKey.length, secretKeyBytes: secretKey.length, signatureBytes: signature.length };
out.keygen = time(Math.min(iterations, 100), () => { impl.keygen(new Uint8Array(32).map((_, i) => i + 7)); });
out.sign = time(iterations, () => { impl.sign(message, secretKey, { context }); });
out.verify = time(iterations, () => { if (!impl.verify(signature, message, publicKey, { context })) throw new Error('verification failed'); });
// OpenSSL, the independent implementation.
const pair = generateKeyPairSync(algorithm.toLowerCase() as never); const ossl = osslSign(null, Buffer.from(message), { key: pair.privateKey, context: Buffer.from(context) } as never);
out.opensslSign = time(iterations, () => { osslSign(null, Buffer.from(message), { key: pair.privateKey, context: Buffer.from(context) } as never); });
out.opensslVerify = time(iterations, () => { if (!osslVerify(null, Buffer.from(message), { key: pair.publicKey, context: Buffer.from(context) } as never, ossl)) throw new Error('ossl verify failed'); });
// The whole verifier on a signed passport, including every other check.
const key = generateKey(algorithm, 'benchmark passphrase only', 'benchmark', passport.createdAt, { N: 2 ** 14, r: 8, p: 1 });
const signed = signPassport(passport, key.privateFile, 'benchmark passphrase only', new Date(Date.parse(passport.createdAt) + 3600_000).toISOString());
const store = addKey(emptyStore('bench', passport.createdAt), { keyId: key.publicFile.keyId, algorithm, publicKey: key.publicFile.publicKey, label: 'bench', tenantIds: [passport.sections.audit.tenantId] }, passport.createdAt);
const policy = { expectedTenant: passport.sections.audit.tenantId, minimumAlgorithm: 'ML-DSA-44' as const };
const whole: number[] = []; const unsignedMs: number[] = []; const runs = Math.min(iterations, 20);
for (let i = 0; i < runs; i++) {
  let t = process.hrtime.bigint(); await verifyPassport(passport, { manifest: manifest as unknown as FormalManifest }); unsignedMs.push(Number(process.hrtime.bigint() - t) / 1e6);
  t = process.hrtime.bigint(); const result = await verifyPassport(signed, { manifest: manifest as unknown as FormalManifest, signature: { engine: nobleEngine, trust: store, policy } }); whole.push(Number(process.hrtime.bigint() - t) / 1e6);
  if (result.summary.authenticity !== 'TRUSTED_SIGNER_VERIFIED') throw new Error('the signed passport did not verify');
}
const med = (list: number[]) => +list.sort((a, b) => a - b)[Math.floor(list.length / 2)].toFixed(2);
out.passportVerifyUnsignedMs = med(unsignedMs); out.passportVerifySignedMs = med(whole); out.passportBytes = passportText.length; out.signedPassportBytes = JSON.stringify(signed).length; out.signatureEnvelopeBytes = JSON.stringify((signed as { signature: unknown }).signature).length;
const cpu = process.cpuUsage(cpuBefore); out.processCpuMs = Math.round((cpu.user + cpu.system) / 1000); out.base64SignatureBytes = toBase64(signature).length;
console.log(JSON.stringify(out));
