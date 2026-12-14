// Mechanical impact, two damped resonances and a filtered rush of air.
// Make both sounds once, then schedule them against the audio hardware clock.
function valve(ctx, second) {
  const rate = ctx.sampleRate
  const out = ctx.createBuffer(1, Math.ceil(rate * 0.32), rate)
  const samples = out.getChannelData(0)
  let low = 0,
    mid = 0,
    seed = second ? 144 : 71
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate,
      x = t * (second ? 1.29 : 1)
    seed = (seed * 16807) % 2147483647
    mid += (seed / 1073741824 - 1 - mid) * (1 - Math.exp(-1100 / rate))
    low += (mid - low) * (1 - Math.exp(-380 / rate))
    const mode = (hz, decay, delay) => {
      const u = Math.max(0, x - delay)
      const phase = hz * u + 1.1 * (1 - Math.exp(-24 * u))
      return Math.sin(2 * Math.PI * phase) * (1 - Math.exp(-250 * u)) * Math.exp(-decay * u)
    }
    samples[i] =
      (second ? 0.26 : 0.38) *
      (mode(46, 21, 0) +
        0.46 * mode(72, 30, 0.019) +
        0.21 * mode(107, 37, 0.008) +
        3.6 * (mid - low) * (1 - Math.exp(-180 * x)) * Math.exp(-20 * x)) *
      Math.min(1, (0.32 - t) * 80)
  }
  return out
}

export const gap = 0.266
export class Pulse {
  time = 0
  last = -0.78
  next = 0.31
  interval = 1.09
  sources = new Set()
  enable() {
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!Audio || document.hidden) return
    if (this.ctx?.state === 'running') return
    try {
      this.ctx ??= new Audio({ latencyHint: 'interactive' })
      const ctx = this.ctx
      if (!this.buffers) {
        this.buffers = [valve(ctx, false), valve(ctx, true)]
        this.master = ctx.createGain()
        this.master.gain.value = 0.62
        this.master.connect(ctx.destination)
      }
      // A blocked resume() may stay pending. Retry synchronously in a gesture.
      if (ctx.state !== 'running') ctx.resume().catch(() => {})
    } catch {
      /* A later gesture can unlock sound. */
    }
  }
  lock() {
    for (const source of this.sources) source.stop()
    this.sources.clear()
    this.origin = this.ctx.currentTime - this.time
    this.queued = -Infinity
    this.queue(this.last)
  }
  queue(at) {
    if (at <= this.queued) return
    this.queued = at
    this.buffers.forEach((buffer, i) => {
      const when = this.origin + at + i * gap
      if (when < this.ctx.currentTime) return
      const source = this.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.master)
      source.start(when)
      this.sources.add(source)
      source.onended = () => this.sources.delete(source)
    })
  }
  advance(dt) {
    const sound = this.ctx?.state === 'running' && this.buffers
    if (sound && this.origin == null) this.lock()
    if (sound) this.time = this.ctx.currentTime - this.origin
    else {
      this.origin = null
      this.time += dt
    }
    while (this.time >= this.next) {
      this.last = this.next
      this.interval = 1.034 + 0.042 * Math.sin(this.last * 1.25) + 0.015 * Math.sin(this.last * 3.4)
      this.next = this.last + this.interval
    }
    if (sound && this.next - this.time < 0.36) this.queue(this.next)
  }
  pause() {
    this.origin = null
    if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {})
  }
}
