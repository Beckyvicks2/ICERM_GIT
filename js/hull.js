// 3D convex hull with coplanar-face merging.
// Input: array of points [x,y,z]. Output: { vertices, faces } where faces are
// polygons (vertex index lists, counter-clockwise seen from outside) and only
// points that are actual corners of the hull are kept.
//
// Algorithm: simple incremental hull (O(n^2), fine for the <= ~200 points used
// here), then adjacent triangles with (nearly) equal planes are merged into one
// polygon and collinear boundary points are dropped.

import { sub, cross, dot, len, norm } from './vec.js';

export function convexHull(points, relEps = 1e-9) {
  const n = points.length;
  if (n < 4) throw new Error('Need at least 4 points for a hull');
  let size = 0;
  for (const p of points) size = Math.max(size, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const eps = relEps * Math.max(size, 1e-12);

  // ---- initial tetrahedron ----
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1;
  let best = 0;
  for (let i = 1; i < n; i++) { const d = len(sub(points[i], points[i0])); if (d > best) { best = d; i1 = i; } }
  best = 0;
  for (let i = 0; i < n; i++) {
    const a = len(cross(sub(points[i1], points[i0]), sub(points[i], points[i0])));
    if (a > best) { best = a; i2 = i; }
  }
  best = 0;
  const nrm0 = cross(sub(points[i1], points[i0]), sub(points[i2], points[i0]));
  for (let i = 0; i < n; i++) {
    const v = Math.abs(dot(nrm0, sub(points[i], points[i0])));
    if (v > best) { best = v; i3 = i; }
  }
  if (i1 < 0 || i2 < 0 || i3 < 0 || best < eps * eps) throw new Error('Points are degenerate (coplanar)');

  const faces = []; // {v:[a,b,c], n, d, alive}
  const makeFace = (a, b, c) => {
    const nn = norm(cross(sub(points[b], points[a]), sub(points[c], points[a])));
    return { v: [a, b, c], n: nn, d: dot(nn, points[a]), alive: true };
  };
  const inner = [0, 1, 2].map((k) => (points[i0][k] + points[i1][k] + points[i2][k] + points[i3][k]) / 4);
  const addOriented = (a, b, c) => {
    let f = makeFace(a, b, c);
    if (dot(f.n, inner) - f.d > 0) f = makeFace(a, c, b);
    faces.push(f);
  };
  addOriented(i0, i1, i2); addOriented(i0, i1, i3); addOriented(i0, i2, i3); addOriented(i1, i2, i3);

  const used = new Set([i0, i1, i2, i3]);
  for (let p = 0; p < n; p++) {
    if (used.has(p)) continue;
    const P = points[p];
    const visible = [];
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      if (f.alive && dot(f.n, P) - f.d > eps) visible.push(fi);
    }
    if (!visible.length) continue;
    // directed edges of visible faces; horizon = edges whose reverse is not visible
    const edgeSet = new Set();
    for (const fi of visible) {
      const [a, b, c] = faces[fi].v;
      edgeSet.add(a + ',' + b); edgeSet.add(b + ',' + c); edgeSet.add(c + ',' + a);
    }
    const horizon = [];
    for (const fi of visible) {
      const [a, b, c] = faces[fi].v;
      for (const [x, y] of [[a, b], [b, c], [c, a]]) if (!edgeSet.has(y + ',' + x)) horizon.push([x, y]);
      faces[fi].alive = false;
    }
    for (const [x, y] of horizon) faces.push(makeFace(x, y, p));
  }

  const tris = faces.filter((f) => f.alive);
  return mergeCoplanar(points, tris, eps);
}

function mergeCoplanar(points, tris, eps) {
  // union-find over triangles sharing an edge with the same plane
  const parent = tris.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const edgeOwner = new Map();
  tris.forEach((t, i) => {
    const [a, b, c] = t.v;
    for (const [x, y] of [[a, b], [b, c], [c, a]]) edgeOwner.set(x + ',' + y, i);
  });
  tris.forEach((t, i) => {
    const [a, b, c] = t.v;
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const j = edgeOwner.get(y + ',' + x);
      if (j === undefined) continue;
      const u = tris[j];
      if (dot(t.n, u.n) > 1 - 1e-9 && Math.abs(t.d - u.d) < eps * 10) parent[find(i)] = find(j);
    }
  });
  const groups = new Map();
  tris.forEach((t, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(t);
  });

  const polys = [];
  for (const group of groups.values()) {
    const directed = new Map(); // from -> to for boundary edges
    const all = new Set();
    for (const t of group) {
      const [a, b, c] = t.v;
      for (const [x, y] of [[a, b], [b, c], [c, a]]) all.add(x + ',' + y);
    }
    for (const t of group) {
      const [a, b, c] = t.v;
      for (const [x, y] of [[a, b], [b, c], [c, a]]) if (!all.has(y + ',' + x)) directed.set(x, y);
    }
    const start = directed.keys().next().value;
    const loop = [start];
    let cur = directed.get(start);
    let guard = 0;
    while (cur !== start && guard++ < 10000) { loop.push(cur); cur = directed.get(cur); }
    // drop collinear points
    const clean = loop.filter((v, k) => {
      const prev = points[loop[(k - 1 + loop.length) % loop.length]];
      const next = points[loop[(k + 1) % loop.length]];
      const c = cross(sub(points[v], prev), sub(next, points[v]));
      return len(c) > eps * eps * 1e6;
    });
    polys.push(clean);
  }

  // reindex to used vertices
  const map = new Map();
  const vertices = [];
  const faces = polys.map((poly) => poly.map((v) => {
    if (!map.has(v)) { map.set(v, vertices.length); vertices.push(points[v].slice()); }
    return map.get(v);
  }));
  return { vertices, faces };
}
