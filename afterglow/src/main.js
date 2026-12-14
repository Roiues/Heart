import { Pulse } from './sound.js'
import { renderer, quality } from './renderer.js'

const canvas = document.querySelector('canvas')
const gl = canvas.getContext('webgl2', {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  powerPreference: 'high-performance',
})
if (!gl) throw Error('WebGL 2 unavailable')
let art = renderer(canvas, gl)
const pulse = new Pulse()
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const mobile = matchMedia('(pointer: coarse)').matches
let level = mobile ? 2 : 0,
  dirty = true,
  lost = false
let w,
  h,
  unit,
  frame,
  prev,
  windowStart = 0,
  frames = 0,
  fast = 0
const aim = [0, 0],
  gaze = [0, 0],
  touch = [0, 0]
let strength = 0

function point(event) {
  if (!unit) return
  aim[0] = (event.clientX / w) * 2 - 1
  aim[1] = 1 - (event.clientY / h) * 2
  touch[0] = (aim[0] * w) / (2 * unit)
  touch[1] = (aim[1] * h) / (2 * unit)
}
canvas.addEventListener('pointermove', (e) => {
  point(e)
  if (e.buttons) strength = Math.max(strength, 0.66)
})
canvas.addEventListener('pointerdown', (e) => {
  pulse.enable()
  point(e)
  strength = 1
})
canvas.addEventListener('pointerup', () => pulse.enable())
canvas.addEventListener('click', () => pulse.enable())
canvas.addEventListener('pointerleave', () => aim.fill(0))
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
window.addEventListener('keydown', () => pulse.enable())
new ResizeObserver(() => {
  dirty = true
}).observe(canvas)
window.addEventListener('resize', () => {
  dirty = true
})

function adapt(now) {
  if (!windowStart) {
    windowStart = now
    return
  }
  frames++
  const elapsed = now - windowStart
  if (elapsed < 1800) return
  const fps = (1000 * frames) / elapsed
  fast = fps > 57 ? fast + 1 : 0
  if (fps < 47 && level < quality.length - 1) {
    level = Math.min(quality.length - 1, level + (fps < 27 ? 2 : 1))
    dirty = true
  } else if (fast >= 5 && level > (mobile ? 1 : 0)) {
    level--
    dirty = true
  }
  frames = windowStart = 0
}

function render(now) {
  const dt = prev == null ? 0 : Math.max(0, (now - prev) / 1000)
  prev = now
  if (dirty) {
    w = canvas.clientWidth || innerWidth
    h = canvas.clientHeight || innerHeight
    unit = art.resize(w, h, level)
    dirty = false
    frames = windowStart = fast = 0
  }
  pulse.advance(dt)
  const motion = reduced.matches ? 0.14 : 1
  for (let i = 0; i < 2; i++) gaze[i] += (motion * aim[i] - gaze[i]) * (1 - Math.exp(-dt * 3.6))
  strength *= Math.exp(-dt * 2.8)
  art.draw(pulse, gaze, touch, strength, motion)
  adapt(now)
  frame = requestAnimationFrame(render)
}
function resume() {
  cancelAnimationFrame(frame)
  if (document.hidden || lost) {
    pulse.pause()
    return
  }
  prev = null
  frames = windowStart = 0
  pulse.enable()
  frame = requestAnimationFrame(render)
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  lost = true
  resume()
})
canvas.addEventListener('webglcontextrestored', () => {
  art = renderer(canvas, gl)
  dirty = true
  lost = false
  resume()
})
document.addEventListener('visibilitychange', resume)
resume()
