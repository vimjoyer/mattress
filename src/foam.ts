const maxDents = 24;
const focal = 1.3;
const pitch = 0.8;
const eye = { y: 3, z: 4 };
const maxPixels = 2_400_000;

const vertexSource = `
attribute vec2 corner;
void main() {
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const fragmentSource = `
precision highp float;
uniform vec2 size;
uniform vec3 dents[${maxDents}];
uniform int count;
uniform vec3 fabric;
uniform vec3 accent;
uniform vec3 fog;

const float cell = 0.8;
const float depth = 0.22;
const vec3 eye = vec3(0.0, ${eye.y.toFixed(1)}, ${eye.z.toFixed(1)});
const mat2 turn = mat2(0.7071, -0.7071, 0.7071, 0.7071);
const vec3 key = vec3(-0.5534, 0.7547, -0.3522);
const vec3 shine = vec3(-0.3578, 0.8944, 0.2683);

vec2 ground(vec2 uv, out float distance) {
  vec3 ray = normalize(vec3(uv, -${focal.toFixed(1)}));
  float c = cos(${pitch.toFixed(2)});
  float s = sin(${pitch.toFixed(2)});
  ray = vec3(ray.x, min(ray.y * c + ray.z * s, -0.0005), -ray.y * s + ray.z * c);
  distance = -eye.y / ray.y;
  return (eye + ray * distance).xz;
}

vec2 local(vec2 p) {
  return fract(turn * p / cell) - 0.5;
}

float cushion(vec2 f) {
  vec2 a = abs(2.0 * f);
  float r = pow(pow(a.x, 5.0) + pow(a.y, 5.0), 0.2);
  float c = max(1.0 - r * r, 0.0);
  return c * (2.0 - c);
}

float press(vec2 p, out vec2 slope) {
  float sum = 0.0;
  vec2 grad = vec2(0.0);
  for (int i = 0; i < ${maxDents}; i++) {
    if (i >= count) break;
    vec2 o = p - dents[i].xy;
    float g = dents[i].z * exp(-dot(o, o) / 0.12);
    sum += g;
    grad -= g * o / 0.06;
  }
  float hold = exp(-sum);
  slope = 0.3 * hold * grad;
  return 0.3 * (1.0 - hold);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * size) / size.y;
  float distance;
  vec2 p = ground(uv, distance);
  vec2 slope;
  float sunk = press(p, slope);
  float e = 0.004 + distance * 0.0015;
  float h = depth * cushion(local(p));
  float dx = (depth * cushion(local(p + vec2(e, 0.0))) - h) / e - 0.5 * slope.x;
  float dz = (depth * cushion(local(p + vec2(0.0, e))) - h) / e - 0.5 * slope.y;
  vec3 n = normalize(vec3(-dx, 1.0, -dz));
  vec3 view = normalize(eye - vec3(p.x, h - 0.5 * sunk, p.y));
  float diffuse = max(dot(n, key), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  float satin = pow(max(dot(n, normalize(key + view)), 0.0), 36.0);
  float seam = smoothstep(0.0, 0.35, cushion(local(p)));
  vec3 color = fabric * (0.18 * sky + 0.9 * diffuse) * mix(0.25, 1.0, seam);
  color += vec3(1.0, 0.97, 0.9) * 0.22 * satin * seam;
  vec2 f = local(p);
  vec2 corner = (0.5 - abs(f)) * cell * -sign(f);
  float reach = length(corner);
  float button = 1.0 - smoothstep(0.034, 0.042, reach);
  float lit = max(dot(normalize(vec3(corner.x, 0.05, corner.y)), key), 0.0);
  float gleam = pow(max(dot(normalize(vec3(corner.x, 0.045, corner.y)), shine), 0.0), 18.0);
  vec3 stud = accent * (0.45 + 0.55 * lit) + 0.5 * gleam;
  color = mix(color * (0.5 + 0.5 * smoothstep(0.04, 0.09, reach)), stud, button);
  color *= 1.0 - 1.4 * sunk;
  float haze = max(1.0 - exp(-distance * 0.14), smoothstep(0.0, 0.45, uv.y));
  gl_FragColor = vec4(mix(color, fog, clamp(haze, 0.0, 1.0)), 1.0);
}`;

type Dent = { x: number; z: number; born: number; released: number };

const fadeTime = 5000;

const ground = (x: number, y: number) => {
  const length = Math.hypot(x, y, focal);
  const [rx, ry, rz] = [x / length, y / length, -focal / length];
  const [c, s] = [Math.cos(pitch), Math.sin(pitch)];
  const distance = -eye.y / Math.min(ry * c + rz * s, -0.0005);
  return { x: rx * distance, z: eye.z + (-ry * s + rz * c) * distance };
};

const strength = (dent: Dent, now: number) => {
  const sink = 1 - Math.exp(-(now - dent.born) / 120);
  const rise = dent.released ? Math.exp(-(now - dent.released) / 900) : 1;
  return sink * rise;
};

const moving = (dent: Dent, now: number) => (dent.released ? now - dent.released < fadeTime : now - dent.born < 900);

const readColor = (name: string) => {
  const probe = document.createElement("i");
  probe.style.color = `var(--${name})`;
  document.body.append(probe);
  const channels = getComputedStyle(probe).color.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
  probe.remove();
  return channels.map((value) => value / 255);
};

const compile = (gl: WebGLRenderingContext) => {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "corner");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform3fv(at("fabric"), readColor("surface-raised").map((value) => Math.min(1, value * 1.55)));
  gl.uniform3fv(at("accent"), readColor("accent"));
  gl.uniform3fv(at("fog"), readColor("bg"));
  return { size: at("size"), dents: at("dents"), count: at("count") };
};

export function createFoam(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const buffer = new Float32Array(maxDents * 3);
  let uniforms = gl ? compile(gl) : undefined;
  let held: Dent | undefined;
  let fading: Dent[] = [];
  let frame = 0;
  canvas.hidden = !uniforms;

  const active = () => (held ? [...fading.slice(1 - maxDents), held] : fading.slice(-maxDents));

  const draw = (now: number) => {
    if (!gl || !uniforms) return;
    fading = fading.filter((dent) => now - dent.released < fadeTime);
    const dents = active();
    buffer.fill(0);
    dents.forEach((dent, index) => buffer.set([dent.x, dent.z, strength(dent, now)], index * 3));
    gl.uniform3fv(uniforms.dents, buffer);
    gl.uniform1i(uniforms.count, dents.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const tick = (now: number) => {
    draw(now);
    frame = active().some((dent) => moving(dent, now)) ? requestAnimationFrame(tick) : 0;
  };

  const wake = () => {
    if (!frame && uniforms) frame = requestAnimationFrame(tick);
  };

  const resize = () => {
    if (!gl || !uniforms) return;
    const area = canvas.clientWidth * canvas.clientHeight || 1;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(maxPixels / area));
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.size, canvas.width, canvas.height);
    draw(performance.now());
  };

  const release = () => {
    if (!held) return;
    fading.push({ ...held, released: performance.now() });
    held = undefined;
    wake();
  };

  const onPointerMove = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const point = ground(
      (event.clientX - rect.left - rect.width / 2) / rect.height,
      (rect.height / 2 - event.clientY + rect.top) / rect.height,
    );
    if (held && Math.hypot(point.x - held.x, point.z - held.z) < 0.08) return;
    release();
    held = { ...point, born: performance.now(), released: 0 };
    wake();
  };

  const tap = () => {
    const aspect = canvas.clientWidth / (canvas.clientHeight || 1);
    const now = performance.now();
    fading.push({ ...ground((Math.random() - 0.5) * aspect, -0.05 - Math.random() * 0.4), born: now, released: now });
    wake();
  };

  const onLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    uniforms = undefined;
  };

  const onRestored = () => {
    if (!gl) return;
    uniforms = compile(gl);
    canvas.hidden = !uniforms;
    resize();
  };

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  if (!still) {
    addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", release);
  }

  return {
    ping: () => {
      if (!still) tap();
    },
    burst: (count: number) => {
      if (still) return;
      for (let i = 0; i < count; i++) tap();
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", release);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
