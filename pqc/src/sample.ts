/**
 * Writes signed sample passports and a matching trust store for the verifier folder and the Tamper Lab.
 *   node pqc/dist/king-pqc-sample.mjs verifier/samples
 *
 * The keys are made here, in memory, from the operating system's random generator. The private keys are never written to disk
 * and are gone when this process ends, so nobody can sign anything more with them. The samples are synthetic: they come from
 * the synthetic sample passports in the same folder. Because the keys are random, running this again changes the signed files.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKey, signPassport } from './signer';
import { seal } from '../../src/passport/tools';
import { addKey, emptyStore } from '../../src/pqc/trust';
import { alterSigned } from '../../src/pqc/attacks';
import { sealEvidence, type EvidenceDraft } from '../../src/release/evidence';

const dir = process.argv[2]; if (!dir) { console.error('Usage: king-pqc-sample <samples-dir>'); process.exit(64); }
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as Record<string, any>;
const write = (name: string, value: unknown) => writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
const COST = { N: 2 ** 14, r: 8, p: 1 }; const PASS = 'sample-only passphrase, key is discarded';
const base = read('passport-valid.json'); const solver = read('passport-solver.json'); const tenant: string = base.sections.audit.tenantId;
const signer = generateKey('ML-DSA-65', PASS, 'sample signer (synthetic, key discarded)', base.createdAt, COST);
const attacker = generateKey('ML-DSA-65', PASS, 'sample attacker (synthetic, key discarded)', base.createdAt, COST);
const at = new Date(Date.parse(base.createdAt) + 3600_000).toISOString();
const sign = (passport: Record<string, any>, key = signer) => signPassport(passport, key.privateFile, PASS, at) as Record<string, any>;
const trusted = addKey(emptyStore('sample trust store (synthetic)', base.createdAt), { keyId: signer.publicFile.keyId, algorithm: 'ML-DSA-65', publicKey: signer.publicFile.publicKey, label: signer.publicFile.label, tenantIds: [tenant] }, base.createdAt);
const signed = sign(base);
write('passport-signed.json', signed);
write('passport-solver-signed.json', sign(solver));
write('trust-store-sample.json', trusted);
// The attacker has a real key. Its signatures are valid, but nobody trusts that key.
const { digests: _d, ...unsealed } = structuredClone(base); unsealed.sections.mathematics.forecast.deadlineProbability = 0.99;
write('passport-signed-by-untrusted-key.json', sign(base, attacker)); // honest content, a key nobody trusts: the content checks pass and the signer is not established
write('passport-forged-signed-by-untrusted-key.json', sign(seal(unsealed as never) as never, attacker)); // forged content, correctly re-sealed and signed by the attacker's own key
write('passport-signed-forged-content.json', alterSigned(signed, trusted, 'sig-edit-reseal', attacker.publicFile.publicKey)!.passport);
write('passport-signed-bitflip.json', alterSigned(signed, trusted, 'sig-bitflip', attacker.publicFile.publicKey)!.passport);
write('trust-store-revoked.json', alterSigned(signed, trusted, 'sig-revoked', attacker.publicFile.publicKey)!.store);
// Connected release evidence for the signed sample Passport (synthetic: no real repository, build or approval).
const plus = (minutes: number) => new Date(Date.parse(base.createdAt) + minutes * 60_000).toISOString();
const COMMIT = '1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c';
const evidence = (change: (draft: EvidenceDraft) => void = () => {}, key = signer) => {
  const draft: EvidenceDraft = { schema: 'king-release-evidence-1', createdAt: plus(30), generator: { evidenceVersion: '1.0.0' }, sections: {
    subject: { passportRoot: base.digests.root, repository: 'example/synthetic-release', commit: COMMIT },
    pullRequest: { number: 1, headCommit: COMMIT, state: 'merged' },
    build: { id: 'synthetic-build-1', status: 'passed', commit: COMMIT, finishedAt: plus(10), tests: { passed: 100, failed: 0, skipped: 0 } },
    deployment: { id: 'synthetic-deploy-1', environment: 'staging', commit: COMMIT, status: 'succeeded', deployedAt: plus(20) },
    approvals: [{ id: 'synthetic-approval-1', approver: 'synthetic-release-manager', role: 'Release manager', decision: 'approved', at: plus(25) }],
    provider: { name: 'Synthetic sample', reference: 'not a real CI run' }, audit: { tenantId: tenant } } };
  change(draft); return sign(sealEvidence(draft) as never, key);
};
write('release-evidence-signed.json', evidence());
write('release-evidence-build-failed.json', evidence((d) => { d.createdAt = plus(40); d.sections.build = { ...d.sections.build!, id: 'synthetic-build-2', status: 'failed', finishedAt: plus(35), tests: { passed: 97, failed: 3, skipped: 0 } }; }));
write('release-evidence-approval-revoked.json', evidence((d) => { d.createdAt = plus(40); d.sections.approvals!.push({ id: 'synthetic-approval-2', approver: 'synthetic-release-manager', role: 'Release manager', decision: 'revoked', at: plus(35) }); }));
write('release-evidence-signed-by-untrusted-key.json', evidence(() => {}, attacker));
// What the Tamper Lab bundles: the signed passport, the public trust store and one other public key. No private material.
write('pqc-lab-sample.json', { passport: signed, trustStore: trusted, otherPublicKey: attacker.publicFile.publicKey });
console.log(`Wrote signed samples for key ${signer.publicFile.keyId.slice(0, 16)}… (private keys discarded).`);
