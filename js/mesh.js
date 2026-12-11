// Polyhedral surface with the adjacency data the unfolding code needs.
//
//   vertices[v]   = [x, y, z]
//   faces[f]      = [v0, v1, ...]   counter-clockwise seen from outside
//   edges[e]      = { a, b, faces: [f0, f1] }   (a < b)
//   faceEdges[f]  = [e0, e1, ...]   edge k joins faces[f][k] and faces[f][k+1]
//   normals[f], centroids[f], vertexEdges[v]

import { sub, cross, add, norm, len, dot, centroid, scale } from './vec.js';

export function buildMesh({ name, vertices, faces }, { normalize = true } = {}) {
  vertices = vertices.map((v) => v.slice());
  faces = faces.map((f) => f.slice());

  if (normalize) {
    // center on the vertex centroid, scale to circumradius 1
    const c = centroid(vertices);
    vertices = vertices.map((v) => sub(v, c));
    const r = Math.max(...vertices.map(len));
    vertices = vertices.map((v) => scale(v, 1 / r));
  }

  const edgeMap = new Map();
  const edges = [];
  const faceEdges = faces.map((f, fi) => f.map((a, k) => {
    const b = f[(k + 1) % f.length];
    const key = a < b ? a + ',' + b : b + ',' + a;
    let e = edgeMap.get(key);
    if (e === undefined) {
      e = edges.length;
      edges.push({ a: Math.min(a, b), b: Math.max(a, b), faces: [] });
      edgeMap.set(key, e);
    }
    edges[e].faces.push(fi);
    return e;
  }));

  const bad = edges.filter((e) => e.faces.length !== 2);
  if (bad.length) throw new Error(`Surface is not closed and manifold: ${bad.length} edge(s) are not shared by exactly two faces.`);

  const vertexEdges = vertices.map(() => []);
  edges.forEach((e, i) => { vertexEdges[e.a].push(i); vertexEdges[e.b].push(i); });

  const normals = faces.map((f) => polygonNormal(f.map((i) => vertices[i])));
  const centroids = faces.map((f) => centroid(f.map((i) => vertices[i])));

  const mesh = { name, vertices, faces, edges, faceEdges, vertexEdges, normals, centroids };
  mesh.euler = vertices.length - edges.length + faces.length;
  mesh.edgeLengths = edges.map((e) => len(sub(vertices[e.a], vertices[e.b])));
  return mesh;
}

/** Newell normal (robust for non-convex and slightly non-planar polygons). */
export function polygonNormal(pts) {
  let n = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    n = add(n, [(p[1] - q[1]) * (p[2] + q[2]), (p[2] - q[2]) * (p[0] + q[0]), (p[0] - q[0]) * (p[1] + q[1])]);
  }
  return norm(n);
}

/** The face across edge e from face f. */
export const otherFace = (mesh, e, f) => (mesh.edges[e].faces[0] === f ? mesh.edges[e].faces[1] : mesh.edges[e].faces[0]);

/**
 * Ear-clipping triangulation of a simple polygon given in 2D.
 * Returns index triples into pts. Works for non-convex faces.
 */
export function triangulate2D(pts) {
  const n = pts.length;
  if (n === 3) return [[0, 1, 2]];
  let area = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const idx = [...Array(n).keys()];
  if (area < 0) idx.reverse();
  const crossz = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => crossz(a, b, p) > 1e-14 && crossz(b, c, p) > 1e-14 && crossz(c, a, p) > 1e-14;
  const tris = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i - 1 + idx.length) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      const a = pts[i0], b = pts[i1], c = pts[i2];
      if (crossz(a, b, c) <= 1e-14) continue;
      if (idx.some((j) => j !== i0 && j !== i1 && j !== i2 && inTri(pts[j], a, b, c))) continue;
      tris.push([i0, i1, i2]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break; // degenerate polygon: fall back to a fan for the rest
  }
  if (idx.length > 3) for (let i = 1; i + 1 < idx.length; i++) tris.push([idx[0], idx[i], idx[i + 1]]);
  else tris.push(idx.slice());
  return tris;
}

/** Project a 3D face to 2D in its own plane (for triangulation). */
export function facePlaneCoords(pts, n) {
  const ref = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(n, ref));
  const v = cross(n, u);
  return pts.map((p) => [dot(p, u), dot(p, v)]);
}

/** Triangles (as vertex index triples into faces[f]) for every face. */
export function faceTriangles(mesh) {
  return mesh.faces.map((f, fi) => triangulate2D(facePlaneCoords(f.map((i) => mesh.vertices[i]), mesh.normals[fi])));
}
