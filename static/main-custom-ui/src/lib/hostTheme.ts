import { useEffect, useState } from 'react';

export type HostMode = 'light' | 'dark' | null;

/**
 * Read the theme that Jira applied to this frame.
 *
 * `view.theme.enable()` is the supported way to ask. Jira then writes the attribute
 * `data-color-mode` on <html> and updates it when the user changes the theme. The
 * value "auto" means that Jira itself follows the device.
 */
function readMode(): HostMode {
  const mode = document.documentElement.getAttribute('data-color-mode');
  if (mode === 'auto') return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return mode === 'dark' || mode === 'light' ? mode : null;
}

let request: Promise<void> | null = null;
/** Ask once. The import is dynamic because the bridge throws outside Jira. */
const enable = () => request ??= import('@forge/bridge').then(({ view }) => view.theme.enable()).then(() => undefined, () => undefined);

/** Null until Jira reports a theme. The caller then uses Professional Light. */
export function useHostTheme(active: boolean): HostMode {
  const [mode, setMode] = useState<HostMode>(readMode);
  useEffect(() => {
    if (!active) return;
    const update = () => setMode(readMode());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    const list = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    list?.addEventListener('change', update);
    update(); void enable().then(update);
    return () => { observer.disconnect(); list?.removeEventListener('change', update); };
  }, [active]);
  return mode;
}
