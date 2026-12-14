// @ts-check
import { test, expect } from '@playwright/test';
import { THEMES, openSink } from './helpers.js';

// The small things: no text cut off by its own component, labels in the middle
// of their box, icons and close buttons on the line they belong to. Run on the
// whole kitchen sink (long-text fixtures included) at a desktop and a phone width.

/** Text rectangles that a clipping ancestor (overflow hidden/clip) cuts off. */
const clippedText = (page) => page.evaluate(() => {
  const name = (el) => {
    const sec = el.closest('[data-component]');
    const st = el.closest('[data-state]');
    return (sec ? sec.dataset.component + ':' : '') + el.tagName.toLowerCase() + '.' +
      [...el.classList].filter((c) => c.startsWith('vitra-')).join('.') + (st ? '[' + st.dataset.state + ']' : '');
  };
  const shown = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0 && r.width > 0 && r.height > 0;
  };
  const found = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue;
    const host = n.parentElement;
    if (!host || !host.closest('[data-component]') || !shown(host)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 1) continue;
      for (let a = host; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const b = a.getBoundingClientRect();
        // A 1px box is the visually-hidden pattern (the stacked table's header row), not a cut-off label.
        if (b.width <= 1 || b.height <= 1) break;
        const x = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
        const y = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
        const over = Math.max(x ? b.left - r.left : 0, x ? r.right - b.right : 0, y ? b.top - r.top : 0, y ? r.bottom - b.bottom : 0);
        if (over > 1) found.add(`${name(a)} cuts "${n.nodeValue.trim().slice(0, 16)}" by ${Math.round(over)}px`);
      }
    }
  }
  return [...found];
});

for (const width of [1280, 360]) {
  for (const theme of THEMES) {
    test(`[details] no component cuts its own text off: ${theme} at ${width}px`, async ({ page }) => {
      await openSink(page, { theme, viewport: { width, height: 900 } });
      expect(await clippedText(page)).toEqual([]);
    });
  }

  test(`[details] the page never scrolls sideways at ${width}px, long words included`, async ({ page }) => {
    await openSink(page, { theme: 'dark', viewport: { width, height: 900 } });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
  });
}

test('[details] labels sit in the middle of buttons, badges and avatars (within 1px)', async ({ page }) => {
  await openSink(page, { theme: 'dark' });
  const off = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.vitra-btn, .vitra-badge, .vitra-avatar')) {
      if (!el.textContent.trim() || el.closest('[data-state="long-text"]')) continue;
      const b = el.getBoundingClientRect();
      if (!b.width) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const t = range.getBoundingClientRect();
      const dx = (t.left + t.right) / 2 - (b.left + b.right) / 2;
      const dy = (t.top + t.bottom) / 2 - (b.top + b.bottom) / 2;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) out.push(`${el.className} dx ${dx.toFixed(1)} dy ${dy.toFixed(1)}`);
    }
    return out;
  });
  expect(off).toEqual([]);
});

test('[details] a badge that is only a dot keeps the dot in its centre', async ({ page }) => {
  await openSink(page, { theme: 'dark' });
  const d = await page.evaluate(() => {
    const el = document.querySelector('[data-component="badge"] [data-state="dot"]');
    const cs = getComputedStyle(el, '::before');
    const b = el.getBoundingClientRect();
    const inner = b.width - parseFloat(getComputedStyle(el).paddingLeft) - parseFloat(getComputedStyle(el).paddingRight);
    return { inner, dot: parseFloat(cs.width), margin: parseFloat(cs.marginInlineEnd) || 0 };
  });
  expect(d.margin).toBe(0);
  expect(Math.abs(d.inner - d.dot)).toBeLessThanOrEqual(1);
});

test.describe('alerts', () => {
  for (const theme of THEMES) {
    test(`[details] every variant starts its text at the same x, with a drawn icon: ${theme}`, async ({ page }) => {
      await openSink(page, { theme });
      const rows = await page.evaluate(() => ['info', 'success', 'warning', 'error'].map((v) => {
        const el = document.querySelector(`[data-component="alert"] [data-state="${v}"]`);
        const range = document.createRange();
        range.selectNodeContents(el);
        const icon = getComputedStyle(el, '::before');
        return { v, x: Math.round(range.getBoundingClientRect().left - el.getBoundingClientRect().left), glyph: icon.content, mask: icon.maskImage || icon.webkitMaskImage };
      }));
      expect(new Set(rows.map((r) => r.x)).size, JSON.stringify(rows.map((r) => [r.v, r.x]))).toBe(1);
      for (const r of rows) {
        expect(r.glyph, r.v + ' icon is not a font glyph').toBe('""');
        expect(r.mask, r.v + ' icon is drawn').toContain('svg');
      }
    });
  }

  test('[details] the dismiss button is centred on the first line and adds no height', async ({ page }) => {
    await openSink(page, { theme: 'dark' });
    const r = await page.evaluate(() => {
      const plain = document.querySelector('[data-component="alert"] [data-state="info"]');
      const el = document.querySelector('[data-component="alert"] [data-state="dismissible"]');
      const btn = el.querySelector('.vitra-alert-dismiss');
      const text = [...el.childNodes].find((n) => n.nodeType === 3 && n.nodeValue.trim()) || el.querySelector(':scope > :not(.vitra-alert-dismiss)');
      const range = document.createRange();
      range.selectNodeContents(text);
      const line = range.getClientRects()[0];
      const b = btn.getBoundingClientRect();
      return { dy: (b.top + b.bottom) / 2 - (line.top + line.bottom) / 2, extra: el.getBoundingClientRect().height - plain.getBoundingClientRect().height };
    });
    expect(Math.abs(r.dy)).toBeLessThanOrEqual(2);
    expect(Math.abs(r.extra)).toBeLessThanOrEqual(1);
  });
});

test('[details] disabled controls look disabled: button, input, toggle, checkbox, radio', async ({ page }) => {
  await openSink(page, { theme: 'dark' });
  const dim = await page.evaluate(() => {
    const op = (el) => { let o = 1; for (let a = el; a; a = a.parentElement) o *= parseFloat(getComputedStyle(a).opacity); return o; };
    const q = (s) => document.querySelector(s);
    return {
      button: op(q('[data-component="button"] .vitra-btn:disabled')),
      input: op(q('[data-component="input"] .vitra-input:disabled')),
      toggle: op(q('[data-component="toggle"] .vitra-toggle:disabled + .vitra-toggle-label')),
      checkbox: op(q('[data-component="checkbox"] input:disabled')),
      radio: op(q('[data-component="radio"] input:disabled')),
    };
  });
  for (const [k, v] of Object.entries(dim)) expect(v, k).toBeLessThanOrEqual(0.6);
});
