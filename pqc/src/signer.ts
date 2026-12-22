/**
 * Key generation, private-key protection and signing. Offline, in a terminal. This file is never imported by an app or a browser bundle.
 *
 * Private key protection
 *   - The private key is a 32-byte FIPS 204 seed from the operating system's random generator. The expanded key is derived only when signing.
 *   - The file stores the seed encrypted with AES-256-GCM. The key comes from the passphrase through scrypt (N=2^17, r=8, p=1, random 16-byte salt).
 *     These are Node's built-in primitives. Nothing is invented here.
 *   - The file is created with mode 0600 and is never overwritten. The passphrase is never printed, never stored, never put on a command line.
 *   - Buffers are overwritten after use. JavaScript cannot promise that no copy remains in memory.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, closeSync, openSync, writeSync, readFileSync, statSync } from 'node:fs';
import { IMPLEMENTATIONS } from './engine';
import { ALGORITHMS, DEFAULT_ALGORITHM, PRIVATE_KEY_SCHEMA, PUBLIC_KEY_SCHEMA, SIGNATURE_SCHEMA, isAlgorithm, type AlgorithmId, type PublicKeyFile, type SignatureEnvelope } from '../../src/pqc/spec';
import { attachSignature, buildStatement, fipsContext, fromBase64, keyFingerprint, signedMessage, toBase64 } from '../../src/pqc/payload';

export const MIN_PASSPHRASE = 12;
export const KDF_DEFAULT = { N: 2 ** 17, r: 8, p: 1 } as const;
const AAD = (algorithm: string, keyId: string) => Buffer.from(`KING-TEAMGUARD-PRIVATE-KEY-v1\0${algorithm}\0${keyId}`);
const wipe = (...buffers: Array<Uint8Array | Buffer | undefined>) => { for (const buffer of buffers) buffer?.fill(0); };

export interface PrivateKeyFile {
  schema: typeof PRIVATE_KEY_SCHEMA; algorithm: AlgorithmId; keyId: string; publicKey: string; label: string; createdAt: string;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: { name: 'aes-256-gcm'; iv: string; tag: string; ciphertext: string };
}

const derive = (passphrase: string, kdf: PrivateKeyFile['kdf']) => scryptSync(passphrase.normalize('NFKC'), Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 512 * 1024 * 1024 });

export function generateKey(algorithm: AlgorithmId, passphrase: string, label: string, createdAt: string, kdfCost: { N: number; r: number; p: number } = KDF_DEFAULT): { privateFile: PrivateKeyFile; publicFile: PublicKeyFile } {
  if (!isAlgorithm(algorithm)) throw new Error('Unsupported algorithm.');
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`The passphrase must have at least ${MIN_PASSPHRASE} characters.`);
  const seed = randomBytes(32); const impl = IMPLEMENTATIONS[algorithm];
  const { publicKey, secretKey } = impl.keygen(seed);
  const keyId = keyFingerprint(algorithm, publicKey);
  const kdf = { name: 'scrypt' as const, ...kdfCost, salt: randomBytes(16).toString('base64') };
  const key = derive(passphrase, kdf); const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(AAD(algorithm, keyId));
  const ciphertext = Buffer.concat([cipher.update(seed), cipher.final()]); const tag = cipher.getAuthTag();
  wipe(seed, key, secretKey);
  const publicB64 = toBase64(publicKey);
  return {
    privateFile: { schema: PRIVATE_KEY_SCHEMA, algorithm, keyId, publicKey: publicB64, label: label.slice(0, 200), createdAt, kdf, cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64'), ciphertext: ciphertext.toString('base64') } },
    publicFile: { schema: PUBLIC_KEY_SCHEMA, algorithm, keyId, publicKey: publicB64, label: label.slice(0, 200), createdAt },
  };
}

/** Never overwrites. The private file is readable by its owner only. */
export function writeNewFile(path: string, text: string, secret: boolean): void {
  const fd = openSync(path, 'wx', secret ? 0o600 : 0o644);
  try { writeSync(fd, text); } finally { closeSync(fd); }
  if (secret) chmodSync(path, 0o600);
}

export function readPrivateFile(path: string): PrivateKeyFile {
  const info = statSync(path);
  if (info.size > 16 * 1024) throw new Error('The key file is too large.');
  // Like ssh: a private key that other users can read is refused until the permissions are fixed (chmod 600).
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) throw new Error('The key file can be read by other users. Run chmod 600 on it first.');
  const value = JSON.parse(readFileSync(path, 'utf8')) as PrivateKeyFile;
  if (value?.schema !== PRIVATE_KEY_SCHEMA || !isAlgorithm(value.algorithm) || value.cipher?.name !== 'aes-256-gcm' || value.kdf?.name !== 'scrypt') throw new Error('This is not a king-private-key-1 file.');
  const { N, r, p } = value.kdf; if (![N, r, p].every(Number.isInteger) || N < 2 ** 14 || N > 2 ** 20 || r < 1 || r > 16 || p < 1 || p > 4) throw new Error('The key derivation settings are outside the accepted range.');
  const publicKey = fromBase64(value.publicKey, ALGORITHMS[value.algorithm].publicKeyBytes);
  if (!publicKey || value.keyId !== keyFingerprint(value.algorithm, publicKey)) throw new Error('The key id does not match the public key in the file.');
  return value;
}

/** Wrong passphrase, or a changed file, fails the AES-GCM tag. The error does not say which. */
export function unlockSeed(file: PrivateKeyFile, passphrase: string): Buffer {
  const key = derive(passphrase, file.kdf);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.cipher.iv, 'base64')); decipher.setAAD(AAD(file.algorithm, file.keyId)); decipher.setAuthTag(Buffer.from(file.cipher.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(file.cipher.ciphertext, 'base64')), decipher.final()]);
  } catch { throw new Error('The key file could not be unlocked. The passphrase is wrong or the file was changed.'); }
  finally { wipe(key); }
}

/** Signs a passport that has already been checked. Returns a new object; the input is not changed. */
export function signPassport<T extends Record<string, unknown>>(passport: T, file: PrivateKeyFile, passphrase: string, signedAt: string, hedged = true): T & { signature: SignatureEnvelope } {
  const impl = IMPLEMENTATIONS[file.algorithm]; const seed = unlockSeed(file, passphrase);
  const { publicKey, secretKey } = impl.keygen(seed); wipe(seed);
  try {
    if (toBase64(publicKey) !== file.publicKey) throw new Error('The unlocked key does not match the public key in the file.');
    const statement = buildStatement(passport, file.algorithm, file.keyId, signedAt);
    const signature = impl.sign(signedMessage(statement), secretKey, { context: fipsContext(), extraEntropy: hedged ? undefined : false });
    return attachSignature(passport, { schema: SIGNATURE_SCHEMA, algorithm: file.algorithm, keyId: file.keyId, publicKey: file.publicKey, statement, signature: toBase64(signature) });
  } finally { wipe(secretKey); }
}
export { DEFAULT_ALGORITHM };
