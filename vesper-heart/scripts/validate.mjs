import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { startDistServer } from './static-server.mjs';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = 'shots';
fs.mkdirSync(OUT, { recursive: true });

// By default the validation runs against the production build in dist/.
// Set VESPER_URL to test a dev server instead.
let staticServer = null;
let BASE = process.env.VESPER_URL;
if (!BASE) {
  try {
    staticServer = await startDistServer('dist');
    BASE = `${staticServer.url}/`;
  } catch (err) {
    console.error(String(err.message || err));
    process.exit(2);
  }
}
console.log(`Validating ${BASE}`);

const report = { checks: [], errors: [] };
const check = (name, pass, detail) => {
  report.checks.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
  if (!pass) report.errors.push(name);
};

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});

async function openPage(options, url) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return { context, page, logs };
}

const getState = (page) => page.evaluate(() => window.__vesper?.getState?.() ?? null);
const getLayout = (page) =>
  page.evaluate(() => ({
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    bodyScrollW: document.body.scrollWidth,
    bodyScrollH: document.body.scrollHeight,
    canvasRect: (() => {
      const c = document.getElementById('canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })(),
    canvasBuffer: (() => {
      const c = document.getElementById('canvas');
      if (!c) return null;
      return { w: c.width, h: c.height };
    })(),
    touchAction: getComputedStyle(document.body).touchAction,
    visibleText: (document.body.innerText || '').trim(),
    uiNodes: document.querySelectorAll('button,a,nav,header,footer,h1,h2,p').length,
  }));

// ---------------------------------------------------------------------------
// 1. Desktop, default automatic quality
// ---------------------------------------------------------------------------
{
  const { context, page, logs } = await openPage(
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    BASE,
  );
  await page.waitForTimeout(4200);
  const s1 = await getState(page);
  check('desktop: canvas initialised, debug state available', !!s1, s1 && { quality: s1.quality, renderer: s1.renderer });
  check('desktop: auto quality tier chosen', s1 && ['high', 'ultra'].includes(s1.quality), s1 && s1.quality);
  check('desktop: heart assembled after 4s', s1 && s1.assemble === 1, s1 && s1.assemble);
  check('desktop: heartbeat is alive', s1 && s1.glow >= 0, undefined);
  check('desktop: WebGL renderer is hardware accelerated', s1 && !s1.software, s1 && s1.renderer);

  const layout = await getLayout(page);
  check('desktop: no scrollbars / overflow', layout.scrollW <= layout.innerW && layout.scrollH <= layout.innerH, layout);
  check('desktop: no visible text or UI nodes', layout.visibleText === '' && layout.uiNodes === 0, { text: layout.visibleText, uiNodes: layout.uiNodes });
  await page.screenshot({ path: `${OUT}/val-desktop-rest.png` });

  // Steady-state FPS
  await page.waitForTimeout(3000);
  const fpsState = await getState(page);
  check('desktop: steady-state FPS >= 55 (on this test GPU)', fpsState.fps >= 55, { fps: Number(fpsState.fps.toFixed(1)), dpr: fpsState.dpr });

  // Hover parallax + pointer dimple
  await page.mouse.move(1440 * 0.78, 900 * 0.33, { steps: 18 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/val-desktop-hover.png` });
  const hoverState = await getState(page);
  check('desktop: still healthy after pointer hover', !!hoverState && logs.length === 0, { logs });

  // Click unlocks audio silently
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.screenshot({ path: `${OUT}/val-desktop-touch.png` });
  await page.mouse.up();
  let rmsPeak = 0;
  let audioState = null;
  for (let i = 0; i < 62; i++) {
    await page.waitForTimeout(50);
    audioState = await getState(page);
    rmsPeak = Math.max(rmsPeak, audioState?.audio.rms || 0);
  }
  check('desktop: first gesture silently starts Web Audio', audioState && audioState.audio.active && audioState.audio.state === 'running', audioState && audioState.audio);
  check('desktop: heartbeat voices scheduled and synced to clock', audioState && audioState.audio.s1 >= 2 && audioState.audio.s2 >= 2, audioState && audioState.audio);
  check('desktop: audio graph produces a non-silent signal', rmsPeak > 0.004, { rmsPeak: Number(rmsPeak.toFixed(4)) });
  check('desktop: no console errors / warnings', logs.length === 0, logs);

  // Resize / responsive reflow
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.waitForTimeout(700);
  const resized = await getState(page);
  const resizedLayout = await getLayout(page);
  check('desktop: resize reflows canvas and camera', resized && Math.abs(resized.width - 1000) < 2 && resizedLayout.scrollW <= 1000, { width: resized?.width, baseDist: resized?.baseDist });
  await page.screenshot({ path: `${OUT}/val-desktop-narrow.png` });
  await context.close();
}

// ---------------------------------------------------------------------------
// 2. Mobile portrait (iPhone-like), default automatic quality, touch
// ---------------------------------------------------------------------------
{
  const { context, page, logs } = await openPage(
    {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    },
    BASE,
  );
  await page.waitForTimeout(4600);
  const s1 = await getState(page);
  check('mobile: detected as mobile tier', s1 && s1.isMobile && ['medium', 'low'].includes(s1.quality), s1 && { quality: s1.quality, dpr: s1.dpr });
  check('mobile: DPR is capped for GPU safety', s1 && s1.dpr <= 1.5, s1 && { dpr: s1.dpr, canvas: await page.evaluate(() => ({ w: document.getElementById('canvas').width, h: document.getElementById('canvas').height })) });
  const layout = await getLayout(page);
  const cw = layout.canvasRect?.w || 0;
  const ch = layout.canvasRect?.h || 0;
  check('mobile: canvas exactly fills the viewport', Math.abs(cw - 390) < 1.5 && Math.abs(ch - 844) < 1.5, layout.canvasRect);
  check('mobile: no scroll / overflow', layout.scrollW <= layout.innerW && layout.scrollH <= layout.innerH, layout);
  check('mobile: touch scrolling disabled', layout.touchAction === 'none', layout.touchAction);
  check('mobile: no visible text or UI', layout.visibleText === '' && layout.uiNodes === 0, { text: layout.visibleText, uiNodes: layout.uiNodes });
  await page.screenshot({ path: `${OUT}/val-mobile-rest.png` });

  // Tap = soft particle perturbation + silent audio unlock.
  await page.touchscreen.tap(280, 470);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT}/val-mobile-tap.png` });
  await page.waitForTimeout(2800);
  const s2 = await getState(page);
  check('mobile: touch gesture starts Web Audio', s2 && s2.audio.active && s2.audio.state === 'running', s2 && s2.audio);
  check('mobile: heartbeat voices scheduled after tap', s2 && s2.audio.s1 >= 1 && s2.audio.s2 >= 1, s2 && s2.audio);
  check('mobile: no console errors / warnings', logs.length === 0, logs);

  // Orientation change to landscape.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(700);
  const land = await getState(page);
  const landLayout = await getLayout(page);
  check('mobile: landscape reflow keeps canvas fitted', land && Math.abs(land.width - 844) < 2 && landLayout.scrollW <= 844 && landLayout.scrollH <= 390, { w: land?.width, h: land?.height });
  await page.screenshot({ path: `${OUT}/val-mobile-landscape.png` });
  await context.close();
}

// ---------------------------------------------------------------------------
// 3. Reduced motion
// ---------------------------------------------------------------------------
{
  const { context, page, logs } = await openPage(
    { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce' },
    BASE,
  );
  await page.waitForTimeout(1400);
  const s = await getState(page);
  check('reduced-motion: skips long assembly and starts formed', s && s.reducedMotion && s.assemble === 1, s && { reducedMotion: s.reducedMotion, assemble: s.assemble, quality: s.quality });
  check('reduced-motion: no console errors', logs.length === 0, logs);
  await page.screenshot({ path: `${OUT}/val-reduced.png` });
  await context.close();
}

// ---------------------------------------------------------------------------
// 4. Explicit quality presets (shader compile check at each tier)
// ---------------------------------------------------------------------------
for (const tier of ['ultra', 'high', 'medium', 'low']) {
  const { context, page, logs } = await openPage(
    {
      viewport: tier === 'medium' || tier === 'low' ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      deviceScaleFactor: tier === 'medium' || tier === 'low' ? 2 : 1,
      isMobile: tier === 'medium' || tier === 'low',
      hasTouch: tier === 'medium' || tier === 'low',
    },
    `${BASE}?quality=${tier}`,
  );
  await page.waitForTimeout(3600);
  const s = await getState(page);
  check(`quality=${tier}: renders without errors`, s && s.quality === tier && logs.length === 0, { heart: s?.particles.heartTotal, echo: s?.particles.echoTotal, nucleus: s?.particles.nucleusTotal, dpr: s?.dpr, logs });
  if (tier === 'low' || tier === 'ultra') await page.screenshot({ path: `${OUT}/val-${tier}.png` });
  await context.close();
}

await browser.close();
if (staticServer) await staticServer.close();
report.ok = report.errors.length === 0;
fs.writeFileSync(`${OUT}/validation-report.json`, JSON.stringify(report, null, 2));
console.log(`\n${report.ok ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${report.checks.filter((c) => c.pass).length}/${report.checks.length})`);
process.exit(report.ok ? 0 : 1);
