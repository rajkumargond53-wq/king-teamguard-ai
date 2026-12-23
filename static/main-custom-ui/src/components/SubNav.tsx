import { useLayoutEffect, useRef, type ReactNode } from 'react';

export type SubView = { id: string; label: string };

/** Views inside one workspace. Arrow keys move between tabs, as in the ARIA tab pattern. */
export function SubNav({ label, views, active, onChange, children }: { label: string; views: SubView[]; active: string; onChange: (id: string) => void; children: ReactNode }) {
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const strip = useRef<HTMLDivElement>(null);
  // A narrow window scrolls the strip sideways. Bring the active tab into view when
  // it changes, and when the window or the text size does. Only the strip moves:
  // scrollIntoView could also move the Jira page around the app.
  useLayoutEffect(() => {
    const reveal = () => {
      const tab = tabs.current[active]; const box = strip.current; if (!tab || !box) return;
      const outer = box.getBoundingClientRect(); const inner = tab.getBoundingClientRect();
      if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left;
      else if (inner.right > outer.right) box.scrollLeft += inner.right - outer.right;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(strip.current!); if (tabs.current[active]) observer.observe(tabs.current[active]!);
    return () => observer.disconnect();
  }, [active]);
  const move = (offset: number) => {
    const next = views[(views.findIndex(({ id }) => id === active) + offset + views.length) % views.length];
    onChange(next.id);
    tabs.current[next.id]?.focus({ preventScroll: true });
  };
  return <>
    <div ref={strip} className="sub-nav" role="tablist" aria-label={label} onKeyDown={(event) => {
      const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (offset) { event.preventDefault(); move(offset); }
    }}>{views.map((view) => <button key={view.id} ref={(node) => { tabs.current[view.id] = node; }} type="button" role="tab" id={`tab-${view.id}`} aria-controls={`view-${view.id}`} aria-selected={view.id === active} tabIndex={view.id === active ? 0 : -1} onClick={() => onChange(view.id)}>{view.label}</button>)}</div>
    <div role="tabpanel" id={`view-${active}`} aria-labelledby={`tab-${active}`}>{children}</div>
  </>;
}

/** Short explanation placed next to the control or figure it describes. */
export function Help({ label, children }: { label: string; children: ReactNode }) {
  return <details className="help"><summary>{label}</summary><div>{children}</div></details>;
}
