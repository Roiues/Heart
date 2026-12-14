import { chromium } from 'playwright-core';
import { startDistServer } from './static-server.mjs';

let staticServer = null;
let BASE = process.env.VESPER_URL;
if (!BASE) {
  staticServer = await startDistServer('dist');
  BASE = `${staticServer.url}/`;
}
console.log(`Measuring ${BASE}`);
const cases = [
  { name: 'desktop-1440x900@2x default', width: 1440, height: 900, dsf: 2, mobile: false, url: BASE },
  { name: 'desktop-1920x1080@2x default', width: 1920, height: 1080, dsf: 2, mobile: false, url: BASE },
  { name: 'mobile-390x844@3x default', width: 390, height: 844, dsf: 3, mobile: true, url: BASE },
  { name: 'mobile-390x844@3x medium', width: 390, height: 844, dsf: 3, mobile: true, url: `${BASE}?quality=medium` },
  { name: 'desktop-1440x900@1x ultra', width: 1440, height: 900, dsf: 1, mobile: false, url: `${BASE}?quality=ultra` },
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});

for (const c of cases) {
  const context = await browser.newContext({
    viewport: { width: c.width, height: c.height },
    deviceScaleFactor: c.dsf,
    isMobile: c.mobile,
    hasTouch: c.mobile,
    userAgent: c.mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(c.url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8500);
  const state = await page.evaluate(() => window.__vesper?.getState?.() ?? null);
  console.log(
    JSON.stringify({
      case: c.name,
      quality: state?.quality,
      fps: state ? +state.fps.toFixed(1) : null,
      dpr: state?.dpr,
      buffer: `${Math.round((state?.width || 0) * (state?.dpr || 0))}x${Math.round((state?.height || 0) * (state?.dpr || 0))}`,
      degradeStep: state?.degradeStep,
      heart: state?.particles.heart,
      errors,
    }),
  );
  await context.close();
}
await browser.close();
if (staticServer) await staticServer.close();
