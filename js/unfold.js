// Unfolding along a rooted keep-tree.
//
// Each non-root face f is attached to its parent p by the hinge edge (a, b).
// Its fold angle theta_f is the signed rotation about u = (b - a)/|b - a| that
// takes the outward normal n_f onto n_p:
//     theta_f = atan2( u . (n_f x n_p), n_f . n_p )
// After rotating by theta_f, f lies in p's plane on the far side of the hinge.
// With per-hinge progress s_f in [0, 1], the rigid motion of face f is
//     M_f = M_p o Rot(a, u, s_f * theta_f),    M_root = identity,
// with all hinge axes taken in the original (folded) coordinates. s = 1 for all
// hinges gives the flat net in the plane of the root face.

import { sub, cross, dot, norm, rotMatrix, matVec, add } from './vec.js';

export function hingeData(mesh, tree) {
  const F = mesh.faces.length;
  const hinges = new Array(F).fill(null);
  for (const f of tree.order) {
    const p = tree.parent[f];
    if (p < 0) continue;
    const E = mesh.edges[tree.parentEdge[f]];
    const a = mesh.vertices[E.a], b = mesh.vertices[E.b];
    const u = norm(sub(b, a));
    const nf = mesh.normals[f], np = mesh.normals[p];
    const theta = Math.atan2(dot(u, cross(nf, np)), dot(nf, np));
    hinges[f] = { a, u, theta };
  }
  return hinges;
}

/** Identity affine map {R (3x3 row-major), t}. */
const I = () => ({ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });
const mul3 = (A, B) => {
  const C = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j];
  return C;
};
export const applyAffine = (M, p) => add(matVec(M.R, p), M.t);

/** Rigid motions of all faces for per-face hinge progress s[f] in [0, 1]. */
export function faceTransforms(mesh, tree, hinges, s) {
  const M = new Array(mesh.faces.length);
  M[tree.root] = I();
  for (const f of tree.order) {
    if (f === tree.root) continue;
    const h = hinges[f];
    const R = rotMatrix(h.u, h.theta * s[f]);
    const t = sub(h.a, matVec(R, h.a)); // rotation about the line through a
    const P = M[tree.parent[f]];
    M[f] = { R: mul3(P.R, R), t: add(matVec(P.R, t), P.t) };
  }
  return M;
}

/** 4x4 column-major matrix (for three.js Matrix4.fromArray). */
export function toMat4(M) {
  const R = M.R, t = M.t;
  return [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, t[0], t[1], t[2], 1];
}

// ---------- animation schedule ----------
export const SCHEDULES = [
  { id: 'level', name: 'Level by level (tree depth)' },
  { id: 'sequential', name: 'One hinge at a time (BFS order)' },
  { id: 'simultaneous', name: 'All hinges together' },
];

/** Interval [t0, t1] of global time in which each hinge opens. */
export function schedule(tree, mode) {
  const F = tree.parent.length;
  const iv = new Array(F).fill(null);
  const nonRoot = tree.order.filter((f) => f !== tree.root);
  if (mode === 'simultaneous') nonRoot.forEach((f) => { iv[f] = [0, 1]; });
  else if (mode === 'sequential') nonRoot.forEach((f, i) => { iv[f] = [i / nonRoot.length, (i + 1) / nonRoot.length]; });
  else {
    const D = Math.max(1, tree.maxDepth);
    nonRoot.forEach((f) => { const d = tree.depth[f]; iv[f] = [(d - 1) / D, d / D]; });
  }
  return iv;
}

const smooth = (x) => x * x * (3 - 2 * x);

/** Per-face hinge progress at global time T in [0, 1]. */
export function progressAt(intervals, T, ease = true) {
  return intervals.map((iv) => {
    if (!iv) return 0;
    const x = Math.min(1, Math.max(0, (T - iv[0]) / Math.max(1e-9, iv[1] - iv[0])));
    return ease ? smooth(x) : x;
  });
}

// ---------- flat net ----------
/**
 * 2D net: faces2D[f] = [[x, y], ...] (same vertex order as mesh.faces[f]),
 * expressed in an orthonormal frame of the root face plane, seen from outside.
 */
export function flatNet(mesh, tree, hinges, { autoOrient = true } = {}) {
  const s = new Array(mesh.faces.length).fill(1);
  const M = faceTransforms(mesh, tree, hinges, s);
  const r = tree.root;
  const rf = mesh.faces[r];
  const o = mesh.vertices[rf[0]];
  const n = mesh.normals[r];
  const u = norm(sub(mesh.vertices[rf[1]], o));
  const v = cross(n, u);
  let faces2D = mesh.faces.map((f, fi) => f.map((vi) => {
    const p = sub(applyAffine(M[fi], mesh.vertices[vi]), o);
    return [dot(p, u), dot(p, v)];
  }));
  // max deviation from the root plane (should be ~0; reported by tests)
  let planarity = 0;
  mesh.faces.forEach((f, fi) => f.forEach((vi) => {
    planarity = Math.max(planarity, Math.abs(dot(sub(applyAffine(M[fi], mesh.vertices[vi]), o), n)));
  }));
  if (autoOrient) faces2D = orient(faces2D);
  return { faces2D, planarity };
}

/**
 * Rotate so that the bounding box has minimum area among orientations where
 * some face edge is axis-parallel (looks natural, e.g. cube nets stay on a
 * grid), make it landscape, and translate to the origin.
 */
function orient(faces2D) {
  const pts = faces2D.flat();
  const angles = new Set();
  for (const P of faces2D) for (let k = 0; k < P.length; k++) {
    const p = P[k], q = P[(k + 1) % P.length];
    let a = Math.atan2(q[1] - p[1], q[0] - p[0]) % (Math.PI / 2);
    if (a < 0) a += Math.PI / 2;
    angles.add(Math.round(a * 1e9) / 1e9);
  }
  let best = { area: Infinity, ang: 0 };
  for (const a of angles) {
    const b = bbox(pts, -a);
    const area = (b.maxX - b.minX) * (b.maxY - b.minY);
    if (area < best.area * (1 - 1e-9)) best = { area, ang: -a };
  }
  let ang = best.ang;
  const b0 = bbox(pts, ang);
  if (b0.maxY - b0.minY > b0.maxX - b0.minX + 1e-9) ang += Math.PI / 2;
  const c = Math.cos(ang), s = Math.sin(ang);
  const rot = faces2D.map((f) => f.map(([x, y]) => [c * x - s * y, s * x + c * y]));
  const b = bbox(rot.flat(), 0);
  return rot.map((f) => f.map(([x, y]) => [x - b.minX, y - b.minY]));
}
function bbox(pts, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x0, y0] of pts) {
    const x = c * x0 - s * y0, y = s * x0 + c * y0;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}
