// Overlap detection in the 2D net.
//
// Two faces overlap when their interiors intersect in a region of positive
// area. Touching along an edge or at a vertex is NOT an overlap. Faces are
// split into triangles (so non-convex faces work) and every triangle pair of
// two different faces is tested with the separating axis theorem: the
// triangles overlap iff on every one of their 6 edge normals the projected
// intervals overlap by more than a small tolerance eps.

export function findOverlaps(faces2D, triangles, relEps = 1e-7) {
  const F = faces2D.length;
  // tolerance relative to the size of the net
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const boxes = faces2D.map((f) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of f) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
    minX = Math.min(minX, a); minY = Math.min(minY, b); maxX = Math.max(maxX, c); maxY = Math.max(maxY, d);
    return [a, b, c, d];
  });
  const eps = relEps * Math.max(maxX - minX, maxY - minY, 1e-12);
  const tris = faces2D.map((f, fi) => triangles[fi].map((t) => t.map((k) => f[k])));

  const pairs = [];
  const overlapping = new Array(F).fill(false);
  for (let i = 0; i < F; i++) {
    for (let j = i + 1; j < F; j++) {
      const A = boxes[i], B = boxes[j];
      if (A[2] <= B[0] + eps || B[2] <= A[0] + eps || A[3] <= B[1] + eps || B[3] <= A[1] + eps) continue;
      if (tris[i].some((ta) => tris[j].some((tb) => trianglesOverlap(ta, tb, eps)))) {
        pairs.push([i, j]);
        overlapping[i] = overlapping[j] = true;
      }
    }
  }
  return { pairs, overlapping, count: overlapping.filter(Boolean).length };
}

export function trianglesOverlap(A, B, eps) {
  for (const T of [A, B]) {
    for (let k = 0; k < 3; k++) {
      const p = T[k], q = T[(k + 1) % 3];
      let nx = q[1] - p[1], ny = p[0] - q[0];
      const l = Math.hypot(nx, ny);
      if (l < 1e-15) continue;
      nx /= l; ny /= l;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of A) { const d = v[0] * nx + v[1] * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const v of B) { const d = v[0] * nx + v[1] * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (Math.min(a1, b1) - Math.max(a0, b0) <= eps) return false; // separating axis
    }
  }
  return true;
}
