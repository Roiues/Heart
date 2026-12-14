import vert from './stream.glsl'
import frag from './light.glsl'
import composite from './bloom.glsl'

const triangle = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`

function program(gl, v, f) {
  const id = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, v],
    [gl.FRAGMENT_SHADER, f],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(id, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(id)
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id))
  const u = {}
  for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(id, i)
    u[name] = gl.getUniformLocation(id, name)
  }
  return { id, u }
}

// High to low. Keep the same prefix of a deterministic cloud at every level.
export const quality = [
  [144000, 1950, 2, 6, 3400000],
  [96000, 1500, 1.65, 5, 2350000],
  [64000, 1100, 1.48, 5, 1620000],
  [40000, 780, 1.2, 4, 1040000],
  [24000, 520, 1, 4, 680000],
  [12000, 380, 0.86, 3, 440000],
]

export function renderer(canvas, gl) {
  const cloud = program(gl, vert, frag)
  const post = program(gl, triangle, composite)
  const data = new Float32Array(quality[0][0] * 8)
  let seed = 6788
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647
    data[i] = seed / 2147483647
  }
  // Share path, speed and sheet between partners. Scattering and
  // brightness remain independent so the highlights do not look copied.
  for (let i = 0; i < data.length; i += 16) {
    data[i] *= 0.5
    data[i + 8] = data[i] + 0.5
    data[i + 9] = data[i + 1]
    data[i + 10] = data[i + 2]
    data[i + 14] = data[i + 6]
    if (data[i + 5] > 0.997 || data[i + 13] > 0.997) data[i + 13] = data[i + 5]
    if (i % 32 === 0) {
      data[i] += 0.5
      data[i + 8] -= 0.5
    }
  }
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  function attributes(divisor) {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
      gl.vertexAttribDivisor(i, divisor)
    }
    return vao
  }
  const points = attributes(0),
    lines = attributes(1)
  gl.bindVertexArray(null)
  gl.disable(gl.DEPTH_TEST)
  gl.disable(gl.DITHER)
  gl.blendFunc(gl.ONE, gl.ONE)
  let layers = [],
    unit,
    amount,
    stars,
    gain
  function resize(w, h, level) {
    const [count, dust, dpr, steps, budget] = quality[level]
    const ratio = Math.min(devicePixelRatio, dpr, Math.sqrt(budget / (w * h)))
    canvas.width = Math.max(1, Math.round(w * ratio))
    canvas.height = Math.max(1, Math.round(h * ratio))
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    unit = Math.min(width * (w < h ? 0.417 : 0.397), height * 0.401)
    amount = Math.round(count * (w < h ? 0.74 : 1))
    stars = Math.min(dust, Math.round((width * height) / 575) + 210)
    gain = Math.min(3.25, Math.pow(75500 / amount, 0.79)) * Math.min(1, unit / 244)
    for (const { texture, fbo } of layers) {
      gl.deleteTexture(texture)
      gl.deleteFramebuffer(fbo)
    }
    layers = []
    for (let i = 0; i <= steps; i++) {
      const x = Math.max(1, width >> i),
        y = Math.max(1, height >> i)
      const texture = gl.createTexture(),
        fbo = gl.createFramebuffer()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, x, y)
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Bloom target unavailable')
      layers.push({ x, y, texture, fbo })
    }
    return unit / ratio
  }

  function draw(pulse, gaze, touch, hit, motion) {
    const scene = layers[0]
    const { time, last, interval } = pulse
    const u = cloud.u
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo)
    gl.viewport(0, 0, scene.x, scene.y)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.useProgram(cloud.id)
    gl.uniform2f(u.viewport, scene.x, scene.y)
    gl.uniform2fv(u.gaze, gaze)
    gl.uniform2fv(u.touch, touch)
    gl.uniform1f(u.unit, unit)
    gl.uniform1f(u.time, time)
    gl.uniform1f(u.pulse, time - last)
    gl.uniform1f(u.period, interval)
    gl.uniform1f(u.motion, motion)
    gl.uniform1f(u.hit, hit)
    gl.uniform1f(u.exposure, gain)
    gl.bindVertexArray(points)
    gl.uniform1i(u.field, 1)
    gl.drawArrays(gl.POINTS, 0, stars)
    gl.uniform1i(u.field, 0)
    gl.drawArrays(gl.POINTS, 0, amount)
    gl.bindVertexArray(lines)
    gl.uniform1i(u.field, 2)
    gl.drawArraysInstanced(gl.LINE_STRIP, 0, 192, Math.min(178, Math.floor(amount / 310)))
    gl.uniform1i(u.field, 3)
    gl.drawArraysInstanced(gl.POINTS, 0, 24, Math.min(76, Math.floor(amount / 980)))
    gl.bindVertexArray(null)
    gl.disable(gl.BLEND)
    gl.useProgram(post.id)
    const v = post.u
    gl.uniform1i(v.fine, 0)
    gl.uniform1i(v.haze, 1)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    function filter(from, to, pass) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo)
      gl.viewport(0, 0, to.x, to.y)
      gl.bindTexture(gl.TEXTURE_2D, from.texture)
      gl.uniform2f(v.pixel, 1 / from.x, 1 / from.y)
      gl.uniform1i(v.pass, pass)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    for (let i = 1; i < layers.length; i++) filter(layers[i - 1], layers[i], 0)
    gl.enable(gl.BLEND)
    for (let i = layers.length - 1; i > 1; i--) filter(layers[i], layers[i - 1], 1)
    gl.disable(gl.BLEND)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, layers[1].texture)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1f(v.motion, motion)
    gl.uniform1f(v.unit, unit)
    gl.uniform1f(v.time, time)
    const x = time - last
    gl.uniform1f(
      v.energy,
      Math.exp(-(((x - 0.062) / 0.084) ** 2)) + 0.52 * Math.exp(-(((x - 0.33) / 0.1) ** 2)),
    )
    filter(scene, { ...scene, fbo: null }, 2)
  }
  return { resize, draw }
}
