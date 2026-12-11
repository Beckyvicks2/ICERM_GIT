// App wiring: UI state -> mesh -> keep-tree -> hinges -> net/overlaps -> views.

import { CATALOGUE, buildSolid } from './polyhedra.js';
import { buildMesh, faceTriangles } from './mesh.js';
import { METHODS, computeTree, validateTree } from './trees.js';
import { hingeData, faceTransforms, flatNet, schedule, progressAt, SCHEDULES } from './unfold.js';
import { findOverlaps } from './overlap.js';
import { parseOBJ } from './obj.js';
import { rng, randomUnit, norm } from './vec.js';
import { View3D, download } from './view3d.js';
import { View2D } from './view2d.js';

const $ = (id) => document.getElementById(id);

const TYPE_COLORS = { 3: '#f2c14e', 4: '#5da9e9', 5: '#7bc47f', 6: '#f78154', 7: '#c3a3e6', 8: '#b084cc', 9: '#e6a0c4', 10: '#4dccbd', 12: '#f4a259' };
const UNIFORM = '#9ecae1';

const state = {
  solidId: 'cube',
  uploaded: null,      // {name, vertices, faces} from an OBJ
  method: 'steepest',
  root: 0,
  direction: norm([0.31, 0.42, 0.85]),
  seed: 1,
  schedule: 'level',
  T: 0,
  playing: false,
  speed: 1,
};
let mesh, tree, hinges, intervals, net, overlaps, tris;
let view3d, view2d;

/** Optional URL parameters, e.g. ?solid=snub-cube&method=bfs&root=3&t=0.5&schedule=sequential&seed=4&dir=0,0,1 */
function readParams() {
  const q = new URLSearchParams(location.search || location.hash.slice(1));
  if (q.has('solid') && CATALOGUE.some((e) => e.id === q.get('solid'))) state.solidId = q.get('solid');
  if (q.has('method') && METHODS.some((m) => m.id === q.get('method'))) state.method = q.get('method');
  if (q.has('schedule') && SCHEDULES.some((m) => m.id === q.get('schedule'))) state.schedule = q.get('schedule');
  if (q.has('seed')) state.seed = Math.max(1, parseInt(q.get('seed'), 10) || 1);
  if (q.has('dir')) { const d = q.get('dir').split(',').map(Number); if (d.length === 3 && d.every(Number.isFinite) && Math.hypot(...d) > 0) state.direction = norm(d); }
  return { root: q.has('root') ? parseInt(q.get('root'), 10) : null, t: q.has('t') ? Math.min(1, Math.max(0, +q.get('t'))) : null };
}

function init() {
  const params = readParams();
  // solid list grouped by family
  const sel = $('solid');
  const groups = {};
  for (const e of CATALOGUE) (groups[e.group] ??= []).push(e);
  for (const [g, list] of Object.entries(groups)) {
    const og = document.createElement('optgroup');
    og.label = g;
    for (const e of list) og.appendChild(new Option(e.name, e.id));
    sel.appendChild(og);
  }
  sel.value = state.solidId;
  for (const m of METHODS) $('method').appendChild(new Option(m.name, m.id));
  $('method').value = state.method;
  for (const s of SCHEDULES) $('schedule').appendChild(new Option(s.name, s.id));
  $('schedule').value = state.schedule;
  setDirInputs();

  view3d = new View3D($('view3d'));
  view2d = new View2D($('view2d'));
  view3d.onPick = view2d.onPick = (f) => { state.root = f; $('root').value = f; rebuildTree(); };

  sel.addEventListener('change', () => { state.solidId = sel.value; state.uploaded = null; removeUploadOption(); loadSolid(); });
  $('obj-file').addEventListener('change', onUpload);
  $('method').addEventListener('change', () => { state.method = $('method').value; rebuildTree(); });
  $('root').addEventListener('change', () => {
    const v = Math.max(0, Math.min(mesh.faces.length - 1, Math.round(+$('root').value || 0)));
    state.root = v; $('root').value = v; rebuildTree();
  });
  for (const id of ['dir-x', 'dir-y', 'dir-z']) $(id).addEventListener('change', () => {
    const d = [+$('dir-x').value, +$('dir-y').value, +$('dir-z').value];
    if (Math.hypot(...d) < 1e-9) { setDirInputs(); return; }
    state.direction = norm(d); rebuildTree();
  });
  $('dir-random').addEventListener('click', () => {
    state.direction = randomUnit(rng((Math.random() * 2 ** 32) >>> 0));
    setDirInputs(); rebuildTree();
  });
  $('dir-show').addEventListener('change', updateArrow);
  $('seed').addEventListener('change', () => { state.seed = Math.max(1, Math.round(+$('seed').value || 1)); rebuildTree(); });
  $('seed-random').addEventListener('click', () => { state.seed = 1 + Math.floor(Math.random() * 1e6); $('seed').value = state.seed; rebuildTree(); });
  $('schedule').addEventListener('change', () => { state.schedule = $('schedule').value; intervals = schedule(tree, state.schedule); applyT(); });
  $('speed').addEventListener('input', () => { state.speed = +$('speed').value; });
  for (const id of ['colors', 'show-overlap', 'show-labels']) $(id).addEventListener('change', restyle);
  $('show-cut').addEventListener('change', () => view3d.setEdgeStyle(tree.keep, $('show-cut').checked));
  $('show-keep').addEventListener('change', () => view3d.setKeepTreeVisible($('show-keep').checked));

  $('slider').addEventListener('input', () => { state.playing = false; updatePlayBtn(); state.T = +$('slider').value / 1000; applyT(); });
  $('btn-play').addEventListener('click', togglePlay);
  $('btn-fold').addEventListener('click', () => { state.playing = false; updatePlayBtn(); state.T = 0; applyT(); });
  $('btn-flat').addEventListener('click', () => { state.playing = false; updatePlayBtn(); state.T = 1; applyT(); });
  $('btn-fit').addEventListener('click', () => fit3D(false));
  $('btn-fit2d').addEventListener('click', () => view2d.fit());
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement?.tagName)) { e.preventDefault(); togglePlay(); }
  });

  $('export-svg').addEventListener('click', () => {
    const svg = view2d.exportSVG({ mmPerEdge: Math.max(1, +$('mm').value || 25), fill: $('svg-fill').checked, labels: $('svg-labels').checked });
    download(new Blob([svg], { type: 'image/svg+xml' }), `${fileBase()}-net.svg`);
  });
  $('export-png').addEventListener('click', () => view3d.exportPNG(`${fileBase()}-3d.png`, $('png-transparent').checked));
  $('toggle-help').addEventListener('click', () => $('help').showModal());

  $('seed').value = state.seed;
  // handle for debugging and the browser smoke test (tests/smoke.md)
  window.unfolder = { state, get mesh() { return mesh; }, get tree() { return tree; }, get overlaps() { return overlaps; }, view2d, view3d };
  loadSolid();
  if (params.root != null && params.root >= 0 && params.root < mesh.faces.length) { state.root = params.root; $('root').value = params.root; rebuildTree(true); }
  if (params.t != null) { state.T = params.t; applyT(); }
  requestAnimationFrame(tick);
}

function fileBase() {
  const m = { bfs: 'bfs', dfs: 'dfs', steepest: 'steepest', random: `random${state.seed}` }[state.method];
  return `${mesh.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + m;
}

function setDirInputs() {
  ['dir-x', 'dir-y', 'dir-z'].forEach((id, i) => { $(id).value = state.direction[i].toFixed(3); });
}

function showError(msg) {
  const el = $('error');
  el.textContent = msg; el.hidden = false;
  clearTimeout(showError.t);
  showError.t = setTimeout(() => { el.hidden = true; }, 6000);
}

// ---------- pipeline ----------
function loadSolid() {
  try {
    const src = state.uploaded ?? buildSolid(state.solidId);
    mesh = buildMesh(src);
  } catch (err) {
    showError(err.message); return;
  }
  tris = faceTriangles(mesh);
  state.root = 0;
  $('root').max = mesh.faces.length - 1;
  $('root').value = 0;
  const counts = {};
  mesh.faces.forEach((f) => { counts[f.length] = (counts[f.length] || 0) + 1; });
  const types = Object.entries(counts).map(([n, c]) => `${c}×${n}-gon`).join(', ');
  $('solid-info').innerHTML = `V = ${mesh.vertices.length}, E = ${mesh.edges.length}, F = ${mesh.faces.length}<br>${types}` +
    (mesh.euler !== 2 ? `<br><span class="warn">Euler characteristic ${mesh.euler} ≠ 2: not a sphere, so the cut edges cannot form a tree.</span>` : '');
  rebuildTree(true);
}

function rebuildTree(refit = false) {
  updateMethodControls();
  tree = computeTree(mesh, state.method, { root: state.root, direction: state.direction, seed: state.seed });
  hinges = hingeData(mesh, tree);
  intervals = schedule(tree, state.schedule);
  net = flatNet(mesh, tree, hinges);
  overlaps = findOverlaps(net.faces2D, tris);

  const v = validateTree(mesh, tree);
  const leaves = tree.children.filter((c, f) => c.length === 0 && f !== tree.root).length;
  const meanEdge = mesh.edgeLengths.reduce((a, b) => a + b, 0) / mesh.edgeLengths.length;
  const cutLen = mesh.edgeLengths.reduce((s, l, e) => s + (tree.keep[e] ? 0 : l), 0) / meanEdge;
  let html = `Keep-tree: ${v.nKeep} hinges, depth ${tree.maxDepth}, ${leaves} leaves<br>` +
    `Cut-tree: ${v.nCut} edges, length ${cutLen.toFixed(2)} (mean edge = 1)` + (v.cutIsTree ? '' : ' <span class="warn">(not a tree)</span>');
  if (state.method === 'steepest' && tree.info.repaired) html += `<br><span class="warn">Surface is not convex: ${tree.info.localMaxima} vertex/vertices had no ascending edge, so the cut set was repaired to a tree.</span>`;
  $('tree-info').innerHTML = html;

  view3d.setModel(mesh, tree);
  view3d.setEdgeStyle(tree.keep, $('show-cut').checked);
  view3d.setKeepTreeVisible($('show-keep').checked);
  updateArrow();
  restyle();
  applyT();
  if (refit) fit3D(true);
}

function updateMethodControls() {
  $('dir-controls').hidden = state.method !== 'steepest';
  $('seed-controls').hidden = state.method !== 'random';
}

function updateArrow() {
  view3d.setDirection(state.direction, state.method === 'steepest' && $('dir-show').checked);
}

function faceColors() {
  const mode = $('colors').value;
  if (mode === 'uniform') return mesh.faces.map(() => UNIFORM);
  if (mode === 'depth') {
    const D = Math.max(1, tree.maxDepth);
    return tree.depth.map((d) => `hsl(${210 - (170 * d) / D}, 65%, ${62 + (10 * d) / D}%)`);
  }
  return mesh.faces.map((f) => TYPE_COLORS[f.length] ?? '#cfcfcf');
}

function restyle() {
  const colors = faceColors();
  const hl = $('show-overlap').checked;
  const colors3D = colors.map((c, f) => (hl && overlaps.overlapping[f] ? '#e53935' : c));
  view3d.setFaceColors(colors3D, tree.root);
  view2d.render(mesh, tree, net, {
    colors, overlapping: overlaps.overlapping, highlightOverlaps: hl, showLabels: $('show-labels').checked, root: tree.root,
  });
  const st = $('overlap-status');
  if (overlaps.count === 0) { st.textContent = 'no overlaps'; st.className = 'badge ok'; }
  else { st.textContent = `${overlaps.count} faces overlap (${overlaps.pairs.length} pair${overlaps.pairs.length > 1 ? 's' : ''})`; st.className = 'badge bad'; }
}

function applyT() {
  const s = progressAt(intervals, state.T);
  view3d.setTransforms(faceTransforms(mesh, tree, hinges, s));
  $('slider').value = Math.round(state.T * 1000);
  $('slider-val').textContent = `${Math.round(state.T * 100)}%`;
}

function fit3D(fromRoot) {
  const F = mesh.faces.length;
  const folded = faceTransforms(mesh, tree, hinges, new Array(F).fill(0));
  const flat = faceTransforms(mesh, tree, hinges, new Array(F).fill(1));
  view3d.fit([folded, flat], fromRoot ? mesh.normals[tree.root] : null);
}

// ---------- animation ----------
function duration() {
  const hingesN = mesh.faces.length - 1;
  const base = state.schedule === 'sequential' ? Math.min(30, 1 + 0.45 * hingesN)
    : state.schedule === 'level' ? Math.min(20, 1.2 * Math.max(1, tree.maxDepth) + 1) : 4;
  return base / state.speed;
}
function togglePlay() {
  state.playing = !state.playing;
  if (state.playing && state.T >= 1) state.T = 0;
  updatePlayBtn();
}
function updatePlayBtn() { $('btn-play').textContent = state.playing ? '❚❚' : '▶'; }
let last = performance.now();
function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state.playing && mesh) {
    state.T = Math.min(1, state.T + dt / duration());
    if (state.T >= 1) { state.playing = false; updatePlayBtn(); }
    applyT();
  }
  requestAnimationFrame(tick);
}

// ---------- OBJ upload ----------
function onUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  file.text().then((text) => {
    try {
      const name = file.name.replace(/\.obj$/i, '');
      const src = parseOBJ(text, { mergeCoplanar: $('obj-merge').checked, name });
      buildMesh(src); // validate before switching
      state.uploaded = src;
      removeUploadOption();
      const opt = new Option(`Uploaded: ${name}`, '__upload__');
      opt.id = 'upload-opt';
      $('solid').prepend(opt);
      $('solid').value = '__upload__';
      loadSolid();
    } catch (err) {
      showError(`Could not use ${file.name}: ${err.message}`);
    }
    e.target.value = '';
  });
}
function removeUploadOption() { $('upload-opt')?.remove(); }

try { init(); } catch (err) { console.error(err); showError(err.message); }
