import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useHostTheme } from './hostTheme';
import { workspaces, type WorkspaceId } from './workspaces';

/**
 * Display preferences for this browser. They never contain Jira data, results,
 * receipts or authorization, and no server check reads them. Changing one can
 * therefore not loosen a permission, policy or approval gate.
 */
export type Preferences = {
  theme: 'jira' | 'system' | 'light' | 'dark' | 'midnight' | 'contrast';
  accent: 'indigo' | 'blue' | 'teal' | 'violet' | 'cyan' | 'graphite';
  sidebar: 'auto' | 'expanded' | 'collapsed';
  density: 'compact' | 'comfortable' | 'spacious';
  type: 'small' | 'standard' | 'large';
  /** "system" is the standard setting. It follows the device. */
  motion: 'system' | 'reduced' | 'off';
  /** Executive folds the project detail panels away. It never hides a warning. */
  analytics: 'executive' | 'advanced';
  startup: 'last' | WorkspaceId;
  toasts: boolean;
  autoWhatIf: boolean;
};

export const defaultPreferences: Preferences = { theme: 'jira', accent: 'indigo', sidebar: 'auto', density: 'comfortable', type: 'standard', motion: 'system', analytics: 'advanced', startup: 'last', toasts: true, autoWhatIf: true };

const allowed: { [K in keyof Preferences]: readonly Preferences[K][] } = {
  theme: ['jira', 'system', 'light', 'dark', 'midnight', 'contrast'], accent: ['indigo', 'blue', 'teal', 'violet', 'cyan', 'graphite'], sidebar: ['auto', 'expanded', 'collapsed'],
  density: ['compact', 'comfortable', 'spacious'], type: ['small', 'standard', 'large'], motion: ['system', 'reduced', 'off'], analytics: ['executive', 'advanced'],
  startup: ['last', ...workspaces.map(({ id }) => id)], toasts: [true, false], autoWhatIf: [true, false],
};

const OTHER_KEY = 'teamguard-preferences';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Preferences are optional. */ } };

/** Stored values are untrusted: anything outside the allowed list becomes the default. */
export function loadPreferences(): Preferences {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(read(OTHER_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
  } catch { /* A damaged value falls back to the defaults. */ }
  // Theme and sidebar keep the keys that earlier versions wrote.
  const candidate: Record<string, unknown> = { ...saved, theme: read('teamguard-theme'), sidebar: read('teamguard-sidebar') };
  return Object.fromEntries(Object.entries(defaultPreferences).map(([key, fallback]) =>
    [key, (allowed[key as keyof Preferences] as readonly unknown[]).includes(candidate[key]) ? candidate[key] : fallback])) as Preferences;
}

function savePreferences({ theme, sidebar, ...others }: Preferences) {
  write('teamguard-theme', theme);
  write('teamguard-sidebar', sidebar);
  const { theme: _theme, sidebar: _sidebar, ...defaults } = defaultPreferences;
  // Write the combined key only once it says something the defaults do not.
  if (read(OTHER_KEY) !== null || JSON.stringify(others) !== JSON.stringify({ ...others, ...defaults })) write(OTHER_KEY, JSON.stringify(others));
}

/** jsdom and very old browsers have no matchMedia, so treat that as "no match". */
function useMediaQuery(query: string) {
  const match = () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(match);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export type Appearance = 'light' | 'dark' | 'midnight' | 'contrast';

/** Turn the chosen mode into the palette on screen. Explicit choices always win. */
export function resolveAppearance(theme: Preferences['theme'], { host, systemDark, moreContrast }: { host: 'light' | 'dark' | null; systemDark: boolean; moreContrast: boolean }): Appearance {
  if (theme !== 'jira' && theme !== 'system') return theme;
  // Both automatic modes respect a device that asks for more contrast.
  if (moreContrast) return 'contrast';
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return host ?? 'light';
}

export function usePreferences() {
  const [preferences, setPreferences] = useState(loadPreferences);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const compactWidth = useMediaQuery('(max-width: 1180px)');
  const moreContrast = useMediaQuery('(prefers-contrast: more)');
  const host = useHostTheme(preferences.theme === 'jira');
  const appearance = resolveAppearance(preferences.theme, { host, systemDark, moreContrast });
  const dark = appearance !== 'light';
  const collapsed = preferences.sidebar === 'collapsed' || (preferences.sidebar === 'auto' && compactWidth);

  // Before the first paint, so the page never flashes in another theme.
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.appearance = appearance;
    // Jira writes this attribute itself when the app follows its theme.
    if (!dataset.colorMode) dataset.theme = dark ? 'dark' : 'light';
    dataset.accent = preferences.accent;
    dataset.type = preferences.type;
    dataset.density = preferences.density;
    dataset.motion = preferences.motion;
    savePreferences(preferences);
  }, [preferences, appearance, dark]);

  const update = useCallback((change: Partial<Preferences>) => setPreferences((current) => ({ ...current, ...change })), []);
  const reset = useCallback(() => setPreferences(defaultPreferences), []);
  return { preferences, update, reset, appearance, host, dark, collapsed };
}

export type PreferencesController = ReturnType<typeof usePreferences>;
