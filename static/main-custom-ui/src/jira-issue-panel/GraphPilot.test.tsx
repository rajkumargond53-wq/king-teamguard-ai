import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GraphPilot from './GraphPilot';

const { invoke, getContext } = vi.hoisted(() => ({ invoke: vi.fn(), getContext: vi.fn() }));
vi.mock('@forge/bridge', () => ({ invoke, view: { getContext } }));
beforeEach(() => { invoke.mockReset(); getContext.mockReset(); getContext.mockResolvedValue({ extension: { issue: { key: 'TGEXEC-3' } } }); });
afterEach(cleanup);

describe('on-demand Graph issue membership', () => {
  it('invokes only after explicit selection and displays verified minimal membership', async () => {
    invoke.mockResolvedValue({ ok: true, data: { issueKey: 'TGEXEC-3', projectKey: 'TGEXEC', fetchedAt: '2026-12-18T14:00:00Z' } });
    render(<GraphPilot />);
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Teamwork Graph membership pilot'));
    fireEvent.click(screen.getByRole('button', { name: 'Verify Graph membership' }));
    expect(await screen.findByText(/TGEXEC-3 belongs to TGEXEC/)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('readTeamworkGraphPilot', { issueKey: 'TGEXEC-3' });
    expect(screen.getByRole('status')).toHaveTextContent('Source: Teamwork Graph');
  });
  it('shows a backend refusal without fabricating membership', async () => {
    invoke.mockResolvedValue({ ok: false, error: { code: 'GRAPH_PILOT_DISABLED', message: 'Awaiting configuration.' } });
    render(<GraphPilot />); fireEvent.click(screen.getByText('Teamwork Graph membership pilot'));
    fireEvent.click(screen.getByRole('button', { name: 'Verify Graph membership' }));
    expect(await screen.findByText('GRAPH_PILOT_DISABLED: Awaiting configuration.')).toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent('belongs to');
  });
  it('reports infrastructure failure and restores the explicit retry control', async () => {
    invoke.mockRejectedValue(new Error('Network unavailable'));
    render(<GraphPilot />); fireEvent.click(screen.getByText('Teamwork Graph membership pilot'));
    fireEvent.click(screen.getByRole('button', { name: 'Verify Graph membership' }));
    expect(await screen.findByText(/GRAPH_READ_UNAVAILABLE/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify Graph membership' })).toBeEnabled();
  });
  it('keeps an unmounted invocation from populating a subsequent view', async () => {
    let resolve!: (result: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const first = render(<GraphPilot />); fireEvent.click(screen.getByText('Teamwork Graph membership pilot'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Verify Graph membership' })));
    expect(screen.getByRole('button', { name: 'Verify Graph membership' })).toBeDisabled();
    first.unmount(); render(<GraphPilot />);
    await act(async () => { resolve({ ok: true, data: { issueKey: 'TGEXEC-3', projectKey: 'TGEXEC', fetchedAt: 'old' } }); });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
