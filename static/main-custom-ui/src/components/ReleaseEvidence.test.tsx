/**
 * The release evidence check in the Passport panel, with the real runtime, the synthetic signed samples and a pinned clock.
 * It must keep "checked here", "signed claim" and "unsigned claim" apart and never present a signature as proof of a build.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The release evidence panel now holds the Confluence read control, which uses the Forge bridge.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ReleaseEvidenceCheck } from './ReleaseEvidence';
import { NO_SIGNATURE_SETTINGS } from '../lib/passportRuntime';

const samples = join(__dirname, '../../../../verifier/samples');
const read = (name: string) => readFileSync(join(samples, name), 'utf8');
const passport = read('passport-signed.json');
const settings = { ...NO_SIGNATURE_SETTINGS, trustText: read('trust-store-sample.json'), tenant: 'tenant-fixture' };
const runtime = () => import('../lib/passportRuntime');
const COMMIT = JSON.parse(read('release-evidence-signed.json')).sections.subject.commit as string;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(Date.parse(JSON.parse(passport).createdAt) + 2 * 3_600_000)); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const paste = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const check = async () => { fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' })); return screen.findByTestId('release-evidence-result', {}, { timeout: 15_000 }); };

describe('ReleaseEvidenceCheck', () => {
  it('needs a verified Passport first, and is keyboard reachable as a disclosure', () => {
    render(<ReleaseEvidenceCheck passportText={null} settings={settings} runtime={runtime} />);
    expect(screen.getByText(/Verify a Passport above first/)).toBeTruthy();
    paste('Release evidence record', read('release-evidence-signed.json'));
    expect((screen.getByRole('button', { name: 'Check release evidence' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Release evidence (optional)').tagName).toBe('SUMMARY');
  });

  it('passes trusted, bound evidence and labels what was checked here and what is only a signed claim', async () => {
    render(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed.json')); paste('Expected commit', COMMIT); paste('Expected repository', 'example/synthetic-release');
    const result = await check();
    expect(result.textContent).toContain('Release gate: pass');
    const items = within(result).getByRole('list', { name: 'Evidence items' });
    expect(items.textContent).toMatch(/Checked here · Bound to this Passport and tenant/);
    expect(items.textContent).toMatch(/Checked here · Release commit/);
    expect(items.textContent).toMatch(/Signed claim · Build synthetic-build-1/);
    expect(items.textContent).toMatch(/not that it happened/);
    expect(result.textContent).not.toMatch(/verified by (the )?provider|proves? the build/i);
    // The four categories: provider-verified is stated as none, never implied.
    const categories = within(result).getByTestId('release-evidence-categories').textContent!;
    expect(categories).toMatch(/Provider-verified: none\./); expect(categories).toMatch(/Checked here: 2 · Signed claims: \d+ · Unsigned claims: 0 · Missing or stale: none/);
  }, 30_000);

  it('fails a failed build against the accepted record, withdraws the decision and names the next action', async () => {
    render(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-build-failed.json')); paste('Earlier accepted release evidence', read('release-evidence-signed.json'));
    const result = await check();
    expect(result.textContent).toContain('Release gate: fail');
    expect(within(result).getAllByRole('alert')[0].textContent).toContain('BUILD_NOT_PASSED');
    const revalidation = within(result).getByTestId('release-revalidation');
    expect(revalidation.textContent).toMatch(/withdrawn pending revalidation/);
    expect(revalidation.textContent).toMatch(/BUILD_FAILED.*Next: Fix the failing build/);
    expect(revalidation.textContent).toMatch(/BUILD_SUPERSEDED/);
    expect(within(result).getByTestId('release-evidence-categories').textContent).toMatch(/Provider-verified: none/);
  }, 30_000);

  it('fails closed: an untrusted signer, a wrong tenant, and no tenant at all', async () => {
    const { unmount } = render(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed-by-untrusted-key.json'));
    expect((await check()).textContent).toContain('SIGNER_NOT_TRUSTED'); unmount();
    const other = render(<ReleaseEvidenceCheck passportText={passport} settings={{ ...settings, tenant: 'tenant-other' }} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed.json'));
    expect((await check()).textContent).toContain('TENANT_MISMATCH'); other.unmount();
    render(<ReleaseEvidenceCheck passportText={passport} settings={{ ...settings, tenant: '' }} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed.json'));
    fireEvent.click(screen.getByRole('button', { name: 'Check release evidence' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/expected tenant/);
  }, 30_000);

  it('D1: a rejected current record under revalidation is reported as rejected with its own code, never as missing evidence', async () => {
    render(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed.json')); paste('Earlier accepted release evidence', read('release-evidence-signed.json'));
    paste('Expected commit', 'f'.repeat(40));
    const result = await check();
    expect(result.textContent).toContain('Release gate: fail');
    expect(within(result).getAllByRole('alert')[0].textContent).toContain('COMMIT_MISMATCH');
    const revalidation = within(result).getByTestId('release-revalidation');
    expect(revalidation.textContent).toMatch(/withdrawn pending revalidation/);
    expect(revalidation.textContent).toMatch(/CURRENT_EVIDENCE_REJECTED.*rejected \(COMMIT_MISMATCH\)/);
    expect(result.textContent).not.toMatch(/MANDATORY_EVIDENCE_MISSING|evidence is missing/);
    // The check stopped at the commit, before the signature: that is not the same as an unsigned record.
    expect(result.textContent).toMatch(/Signer: not evaluated/); expect(result.textContent).not.toMatch(/Signer: none/);
  }, 30_000);

  it('hides an earlier result as soon as the tenant, trust store, Passport or evidence changes', async () => {
    const view = render(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-signed.json'));
    expect((await check()).textContent).toContain('Release gate: pass');
    view.rerender(<ReleaseEvidenceCheck passportText={passport} settings={{ ...settings, tenant: 'tenant-other' }} runtime={runtime} />);
    expect(screen.queryByTestId('release-evidence-result')).toBeNull(); expect(screen.getByTestId('release-evidence-outdated')).toBeTruthy();
    view.rerender(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    expect(screen.getByTestId('release-evidence-result').textContent).toContain('Release gate: pass');
    view.rerender(<ReleaseEvidenceCheck passportText={passport} settings={{ ...settings, trustText: '' }} runtime={runtime} />);
    expect(screen.queryByTestId('release-evidence-result')).toBeNull();
    view.rerender(<ReleaseEvidenceCheck passportText={read('passport-valid.json')} settings={settings} runtime={runtime} />);
    expect(screen.queryByTestId('release-evidence-result')).toBeNull();
    view.rerender(<ReleaseEvidenceCheck passportText={passport} settings={settings} runtime={runtime} />);
    paste('Release evidence record', read('release-evidence-build-failed.json'));
    expect(screen.queryByTestId('release-evidence-result')).toBeNull();
  }, 30_000);
});

describe('ReleaseEvidenceCheck with a Passport from an earlier release (finding R1)', () => {
  const old = (name: string) => readFileSync(join(samples, 'historical/4.18.0', name), 'utf8');
  const oldSettings = { ...NO_SIGNATURE_SETTINGS, trustText: old('trust-store.json'), tenant: 'tenant-fixture' };
  it('accepts genuine 4.18.0 evidence on the page, and still rejects an untrusted signer', async () => {
    vi.setSystemTime(new Date('2026-12-19T14:00:00Z'));
    const view = render(<ReleaseEvidenceCheck passportText={old('passport-valid.json')} settings={oldSettings} runtime={runtime} />);
    paste('Release evidence record', old('release-evidence-signed.json')); paste('Expected commit', 'aa11bb22cc33dd44ee55ff6600112233445566aa');
    const result = await check();
    expect(result.textContent).toContain('Release gate: pass'); expect(result.textContent).not.toContain('PASSPORT_NOT_INTACT');
    view.unmount();
    render(<ReleaseEvidenceCheck passportText={old('passport-valid.json')} settings={oldSettings} runtime={runtime} />);
    paste('Release evidence record', old('release-evidence-signed-by-untrusted-key.json'));
    const refused = await check();
    expect(refused.textContent).toContain('SIGNER_NOT_TRUSTED'); expect(refused.textContent).not.toContain('PASSPORT_NOT_INTACT');
  }, 60_000);
});
