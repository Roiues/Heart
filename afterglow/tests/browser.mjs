import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const out = process.env.ART_RESULTS || 'test-results'
await mkdir(out, { recursive: true })
const file = process.env.ART_URL || pathToFileURL(resolve('dist/index.html')).href
const summary = []

async function test(phone) {
  const name = phone ? 'portrait' : 'desktop'
  const viewport = phone ? { width: 393, height: 852 } : { width: 1920, height: 1080 }
  const browser = await chromium.launch({
    channel: process.env.ART_BROWSER || 'chrome',
    args: [
      '--mute-audio',
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=' +
        (phone ? 'document-user-activation-required' : 'no-user-gesture-required'),
    ],
  })
  try {
    const page = await browser.newPage({
      viewport,
      deviceScaleFactor: phone ? 3 : 1,
      hasTouch: phone,
      isMobile: phone,
    })
    const errors = [],
      warnings = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
      if (m.type() === 'warning') warnings.push(m.text())
    })
    // Record actual browser calls without changing playback, display time or the shaders.
    await page.addInitScript(() => {
      const info = (window.info = {
        links: [],
        compiled: [],
        beats: [],
        frames: [],
        counts: [],
        hit: 0,
        gaze: 0,
      })
      const instrument = (proto, key, cb) => {
        const original = proto[key]
        proto[key] = function (...args) {
          const result = original.apply(this, args)
          cb(this, result, ...args)
          return result
        }
      }
      const gl = WebGL2RenderingContext.prototype
      const uniforms = new WeakMap()
      instrument(gl, 'compileShader', (g, _, s) =>
        info.compiled.push(g.getShaderParameter(s, g.COMPILE_STATUS)),
      )
      instrument(gl, 'linkProgram', (g, _, p) =>
        info.links.push(g.getProgramParameter(p, g.LINK_STATUS)),
      )
      instrument(gl, 'getUniformLocation', (_, loc, p, key) => {
        if (loc) uniforms.set(loc, key)
      })
      instrument(gl, 'drawArrays', (g, _, mode, first, count) => {
        if (mode === g.POINTS && count > 2000 && info.counts.at(-1) !== count)
          info.counts.push(count)
      })
      instrument(gl, 'uniform1f', (_, res, loc, value) => {
        if (uniforms.get(loc) === 'pulse')
          info.frames.push({ t: performance.now(), a: window.ctx?.currentTime, phase: value })
        if (uniforms.get(loc) === 'hit') info.hit = Math.max(info.hit, value)
      })
      instrument(gl, 'uniform2fv', (_, res, loc, v) => {
        if (uniforms.get(loc) === 'gaze') info.gaze = Math.max(info.gaze, Math.hypot(...v))
      })
      instrument(AudioContext.prototype, 'createBuffer', (ctx, buffer) => {
        window.ctx = ctx
        window.firstValve ??= buffer
      })
      instrument(AudioBufferSourceNode.prototype, 'start', (src, res, at) => {
        const samples = src.buffer.getChannelData(0)
        info.beats.push({
          at,
          second: src.buffer !== window.firstValve,
          peak: Math.max(...samples.map(Math.abs)),
        })
      })
    })
    // Test the same release HTML in a web origin where autoplay can be blocked.
    if (phone && file.startsWith('file:')) {
      await page.route('https://heart.test/', (route) =>
        route.fulfill({
          path: resolve('dist/index.html'),
          contentType: 'text/html; charset=utf-8',
        }),
      )
      await page.goto('https://heart.test/')
    } else await page.goto(file)
    await page.waitForTimeout(830)
    const initial = await page.evaluate(() => window.ctx?.state)
    if (phone) await page.touchscreen.tap(153, 395)
    else await page.mouse.move(1592, 855)
    await page.waitForTimeout(2100)
    await page.screenshot({ path: out + '/' + name + '.png', scale: 'css' })
    await page.evaluate(() => (window.info.begin = performance.now()))
    await page.waitForTimeout(5200)
    const report = await page.evaluate(() => {
      const c = document.querySelector('canvas'),
        gl = c.getContext('webgl2')
      const { frames, begin, beats, ...rest } = window.info
      const stable = frames.filter((f) => f.t > begin)
      const intervals = stable
        .slice(1)
        .map((f, i) => f.t - stable[i].t)
        .sort((a, b) => a - b)
      const missed = intervals.filter((i) => i > 25).length
      const fps = (1000 * (stable.length - 1)) / (stable.at(-1).t - stable[0].t)
      const pairs = beats.slice(-6)
      const audible = beats.filter((b) => b.at < ctx.currentTime - 0.25)
      const offsets = audible.map((b) => {
        const phase = b.second ? 0.266 : 0
        const frame = frames.find((f) => f.a >= b.at && Math.abs(f.phase - phase) < 0.15)
        return frame ? Math.round((frame.a - frame.phase + phase - b.at) * 10000) / 10 : null
      })
      return {
        ...rest,
        initialSize: [c.clientWidth, c.clientHeight],
        gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
        scroll: [document.body.scrollWidth - innerWidth, document.body.scrollHeight - innerHeight],
        buffer: [c.width, c.height],
        driverError: gl.getError(),
        fps: +fps.toFixed(2),
        missed,
        p95: +intervals[Math.floor(intervals.length * 0.95)].toFixed(2),
        audio: ctx.state,
        pairs,
        offsets,
        html: document.body.innerText,
      }
    })
    if (phone) {
      report.resizes = []
      for (const [width, height] of [
        [393, 726],
        [320, 568],
        [852, 393],
        [430, 932],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(220)
        const layout = await page.evaluate(() => {
          const c = document.querySelector('canvas')
          return [
            c.clientWidth,
            c.clientHeight,
            document.documentElement.scrollWidth,
            document.documentElement.scrollHeight,
            c.getContext('webgl2').getError(),
          ]
        })
        report.resizes.push(layout)
        assert.deepEqual(layout, [width, height, width, height, 0])
      }
    }
    Object.assign(report, { name, initial, errors, warnings })
    console.log(JSON.stringify(report))
    summary.push(report)
    await writeFile(out + '/report.json', JSON.stringify(summary, null, 2))
    assert.deepEqual(errors, [])
    assert.equal(report.driverError, 0)
    assert.deepEqual(report.compiled, [true, true, true, true])
    assert.deepEqual(report.links, [true, true])
    assert.deepEqual(report.scroll, [0, 0])
    assert.equal(report.html, '')
    if (phone) assert.ok(report.hit > 0)
    else assert.ok(report.gaze > 0)
    assert.equal(report.audio, 'running')
    assert.ok(report.pairs.length >= 4)
    assert.ok(report.pairs.every((b) => b.peak > 0 && b.peak < 1))
    const softestMain = Math.min(...report.pairs.filter((b) => !b.second).map((b) => b.peak))
    const loudestEcho = Math.max(...report.pairs.filter((b) => b.second).map((b) => b.peak))
    assert.ok(loudestEcho < 0.75 * softestMain)
    const gaps = report.pairs.slice(1).map((p, i) => p.at - report.pairs[i].at)
    assert.ok(gaps.filter((g) => Math.abs(g - 0.266) < 0.0001).length >= 2)
    assert.ok(
      report.offsets.length >= 2 && report.offsets.every((v) => v != null && Math.abs(v) < 15),
    )
  } finally {
    await browser.close()
  }
}
await test(false)
await test(true)
