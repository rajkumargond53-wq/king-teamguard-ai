/** All computation stays in this file-local page. No network, private keys or persistent storage. */
import { verifyDecisionCertificate, DECISION_CERTIFICATE_LIMIT_BYTES } from '../../../src/quant/decision-certificate';
const input = document.getElementById('certificate') as HTMLTextAreaElement;
const fileInput = document.getElementById('certificate-file') as HTMLInputElement;
const button = document.getElementById('verify') as HTMLButtonElement;
const output = document.getElementById('result') as HTMLPreElement;
let generation = 0;
function invalidate() { generation++; output.textContent = 'Verification pending.'; button.disabled = false; }
input.addEventListener('input', invalidate);
async function verify(text: string, request = ++generation) {
  output.textContent = 'Recomputing mathematical evidence…'; button.disabled = true;
  try {
    const result = await verifyDecisionCertificate(text);
    if (request === generation) output.textContent = JSON.stringify(result, null, 2);
  } catch {
    if (request === generation) output.textContent = 'Verification failed. No verification success is established.';
  } finally { if (request === generation) button.disabled = false; }
}
button.addEventListener('click', () => void verify(input.value));
fileInput.addEventListener('change', async () => {
  const request = ++generation;
  button.disabled = false;
  output.textContent = 'Verification pending.';
  const file = fileInput.files?.[0];
  if (!file) return;
  if (file.size > DECISION_CERTIFICATE_LIMIT_BYTES) { output.textContent = 'Invalid. Certificate file exceeds 256 KiB.'; return; }
  try {
    const text = await file.text();
    if (request !== generation) return;
    input.value = text;
    await verify(text, request);
  } catch { if (request === generation) output.textContent = 'Invalid. Certificate file could not be read.'; }
});
