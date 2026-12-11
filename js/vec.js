// Small 3D vector helpers on plain arrays [x, y, z]. No dependencies.

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => len(sub(a, b));
export const norm = (a) => {
  const l = len(a);
  return l > 0 ? scale(a, 1 / l) : [0, 0, 0];
};
export const centroid = (pts) => {
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return scale(c, 1 / pts.length);
};

/** Rotate point p about the axis through `a` with unit direction `u` by angle t (Rodrigues). */
export function rotateAbout(p, a, u, t) {
  const v = sub(p, a);
  const c = Math.cos(t), s = Math.sin(t);
  const k = dot(u, v) * (1 - c);
  const x = cross(u, v);
  return [
    a[0] + v[0] * c + x[0] * s + u[0] * k,
    a[1] + v[1] * c + x[1] * s + u[1] * k,
    a[2] + v[2] * c + x[2] * s + u[2] * k,
  ];
}

/** Rotation matrix (3x3, row-major) R such that R v = v rotated about unit u by angle t. */
export function rotMatrix(u, t) {
  const c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  const [x, y, z] = u;
  return [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ];
}

/** Rotation matrix taking unit vector a onto unit vector b. */
export function rotBetween(a, b) {
  const v = cross(a, b);
  const s = len(v), c = dot(a, b);
  if (s < 1e-12) {
    if (c > 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // 180 degrees: pick any perpendicular axis
    const p = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    return rotMatrix(norm(cross(a, p)), Math.PI);
  }
  return rotMatrix(scale(v, 1 / s), Math.atan2(s, c));
}

export const matVec = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

/** Deterministic PRNG (mulberry32) so trees/directions are reproducible from a seed. */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniformly random unit vector from a PRNG. */
export function randomUnit(rand) {
  const z = 2 * rand() - 1;
  const phi = 2 * Math.PI * rand();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(phi), r * Math.sin(phi), z];
}
