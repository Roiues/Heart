import { chromium } from 'playwright-core';
import fs from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173/?quality=high';
const prefix = process.argv[3] || 'shots/fz';
const width = parseInt(process.argv[4] || '1440', 10);
const height = parseInt(process.argv[5] || '900', 10);
const mobile = process.argv[6] === 'mobile';
const times = (process.argv[7] || '0.35,0.75,0.92,1.02,1.2,1.45,1.75,2.04').split(',').map(Number);
const readyMs = parseInt(process.argv[8] || '1300', 10);

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'],
});
fs.mkdirSync('shots', { recursive: true });
const logs = [];

for (let i = 0; i < times.length; i++) {
  const t = times[i];
  const sep = base.includes('?') ? '&' : '?';
  const url = `${base}${sep}freeze=${t}`;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 3 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    userAgent: mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(readyMs);
  const state = await page.evaluate(() => window.__vesper?.getState?.() ?? null);
  const suffix = mobile ? 'm' : 'd';
  const file = `${prefix}-${suffix}-${String(i).padStart(2, '0')}-${t.toFixed(2)}.png`;
  await page.screenshot({ path: file });
  console.log(file, 't=', state?.time?.toFixed(2), 'beat=', state?.beat?.toFixed(2), 'glow=', state?.glow?.toFixed(2), 'assemble=', state?.assemble?.toFixed(2), 'core=', state?.core?.toFixed(2));
  await context.close();
}
console.log('logs:', JSON.stringify(logs));
await browser.close();
