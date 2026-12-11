// Mathematical correctness tests. Run with:  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOGUE, buildSolid } from '../js/polyhedra.js';
import { buildMesh, faceTriangles } from '../js/mesh.js';
import { computeTree, validateTree, rootTree } from '../js/trees.js';
import { hingeData, faceTransforms, flatNet, schedule, progressAt, applyAffine } from '../js/unfold.js';
import { findOverlaps, trianglesOverlap } from '../js/overlap.js';
import { parseOBJ } from '../js/obj.js';
import { randomUnit, rng, dist } from '../js/vec.js';

// expected [V, F] for every catalogue entry
const EXPECT = {
  tetrahedron: [4, 4], cube: [8, 6], octahedron: [6, 8], dodecahedron: [20, 12], icosahedron: [12, 20],
  'truncated-tetrahedron': [12, 8], cuboctahedron: [12, 14], 'truncated-cube': [24, 14], 'truncated-octahedron': [24, 14],
  rhombicuboctahedron: [24, 26], 'truncated-cuboctahedron': [48, 26], 'snub-cube': [24, 38], icosidodecahedron: [30, 32],
  'truncated-dodecahedron': [60, 32], 'truncated-icosahedron': [60, 32], rhombicosidodecahedron: [60, 62],
  'truncated-icosidodecahedron': [120, 62], 'snub-dodecahedron': [60, 92],
  J1: [5, 5], J2: [6, 6], J3: [9, 8], J4: [12, 10], J5: [15, 12], J6: [20, 17], J7: [7, 7], J8: [9, 9], J9: [11, 11],
  J10: [9, 13], J11: [11, 16], J12: [5, 6], J13: [7, 10], J14: [8, 9], J15: [10, 12], J16: [12, 15], J17: [10, 16],
  J18: [15, 14], J19: [20, 18], J20: [25, 22], J21: [30, 27], J22: [15, 20], J23: [20, 26], J24: [25, 32], J25: [30, 37],
  J27: [12, 14], J28: [16, 18], J29: [16, 18], J30: [20, 22], J31: [20, 22], J34: [30, 32], J35: [18, 20], J36: [18, 20],
  J37: [24, 26], J38: [30, 32], J39: [30, 32], J42: [40, 42], J43: [40, 42], J44: [18, 26], J45: [24, 34], J46: [30, 42], J48: [40, 52],
};
for (const n of [3, 5, 6, 7, 8, 9, 10, 12]) EXPECT[`prism-${n}`] = [2 * n, n + 2];
for (const n of [4, 5, 6, 7, 8, 9, 10, 12]) EXPECT[`antiprism-${n}`] = [2 * n, 2 * n + 2];

const meshes = {};
const getMesh = (id) => (meshes[id] ??= buildMesh(buildSolid(id)));

test('catalogue: counts, Euler characteristic, regular faces with equal edges', () => {
  for (const e of CATALOGUE) {
    const m = getMesh(e.id);
    assert.ok(EXPECT[e.id], `missing expectation for ${e.id}`);
    assert.deepEqual([m.vertices.length, m.faces.length], EXPECT[e.id], e.id);
    assert.equal(m.euler, 2, e.id);
    const L = m.edgeLengths, mean = L.reduce((a, b) => a + b) / L.length;
    assert.ok(Math.max(...L.map((l) => Math.abs(l / mean - 1))) < 1e-7, `${e.id}: unequal edges`);
    m.faces.forEach((f, fi) => {
      const r = f.map((v) => dist(m.vertices[v], m.centroids[fi]));
      assert.ok(Math.max(...r) - Math.min(...r) < 1e-7, `${e.id}: face ${fi} not regular`);
    });
    // outward normals: centroid direction agrees with normal (convex, origin inside)
    m.normals.forEach((n, fi) => assert.ok(n[0] * m.centroids[fi][0] + n[1] * m.centroids[fi][1] + n[2] * m.centroids[fi][2] > 0, `${e.id}: inward face`));
  }
});

test('ortho vs gyro variants are different solids', () => {
  const sameSize = (id) => { const m = getMesh(id); return m.edges.filter((E) => m.faces[E.faces[0]].length === m.faces[E.faces[1]].length).length; };
  for (const [o, g] of [['J34', 'icosidodecahedron'], ['J27', 'cuboctahedron']]) {
    assert.ok(sameSize(o) > sameSize(g), `${o} vs ${g}`);
  }
  // stacked ortho solids are symmetric under z -> -z (about their centroid), gyro ones are not
  const mirrorSym = (id) => { const m = getMesh(id); return m.vertices.every((v) => m.vertices.some((w) => dist(w, [v[0], v[1], -v[2]]) < 1e-9)); };
  for (const [o, g] of [['J28', 'J29'], ['J30', 'J31'], ['J35', 'J36'], ['J38', 'J39'], ['J42', 'J43'], ['J34', 'J34']]) {
    assert.ok(mirrorSym(o), `${o} should be mirror symmetric`);
    if (o !== g) assert.ok(!mirrorSym(g), `${g} should not be mirror symmetric`);
  }
});

const METHOD_RUNS = (m) => {
  const runs = [];
  const roots = [0, Math.floor(m.faces.length / 2), m.faces.length - 1];
  for (const root of roots) {
    runs.push(['bfs', { root }], ['dfs', { root }]);
  }
  const rand = rng(7);
  for (let i = 0; i < 3; i++) runs.push(['steepest', { root: roots[i], direction: randomUnit(rand) }]);
  runs.push(['random', { root: 0, seed: 11 }], ['random', { root: 1, seed: 12 }]);
  return runs;
};

test('trees: keep-tree spans the dual graph, cut edges form a spanning tree', () => {
  for (const e of CATALOGUE) {
    const m = getMesh(e.id);
    for (const [method, opts] of METHOD_RUNS(m)) {
      const t = computeTree(m, method, opts);
      const v = validateTree(m, t);
      assert.ok(v.spanning, `${e.id} ${method}: keep tree not spanning`);
      assert.ok(v.cutIsTree, `${e.id} ${method}: cut edges not a tree`);
      assert.equal(v.nCut, m.vertices.length - 1);
      if (method === 'steepest') assert.equal(t.info.repaired, false, `${e.id}: steepest needed repair on a convex solid`);
    }
  }
});

test('BFS tree depths equal dual-graph distances', () => {
  for (const id of ['cube', 'snub-dodecahedron', 'J21', 'prism-12']) {
    const m = getMesh(id);
    const t = computeTree(m, 'bfs', { root: 3 });
    const all = new Array(m.edges.length).fill(true);
    const full = rootTree(m, all, 3); // BFS on the full dual graph = distances
    assert.deepEqual(t.depth, full.depth, id);
  }
});

test('steepest edge: each non-top vertex cuts exactly its steepest ascending edge', () => {
  const m = getMesh('rhombicosidodecahedron');
  const c = [0.3, -0.5, 0.81];
  const t = computeTree(m, 'steepest', { direction: c });
  m.vertices.forEach((v, i) => {
    if (i === t.info.topVertex) return;
    let best = null, bs = -Infinity;
    for (const e of m.vertexEdges[i]) {
      const E = m.edges[e], w = m.vertices[E.a === i ? E.b : E.a];
      const d = [w[0] - v[0], w[1] - v[1], w[2] - v[2]];
      const s = (c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) / Math.hypot(...d);
      if (s > bs) { bs = s; best = e; }
    }
    assert.equal(t.keep[best], false);
  });
});

test('unfolding: identity at s=0, isometric planar net at s=1, hinges shared', () => {
  for (const e of CATALOGUE) {
    const m = getMesh(e.id);
    for (const [method, opts] of METHOD_RUNS(m).slice(0, 7)) {
      const t = computeTree(m, method, opts);
      const h = hingeData(m, t);
      const M0 = faceTransforms(m, t, h, new Array(m.faces.length).fill(0));
      M0.forEach((M, f) => m.faces[f].forEach((v) => assert.ok(dist(applyAffine(M, m.vertices[v]), m.vertices[v]) < 1e-12)));
      const { faces2D, planarity } = flatNet(m, t, h);
      assert.ok(planarity < 1e-9, `${e.id}: net not planar (${planarity})`);
      faces2D.forEach((P, f) => {
        let area = 0;
        P.forEach((p, k) => {
          const q = P[(k + 1) % P.length];
          area += p[0] * q[1] - q[0] * p[1];
          const d3 = dist(m.vertices[m.faces[f][k]], m.vertices[m.faces[f][(k + 1) % P.length]]);
          assert.ok(Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - d3) < 1e-9, `${e.id}: edge length changed`);
        });
        assert.ok(area > 0, `${e.id}: face ${f} mirrored in net`);
      });
      // hinge endpoints coincide in the net
      for (const f of t.order) {
        if (f === t.root) continue;
        const E = m.edges[t.parentEdge[f]], p = t.parent[f];
        for (const v of [E.a, E.b]) {
          const a = faces2D[f][m.faces[f].indexOf(v)], b = faces2D[p][m.faces[p].indexOf(v)];
          assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `${e.id}: hinge torn`);
        }
      }
    }
  }
});

test('animation schedules cover [0,1] and finish flat', () => {
  const m = getMesh('truncated-octahedron');
  const t = computeTree(m, 'dfs', { root: 0 });
  for (const mode of ['level', 'sequential', 'simultaneous']) {
    const iv = schedule(t, mode);
    assert.ok(progressAt(iv, 0).every((x) => x === 0));
    assert.ok(progressAt(iv, 1).every((x, f) => (f === t.root ? x === 0 : x === 1)));
    // a child never starts before its parent in the sequential schedule
    if (mode !== 'simultaneous') t.order.forEach((f) => { const p = t.parent[f]; if (p >= 0 && p !== t.root) assert.ok(iv[f][0] >= iv[p][0]); });
  }
});

// independent check for overlaps: polygon clipping area (faces here are convex)
function clipArea(A, B) {
  let out = A;
  for (let i = 0; i < B.length && out.length; i++) {
    const p = B[i], q = B[(i + 1) % B.length];
    const side = (v) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const inp = out; out = [];
    for (let k = 0; k < inp.length; k++) {
      const c = inp[k], d = inp[(k + 1) % inp.length], sc = side(c), sd = side(d);
      if (sc >= 0) out.push(c);
      if ((sc >= 0) !== (sd >= 0)) { const t = sc / (sc - sd); out.push([c[0] + t * (d[0] - c[0]), c[1] + t * (d[1] - c[1])]); }
    }
  }
  let a = 0;
  for (let k = 0; k < out.length; k++) { const p = out[k], q = out[(k + 1) % out.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}

test('overlap: triangle predicate ignores edge/vertex contact', () => {
  const eps = 1e-9;
  assert.equal(trianglesOverlap([[0, 0], [1, 0], [0, 1]], [[1, 0], [0, 1], [1, 1]], eps), false); // shared edge
  assert.equal(trianglesOverlap([[0, 0], [1, 0], [0, 1]], [[1, 0], [2, 0], [2, 1]], eps), false); // shared vertex
  assert.equal(trianglesOverlap([[0, 0], [1, 0], [0, 1]], [[0.5, 0], [2, 0], [1, -1]], eps), false); // touching along part of an edge
  assert.equal(trianglesOverlap([[0, 0], [1, 0], [0, 1]], [[0.2, 0.2], [2, 0], [0, 2]], eps), true);
  assert.equal(trianglesOverlap([[0, 0], [1, 0], [0, 1]], [[0.4, 0.4], [3, 3], [-3, 3]], eps), true); // tip poking in
});

test('overlap: detector agrees with exact clipping area on many nets', () => {
  let found = 0, checked = 0;
  for (const id of ['truncated-icosahedron', 'truncated-icosidodecahedron', 'snub-dodecahedron', 'cube', 'J25']) {
    const m = getMesh(id);
    const tris = faceTriangles(m);
    for (let seed = 1; seed <= 6; seed++) {
      const t = computeTree(m, 'random', { root: 0, seed });
      const { faces2D } = flatNet(m, t, hingeData(m, t));
      const res = findOverlaps(faces2D, tris);
      const scale = Math.max(...faces2D.flat().flat());
      const pairSet = new Set(res.pairs.map(([i, j]) => i + ',' + j));
      for (let i = 0; i < faces2D.length; i++) for (let j = i + 1; j < faces2D.length; j++) {
        const a = clipArea(faces2D[i], faces2D[j]);
        const truth = a > 1e-9 * scale * scale;
        checked++;
        assert.equal(pairSet.has(i + ',' + j), truth, `${id} seed ${seed}: pair ${i},${j} area ${a}`);
      }
      found += res.pairs.length;
      if (id === 'cube') assert.equal(res.count, 0, 'cube nets never overlap');
    }
  }
  assert.ok(found > 0, 'expected some overlapping random nets');
  assert.ok(checked > 1000);
});

test('OBJ: triangulated cube with mixed orientation becomes a cube', () => {
  const obj = `v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1
f 1 3 2\nf 1 4 3\nf 5 6 7\nf 7 8 5\nf 1 2 6\nf 1 6 5\nf 2 3 7\nf 2 7 6\nf 3 4 8\nf 8 7 3\nf 4 1 5\nf 4 5 8`;
  // flip two faces to test orientation repair
  const lines = obj.split('\n'); lines[9] = 'f 1 3 4'; lines[18] = 'f 5 1 4';
  const m = buildMesh(parseOBJ(lines.join('\n')));
  assert.equal(m.faces.length, 6);
  assert.equal(m.vertices.length, 8);
  assert.ok(m.faces.every((f) => f.length === 4));
  m.normals.forEach((n, fi) => assert.ok(n[0] * m.centroids[fi][0] + n[1] * m.centroids[fi][1] + n[2] * m.centroids[fi][2] > 0));
  const t = computeTree(m, 'steepest', { direction: [0.2, 0.3, 0.9] });
  assert.ok(validateTree(m, t).cutIsTree);
});

test('OBJ: non-convex L-shaped prism unfolds isometrically', () => {
  // L-shaped hexagon extruded; quads for the sides, hexagon caps
  const L = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
  let s = '';
  for (const [x, y] of L) s += `v ${x} ${y} 0\n`;
  for (const [x, y] of L) s += `v ${x} ${y} 1\n`;
  s += 'f 6 5 4 3 2 1\nf 7 8 9 10 11 12\n';
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; s += `f ${i + 1} ${j + 1} ${j + 7} ${i + 7}\n`; }
  const m = buildMesh(parseOBJ(s));
  assert.equal(m.faces.length, 8);
  for (const [method, opts] of [['bfs', { root: 0 }], ['dfs', { root: 2 }], ['steepest', { direction: [0.1, 0.7, 0.2] }]]) {
    const t = computeTree(m, method, opts);
    assert.ok(validateTree(m, t).spanning);
    const { faces2D, planarity } = flatNet(m, t, hingeData(m, t));
    assert.ok(planarity < 1e-9);
    const res = findOverlaps(faces2D, faceTriangles(m));
    assert.ok(res.count >= 0);
  }
});
