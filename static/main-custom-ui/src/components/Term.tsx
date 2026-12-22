import { useId, useRef, type ReactNode } from 'react';

/**
 * A word with a short definition. The browser's own popover does the hard parts:
 * Escape and a click outside close it, and no panel can cut it off.
 */
export function Term({ children, name, definition }: { children: ReactNode; /** Read by screen readers instead of the visible word. */ name: string; definition: string }) {
  const id = useId(); const button = useRef<HTMLButtonElement>(null);
  const place = (node: HTMLSpanElement | null) => {
    node?.addEventListener('beforetoggle', () => {
      const box = button.current!.getBoundingClientRect();
      node.style.left = `${Math.max(8, Math.min(box.left, innerWidth - 288))}px`;
      const below = box.bottom + 6; const roomBelow = innerHeight - below > 130;
      node.style.top = roomBelow ? `${below}px` : 'auto'; node.style.bottom = roomBelow ? 'auto' : `${innerHeight - box.top + 6}px`;
    });
  };
  const ref = useRef(place);
  // React 18 does not know these attributes yet, so they are passed through as they are.
  return <><button ref={button} type="button" className="term" aria-label={`What is ${name}?`} {...{ popovertarget: id }}>{children}</button>
    <span id={id} ref={ref.current} className="term-note" role="note" {...{ popover: 'auto' }}><strong>{name}</strong> {definition}</span></>;
}
