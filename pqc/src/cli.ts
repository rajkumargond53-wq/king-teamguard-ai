/**
 * king-pqc: offline key and signature tool for KING Decision Passports.
 *
 *   king-pqc keygen --label <text> --out <private.kingkey> --public <public.json> [--algorithm ML-DSA-65]
 *   king-pqc sign <passport.json> --key <private.kingkey> --out <signed.json>
 *   king-pqc trust init <store.json> --name <text>
 *   king-pqc trust add <store.json> --public <public.json> --tenant <id> [--tenant <id>...]
 *   king-pqc trust retire <store.json> --key-id <id> [--at <time>] [--successor <id>]
 *   king-pqc trust revoke <store.json> --key-id <id> --reason <text> [--at <time>]
 *   king-pqc trust show <store.json>
 *   king-pqc fingerprint <public.json>
 *   king-pqc seal-evidence <release-evidence-draft.json> --out <release-evidence.json>
 *   king-pqc sign-evidence <release-evidence.json> --key <private.kingkey> --out <signed.json>
 *     Release evidence (src/release/evidence.ts). The record is checked for shape and digest before it is signed. Signing it
 *     states that the key holder vouches for these bytes; it does not make the build or approval in it true.
 *
 * The passphrase comes from a hidden prompt, from --passphrase-file, or from KING_KEY_PASSPHRASE. It is never accepted as an argument.
 * To check a signed passport use king-verify with --trust.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import manifest from '../../static/main-custom-ui/src/lib/formalAssurance.generated.json';
import { verifyPassportText } from '../../src/passport/verify';
import { optionsForPassport } from '../../src/passport/formal-history';
import type { FormalManifest } from '../../src/passport/spec';
import { addKey, emptyStore, parseTrustStore, retireKey, revokeKey } from '../../src/pqc/trust';
import { ALGORITHMS, DEFAULT_ALGORITHM, PUBLIC_KEY_SCHEMA, isAlgorithm, type PublicKeyFile, type TrustStore } from '../../src/pqc/spec';
import { fromBase64, keyFingerprint } from '../../src/pqc/payload';
import { generateKey, readPrivateFile, signPassport, writeNewFile } from './signer';
import { evidenceDigest, sealEvidence, shapeProblem, EVIDENCE_LIMITS, type EvidenceDraft } from '../../src/release/evidence';

const bundled = manifest as unknown as FormalManifest;
const die = (message: string, code = 64): never => { console.error(message); process.exit(code); };

function flags(args: string[], multi: string[] = []): { values: Record<string, string>; lists: Record<string, string[]>; rest: string[] } {
  const values: Record<string, string> = {}; const lists: Record<string, string[]> = {}; const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { rest.push(arg); continue; }
    const name = arg.slice(2); const value = args[++i];
    if (value === undefined || value.startsWith('--')) die(`--${name} needs a value.`);
    if (['passphrase', 'password'].includes(name)) die('A passphrase is never taken as an argument. Use the hidden prompt, --passphrase-file or KING_KEY_PASSPHRASE.');
    if (multi.includes(name)) (lists[name] ??= []).push(value); else values[name] = value;
  }
  return { values, lists, rest };
}

/** Hidden prompt on a terminal. Nothing is echoed. */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('No terminal for a hidden prompt. Use --passphrase-file or KING_KEY_PASSPHRASE.'));
    process.stderr.write(question); let text = ''; process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stderr.write('\n'); return resolve(text); }
        if (char === '\u0003') { process.stdin.setRawMode(false); process.stderr.write('\n'); return reject(new Error('Cancelled.')); }
        if (char === '\u007f') text = text.slice(0, -1); else text += char;
      }
    };
    process.stdin.on('data', onData);
  });
}
async function passphrase(values: Record<string, string>, confirm: boolean): Promise<string> {
  if (values['passphrase-file']) { if (statSync(values['passphrase-file']).size > 1024) die('The passphrase file is too large.'); return readFileSync(values['passphrase-file'], 'utf8').replace(/\r?\n$/, ''); }
  if (process.env.KING_KEY_PASSPHRASE) return process.env.KING_KEY_PASSPHRASE;
  const first = await promptHidden('Passphrase: ');
  if (confirm && (await promptHidden('Repeat it: ')) !== first) die('The two passphrases differ.');
  return first;
}
const readText = (path: string, limit: number): string => { if (!existsSync(path)) die(`Cannot read ${path}.`); if (statSync(path).size > limit) die(`${path} is larger than ${limit} bytes.`); return readFileSync(path, 'utf8'); };
const loadStore = (path: string): TrustStore => { const parsed = parseTrustStore(readText(path, 256 * 1024)); if (!parsed.store) die(parsed.problem ?? 'The trust store cannot be read.', 1); return parsed.store!; };
const saveStore = (path: string, store: TrustStore, create: boolean) => {
  const text = `${JSON.stringify(store, null, 2)}\n`;
  if (create) writeNewFile(path, text, false);
  else { // replace atomically enough for a small file: write a sibling, then rename
    const tmp = `${path}.${process.pid}.tmp`; writeFileSync(tmp, text, { mode: 0o644 }); renameSync(tmp, path);
  }
};

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv; const now = new Date().toISOString();
  if (command === 'keygen') {
    const { values } = flags(args); const algorithm = values.algorithm ?? DEFAULT_ALGORITHM;
    if (!isAlgorithm(algorithm)) die(`Unsupported algorithm. Use one of ${Object.keys(ALGORITHMS).join(', ')}.`);
    if (!values.out || !values.public || !values.label) die('keygen needs --label, --out and --public.');
    if (existsSync(values.out) || existsSync(values.public)) die('Refusing to overwrite an existing file.', 1);
    const secret = await passphrase(values, true);
    const { privateFile, publicFile } = generateKey(algorithm as never, secret, values.label, now);
    writeNewFile(values.out, `${JSON.stringify(privateFile, null, 2)}\n`, true); writeNewFile(values.public, `${JSON.stringify(publicFile, null, 2)}\n`, false);
    console.log(`Created ${algorithm} key ${privateFile.keyId}\n  private (encrypted, mode 600): ${values.out}\n  public: ${values.public}\nKeep the private file offline. Add the public key to a trust store before anyone relies on it.`);
  } else if (command === 'sign') {
    const { values, rest } = flags(args); const [file] = rest;
    if (!file || !values.key || !values.out) die('sign needs a passport file, --key and --out.');
    if (existsSync(values.out)) die('Refusing to overwrite an existing file.', 1);
    const text = readText(file, 4 * 1024 * 1024); let passport: Record<string, unknown>;
    try { passport = JSON.parse(text); } catch { return die('The passport is not valid JSON.', 1); }
    if (passport.signature !== undefined) die('The passport is already signed. Sign the unsigned original.', 1);
    // Never sign something that does not verify. The signer's check is the same verifier everyone else uses.
    // A Passport made by a supported earlier release is checked against that release's manifest, as every verifier does.
    const check = await verifyPassportText(text, optionsForPassport(text, { manifest: bundled, now }).options);
    if (check.summary.verdict === 'REJECTED') die(`Not signing: the passport is rejected by the verifier (${check.components.filter((c) => c.status === 'FAILED').map((c) => c.id).join(', ')}).`, 1);
    const signedAt = values['signed-at'] ?? now; if (!Number.isFinite(Date.parse(signedAt))) die('--signed-at needs a time.');
    if (Date.parse(signedAt) < Date.parse(String(passport.createdAt))) die(`Not signing: the signing time ${signedAt} is before the passport was created (${String(passport.createdAt)}). Check this machine's clock, or pass --signed-at.`, 1);
    const keyFile = readPrivateFile(values.key); const secret = await passphrase(values, false);
    const signed = signPassport(passport, keyFile, secret, new Date(signedAt).toISOString());
    writeNewFile(values.out, `${JSON.stringify(signed, null, 2)}\n`, false);
    console.log(`Signed with ${keyFile.algorithm} key ${keyFile.keyId}\n  verdict before signing: ${check.summary.verdict}\n  written: ${values.out}\nThe signature shows who vouches for these bytes. It does not authorize execution.`);
  } else if (command === 'seal-evidence' || command === 'sign-evidence') {
    const { values, rest } = flags(args); const [file] = rest;
    if (!file || !values.out || (command === 'sign-evidence' && !values.key)) die(`${command} needs a record file${command === 'sign-evidence' ? ', --key' : ''} and --out.`);
    if (existsSync(values.out)) die('Refusing to overwrite an existing file.', 1);
    let record: Record<string, any>; try { record = JSON.parse(readText(file, EVIDENCE_LIMITS.bytes)); } catch { return die('The record is not valid JSON.', 1); }
    if (record.signature !== undefined) die('The record is already signed. Use the unsigned original.', 1);
    if (command === 'seal-evidence') {
      const { digests: _ignored, ...draft } = record; let sealed;
      try { sealed = sealEvidence(draft as EvidenceDraft); } catch (error) { return die(`Not sealing: ${error instanceof Error ? error.message : 'the record is not valid'}`, 1); }
      writeNewFile(values.out, `${JSON.stringify(sealed, null, 2)}\n`, false); console.log(`Sealed release evidence ${sealed.digests.root}\n  written: ${values.out}`);
    } else {
      const problem = shapeProblem(record); if (problem) die(`Not signing: ${problem.code}: ${problem.explanation}`, 1);
      if (evidenceDigest(record as never) !== record.digests.root) die('Not signing: the record was changed after it was sealed. Seal it again.', 1);
      const signedAt = values['signed-at'] ?? now; if (!Number.isFinite(Date.parse(signedAt)) || Date.parse(signedAt) < Date.parse(record.createdAt)) die('Not signing: the signing time is unreadable or before the record was created.', 1);
      const keyFile = readPrivateFile(values.key); const secret = await passphrase(values, false);
      writeNewFile(values.out, `${JSON.stringify(signPassport(record, keyFile, secret, new Date(signedAt).toISOString()), null, 2)}\n`, false);
      console.log(`Signed release evidence with ${keyFile.algorithm} key ${keyFile.keyId}\n  written: ${values.out}\nThe signature shows who vouches for these bytes. It does not show that the build or approval in them happened.`);
    }
  } else if (command === 'fingerprint') {
    const [file] = args; if (!file) die('fingerprint needs a public key file.');
    const value = JSON.parse(readText(file, 16 * 1024)) as PublicKeyFile; if (value.schema !== PUBLIC_KEY_SCHEMA || !isAlgorithm(value.algorithm)) die('Not a king-public-key-1 file.', 1);
    const bytes = fromBase64(value.publicKey, ALGORITHMS[value.algorithm].publicKeyBytes); if (!bytes) die('The public key is malformed.', 1);
    console.log(keyFingerprint(value.algorithm, bytes!));
  } else if (command === 'trust') {
    const [sub, path, ...tail] = args; if (!sub || !path) die('trust needs a subcommand and a store file.');
    const { values, lists } = flags(tail, ['tenant']);
    if (sub === 'init') { if (existsSync(path)) die('Refusing to overwrite an existing trust store.', 1); saveStore(path, emptyStore(values.name ?? 'trust store', now), true); console.log(`Created ${path}`); }
    else if (sub === 'add') {
      if (!values.public || !lists.tenant?.length) die('trust add needs --public and at least one --tenant.');
      const key = JSON.parse(readText(values.public, 16 * 1024)) as PublicKeyFile; if (key.schema !== PUBLIC_KEY_SCHEMA) die('Not a king-public-key-1 file.', 1);
      const store = addKey(loadStore(path), { keyId: key.keyId, algorithm: key.algorithm, publicKey: key.publicKey, label: key.label, tenantIds: lists.tenant }, now); saveStore(path, store, false);
      console.log(`Trusted ${key.keyId} for ${lists.tenant.join(', ')}. Confirm this fingerprint with the key owner by another channel.`);
    } else if (sub === 'retire') { if (!values['key-id']) die('trust retire needs --key-id.'); saveStore(path, retireKey(loadStore(path), values['key-id'], values.at ?? now, values.successor), false); console.log('Key retired.'); }
    else if (sub === 'revoke') { if (!values['key-id'] || !values.reason) die('trust revoke needs --key-id and --reason.'); saveStore(path, revokeKey(loadStore(path), values['key-id'], values.at ?? now, values.reason), false); console.log('Key revoked. Every signature by it is now rejected.'); }
    else if (sub === 'show') { const store = loadStore(path); console.log(`${store.name} (updated ${store.updatedAt})`); for (const key of store.keys) console.log(`  ${key.status.padEnd(8)} ${key.algorithm} ${key.keyId} "${key.label}" tenants: ${key.tenantIds.join(', ')}`); }
    else die('Unknown trust subcommand.');
  } else die('Usage: king-pqc keygen | sign | seal-evidence | sign-evidence | trust init|add|retire|revoke|show | fingerprint. See the header of this file.');
}
main(process.argv.slice(2)).catch((error: Error) => die(error.message, 1));
