import { beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { analyzeDecisionAssurance } from '../../../../src/quant/decision-assurance';
import { createDecisionCertificate, type DecisionCertificate } from '../../../../src/quant/decision-certificate';
import fixtures from './fixtures/intelligence-1.0.0.json';
import type { IntelligenceInput } from '../../../../src/quant/intel-kernel';
const dist = resolve(process.cwd(), '../../verifier/assurance/dist');
let certificate: DecisionCertificate;
beforeAll(async () => {
  const input = structuredClone(fixtures.cases[0].input) as IntelligenceInput;
  certificate = await createDecisionCertificate(input, await analyzeDecisionAssurance(input));
});
function cli(content: string) {
  const directory = mkdtempSync(join(tmpdir(), 'king-offline-assurance-'));
  try {
    const file = join(directory, 'certificate.json'); writeFileSync(file, content);
    return spawnSync(process.execPath, [join(dist, 'king-assurance-verify.mjs'), 'verify', file], { encoding: 'utf8', timeout: 20_000 });
  } finally { rmSync(directory, { recursive: true }); }
}
async function waitForResult(window: Window) {
  const started = performance.now();
  while (!window.document.getElementById('result')!.textContent!.includes('"status"')) {
    if (performance.now() - started > 5_000) throw new Error(window.document.getElementById('result')!.textContent ?? 'No browser result');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return JSON.parse(window.document.getElementById('result')!.textContent!);
}
describe('standalone robust certificate distribution', () => {
  it('verifies a genuine synthetic certificate through the actual CLI artifact', () => {
    const result = cli(JSON.stringify(certificate));
    expect(result.status).toBe(0); expect(JSON.parse(result.stdout).status).toBe('verified');
  });
  it('fails closed for tampering, unsupported versions, malformed and oversized files', () => {
    const tampered = structuredClone(certificate); tampered.result.plans[0].cvarDays! += 1;
    for (const [text, state] of [[JSON.stringify(tampered), 'tampered'], [JSON.stringify({ ...certificate, schema: 'future' }), 'unsupported-version'], ['{broken', 'invalid'], [' '.repeat(262_145), 'invalid']]) {
      const result = cli(text);
      expect(result.status).toBe(1); expect(JSON.parse(result.stdout).status).toBe(state);
    }
  });
  it('returns explicit usage exit status for an unrecognized command', () => {
    const result = spawnSync(process.execPath, [join(dist, 'king-assurance-verify.mjs'), 'approve'], { encoding: 'utf8' });
    expect(result.status).toBe(64); expect(result.stderr).toContain('Usage:');
  });
  it('matches published artifact SHA-256 checksums', () => {
    for (const line of readFileSync(join(dist, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
      const [digest, file] = line.split('  ');
      expect(createHash('sha256').update(readFileSync(join(dist, file))).digest('hex')).toBe(digest);
    }
  });
  it('recomputes and rejects tampering in the standalone browser bundle without network', async () => {
    const html = readFileSync(join(dist, 'king-assurance-verify.html'), 'utf8');
    expect(html).toContain("connect-src 'none'");
    const script = html.match(/<script>([\s\S]*)<\/script>/)![1];
    expect(html).toContain(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`);
    const previousBody = document.body.innerHTML;
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    window.eval(script);
    try {
      const textarea = document.getElementById('certificate') as HTMLTextAreaElement;
      textarea.value = JSON.stringify(certificate);
      (document.getElementById('verify') as HTMLButtonElement).click();
      expect((await waitForResult(window)).status).toBe('verified');
      const edited = structuredClone(certificate); edited.result.plans[0].cvarDays! += 1;
      textarea.value = JSON.stringify(edited); textarea.dispatchEvent(new Event('input'));
      expect(document.getElementById('result')!.textContent).toBe('Verification pending.');
      (document.getElementById('verify') as HTMLButtonElement).click();
      expect((await waitForResult(window)).status).toBe('tampered');
      let fileTextRead = false;
      const fileInput = document.getElementById('certificate-file') as HTMLInputElement;
      Object.defineProperty(fileInput, 'files', { configurable: true, value: [{ size: 262_145, text: async () => { fileTextRead = true; return ''; } }] });
      fileInput.dispatchEvent(new Event('change'));
      expect(document.getElementById('result')!.textContent).toContain('exceeds 256 KiB');
      expect(fileTextRead).toBe(false);
    } finally { document.body.innerHTML = previousBody; }
  });
});
