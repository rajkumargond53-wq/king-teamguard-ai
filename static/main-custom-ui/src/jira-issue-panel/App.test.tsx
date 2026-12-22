import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';

const { invoke, on } = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn() }));
vi.mock('@forge/bridge', () => ({ invoke, events: { on } }));
afterEach(() => { cleanup(); invoke.mockReset(); on.mockReset(); });

it('clears old labels on issue change and ignores a delayed response after a denied read', async () => {
  let issueChanged!: () => void;
  let resolveOld!: (labels: string[]) => void;
  on.mockImplementation(async (_key, listener) => { issueChanged = listener; return { unsubscribe: vi.fn() }; });
  invoke.mockResolvedValueOnce(['prior-issue-label'])
    .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
    .mockRejectedValueOnce(new Error('denied'));
  await act(async () => { render(<App />); });
  expect(screen.getByText('prior-issue-label')).toBeVisible();
  await act(async () => { issueChanged(); });
  expect(screen.queryByText('prior-issue-label')).not.toBeInTheDocument();
  await act(async () => { issueChanged(); });
  expect(screen.getByText('Issue labels are unavailable.')).toBeVisible();
  await act(async () => { resolveOld(['late-issue-label']); });
  expect(screen.queryByText('late-issue-label')).not.toBeInTheDocument();
});

it('reads impact on demand and discards an earlier issue response after navigation', async () => {
  let issueChanged!: () => void;
  let finish!: (value: unknown) => void;
  on.mockImplementation(async (_key, listener) => { issueChanged = listener; return { unsubscribe: vi.fn() }; });
  invoke.mockImplementation((key) => key === 'fetchLabels' ? Promise.resolve([]) : new Promise((resolve) => { finish = resolve; }));
  await act(async () => { render(<App />); });
  expect(invoke.mock.calls).toEqual([['fetchLabels']]);
  fireEvent.click(screen.getByRole('button', { name: 'Analyze release impact' }));
  expect(screen.getByText('Analyzing authorized Jira evidence…')).toBeVisible();
  await act(async () => { issueChanged(); });
  await act(async () => { finish({ state: 'unavailable', message: 'Stale result' }); });
  expect(screen.queryByText('Stale result')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Analyze release impact' })).toBeEnabled();
});
