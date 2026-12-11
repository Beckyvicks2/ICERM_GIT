// Cut-tree / keep-tree generation.
//
// The keep-tree is a spanning tree of the dual graph (faces = nodes, edges of
// the polyhedron = dual edges). Its edges are the hinges (folds) of the net.
// For a surface of genus 0 the remaining edges (the cut set) form a spanning
// tree of the vertex-edge graph: the cut-tree. Every method returns
// keep[e] (true = hinge) and the keep-tree rooted at `root`.
//
// Methods (after W. Schlickenrieder, "Nets of Polyhedra", TU Berlin 1997):
//   bfs      - breadth-first search of the dual graph from the root face
//   dfs      - depth-first search of the dual graph from the root face
//   steepest - steepest-edge cut tree: for direction c, every vertex except
//              the c-maximal one cuts its edge of steepest ascent
//              max over neighbours w of  c.(w - v) / |w - v|
//   random   - uniformly random spanning tree of the dual graph (Wilson)

import { sub, dot, len, rng } from './vec.js';
import { otherFace } from './mesh.js';

export const METHODS = [
  { id: 'bfs', name: 'Breadth-first search (BFS)', usesRoot: true },
  { id: 'dfs', name: 'Depth-first search (DFS)', usesRoot: true },
  { id: 'steepest', name: 'Steepest edge', usesDirection: true },
  { id: 'random', name: 'Random spanning tree (extra)', usesSeed: true },
];

export function computeTree(mesh, method, opts = {}) {
  const root = opts.root ?? 0;
  let keep, info = {};
  switch (method) {
    case 'bfs': keep = bfsKeep(mesh, root); break;
    case 'dfs': keep = dfsKeep(mesh, root); break;
    case 'steepest': ({ keep, info } = steepestKeep(mesh, opts.direction ?? [0, 0, 1])); break;
    case 'random': keep = randomKeep(mesh, opts.seed ?? 1); break;
    default: throw new Error('Unknown method ' + method);
  }
  return { keep, ...rootTree(mesh, keep, root), info };
}

function bfsKeep(mesh, root) {
  const keep = new Array(mesh.edges.length).fill(false);
  const seen = new Array(mesh.faces.length).fill(false);
  seen[root] = true;
  const queue = [root];
  for (let qi = 0; qi < queue.length; qi++) {
    const f = queue[qi];
    for (const e of mesh.faceEdges[f]) {
      const g = otherFace(mesh, e, f);
      if (!seen[g]) { seen[g] = true; keep[e] = true; queue.push(g); }
    }
  }
  return keep;
}

function dfsKeep(mesh, root) {
  // iterative version of: visit(f) { for e in edges(f): if g unseen: keep e, visit(g) }
  const keep = new Array(mesh.edges.length).fill(false);
  const seen = new Array(mesh.faces.length).fill(false);
  seen[root] = true;
  const stack = [{ f: root, k: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const fe = mesh.faceEdges[top.f];
    if (top.k >= fe.length) { stack.pop(); continue; }
    const e = fe[top.k++];
    const g = otherFace(mesh, e, top.f);
    if (!seen[g]) { seen[g] = true; keep[e] = true; stack.push({ f: g, k: 0 }); }
  }
  return keep;
}

function steepestKeep(mesh, c) {
  const V = mesh.vertices;
  const cut = new Array(mesh.edges.length).fill(false);
  let top = 0;
  V.forEach((v, i) => { if (dot(v, c) > dot(V[top], c)) top = i; });
  let localMax = 0;
  V.forEach((v, i) => {
    if (i === top) return;
    let best = -1, bestS = -Infinity;
    for (const e of mesh.vertexEdges[i]) {
      const E = mesh.edges[e];
      const w = V[E.a === i ? E.b : E.a];
      const d = sub(w, v);
      const s = dot(c, d) / len(d);
      if (s > bestS) { bestS = s; best = e; }
    }
    if (bestS <= 0) localMax++; // only possible for non-convex surfaces
    cut[best] = true;
  });
  // The complement of the cut tree is the keep tree for convex polyhedra. For
  // non-convex input the cut set may contain a cycle; then take the spanning
  // tree of the dual that keeps as many non-cut edges as possible.
  const keep = maxSpanningDual(mesh, (e) => (cut[e] ? 0 : 1));
  const repaired = keep.some((k, e) => k === cut[e]);
  return { keep, info: { topVertex: top, localMaxima: localMax, repaired } };
}

/** Kruskal on the dual graph with the given weight (higher = preferred), stable by edge index. */
export function maxSpanningDual(mesh, weight) {
  const order = mesh.edges.map((_, e) => e).sort((x, y) => weight(y) - weight(x) || x - y);
  const parent = mesh.faces.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const keep = new Array(mesh.edges.length).fill(false);
  for (const e of order) {
    const [f, g] = mesh.edges[e].faces;
    const a = find(f), b = find(g);
    if (a !== b) { parent[a] = b; keep[e] = true; }
  }
  return keep;
}

function randomKeep(mesh, seed) {
  // Wilson's algorithm: loop-erased random walks give a uniform spanning tree.
  const rand = rng(seed);
  const F = mesh.faces.length;
  const inTree = new Array(F).fill(false);
  const next = new Array(F).fill(-1);
  const nextEdge = new Array(F).fill(-1);
  inTree[Math.floor(rand() * F)] = true;
  for (let s = 0; s < F; s++) {
    let u = s;
    while (!inTree[u]) {
      const fe = mesh.faceEdges[u];
      const e = fe[Math.floor(rand() * fe.length)];
      next[u] = otherFace(mesh, e, u); nextEdge[u] = e;
      u = next[u];
    }
    u = s;
    while (!inTree[u]) { inTree[u] = true; u = next[u]; }
  }
  // final pointers of all non-root faces form the tree (the root has no pointer)
  const keep = new Array(mesh.edges.length).fill(false);
  for (let f = 0; f < F; f++) if (nextEdge[f] >= 0) keep[nextEdge[f]] = true;
  return keep;
}

/**
 * Root the keep-tree at `root`: parent face, hinge edge, children, BFS order
 * and depth for every face.
 */
export function rootTree(mesh, keep, root) {
  const F = mesh.faces.length;
  const parent = new Array(F).fill(-1);
  const parentEdge = new Array(F).fill(-1);
  const depth = new Array(F).fill(-1);
  const children = mesh.faces.map(() => []);
  const order = [root];
  depth[root] = 0;
  for (let qi = 0; qi < order.length; qi++) {
    const f = order[qi];
    for (const e of mesh.faceEdges[f]) {
      if (!keep[e]) continue;
      const g = otherFace(mesh, e, f);
      if (depth[g] >= 0) continue;
      depth[g] = depth[f] + 1; parent[g] = f; parentEdge[g] = e;
      children[f].push(g); order.push(g);
    }
  }
  return { root, parent, parentEdge, depth, children, order, maxDepth: Math.max(...depth) };
}

/** Validation used by tests and the info panel. */
export function validateTree(mesh, tree) {
  const F = mesh.faces.length;
  const nKeep = tree.keep.filter(Boolean).length;
  const spanning = tree.order.length === F && nKeep === F - 1;
  // cut edges form a spanning tree of the vertex graph (genus 0 only)
  const parent = mesh.vertices.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  let cycles = 0, nCut = 0;
  mesh.edges.forEach((E, e) => {
    if (tree.keep[e]) return;
    nCut++;
    const a = find(E.a), b = find(E.b);
    if (a === b) cycles++; else parent[a] = b;
  });
  const comps = new Set(mesh.vertices.map((_, i) => find(i))).size;
  return { spanning, nKeep, nCut, cutIsTree: cycles === 0 && comps === 1 };
}
