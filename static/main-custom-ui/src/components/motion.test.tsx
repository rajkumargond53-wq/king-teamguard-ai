import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Waiting } from './Waiting';
import { Dialog } from './Dialog';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const readCss = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

describe('Premium UI motion tokens, reduced-motion, and accessibility', () => {
  it('defines semantic motion tokens and preserves reduced/off/system reduced-motion overrides', () => {
    const tokens = readCss('tokens.css');
    expect(tokens).toContain('--motion-fast:');
    expect(tokens).toContain('--motion-base:');
    expect(tokens).toContain('--motion-slow:');
    expect(tokens).toContain('--motion-ease:');
    expect(tokens).toContain("@media (prefers-reduced-motion: reduce)");
    expect(tokens).toContain("[data-motion='reduced']");
    expect(tokens).toContain("[data-motion='off']");
  });

  it('defines lightweight CSS/SVG keyframes for modals, drawers, palette, toasts, workspaces, disclosures and charts', () => {
    const styles = readCss('styles.css');
    for (const keyframe of [
      'motion-fade-in',
      'motion-dialog-in',
      'motion-drawer-in',
      'motion-palette-in',
      'motion-toast-in',
      'motion-workspace-in',
      'motion-reveal-in',
      'motion-bar-in',
    ]) {
      expect(styles).toContain(`@keyframes ${keyframe}`);
    }
    expect(styles).toContain('.percentile-chart rect');
    expect(styles).toContain('.tornado-bar');
    expect(styles).toContain(':focus-visible');
    expect(styles).toContain("[data-motion='reduced'] .dialog");
  });

  it('renders real stage, elapsed seconds and Stop waiting without inventing progress percentages', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    render(<Waiting label="Checking release" stage="Verifying receipt" onStop={onStop} />);
    expect(screen.getByRole('status').textContent).toBe('Checking release · Verifying receipt');
    expect(screen.getByText('0 s')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(document.body.textContent).not.toMatch(/%/);

    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByText('3 s')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Stop waiting' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('preserves Dialog keyboard accessibility and Escape close', () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Motion dialog" onClose={onClose}>
        <button type="button">Inside action</button>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
