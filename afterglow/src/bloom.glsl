#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D fine, haze;
uniform vec2 pixel;
uniform float unit, time, energy, motion;
uniform int pass;
vec3 taps(sampler2D src, vec2 d) {
  return 0.25 *
  (texture(src, uv + d).rgb +
    texture(src, uv - d).rgb +
    texture(src, uv + vec2(d.x, -d.y)).rgb +
    texture(src, uv + vec2(-d.x, d.y)).rgb);
}
void main() {
  if (pass == 0) {
    frag = vec4(0.45 * texture(fine, uv).rgb + 0.55 * taps(fine, pixel * 0.9), 1.0);
    return;
  }
  if (pass == 1) {
    frag = vec4(taps(fine, pixel * 0.68) * 0.94, 1.0);
    return;
  }
  vec2 p = (uv - 0.5) / pixel / unit;
  float t = time * motion;
  float first = 1.0 - smoothstep(0.32, 2.42, time);
  float r = length(p);
  float cloud = exp(-1.52 * dot(p, p));
  float dust = sin(2.9 * p.x - 2.6 * p.y + t * 0.105 + sin(p.y * 5.0 + t * 0.11));
  vec3 sky =
    vec3(0.019, 0.009, 0.044) +
    vec3(0.134, 0.004, 0.075) * cloud +
    mix(vec3(0.024, 0.005, 0.066), vec3(0.091, 0.005, 0.036), 0.5 + 0.5 * dust) * exp(-r * 0.83);
  float aura = first * (0.39 + energy * 0.9) + 0.139 + energy * 0.186;
  vec3 spark = vec3(1.0, 0.084, 0.176) * aura * exp(-r * 5.0);
  spark += first * vec3(1.0, 0.51, 0.39) * (1.6 + energy * 2.0) * exp(-r * 35.0);
  vec3 points = texture(fine, uv).rgb;
  vec3 glow = texture(haze, uv).rgb;
  vec3 light = points * 1.36 + glow * vec3(1.15, 0.72, 0.89) + spark;
  vec3 rgb = sky + 1.0 - exp(-light);
  rgb += 0.19 * points * points;
  rgb *= smoothstep(0.0, 0.35, time) * (1.0 - 0.55 * dot(uv - 0.5, uv - 0.5));
  float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  frag = vec4(rgb + (grain - 0.5) * 0.009, 1.0);
}
