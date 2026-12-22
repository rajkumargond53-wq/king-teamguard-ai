/**
 * Stands in for node:crypto in the browser build. The engine asks only for
 * createHash('sha256').update(text, 'utf8').digest('hex'). This answers with the
 * passport's own SHA-256, which a test checks against node:crypto.
 */
import { sha256Bytes } from '../../src/passport/sha256';

export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error('Only sha256 is available in this build.');
  const parts: Uint8Array[] = [];
  const hash = {
    update(data: string | Uint8Array, _encoding?: string) { parts.push(typeof data === 'string' ? new TextEncoder().encode(data) : data); return hash; },
    digest(encoding?: string) {
      const size = parts.reduce((sum, part) => sum + part.length, 0); const all = new Uint8Array(size); let at = 0;
      for (const part of parts) { all.set(part, at); at += part.length; }
      const out = sha256Bytes(all);
      if (encoding !== 'hex') throw new Error('Only hex output is available in this build.');
      return [...out].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    },
  };
  return hash;
}
