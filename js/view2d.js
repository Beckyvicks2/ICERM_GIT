// 2D view of the flat net as inline SVG (pan with drag, zoom with wheel) and
// a standalone SVG export at a physical print scale.
//
// Net coordinates have y pointing up (seen from outside the polyhedron); SVG
// has y pointing down, so y is mirrored when drawing to keep faces unmirrored.

const NS = 'http://www.w3.org/2000/svg';

export class View2D {
  constructor(container) {
    this.container = container;
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'net-svg');
    container.appendChild(this.svg);
    this.onPick = null;
    this.view = null; // current viewBox [x, y, w, h]
    this._installPanZoom();
    new ResizeObserver(() => this._applyView()).observe(container);
  }

  /**
   * net: { faces2D }, mesh, tree; style: { colors, overlapping, showLabels, root }
   */
  render(mesh, tree, net, style) {
    this.mesh = mesh; this.tree = tree; this.net = net; this.style = style;
    const { faces2D } = net;
    let maxY = -Infinity, minX = Infinity, minY = Infinity, maxX = -Infinity;
    for (const [x, y] of faces2D.flat()) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    this.bounds = { minX, minY, maxX, maxY };
    const meanEdge = mesh.edgeLengths.reduce((a, b) => a + b, 0) / mesh.edgeLengths.length;
    this.svg.innerHTML = '';
    this.svg.appendChild(buildNetGroup(mesh, tree, net, { ...style, meanEdge, screen: true, maxY }));
    this.svg.querySelectorAll('polygon[data-face]').forEach((p) => {
      p.addEventListener('click', () => { if (!this._dragged && this.onPick) this.onPick(+p.dataset.face); });
    });
    const key = mesh.name + '|' + faces2D.length;
    if (this._fitKey !== key) { this._fitKey = key; this.fit(); } else this._applyView();
  }

  fit() {
    if (!this.bounds) return;
    const { minX, minY, maxX, maxY } = this.bounds;
    const w = maxX - minX, h = maxY - minY, pad = 0.06 * Math.max(w, h);
    // drawn y' = maxY - y, so the drawing spans y' in [0, h]
    this.view = [minX - pad, -pad, w + 2 * pad, h + 2 * pad];
    this._applyView();
  }

  _applyView() {
    if (!this.view) return;
    // keep aspect of the container so zoom feels uniform
    const cw = this.container.clientWidth || 1, ch = this.container.clientHeight || 1;
    let [x, y, w, h] = this.view;
    const a = cw / ch;
    if (w / h < a) { const nw = h * a; x -= (nw - w) / 2; w = nw; } else { const nh = w / a; y -= (nh - h) / 2; h = nh; }
    this.view = [x, y, w, h];
    this.svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  }

  _installPanZoom() {
    const svg = this.svg;
    svg.addEventListener('wheel', (e) => {
      if (!this.view) return;
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const [x, y, w, h] = this.view;
      const px = x + ((e.clientX - r.left) / r.width) * w, py = y + ((e.clientY - r.top) / r.height) * h;
      const k = Math.exp(e.deltaY * 0.0015);
      this.view = [px - (px - x) * k, py - (py - y) * k, w * k, h * k];
      this._applyView();
    }, { passive: false });
    let start = null;
    svg.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY, view: this.view.slice() }; this._dragged = false; });
    window.addEventListener('pointermove', (e) => {
      if (!start || !this.view) return;
      const r = svg.getBoundingClientRect();
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 3) this._dragged = true;
      if (!this._dragged) return;
      const [x, y, w, h] = start.view;
      this.view = [x - (dx / r.width) * w, y - (dy / r.height) * h, w, h];
      this._applyView();
    });
    window.addEventListener('pointerup', () => { start = null; setTimeout(() => { this._dragged = false; }, 0); });
  }

  /** Standalone SVG for printing/cutting. mmPerEdge = printed length of the mean edge. */
  exportSVG({ mmPerEdge = 25, fill = true, labels = false } = {}) {
    const { mesh, tree, net, style } = this;
    const meanEdge = mesh.edgeLengths.reduce((a, b) => a + b, 0) / mesh.edgeLengths.length;
    const k = mmPerEdge / meanEdge; // mm per net unit
    const { minX, minY, maxX, maxY } = this.bounds;
    const margin = 5; // mm
    const W = (maxX - minX) * k + 2 * margin, H = (maxY - minY) * k + 2 * margin;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('xmlns', NS);
    svg.setAttribute('width', `${W.toFixed(2)}mm`);
    svg.setAttribute('height', `${H.toFixed(2)}mm`);
    svg.setAttribute('viewBox', `0 0 ${W.toFixed(3)} ${H.toFixed(3)}`);
    const title = document.createElementNS(NS, 'title');
    title.textContent = `Net of ${mesh.name}`;
    svg.appendChild(title);
    const g = buildNetGroup(mesh, tree, net, {
      ...style, showLabels: labels, fillFaces: fill, meanEdge, screen: false, maxY,
      strokeCut: 0.35, strokeHinge: 0.25, dash: '2 1.2', fontSize: 0.22 * mmPerEdge,
    });
    g.setAttribute('transform', `translate(${margin - minX * k} ${margin}) scale(${k})`);
    // stroke widths and dashes are given in mm; compensate for the scale
    g.querySelectorAll('[stroke-width]').forEach((el) => el.setAttribute('stroke-width', (+el.getAttribute('stroke-width') / k).toString()));
    g.querySelectorAll('[stroke-dasharray]').forEach((el) => el.setAttribute('stroke-dasharray', el.getAttribute('stroke-dasharray').split(' ').map((v) => +v / k).join(' ')));
    g.querySelectorAll('text').forEach((el) => el.setAttribute('font-size', (0.22 * mmPerEdge / k).toString()));
    svg.appendChild(g);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
  }
}

/**
 * Faces (filled polygons), cut edges (solid, drawn on both sides of the cut),
 * hinge edges (dashed, drawn once) and optional face labels.
 */
function buildNetGroup(mesh, tree, net, o) {
  const { faces2D } = net;
  const Y = (y) => o.maxY - y;
  const g = document.createElementNS(NS, 'g');
  const gf = document.createElementNS(NS, 'g');
  const ge = document.createElementNS(NS, 'g');
  const gl = document.createElementNS(NS, 'g');
  faces2D.forEach((P, f) => {
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', P.map(([x, y]) => `${x.toFixed(6)},${Y(y).toFixed(6)}`).join(' '));
    const fillCol = o.highlightOverlaps && o.overlapping?.[f] ? '#e53935' : o.colors[f];
    poly.setAttribute('fill', o.fillFaces === false ? 'none' : fillCol);
    if (o.highlightOverlaps && o.overlapping?.[f]) poly.setAttribute('fill-opacity', '0.75');
    poly.setAttribute('stroke', 'none');
    if (o.screen) { poly.dataset.face = f; poly.setAttribute('class', 'net-face'); }
    gf.appendChild(poly);
  });
  const line = (p, q, cls) => {
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', p[0].toFixed(6)); l.setAttribute('y1', Y(p[1]).toFixed(6));
    l.setAttribute('x2', q[0].toFixed(6)); l.setAttribute('y2', Y(q[1]).toFixed(6));
    l.setAttribute('stroke', cls === 'cut' ? '#111' : '#666');
    l.setAttribute('stroke-linecap', 'round');
    if (o.screen) {
      l.setAttribute('vector-effect', 'non-scaling-stroke');
      l.setAttribute('stroke-width', cls === 'cut' ? '1.6' : '1');
      if (cls === 'hinge') l.setAttribute('stroke-dasharray', '5 4');
    } else {
      l.setAttribute('stroke-width', String(cls === 'cut' ? o.strokeCut : o.strokeHinge));
      if (cls === 'hinge') l.setAttribute('stroke-dasharray', o.dash);
    }
    l.setAttribute('class', cls);
    ge.appendChild(l);
  };
  faces2D.forEach((P, f) => {
    mesh.faceEdges[f].forEach((e, k) => {
      const p = P[k], q = P[(k + 1) % P.length];
      if (!tree.keep[e]) line(p, q, 'cut');
      else if (tree.parentEdge[f] === e) line(p, q, 'hinge');
    });
  });
  if (o.showLabels) {
    faces2D.forEach((P, f) => {
      const c = P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', c[0].toFixed(5)); t.setAttribute('y', Y(c[1]).toFixed(5));
      t.setAttribute('text-anchor', 'middle'); t.setAttribute('dominant-baseline', 'central');
      t.setAttribute('font-family', 'system-ui, sans-serif');
      t.setAttribute('font-size', String(o.meanEdge * 0.28));
      t.setAttribute('fill', f === o.root ? '#7a3e00' : '#222');
      if (f === o.root) t.setAttribute('font-weight', 'bold');
      t.textContent = String(f);
      gl.appendChild(t);
    });
  }
  // root marker: thick outline, drawn beneath the edge lines so folds stay visible
  if (o.screen && o.root != null) {
    const P = faces2D[o.root];
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', P.map(([x, y]) => `${x},${Y(y)}`).join(' '));
    poly.setAttribute('fill', 'none'); poly.setAttribute('stroke', '#ff8f00');
    poly.setAttribute('stroke-width', '5'); poly.setAttribute('vector-effect', 'non-scaling-stroke');
    poly.setAttribute('pointer-events', 'none');
    gf.appendChild(poly);
  }
  g.append(gf, ge, gl);
  return g;
}
