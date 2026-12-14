// A soft, broadband tap filtered through short chest resonances. There is
// no pitched oscillator or frequency sweep. Delay the second contact slightly.
function valve(ctx, second) {
  const rate = ctx.sampleRate
  const out = ctx.createBuffer(1, Math.ceil(rate * 0.32), rate)
  const samples = out.getChannelData(0)
  let seed = second ? 391 : 71
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 1073741824 - 1
  }
  const voice = (hz, width) => {
    const decay = Math.exp((-Math.PI * width) / rate)
    const k = 2 * decay * Math.cos((2 * Math.PI * hz) / rate)
    const gain = (1 - decay) * Math.sin((2 * Math.PI * hz) / rate)
    let a = 0,
      b = 0
    return (x) => {
      const y = gain * x + k * a - decay * decay * b
      b = a
      a = y
      return y
    }
  }
  const body = voice(second ? 64 : 49, second ? 25 : 19)
  const skin = voice(second ? 96 : 77, 32)
  const room = voice(second ? 142 : 119, 48)
  const impulse = (t, duration) => {
    const u = Math.max(0, t) / duration
    return u * u * Math.exp(-2 * u)
  }
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    const envelope =
      impulse(t, second ? 0.012 : 0.019) + 0.66 * impulse(t - (second ? 0.018 : 0.029), 0.012)
    const contact = random() * envelope
    const y = body(contact) + 0.53 * skin(contact) + 0.17 * room(contact)
    samples[i] = y * Math.min(1, (0.32 - t) * 24)
    peak = Math.max(peak, Math.abs(samples[i]))
  }
  const level = (second ? 0.185 : 0.31) / peak
  for (let i = 0; i < samples.length; i++) samples[i] *= level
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
        this.master.gain.value = 0.53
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
      // A small respiratory variation keeps successive contacts distinct.
      const strength = this.ctx.createGain()
      strength.gain.value = 0.95 + 0.055 * Math.sin(at * 1.25 + i * 0.36)
      source.connect(strength)
      strength.connect(this.master)
      source.start(when)
      this.sources.add(source)
      source.onended = () => {
        strength.disconnect()
        this.sources.delete(source)
      }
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
      this.interval = 1.008 + 0.046 * Math.sin(this.last * 1.25) + 0.015 * Math.sin(this.last * 3.4)
      this.next = this.last + this.interval
    }
    if (sound && this.next - this.time < 0.36) this.queue(this.next)
  }
  pause() {
    this.origin = null
    if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {})
  }
}
