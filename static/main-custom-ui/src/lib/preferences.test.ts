import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAppearance, usePreferences } from './preferences';

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-color-mode'); });
const device = { host: null, systemDark: false, moreContrast: false } as const;

describe('appearance', () => {
  it('lets an explicit choice win over Jira, the device and a contrast request', () => {
    for (const theme of ['light', 'dark', 'midnight', 'contrast'] as const) expect(resolveAppearance(theme, { host: 'dark', systemDark: true, moreContrast: true })).toBe(theme);
  });
  it('uses the light palette when Jira reports nothing, even on a dark device', () => {
    expect(resolveAppearance('jira', { ...device, systemDark: true })).toBe('light');
    expect(resolveAppearance('jira', { ...device, host: 'dark' })).toBe('dark');
    expect(resolveAppearance('system', { ...device, systemDark: true })).toBe('dark');
    expect(resolveAppearance('jira', { ...device, host: 'dark', moreContrast: true })).toBe('contrast');
  });
});

describe('saved preferences', () => {
  it('keeps what an earlier version saved and fills the new settings with defaults', () => {
    localStorage.setItem('teamguard-theme', 'dark'); localStorage.setItem('teamguard-preferences', JSON.stringify({ density: 'compact', motion: 'reduced', toasts: false }));
    const { result } = renderHook(() => usePreferences());
    expect(result.current.preferences).toMatchObject({ theme: 'dark', density: 'compact', motion: 'reduced', toasts: false, accent: 'indigo', type: 'standard', analytics: 'advanced' });
  });
  it('replaces damaged or unknown values instead of applying them', () => {
    localStorage.setItem('teamguard-theme', 'neon'); localStorage.setItem('teamguard-preferences', JSON.stringify({ accent: 'red;}', type: 12, density: null, analytics: 'executive' }));
    const { result } = renderHook(() => usePreferences());
    expect(result.current.preferences).toMatchObject({ theme: 'jira', accent: 'indigo', type: 'standard', density: 'comfortable', analytics: 'executive' });
  });
  it('writes only its own keys and restores every default', () => {
    localStorage.setItem('teamguard-projects', '["ATLAS"]');
    const { result } = renderHook(() => usePreferences());
    act(() => result.current.update({ theme: 'midnight', accent: 'cyan', type: 'large', motion: 'off' }));
    expect(document.documentElement.dataset).toMatchObject({ appearance: 'midnight', accent: 'cyan', type: 'large', motion: 'off' });
    act(() => result.current.reset());
    expect(result.current.preferences).toMatchObject({ theme: 'jira', accent: 'indigo', type: 'standard', motion: 'system' });
    expect(localStorage.getItem('teamguard-projects')).toBe('["ATLAS"]');
  });
  it('still works when the browser refuses storage', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const { result } = renderHook(() => usePreferences()); act(() => result.current.update({ theme: 'dark' }));
    expect(result.current.appearance).toBe('dark'); blocked.mockRestore();
  });
});
