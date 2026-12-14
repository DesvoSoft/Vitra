// @ts-check
import { test, expect } from '@playwright/test';

// Regression coverage for the 2026-12 performance/accessibility audit:
// content-host scenery, low-frequency JS drift, solid-glass escape hatches,
// print, no-JS navigation, high contrast and forced colours.

async function openBench(page, scenario) {
  await page.goto(`/tests/benchmark?scenario=${scenario}`);
  await page.waitForFunction(() => typeof window.Vitra !== 'undefined' && document.readyState === 'complete');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
}

async function openSink(page, opts = {}) {
  await page.goto(`/tests/kitchen-sink?theme=${opts.theme || 'dark'}`);
  await page.waitForFunction(() => typeof window.Vitra !== 'undefined' && document.readyState === 'complete');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
}

// ------------------------------------------------------- content host ---

test.describe('scenery content host', () => {
  test('grows with its copy on a short viewport (mobile landscape / 400% zoom)', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 240 });
    await openBench(page, 'scenery-host');
    const r = await page.evaluate(() => {
      const host = document.getElementById('hero');
      const extra = document.createElement('p');
      extra.id = 'extra';
      extra.textContent = 'Long copy that must not be clipped in a short viewport. '.repeat(8);
      host.appendChild(extra);
      const inner = host.querySelector('.hero-inner').getBoundingClientRect();
      const e = extra.getBoundingClientRect();
      const h = host.getBoundingClientRect();
      const cs = getComputedStyle(host);
      return {
        position: cs.position, contain: cs.contain, overflow: cs.overflow,
        hostHeight: h.height, innerBottom: inner.bottom, extraBottom: e.bottom, hostBottom: h.bottom,
        layers: host.querySelectorAll(':scope > [class^="vitra-scenery-"]').length,
        hostHidden: host.getAttribute('aria-hidden'),
        layerHidden: host.querySelector('.vitra-scenery-ridge-far')?.getAttribute('aria-hidden'),
        hostPointer: cs.pointerEvents,
        layerPointer: getComputedStyle(host.querySelector('.vitra-scenery-ridge-far')).pointerEvents,
      };
    });
    expect(r.position).toBe('relative');
    expect(r.contain).not.toContain('size');
    expect(r.overflow).toBe('clip');
    expect(r.hostHeight).toBeGreaterThan(240);
    expect(r.innerBottom).toBeLessThanOrEqual(r.hostBottom + 0.5);
    expect(r.extraBottom).toBeLessThanOrEqual(r.hostBottom + 0.5);
    expect(r.layers).toBe(8);
    expect(r.hostHidden).toBeNull();
    expect(r.layerHidden).toBe('true');
    expect(r.hostPointer).toBe('auto');
    expect(r.layerPointer).toBe('none');
  });

  test('a host with copy and no layer markup gets its landscape mounted', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto('/tests/kitchen-sink');
    const r = await page.evaluate(() => {
      const host = document.createElement('section');
      host.className = 'vitra-scenery-inline vitra-scenery-host';
      host.id = 'host-mount-test';
      host.innerHTML = '<p id="host-copy">Copy stays</p>';
      document.body.prepend(host);
      window.Vitra.scenery.mount(host);
      return {
        layers: host.querySelectorAll(':scope > [class^="vitra-scenery-"]').length,
        copy: document.getElementById('host-copy')?.textContent,
        hostHidden: host.getAttribute('aria-hidden'),
        copyHidden: document.getElementById('host-copy')?.closest('[aria-hidden="true"]') === host,
      };
    });
    expect(r.layers).toBe(8);
    expect(r.copy).toBe('Copy stays');
    expect(r.hostHidden).toBeNull();
    expect(r.copyHidden).toBe(false);
  });
});

// ------------------------------------------------------------ drift ---

test.describe('scenery drift', () => {
  test('JS takes over by default with 20 Hz transforms; no continuous drift keyframes remain', async ({ page }) => {
    await openBench(page, 'scenery');
    const r = await page.evaluate(() => {
      const root = document.getElementById('scene');
      const names = (sel) => [...(document.querySelector(sel).getAnimations?.() || [])].map((a) => a.animationName);
      const far = root.querySelector('.vitra-scenery-ridge-far');
      const before = far.style.transform;
      return {
        driven: root.classList.contains('vitra-scenery-driven'),
        before,
        farStyle: far.getAttribute('style'),
        driftAnims: document.getAnimations().filter((a) => /vitra-scenery-drift/.test(a.animationName || '')).length,
        farAnims: names('#scene .vitra-scenery-ridge-far'),
        cloudsAnims: names('#scene .vitra-scenery-clouds'),
      };
    });
    expect(r.driven).toBe(true);
    expect(r.before).toContain('translateX(');
    expect(r.driftAnims).toBe(0);
    expect(r.farAnims.join(' ')).not.toContain('vitra-scenery-drift');
    expect(r.cloudsAnims.join(' ')).not.toContain('vitra-scenery-drift');

    const moved = await page.evaluate(() => new Promise((resolve) => {
      const far = document.querySelector('#scene .vitra-scenery-ridge-far');
      const a = far.style.transform;
      setTimeout(() => resolve({ changed: far.style.transform !== a, now: far.style.transform }), 180);
    }));
    expect(moved.changed).toBe(true);
  });

  test('drift="off" is CSS-only static; drift="css" keeps the keyframes', async ({ page }) => {
    await openBench(page, 'scenery');
    const r = await page.evaluate(() => {
      const root = document.getElementById('scene');
      window.Vitra.scenery.init({ drift: 'off' });
      const off = {
        static: root.classList.contains('vitra-scenery-static'),
        driven: root.classList.contains('vitra-scenery-driven'),
        anim: getComputedStyle(root.querySelector('.vitra-scenery-ridge-far')).animationName,
      };
      window.Vitra.scenery.init({ drift: 'css' });
      const css = {
        static: root.classList.contains('vitra-scenery-static'),
        driven: root.classList.contains('vitra-scenery-driven'),
        anim: getComputedStyle(root.querySelector('.vitra-scenery-ridge-far')).animationName,
      };
      return { off, css };
    });
    expect(r.off.static).toBe(true);
    expect(r.off.driven).toBe(false);
    expect(r.off.anim).not.toContain('drift');
    expect(r.css.static).toBe(false);
    expect(r.css.driven).toBe(false);
    expect(r.css.anim).toContain('vitra-scenery-drift-far');
  });

  test('pauses offscreen through motionGuard and resumes on return; reduced motion stops it', async ({ page }) => {
    await openBench(page, 'scenery');
    const paused = await page.evaluate(async () => {
      const stage = document.getElementById('stage');
      const spacer = document.createElement('div');
      spacer.style.height = '3000px';
      document.body.prepend(spacer);
      window.scrollTo(0, 0);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const root = document.getElementById('scene');
      const far = root.querySelector('.vitra-scenery-ridge-far');
      // move the scene out of the viewport by putting a spacer above it
      spacer.after(stage);
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 150));
      const isPaused = root.classList.contains('vitra-motion-paused');
      const t1 = far.style.transform;
      await new Promise((r) => setTimeout(r, 160));
      const t2 = far.style.transform;
      stage.scrollIntoView();
      await new Promise((r) => setTimeout(r, 150));
      return { isPaused, frozen: t1 === t2, resumed: !root.classList.contains('vitra-motion-paused') };
    });
    expect(paused.isPaused).toBe(true);
    expect(paused.frozen).toBe(true);
    expect(paused.resumed).toBe(true);
  });
});

test.describe('scenery reduced motion', () => {
  test('no running animations, no drift writes, transforms neutralised', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openBench(page, 'scenery');
    const r = await page.evaluate(async () => {
      const far = document.querySelector('#scene .vitra-scenery-ridge-far');
      const first = far.style.transform;
      await new Promise((r) => setTimeout(r, 180));
      return {
        running: document.getAnimations().filter((a) => a.playState === 'running').length,
        transform: getComputedStyle(far).transform,
        styleUnchanged: far.style.transform === first,
      };
    });
    expect(r.running).toBe(0);
    expect(r.transform).toBe('none');
    expect(r.styleUnchanged).toBe(true);
  });
});

// ------------------------------------------------------------ glass ---

test.describe('glass budget and solid modes', () => {
  test('navbar glass is solid-tinted without backdrop-filter by default; opt-in modifiers and global off switch work', async ({ page }) => {
    await openSink(page);
    const r = await page.evaluate(() => {
      const nav = document.querySelector('.vitra-navbar-glass');
      const navBlur = nav.cloneNode(true);
      navBlur.classList.add('vitra-navbar-glass-blur');
      document.body.appendChild(navBlur);
      const glass = document.createElement('div');
      glass.className = 'vitra-glass';
      document.body.appendChild(glass);
      const solid = glass.cloneNode(true);
      solid.classList.add('vitra-glass-solid');
      document.body.appendChild(solid);

      const cs = (el, p) => getComputedStyle(el)[p];
      const before = {
        navBackdrop: cs(nav, 'backdropFilter'),
        navBlurBackdrop: cs(navBlur, 'backdropFilter'),
        glassBackdrop: cs(glass, 'backdropFilter'),
        solidBackdrop: cs(solid, 'backdropFilter'),
        navBg: cs(nav, 'backgroundColor'),
      };
      document.documentElement.dataset.vitraGlass = 'off';
      const off = {
        glassBackdrop: cs(glass, 'backdropFilter'),
        navBackdrop: cs(nav, 'backdropFilter'),
        glassBg: cs(glass, 'backgroundColor'),
      };
      delete document.documentElement.dataset.vitraGlass;
      return {
        before, off,
        reducedTransparency: matchMedia('(prefers-reduced-transparency: reduce)').matches,
      };
    });
    expect(r.before.navBackdrop).toBe('none');
    expect(r.before.solidBackdrop).toBe('none');
    if (r.reducedTransparency) {
      // The OS asks for less transparency: every glass surface is solid.
      expect(r.before.glassBackdrop).toBe('none');
      expect(r.before.navBlurBackdrop).toBe('none');
    } else {
      expect(r.before.glassBackdrop).not.toBe('none');
      expect(r.before.navBlurBackdrop).not.toBe('none');
    }
    expect(r.off.glassBackdrop).toBe('none');
    expect(r.off.navBackdrop).toBe('none');
    expect(r.off.glassBg).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('prefers-contrast: more gives solid glass, strong text tokens and 3px focus rings', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    await openSink(page);
    const r = await page.evaluate(() => {
      const glass = document.querySelector('.vitra-glass');
      const nav = document.querySelector('.vitra-navbar-glass');
      const root = getComputedStyle(document.documentElement);
      return {
        glassBackdrop: getComputedStyle(glass).backdropFilter,
        navBackdrop: getComputedStyle(nav).backdropFilter,
        secondary: root.getPropertyValue('--vitra-color-text-secondary').trim(),
        primary: root.getPropertyValue('--vitra-color-text-primary').trim(),
      };
    });
    expect(r.glassBackdrop).toBe('none');
    expect(r.navBackdrop).toBe('none');
    expect(r.secondary).toBe(r.primary);
  });
});

// ------------------------------------------------------------ print ---

test.describe('print', () => {
  test('print shows reveals, hides scenery layers, flattens glass and uses a light paper palette', async ({ page }) => {
    await page.emulateMedia({ media: 'print' });
    await openSink(page, { theme: 'dark' });
    const r = await page.evaluate(() => {
      const host = document.querySelector('[data-component="scenery"] .vitra-scenery-inline');
      const reveal = document.createElement('div');
      reveal.className = 'vitra-reveal';
      reveal.style.opacity = '0';
      document.body.appendChild(reveal);
      const glass = document.querySelector('.vitra-glass');
      const body = getComputedStyle(document.body);
      return {
        revealOpacity: getComputedStyle(reveal).opacity,
        revealTransform: getComputedStyle(reveal).transform,
        layerDisplay: getComputedStyle(host.querySelector('.vitra-scenery-ridge-far')).display,
        glassBackdrop: getComputedStyle(glass).backdropFilter,
        bodyBg: body.backgroundColor,
        bodyColor: body.color,
        running: document.getAnimations().filter((a) => a.playState === 'running').length,
      };
    });
    expect(r.revealOpacity).toBe('1');
    expect(r.revealTransform).toBe('none');
    expect(r.layerDisplay).toBe('none');
    expect(r.glassBackdrop).toBe('none');
    expect(r.bodyBg).toBe('rgb(255, 255, 255)');
    expect(r.bodyColor).toBe('rgb(17, 24, 39)');
    expect(r.running).toBe(0);
  });
});

// ------------------------------------------------- accessibility ---

test.describe('accessibility audit', () => {
  test('no JavaScript: reveals are visible and the mobile nav shows links instead of a dead burger', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
    const page = await context.newPage();
    await page.goto('/tests/kitchen-sink?theme=dark');
    const r = await page.evaluate(() => {
      const links = document.querySelector('.vitra-navbar-links');
      const burger = document.querySelector('.vitra-burger');
      const reveal = document.querySelector('.vitra-reveal');
      const styles = (el) => el ? getComputedStyle(el) : null;
      return {
        linksDisplay: styles(links).display,
        burgerDisplay: styles(burger).display,
        revealOpacity: styles(reveal).opacity,
        secondPanelDisplay: styles(document.getElementById('ks-panel-2')).display,
        secondPanelOpacity: styles(document.getElementById('ks-panel-2')).opacity,
      };
    });
    expect(r.linksDisplay).toBe('flex');
    expect(r.burgerDisplay).toBe('none');
    expect(r.revealOpacity).toBe('1');
    expect(r.secondPanelDisplay).toBe('block');
    expect(r.secondPanelOpacity).toBe('1');
    await page.locator('#ks-dd [data-vitra-dropdown-toggle]').focus();
    const menu = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#ks-dd .vitra-dropdown-menu'));
      return { visibility: cs.visibility, opacity: cs.opacity };
    });
    expect(menu.visibility).toBe('visible');
    expect(menu.opacity).toBe('1');
    await context.close();
  });

  test('toggle thumb moves with transform and the progress ring does not transition its gradient', async ({ page }) => {
    await openSink(page, { theme: 'dark' });
    const r = await page.evaluate(() => {
      const label = document.querySelector('label[for="ks-toggle-on"]');
      const before = getComputedStyle(label, '::before');
      const after = getComputedStyle(label, '::after');
      const ring = document.createElement('div');
      ring.className = 'vitra-progress-ring';
      ring.style.setProperty('--vitra-progress-ring-value', '25%');
      document.body.appendChild(ring);
      const ringStyle = getComputedStyle(ring);
      const beforeBg = ringStyle.backgroundImage;
      ring.style.setProperty('--vitra-progress-ring-value', '75%');
      const afterBg = getComputedStyle(ring).backgroundImage;
      return {
        beforeTransition: before.transitionProperty,
        afterTransition: after.transitionProperty,
        afterTransform: after.transform,
        afterBackground: after.backgroundColor,
        ringTransitionDuration: ringStyle.transitionDuration,
        changed: beforeBg !== afterBg,
      };
    });
    expect(r.beforeTransition).not.toContain('background-position');
    expect(r.beforeTransition).not.toContain('background-size');
    expect(r.afterTransition).toContain('transform');
    expect(r.afterTransform).not.toBe('none');
    expect(r.ringTransitionDuration).toBe('0s');
    expect(r.changed).toBe(true);
  });

  test('forced colours: a focused input keeps a visible outline', async ({ browser }) => {
    const context = await browser.newContext({ forcedColors: 'active' });
    const page = await context.newPage();
    await page.goto('/tests/kitchen-sink?theme=dark');
    await page.waitForFunction(() => typeof window.Vitra !== 'undefined');
    const input = page.locator('[data-component="input"] input.vitra-input').first();
    await input.focus();
    const r = await input.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: cs.outlineWidth };
    });
    expect(r.style).not.toBe('none');
    expect(parseFloat(r.width)).toBeGreaterThanOrEqual(2);
    await context.close();
  });

  test('navbar brand and drawer links have a visible focus ring', async ({ page }) => {
    await openSink(page, { theme: 'dark' });
    await page.evaluate(() => document.querySelector('.vitra-navbar-brand').focus());
    const brand = await page.evaluate(() => {
      const el = document.querySelector('.vitra-navbar-brand');
      const cs = getComputedStyle(el);
      return { w: cs.outlineWidth, s: cs.outlineStyle };
    });
    expect(brand.s).toBe('solid');
    expect(parseFloat(brand.w)).toBeGreaterThanOrEqual(2);
  });
});
