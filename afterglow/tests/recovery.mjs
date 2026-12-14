import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

// Drive animation timestamps to exercise quality changes without slowing the GPU.
const browser = await chromium.launch({
  channel: process.env.ART_BROWSER || 'chrome',
  args: ['--enable-unsafe-swiftshader', '--mute-audio'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 960, height: 600 },
    deviceScaleFactor: 2,
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.AudioContext = window.webkitAudioContext = undefined
    let callback,
      clock = 0
    window.requestAnimationFrame = (f) => {
      callback = f
      return 1
    }
    window.steps = (count, ms) => {
      for (let i = 0; i < count; i++) callback((clock += ms))
    }
    const gl = WebGL2RenderingContext.prototype
    const draw = gl.drawArrays
    window.counts = []
    gl.drawArrays = function (mode, start, n) {
      if (mode === this.POINTS && n > 2000 && counts.at(-1) !== n) counts.push(n)
      return draw.apply(this, arguments)
    }
  })
  await page.goto(pathToFileURL(resolve('dist/index.html')).href)
  const stats = await page.evaluate(async () => {
    const gl = document.querySelector('canvas').getContext('webgl2')
    steps(2, 16)
    // Compare broad areas, allowing individual sparks to differ between sides.
    const asymmetry = []
    // Reset the FPS sampling window for the jump past the opening.
    window.dispatchEvent(new Event('resize'))
    for (const dt of [3520, 180, 230, 360]) {
      steps(1, dt)
      const w = gl.drawingBufferWidth,
        h = gl.drawingBufferHeight
      const pixels = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      // Sum the actual light in each block. Single bilinear samples alias
      // the particle field and measure spark noise instead of the silhouette.
      const half = Math.floor(w / 2)
      const size = Math.ceil(h / 25)
      let delta = 0,
        light = 0
      for (let y = 0; y < h; y += size) {
        for (let x = 0; x < half; x += size) {
          let left = 0,
            right = 0
          for (let j = y; j < Math.min(y + size, h); j++) {
            for (let i = x; i < Math.min(x + size, half); i++) {
              left += Math.max(0, pixels[(j * w + i) * 4] - 48)
              right += Math.max(0, pixels[(j * w + w - 1 - i) * 4] - 48)
            }
          }
          delta += Math.abs(left - right)
          light += left + right
        }
      }
      asymmetry.push(delta / light)
    }
    // Start the slow intervals with a fresh measurement window.
    window.dispatchEvent(new Event('resize'))
    steps(2, 16)
    const full = gl.drawingBufferWidth
    steps(16, 540)
    const low = gl.drawingBufferWidth
    // Allow the partial slow window to expire, then five full fast windows.
    steps(780, 16)
    const recovered = gl.drawingBufferWidth
    const ext = gl.getExtension('WEBGL_lose_context')
    let restored = false
    if (ext) {
      const ready = new Promise((resolve) =>
        gl.canvas.addEventListener('webglcontextrestored', resolve, { once: true }),
      )
      gl.canvas.addEventListener(
        'webglcontextlost',
        () => setTimeout(() => ext.restoreContext(), 100),
        { once: true },
      )
      ext.loseContext()
      await Promise.race([
        ready,
        new Promise((_, reject) => setTimeout(() => reject(Error('Context timeout')), 5000)),
      ])
      steps(3, 16)
      restored = !gl.isContextLost()
    }
    return { asymmetry, counts, full, low, recovered, restored, driverError: gl.getError() }
  })
  console.log('Synthetic frame intervals', stats, errors)
  assert.deepEqual(errors, [])
  assert.ok(stats.asymmetry.every((difference) => difference < 0.12))
  assert.ok(stats.full > stats.low && stats.recovered > stats.low)
  assert.equal(Math.min(...stats.counts), 12000)
  assert.equal(stats.driverError, 0)
  assert.equal(stats.restored, true)
} finally {
  await browser.close()
}
