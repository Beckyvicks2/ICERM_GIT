// Minimal Wavefront OBJ loader for closed polyhedral surfaces.
// Reads `v` and `f` records, welds duplicate vertices, fixes face orientation
// so that all normals point outward, and (optionally) merges adjacent coplanar
// faces, e.g. to turn a triangulated cube back into 6 squares.

import { cross, dot, len } from './vec.js';
import { polygonNormal } from './mesh.js';

export function parseOBJ(text, { mergeCoplanar = true, name = 'Uploaded OBJ' } = {}) {
  const raw = [];
  let faces = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v') raw.push([+t[1], +t[2], +t[3]]);
    else if (t[0] === 'f') {
      const f = t.slice(1).map((s) => { const i = parseInt(s.split('/')[0], 10); return i < 0 ? raw.length + i : i - 1; });
      faces.push(f);
    }
  }
  if (raw.length < 4 || faces.length < 4) throw new Error('OBJ needs at least 4 vertices and 4 faces.');
  if (raw.some((v) => v.some((x) => !Number.isFinite(x)))) throw new Error('OBJ has invalid vertex coordinates.');

  // weld vertices closer than a tolerance
  let size = 0;
  for (const v of raw) size = Math.max(size, len(v));
  const tol = 1e-7 * Math.max(size, 1e-12);
  const key = (v) => v.map((x) => Math.round(x / tol / 10)).join(',');
  const map = new Map(), vertices = [], remap = [];
  raw.forEach((v) => { const k = key(v); if (!map.has(k)) { map.set(k, vertices.length); vertices.push(v); } remap.push(map.get(k)); });
  faces = faces.map((f) => f.map((i) => {
    if (i < 0 || i >= raw.length) throw new Error('OBJ face refers to a missing vertex.');
    return remap[i];
  }));
  // drop repeated consecutive vertices and degenerate faces
  faces = faces.map((f) => f.filter((v, k) => v !== f[(k + 1) % f.length])).filter((f) => f.length >= 3);

  faces = orientConsistently(vertices, faces);
  if (mergeCoplanar) faces = mergeCoplanarFaces(vertices, faces);
  // keep only used vertices
  const used = new Map(), V = [];
  faces = faces.map((f) => f.map((i) => { if (!used.has(i)) { used.set(i, V.length); V.push(vertices[i]); } return used.get(i); }));
  return { name, vertices: V, faces };
}

function edgeFaces(faces) {
  const m = new Map();
  faces.forEach((f, fi) => f.forEach((a, k) => {
    const b = f[(k + 1) % f.length];
    const key = a < b ? a + ',' + b : b + ',' + a;
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(fi);
  }));
  return m;
}

function orientConsistently(vertices, faces) {
  const em = edgeFaces(faces);
  for (const [k, fs] of em) if (fs.length !== 2) throw new Error(`Surface is not closed and manifold (edge ${k} has ${fs.length} face(s)).`);
  const flip = new Array(faces.length).fill(null);
  const dirOf = (f, a, b, flipped) => {
    const k = f.indexOf(a);
    const fwd = f[(k + 1) % f.length] === b;
    return flipped ? !fwd : fwd;
  };
  for (let s = 0; s < faces.length; s++) {
    if (flip[s] !== null) continue;
    flip[s] = false;
    const stack = [s];
    while (stack.length) {
      const f = stack.pop();
      const F = faces[f];
      F.forEach((a, k) => {
        const b = F[(k + 1) % F.length];
        const fs = em.get(a < b ? a + ',' + b : b + ',' + a);
        const g = fs[0] === f ? fs[1] : fs[0];
        const fDir = dirOf(F, a, b, flip[f]);
        // neighbour must traverse the shared edge in the opposite direction
        const gNeedsFlip = dirOf(faces[g], a, b, false) === fDir;
        if (flip[g] === null) { flip[g] = gNeedsFlip; stack.push(g); }
        else if (flip[g] !== gNeedsFlip) throw new Error('Surface is not orientable.');
      });
    }
  }
  let out = faces.map((f, i) => (flip[i] ? f.slice().reverse() : f));
  // signed volume > 0 means outward normals
  let vol = 0;
  for (const f of out) for (let k = 1; k + 1 < f.length; k++) {
    vol += dot(vertices[f[0]], cross(vertices[f[k]], vertices[f[k + 1]]));
  }
  if (vol < 0) out = out.map((f) => f.slice().reverse());
  return out;
}

function mergeCoplanarFaces(vertices, faces) {
  const normals = faces.map((f) => polygonNormal(f.map((i) => vertices[i])));
  const offs = faces.map((f, i) => dot(normals[i], vertices[f[0]]));
  const parent = faces.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  let size = 0;
  for (const v of vertices) size = Math.max(size, len(v));
  const em = edgeFaces(faces);
  for (const [, [f, g]] of em) {
    if (dot(normals[f], normals[g]) > 1 - 1e-7 && Math.abs(offs[f] - offs[g]) < 1e-6 * size) parent[find(f)] = find(g);
  }
  const groups = new Map();
  faces.forEach((f, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  const out = [];
  for (const g of groups.values()) {
    if (g.length === 1) { out.push(faces[g[0]]); continue; }
    const dir = new Set();
    for (const fi of g) { const f = faces[fi]; f.forEach((a, k) => dir.add(a + ',' + f[(k + 1) % f.length])); }
    const next = new Map();
    let ok = true;
    for (const fi of g) {
      const f = faces[fi];
      f.forEach((a, k) => {
        const b = f[(k + 1) % f.length];
        if (!dir.has(b + ',' + a)) { if (next.has(a)) ok = false; next.set(a, b); }
      });
    }
    // need a single simple boundary loop
    const start = next.keys().next().value;
    const loop = [start];
    let cur = next.get(start), guard = 0;
    while (ok && cur !== start && guard++ < 100000) { if (cur === undefined) { ok = false; break; } loop.push(cur); cur = next.get(cur); }
    if (!ok || loop.length !== next.size) { g.forEach((fi) => out.push(faces[fi])); continue; }
    // collinear boundary vertices are kept: neighbouring faces may still use them
    out.push(loop);
  }
  return out;
}
