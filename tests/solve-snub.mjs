// Solves the (R, theta) snub parameters so all edges are equal. Run: node tests/solve-snub.mjs
import { _internal } from '../js/polyhedra.js';
const { hull, snub, cubePts, dodecaPts } = _internal;
function spread(base, R, t, F) {
  let p; try { p = snub(base, R, t); } catch { return 1e9; }
  if (p.faces.length !== F) return 1e9;
  const L = [];
  for (const f of p.faces) for (let k = 0; k < f.length; k++) {
    const a = p.vertices[f[k]], b = p.vertices[f[(k + 1) % f.length]];
    L.push(Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]));
  }
  const mn = Math.min(...L), mx = Math.max(...L);
  return (mx - mn) / mn;
}
function nm(f, x0, step) {
  let s = [x0, [x0[0]+step, x0[1]], [x0[0], x0[1]+step]].map(x => ({x, v: f(x)}));
  for (let it = 0; it < 4000; it++) {
    s.sort((a, b) => a.v - b.v);
    const c = [(s[0].x[0]+s[1].x[0])/2, (s[0].x[1]+s[1].x[1])/2];
    const r = [2*c[0]-s[2].x[0], 2*c[1]-s[2].x[1]]; const fr = f(r);
    if (fr < s[0].v) { const e = [3*c[0]-2*s[2].x[0], 3*c[1]-2*s[2].x[1]]; const fe = f(e); s[2] = fe < fr ? {x:e,v:fe} : {x:r,v:fr}; }
    else if (fr < s[1].v) s[2] = {x:r, v:fr};
    else { const k = [(c[0]+s[2].x[0])/2, (c[1]+s[2].x[1])/2]; const fk = f(k);
      if (fk < s[2].v) s[2] = {x:k,v:fk}; else s = s.map(p => ({x:[(p.x[0]+s[0].x[0])/2,(p.x[1]+s[0].x[1])/2]})).map(p=>({x:p.x,v:f(p.x)})); }
  }
  s.sort((a, b) => a.v - b.v); return s[0];
}
for (const [name, pts, F] of [['cube', cubePts(), 38], ['dodeca', dodecaPts(), 92]]) {
  const base = hull(pts);
  let best = null;
  for (let R = 1; R < 3; R += 0.1) for (let t = 0.05; t < 0.6; t += 0.05) {
    const v = spread(base, R, t, F); if (!best || v < best.v) best = {x:[R,t], v};
  }
  const r = nm(x => spread(base, x[0], x[1], F), best.x, 0.02);
  console.log(name, r.x.map(v => v.toFixed(10)), r.v);
}
