// Browser smoke test via the Chrome DevTools Protocol (no npm dependencies).
//
// 1. Build the bundle if js/*.js changed: npm install && npm run build
// 2. google-chrome --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader \
//      --window-size=1400,850 --remote-debugging-port=9333 about:blank &
// 3. node tests/browser-smoke.mjs [file:///abs/path/to/index.html]   (an http:// URL works too)
//
// Checks: every solid x method x schedule builds without exceptions, SVG export
// parses, PNG export works, clicking a face (3D and 2D) changes the root, and a
// trackball drag moves the camera.
const URL_ = process.argv[2] || new URL('../index.html', import.meta.url).href;
const tab = await (await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent(URL_), { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => { console.error('FAIL:', msg); process.exitCode = 1; };

await send('Runtime.enable');
await sleep(3000);

const sweep = await ev(`(async () => {
  const $ = (id) => document.getElementById(id);
  const fire = (id, v, ev = 'change') => { $(id).value = v; $(id).dispatchEvent(new Event(ev)); };
  let runs = 0, overlapping = 0;
  for (const o of [...$('solid').options]) for (const m of ['bfs', 'dfs', 'steepest', 'random']) {
    fire('solid', o.value); fire('method', m);
    for (const sc of ['level', 'sequential', 'simultaneous']) fire('schedule', sc);
    fire('slider', 500, 'input');
    runs++; if (window.unfolder.overlaps.count) overlapping++;
  }
  return { runs, overlapping };
})()`);
console.log('sweep', sweep);

const ex = await ev(`(() => {
  const u = window.unfolder;
  const $ = (id) => document.getElementById(id);
  $('solid').value = 'J6'; $('solid').dispatchEvent(new Event('change'));
  const svg = u.view2d.exportSVG({ mmPerEdge: 30, fill: true, labels: true });
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const F = u.mesh.faces.length, E = u.mesh.edges.length;
  return { parseError: !!doc.querySelector('parsererror'), polys: doc.querySelectorAll('polygon').length, cuts: doc.querySelectorAll('line.cut').length,
    hinges: doc.querySelectorAll('line.hinge').length, F, E, png: u.view3d.renderer.domElement.toDataURL('image/png').length };
})()`);
console.log('export', ex);
if (ex.parseError) fail('SVG does not parse');
if (ex.polys !== ex.F || ex.hinges !== ex.F - 1 || ex.cuts !== 2 * (ex.E - ex.F + 1)) fail('SVG element counts');
if (ex.png < 2000) fail('PNG export looks empty');

// 2D click picks the root
const r2 = await ev(`(() => { document.querySelectorAll('#view2d polygon[data-face]')[5].dispatchEvent(new MouseEvent('click', { bubbles: true })); return window.unfolder.state.root; })()`);
if (r2 !== 5) fail('2D click did not set root');

// 3D click and trackball drag (real input events)
const [cx, cy] = await ev(`(() => { const r = window.unfolder.view3d.renderer.domElement.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
await ev(`(() => { const $ = (id) => document.getElementById(id); $('solid').value = 'dodecahedron'; $('solid').dispatchEvent(new Event('change')); return 0; })()`);
await sleep(300);
for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'left', clickCount: 1 });
await sleep(200);
const root3 = await ev('window.unfolder.state.root');
const cam0 = await ev('window.unfolder.view3d.camera.position.toArray()');
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx - 100, y: cy, button: 'left', clickCount: 1 });
for (let k = 1; k <= 10; k++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx - 100 + 15 * k, y: cy + 5 * k, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx + 50, y: cy + 50, button: 'left', clickCount: 1 });
await sleep(500);
const cam1 = await ev('window.unfolder.view3d.camera.position.toArray()');
console.log('3D pick root', root3, 'camera moved', Math.hypot(...cam0.map((v, i) => v - cam1[i])).toFixed(3));
if (root3 === 0) fail('3D click did not change the root (face 0 may be at the centre; check manually)');
if (Math.hypot(...cam0.map((v, i) => v - cam1[i])) < 1e-3) fail('trackball drag did not move the camera');

if (errors.length) { fail('page errors'); console.error(errors.slice(0, 10).join('\n')); }
console.log(process.exitCode ? 'SMOKE TEST FAILED' : 'SMOKE TEST PASSED');
process.exit();
