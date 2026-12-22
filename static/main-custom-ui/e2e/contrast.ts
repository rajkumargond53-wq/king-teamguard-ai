import type { Page } from '@playwright/test';

export type Finding = { text: string; ratio: number; need: number; where: string };

/**
 * Measure the contrast of every visible text on the page (WCAG 1.4.3). Colours are
 * read back through a canvas, so color-mix() and transparency count as painted.
 * Disabled controls are exempt in WCAG, and text inside a hidden preview is skipped.
 * So is the policy editor's field: it is transparent, and the text painted under it is measured.
 */
export function measureContrast(page: Page): Promise<{ checked: number; lowest: number; findings: Finding[] }> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const brush = canvas.getContext('2d', { willReadFrequently: true })!;
    const paint = (layers: string[]) => { brush.globalCompositeOperation = 'source-over'; brush.clearRect(0, 0, 1, 1); for (const layer of layers) { brush.fillStyle = layer; brush.fillRect(0, 0, 1, 1); } return [...brush.getImageData(0, 0, 1, 1).data]; };
    const light = (rgb: number[]) => { const [r, g, b] = rgb.map((value) => { const share = value / 255; return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const seen = new Set<Element>(); const findings: Finding[] = []; let checked = 0; let lowest = 21;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode; const element = node.parentElement!;
      if (!node.textContent!.trim() || seen.has(element)) continue; seen.add(element);
      if (element.closest(':disabled, script, style, [aria-hidden="true"] .swatch, .kdpl-text textarea, option, svg title, .visually-hidden') || element.closest('label')?.querySelector(':disabled')) continue;
      const style = getComputedStyle(element); const box = element.getBoundingClientRect();
      if (!box.width || !box.height || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const backs: string[] = []; for (let at: Element | null = element; at; at = at.parentElement) { const back = getComputedStyle(at).backgroundColor; backs.unshift(back); if (paint([back])[3] === 255) break; }
      const svg = element instanceof SVGElement; const front = svg ? style.fill : style.color;
      const back = light(paint(['#fff', ...backs]).slice(0, 3)); const ink = light(paint(['#fff', ...backs, front]).slice(0, 3));
      const ratio = (Math.max(back, ink) + 0.05) / (Math.min(back, ink) + 0.05);
      const size = parseFloat(style.fontSize); const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      checked += 1; lowest = Math.min(lowest, ratio);
      if (ratio < need) findings.push({ text: node.textContent!.trim().slice(0, 40), ratio: Number(ratio.toFixed(2)), need, where: `${element.tagName}.${element.getAttribute('class') ?? ''}` });
    }
    return { checked, lowest: Number(lowest.toFixed(2)), findings };
  });
}
