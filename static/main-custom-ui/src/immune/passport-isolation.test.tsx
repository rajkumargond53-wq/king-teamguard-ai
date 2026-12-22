import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
// The release evidence panel now holds the Confluence read control, which uses the Forge bridge.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { DecisionPassportPanel } from '../components/DecisionPassport';
import type { PassportState } from '../components/usePassport';
import { verifyWithSignature, NO_SIGNATURE_SETTINGS } from '../lib/passportRuntime';

const read = (name: string) => readFileSync(resolve(process.cwd(), '../../verifier/samples', name), 'utf8');
afterEach(cleanup);
it.each(['during', 'after'] as const)('keeps external verification independent when generated Passport creation finishes %s the check', async when => {
  const text = read('passport-tampered-receipt.json');
  const generated = JSON.parse(read('passport-valid.json'));
  const actual = await verifyWithSignature(text, NO_SIGNATURE_SETTINGS);
  let finish!: (value: typeof actual) => void;
  const state = { passport: null, busy: false, message: '', omitted: [], build: async () => {}, verifyText: () => new Promise(resolve => { finish = resolve; }), runtime: () => import('../lib/passportRuntime') } as unknown as PassportState;
  const tree = render(<DecisionPassportPanel passport={state} live={false} />);
  fireEvent.change(screen.getByLabelText('Or paste its text'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify pasted passport' }));
  if (when === 'during') tree.rerender(<DecisionPassportPanel passport={{ ...state, passport: generated }} live={false} />);
  await act(async () => finish(actual));
  if (when === 'after') tree.rerender(<DecisionPassportPanel passport={{ ...state, passport: generated }} live={false} />);
  expect(screen.getByTestId('passport-result')).toHaveTextContent('Rejected');
});

it('still withdraws current-Passport verification when the generated Passport is replaced', async () => {
  const text = read('passport-valid.json'); const generated = JSON.parse(text);
  const actual = await verifyWithSignature(text, NO_SIGNATURE_SETTINGS);
  let finish!: (value: typeof actual) => void;
  const state = { passport: generated, busy: false, message: '', omitted: [], build: async () => {}, verifyText: () => new Promise(resolve => { finish = resolve; }), runtime: () => import('../lib/passportRuntime') } as unknown as PassportState;
  const tree = render(<DecisionPassportPanel passport={state} live={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Verify this passport' }));
  tree.rerender(<DecisionPassportPanel passport={{ ...state, passport: structuredClone(generated) }} live={false} />);
  await act(async () => finish(actual));
  expect(screen.queryByTestId('passport-result')).not.toBeInTheDocument();
  expect(screen.getByTestId('passport-state')).toHaveTextContent('changed after the last check');
});
