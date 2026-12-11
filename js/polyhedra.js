// Library of polyhedra. Every solid is produced as a point cloud whose convex
// hull is the polyhedron; hull.js recovers the polygonal faces. This keeps the
// data tiny and lets the tests verify every solid (counts and edge lengths).

import { convexHull } from './hull.js';
import { rotMatrix, matVec, norm, cross, sub, dot, len } from './vec.js';

const PHI = (1 + Math.sqrt(5)) / 2;
const SQ2 = Math.SQRT2;

// ---------- coordinate helpers ----------
function signs(p) {
  // all sign combinations of non-zero coordinates
  let out = [[]];
  for (const c of p) {
    const next = [];
    for (const o of out) {
      next.push([...o, c]);
      if (c !== 0) next.push([...o, -c]);
    }
    out = next;
  }
  return out;
}
const cyclic = (p) => [[p[0], p[1], p[2]], [p[1], p[2], p[0]], [p[2], p[0], p[1]]];
const allPerms = (p) => [
  [p[0], p[1], p[2]], [p[1], p[2], p[0]], [p[2], p[0], p[1]],
  [p[1], p[0], p[2]], [p[0], p[2], p[1]], [p[2], p[1], p[0]],
];
const evenPermsAllSigns = (...pts) => pts.flatMap((p) => cyclic(p).flatMap(signs));
const allPermsAllSigns = (...pts) => pts.flatMap((p) => allPerms(p).flatMap(signs));

function dedupe(points, eps = 1e-9) {
  const out = [];
  for (const p of points) if (!out.some((q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < eps)) out.push(p);
  return out;
}

const hull = (pts) => convexHull(dedupe(pts));

// ---------- Platonic ----------
const tetraPts = () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
const cubePts = () => signs([1, 1, 1]);
const octaPts = () => allPermsAllSigns([1, 0, 0]);
const dodecaPts = () => [...signs([1, 1, 1]), ...evenPermsAllSigns([0, 1 / PHI, PHI])];
const icosaPts = () => evenPermsAllSigns([0, 1, PHI]);

// ---------- operations ----------
/** Cut every vertex at fraction t along each incident edge. */
function truncate(poly, t) {
  const pts = [];
  const seen = new Set();
  for (const f of poly.faces) {
    for (let k = 0; k < f.length; k++) {
      const a = f[k], b = f[(k + 1) % f.length];
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (seen.has(key)) continue;
      seen.add(key);
      const A = poly.vertices[a], B = poly.vertices[b];
      pts.push(A.map((x, i) => x + t * (B[i] - x)));
      pts.push(B.map((x, i) => x + t * (A[i] - x)));
    }
  }
  return hull(pts);
}
/** Truncation fraction that turns regular n-gon faces into regular 2n-gons. */
const tUniform = (n) => 1 / (2 + 2 * Math.cos(Math.PI / n));

/**
 * Snub of a Platonic solid: each face is copied, rotated by theta about its
 * normal and pushed out to distance R (face circumradius 1). The constants for
 * the snub cube and snub dodecahedron were solved numerically so that all edges
 * are equal (see tests/solve-snub.mjs).
 */
function snub(base, R, theta) {
  const pts = [];
  for (const f of base.faces) {
    const vs = f.map((i) => base.vertices[i]);
    const c = vs.reduce((s, v) => s.map((x, i) => x + v[i] / vs.length), [0, 0, 0]);
    const n = norm(c);
    const rot = rotMatrix(n, theta);
    for (const v of vs) {
      const w = norm(sub(v, c));
      const r = matVec(rot, w);
      pts.push([n[0] * R + r[0], n[1] * R + r[1], n[2] * R + r[2]]);
    }
  }
  return hull(pts);
}
export const SNUB_CUBE = { R: 1.6158995203, theta: 0.2874131497 };
export const SNUB_DODECA = { R: 1.0873415562, theta: 0.3995686387 };

// ---------- prisms, antiprisms, Johnson building blocks (edge length 1) ----------
const ringR = (n) => 1 / (2 * Math.sin(Math.PI / n));
const ring = (n, z, phase, r = ringR(n)) =>
  Array.from({ length: n }, (_, j) => [r * Math.cos(phase + (2 * Math.PI * j) / n), r * Math.sin(phase + (2 * Math.PI * j) / n), z]);

function prismPts(n) { return [...ring(n, 0.5, 0), ...ring(n, -0.5, 0)]; }
function antiprismHeight(n) { const c = 2 * ringR(n) * Math.sin(Math.PI / (2 * n)); return Math.sqrt(1 - c * c); }
function antiprismPts(n) { const h = antiprismHeight(n); return [...ring(n, h / 2, 0), ...ring(n, -h / 2, Math.PI / n)]; }

/** A "cap" sits on a base ring at z = 0 (ring size m, first vertex at angle `phase`) and rises to z >= 0. */
function capPyramid(n) {
  const r = ringR(n);
  return { m: n, phase: 0, pts: [...ring(n, 0, 0), [0, 0, Math.sqrt(1 - r * r)]] };
}
function capCupola(n) {
  const rt = ringR(n), rb = ringR(2 * n);
  const d2 = rt * rt + rb * rb - 2 * rt * rb * Math.cos(Math.PI / (2 * n));
  const h = Math.sqrt(1 - d2);
  return { m: 2 * n, phase: Math.PI / (2 * n), pts: [...ring(2 * n, 0, Math.PI / (2 * n)), ...ring(n, h, 0)] };
}
let rotundaCache = null;
function capRotunda() {
  if (rotundaCache) return rotundaCache;
  // pentagonal rotunda = half an icosidodecahedron cut along a decagon
  const ico = truncate(hull(icosaPts()), 0.5);
  // pentagon face normal -> +z
  const pent = ico.faces.find((f) => f.length === 5);
  const c = pent.map((i) => ico.vertices[i]).reduce((s, v) => s.map((x, k) => x + v[k] / 5), [0, 0, 0]);
  const n = norm(c);
  const axis = cross(n, [0, 0, 1]);
  const ang = Math.acos(Math.max(-1, Math.min(1, n[2])));
  const R = len(axis) < 1e-12 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : rotMatrix(norm(axis), ang);
  let pts = ico.vertices.map((v) => matVec(R, v));
  // edge length -> 1
  const e = len(sub(ico.vertices[pent[0]], ico.vertices[pent[1]]));
  pts = pts.map((p) => p.map((x) => x / e)).filter((p) => p[2] > -1e-9);
  // rotate about z so a decagon (z = 0) vertex sits at angle pi/10, like capCupola(5)
  const eq = pts.filter((p) => Math.abs(p[2]) < 1e-9);
  const a0 = Math.atan2(eq[0][1], eq[0][0]);
  const Rz = rotMatrix([0, 0, 1], Math.PI / 10 - a0);
  pts = pts.map((p) => matVec(Rz, p));
  pts.forEach((p) => { if (Math.abs(p[2]) < 1e-9) p[2] = 0; });
  rotundaCache = { m: 10, phase: Math.PI / 10, pts };
  return rotundaCache;
}

/**
 * Stack: top cap, optional middle (prism | antiprism) and optional bottom
 * (mirror image of the cap; gyro rotates it by one ring step).
 */
function stack(cap, middle, bottom, gyro) {
  const { m } = cap;
  let pts = cap.pts.slice();
  let zBottom = 0, shift = 0;
  if (middle === 'prism') { zBottom = -1; }
  else if (middle === 'antiprism') { zBottom = -antiprismHeight(m); shift = Math.PI / m; }
  if (middle) {
    const base = cap.pts.filter((p) => Math.abs(p[2]) < 1e-12);
    const Rz = rotMatrix([0, 0, 1], shift);
    pts.push(...base.map((p) => { const q = matVec(Rz, p); return [q[0], q[1], zBottom]; }));
  }
  if (bottom) {
    const Rz = rotMatrix([0, 0, 1], shift + (gyro ? (2 * Math.PI) / m : 0));
    pts.push(...cap.pts.map((p) => { const q = matVec(Rz, [p[0], p[1], -p[2]]); return [q[0], q[1], q[2] + zBottom]; }));
  }
  return hull(pts);
}

// ---------- catalogue ----------
// Each entry: id, name, group, build() -> {vertices, faces}
const C = [];
const add = (group, id, name, build) => C.push({ group, id, name, build });

add('Platonic', 'tetrahedron', 'Tetrahedron', () => hull(tetraPts()));
add('Platonic', 'cube', 'Cube', () => hull(cubePts()));
add('Platonic', 'octahedron', 'Octahedron', () => hull(octaPts()));
add('Platonic', 'dodecahedron', 'Dodecahedron', () => hull(dodecaPts()));
add('Platonic', 'icosahedron', 'Icosahedron', () => hull(icosaPts()));

add('Archimedean', 'truncated-tetrahedron', 'Truncated tetrahedron', () => truncate(hull(tetraPts()), tUniform(3)));
add('Archimedean', 'cuboctahedron', 'Cuboctahedron', () => truncate(hull(cubePts()), 0.5));
add('Archimedean', 'truncated-cube', 'Truncated cube', () => truncate(hull(cubePts()), tUniform(4)));
add('Archimedean', 'truncated-octahedron', 'Truncated octahedron', () => truncate(hull(octaPts()), tUniform(3)));
add('Archimedean', 'rhombicuboctahedron', 'Rhombicuboctahedron', () => hull(allPermsAllSigns([1, 1, 1 + SQ2])));
add('Archimedean', 'truncated-cuboctahedron', 'Truncated cuboctahedron', () => hull(allPermsAllSigns([1, 1 + SQ2, 1 + 2 * SQ2])));
add('Archimedean', 'snub-cube', 'Snub cube', () => snub(hull(cubePts()), SNUB_CUBE.R, SNUB_CUBE.theta));
add('Archimedean', 'icosidodecahedron', 'Icosidodecahedron', () => truncate(hull(icosaPts()), 0.5));
add('Archimedean', 'truncated-dodecahedron', 'Truncated dodecahedron', () => truncate(hull(dodecaPts()), tUniform(5)));
add('Archimedean', 'truncated-icosahedron', 'Truncated icosahedron', () => truncate(hull(icosaPts()), tUniform(3)));
add('Archimedean', 'rhombicosidodecahedron', 'Rhombicosidodecahedron', () => hull(evenPermsAllSigns(
  [1, 1, PHI ** 3], [PHI ** 2, PHI, 2 * PHI], [2 + PHI, 0, PHI ** 2])));
add('Archimedean', 'truncated-icosidodecahedron', 'Truncated icosidodecahedron', () => hull(evenPermsAllSigns(
  [1 / PHI, 1 / PHI, 3 + PHI], [2 / PHI, PHI, 1 + 2 * PHI], [1 / PHI, PHI ** 2, -1 + 3 * PHI],
  [2 * PHI - 1, 2, 2 + PHI], [PHI, 3, 2 * PHI])));
add('Archimedean', 'snub-dodecahedron', 'Snub dodecahedron', () => snub(hull(dodecaPts()), SNUB_DODECA.R, SNUB_DODECA.theta));

const NG = { 3: 'triangular', 4: 'square', 5: 'pentagonal', 6: 'hexagonal', 7: 'heptagonal', 8: 'octagonal', 9: 'enneagonal', 10: 'decagonal', 12: 'dodecagonal' };
const cap1 = (s) => s[0].toUpperCase() + s.slice(1);
for (const n of [3, 5, 6, 7, 8, 9, 10, 12]) add('Prisms', `prism-${n}`, `${cap1(NG[n])} prism`, () => hull(prismPts(n)));
for (const n of [4, 5, 6, 7, 8, 9, 10, 12]) add('Antiprisms', `antiprism-${n}`, `${cap1(NG[n])} antiprism`, () => hull(antiprismPts(n)));

// Johnson solids (Johnson numbers in the names)
const J = (num, name, capFn, middle = null, bottom = false, gyro = false) =>
  add('Johnson', `J${num}`, `J${num} ${name}`, () => stack(capFn(), middle, bottom, gyro));
const P = (n) => () => capPyramid(n);
const U = (n) => () => capCupola(n);
J(1, 'Square pyramid', P(4));
J(2, 'Pentagonal pyramid', P(5));
J(3, 'Triangular cupola', U(3));
J(4, 'Square cupola', U(4));
J(5, 'Pentagonal cupola', U(5));
J(6, 'Pentagonal rotunda', capRotunda);
J(7, 'Elongated triangular pyramid', P(3), 'prism');
J(8, 'Elongated square pyramid', P(4), 'prism');
J(9, 'Elongated pentagonal pyramid', P(5), 'prism');
J(10, 'Gyroelongated square pyramid', P(4), 'antiprism');
J(11, 'Gyroelongated pentagonal pyramid', P(5), 'antiprism');
J(12, 'Triangular bipyramid', P(3), null, true);
J(13, 'Pentagonal bipyramid', P(5), null, true);
J(14, 'Elongated triangular bipyramid', P(3), 'prism', true);
J(15, 'Elongated square bipyramid', P(4), 'prism', true);
J(16, 'Elongated pentagonal bipyramid', P(5), 'prism', true);
J(17, 'Gyroelongated square bipyramid', P(4), 'antiprism', true);
J(18, 'Elongated triangular cupola', U(3), 'prism');
J(19, 'Elongated square cupola', U(4), 'prism');
J(20, 'Elongated pentagonal cupola', U(5), 'prism');
J(21, 'Elongated pentagonal rotunda', capRotunda, 'prism');
J(22, 'Gyroelongated triangular cupola', U(3), 'antiprism');
J(23, 'Gyroelongated square cupola', U(4), 'antiprism');
J(24, 'Gyroelongated pentagonal cupola', U(5), 'antiprism');
J(25, 'Gyroelongated pentagonal rotunda', capRotunda, 'antiprism');
J(27, 'Triangular orthobicupola', U(3), null, true);
J(28, 'Square orthobicupola', U(4), null, true);
J(29, 'Square gyrobicupola', U(4), null, true, true);
J(30, 'Pentagonal orthobicupola', U(5), null, true);
J(31, 'Pentagonal gyrobicupola', U(5), null, true, true);
J(34, 'Pentagonal orthobirotunda', capRotunda, null, true);
J(35, 'Elongated triangular orthobicupola', U(3), 'prism', true);
J(36, 'Elongated triangular gyrobicupola', U(3), 'prism', true, true);
J(37, 'Elongated square gyrobicupola', U(4), 'prism', true, true);
J(38, 'Elongated pentagonal orthobicupola', U(5), 'prism', true);
J(39, 'Elongated pentagonal gyrobicupola', U(5), 'prism', true, true);
J(42, 'Elongated pentagonal orthobirotunda', capRotunda, 'prism', true);
J(43, 'Elongated pentagonal gyrobirotunda', capRotunda, 'prism', true, true);
J(44, 'Gyroelongated triangular bicupola', U(3), 'antiprism', true);
J(45, 'Gyroelongated square bicupola', U(4), 'antiprism', true);
J(46, 'Gyroelongated pentagonal bicupola', U(5), 'antiprism', true);
J(48, 'Gyroelongated pentagonal birotunda', capRotunda, 'antiprism', true);

export const CATALOGUE = C;

export function buildSolid(id) {
  const entry = C.find((e) => e.id === id);
  if (!entry) throw new Error('Unknown solid ' + id);
  return { name: entry.name, ...entry.build() };
}

// exported for the snub solver / tests
export const _internal = { hull, snub, cubePts, dodecaPts, dot };
