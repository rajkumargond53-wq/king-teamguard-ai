/** Offline read-only sidecar verifier. Writes only the verification status to stdout. */
import { readFileSync, statSync } from 'node:fs';
import { verifyDecisionCertificate, DECISION_CERTIFICATE_LIMIT_BYTES } from '../../../src/quant/decision-certificate';

async function main(): Promise<number> {
  const [command, file, ...extra] = process.argv.slice(2);
  if (command !== 'verify' || !file || extra.length) {
    console.error('Usage: node king-assurance-verify.mjs verify <certificate.json>');
    return 64;
  }
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > DECISION_CERTIFICATE_LIMIT_BYTES) {
      console.log(JSON.stringify({ status: 'invalid', reason: 'A regular certificate file of at most 256 KiB is required.' }));
      return 1;
    }
    const result = await verifyDecisionCertificate(readFileSync(file, 'utf8'));
    console.log(JSON.stringify(result));
    return result.status === 'verified' ? 0 : result.status === 'incomplete' ? 2 : 1;
  } catch {
    console.log(JSON.stringify({ status: 'invalid', reason: 'The certificate could not be read or independently recomputed.' }));
    return 1;
  }
}
void main().then(code => { process.exitCode = code; });
