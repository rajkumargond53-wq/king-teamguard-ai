/**
 * The local browser page. It reads a file chosen by the person, verifies it in this page,
 * and shows the result as plain text. Nothing is uploaded: the page has no network access
 * (its security policy forbids connections) and nothing is stored.
 */
import manifest from '../../static/main-custom-ui/src/lib/formalAssurance.generated.json';
import { PASSPORT_LIMITS, type FormalManifest } from '../../src/passport/spec';
import { type VerifyOptions } from '../../src/passport/verify';
import { trustRequirement, verifyUnderPolicy } from '../../src/passport/trust-policy';
import { renderComponent, renderText, statusWord } from './report';
import { nobleEngine } from '../../pqc/src/engine';
import { parseTrustStore } from '../../src/pqc/trust';
import { ALGORITHMS, isAlgorithm, type TrustStore } from '../../src/pqc/spec';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bundled = manifest as unknown as FormalManifest;

async function verify(text: string) {
  const options: VerifyOptions = { manifest: bundled };
  const pin = (id: string) => $<HTMLInputElement>(id).value.trim();
  if (pin('expect-root')) options.expectRoot = pin('expect-root'); if (pin('expect-head')) options.expectHead = pin('expect-head');
  if (pin('expect-tenant')) options.expectTenant = pin('expect-tenant'); if (pin('expect-policy')) options.expectPolicyDigest = pin('expect-policy');
  // A trust store is something you choose here. Nothing inside the passport can add to it.
  let trust: TrustStore | null = null; const trustText = $<HTMLTextAreaElement>('trust').value.trim();
  if (trustText) { const parsed = parseTrustStore(trustText); if (!parsed.store) { $('status').textContent = `The trust store cannot be used: ${parsed.problem}`; return; } trust = parsed.store; }
  const minimum = $<HTMLSelectElement>('min-algorithm').value;
  options.signature = { engine: nobleEngine, trust, policy: { minimumAlgorithm: isAlgorithm(minimum) ? minimum : undefined, expectedTenant: options.expectTenant, requireSignature: $<HTMLInputElement>('require-signature').checked } };
  const requireTrustedSigner = $<HTMLInputElement>('require-trusted-signer').checked;
  // A trusted signer can only come from a store chosen here. Without one the requirement cannot be met, so say so.
  if (requireTrustedSigner && !trust) { $('status').textContent = 'A trusted signer was required, but no trust store was given.'; return; }
  $('status').textContent = 'Checking…';
  const result = await verifyUnderPolicy(text, options, trustRequirement({ requireSignature: $<HTMLInputElement>('require-signature').checked, requireTrustedSigner }));
  $('verdict').textContent = result.summary.verdict.replace(/_/g, ' '); $('verdict').dataset.verdict = result.summary.verdict;
  $('meaning').textContent = result.summary.verdictMeaning;
  const list = $('components'); list.replaceChildren();
  for (const component of result.components) {
    const item = document.createElement('details'); item.open = component.status === 'FAILED' || component.status === 'VIOLATION' || component.status === 'NOT_VERIFIED';
    const head = document.createElement('summary'); head.textContent = `${statusWord(component.status)} — ${component.title}`; head.dataset.status = component.status;
    const body = document.createElement('pre'); body.textContent = renderComponent(component).slice(1).join('\n');
    item.append(head, body); list.append(item);
  }
  $('full').textContent = renderText(result); $('status').textContent = '';
}

async function fromFile(file: File | undefined) {
  if (!file) return;
  if (file.size > PASSPORT_LIMITS.bytes) { $('status').textContent = `That file is ${file.size} bytes. The limit is ${PASSPORT_LIMITS.bytes}.`; return; }
  await verify(await file.text());
}
$<HTMLInputElement>('file').addEventListener('change', (event) => void fromFile((event.target as HTMLInputElement).files?.[0]));
$('paste-run').addEventListener('click', () => void verify($<HTMLTextAreaElement>('paste').value));
const drop = $('drop');
drop.addEventListener('dragover', (event) => { event.preventDefault(); });
drop.addEventListener('drop', (event) => { event.preventDefault(); void fromFile(event.dataTransfer?.files[0]); });
