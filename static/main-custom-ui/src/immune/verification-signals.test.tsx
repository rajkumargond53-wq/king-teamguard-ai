import { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { usePassport } from '../components/usePassport';
import type { DecisionLabController } from '../components/useDecisionLab';
import { ImmuneEvidenceProvider, useImmuneEvidence } from './EvidenceSignals';
vi.mock('../lib/api', () => ({ jiraApi: {} }));
const read = (name: string) => readFileSync(resolve(process.cwd(), '../../verifier/samples', name), 'utf8');
afterEach(cleanup);
function Harness({ name }: { name: string }) {
  const context = useImmuneEvidence();
  const passport = usePassport({ selectionKey: 'fixture-user-project', currentReceiptJson: '' } as DecisionLabController, null);
  useEffect(() => context.bind('tenant-fixture|user|project'), [context.bind]);
  return <><button onClick={() => void passport.verifyText(read(name), { trustText: read('trust-store-sample.json'), minimum: 'ML-DSA-65', requireSignature: true, requireTrustedSigner: true, tenant: 'tenant-fixture' })}>Verify actual fixture</button><output data-testid="signature-signal">{context.signals.passport?.status ?? 'unchecked'}</output></>;
}
it.each([['passport-signed.json', 'checked'], ['passport-signed-bitflip.json', 'invalid']])('publishes the actual mathematical and ML-DSA verification outcome for %s', async (name, status) => {
  render(<ImmuneEvidenceProvider><Harness name={name} /></ImmuneEvidenceProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Verify actual fixture' }));
  await waitFor(() => expect(screen.getByTestId('signature-signal')).toHaveTextContent(status), { timeout: 30000 });
});
