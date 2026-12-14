#version 300 es
precision highp float;
in vec3 tint;
in float kind;
in float blur;
out vec4 frag;
void main() {
  if (kind < 0.0) {
    frag = vec4(tint, 1.0);
    return;
  }
  vec2 d = abs(gl_PointCoord * 2.0 - 1.0);
  float rr = dot(d, d);
  float r = rr * (1.0 + kind * 12.0);
  float core = exp(-5.4 * r) + 0.155 * exp(-1.55 * r);
  if (kind > 0.0) core += kind * 0.33 * exp(-32.0 * min(d.x, d.y) - 3.0 * length(d));
  core = mix(core, 1.0 - smoothstep(0.0, 1.0, rr), blur);
  frag = vec4(tint * core * (1.0 - smoothstep(0.74, 1.0, rr)), 1.0);
}
