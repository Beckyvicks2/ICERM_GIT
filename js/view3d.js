// 3D view: three.js scene with one rigidly moving group per face and a
// trackball camera. Geometry is built once per model in the original (folded)
// coordinates; animation only updates each group's matrix.

import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { faceTriangles } from './mesh.js';
import { toMat4, applyAffine } from './unfold.js';
import { sub, cross, dot, norm } from './vec.js';

const CUT_COLOR = new THREE.Color('#d7263d');
const HINGE_COLOR = new THREE.Color('#5b6770');
const PLAIN_EDGE = new THREE.Color('#2b2f33');
const BACK_COLOR = '#d9d4c7';

export class View3D {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0xf4f5f7, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
    this.camera.position.set(0, 0, 6);
    this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9aa6, 2.0));
    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(2, 3, 4);
    this.camera.add(key); // light follows the camera

    this.controls = new TrackballControls(this.camera, this.renderer.domElement);
    this.controls.rotateSpeed = 3.0;
    this.controls.zoomSpeed = 1.2;
    this.controls.panSpeed = 0.8;
    this.controls.dynamicDampingFactor = 0.15;

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 1.7, 0x1e88e5, 0.18, 0.09);
    this.arrow.visible = false;
    this.scene.add(this.arrow);

    this.raycaster = new THREE.Raycaster();
    this.onPick = null;
    this._down = null;
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => { this._down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      if (!this._down) return;
      const moved = Math.hypot(e.clientX - this._down[0], e.clientY - this._down[1]);
      this._down = null;
      if (moved < 4) this._pick(e);
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.controls.handleResize();
  }

  /** Build scene objects for a mesh + rooted keep-tree. */
  setModel(mesh, tree) {
    this._dispose();
    this.mesh = mesh;
    this.tree = tree;
    const tris = faceTriangles(mesh);
    this.groups = [];
    this.frontMats = [];
    this.lineObjs = [];
    this.treeObjs = [];
    const keepPts = mesh.faces.map(() => []);
    mesh.faces.forEach((f, fi) => {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.userData.face = fi;
      const n = mesh.normals[fi];
      // triangles, wound counter-clockwise seen from outside
      const pos = [];
      for (const t of tris[fi]) {
        let [a, b, c] = t.map((k) => mesh.vertices[f[k]]);
        if (dot(cross(sub(b, a), sub(c, a)), n) < 0) [b, c] = [c, b];
        pos.push(...a, ...b, ...c);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const front = new THREE.MeshStandardMaterial({
        color: 0xcccccc, flatShading: true, side: THREE.FrontSide, roughness: 0.75, metalness: 0.0,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const back = new THREE.MeshStandardMaterial({
        color: BACK_COLOR, flatShading: true, side: THREE.BackSide, roughness: 0.9,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const mFront = new THREE.Mesh(geo, front); mFront.userData.face = fi;
      const mBack = new THREE.Mesh(geo, back); mBack.userData.face = fi;
      g.add(mFront, mBack);
      this.frontMats.push(front);

      // outline (one segment per face edge; coloured by cut/hinge)
      const lp = [];
      f.forEach((v, k) => lp.push(...mesh.vertices[v], ...mesh.vertices[f[(k + 1) % f.length]]));
      const lgeo = new THREE.BufferGeometry();
      lgeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
      lgeo.setAttribute('color', new THREE.Float32BufferAttribute(new Array(lp.length).fill(0), 3));
      const lines = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ vertexColors: true }));
      g.add(lines);
      this.lineObjs.push(lines);

      this.root.add(g);
      this.groups.push(g);
    });

    // keep-tree (dual) drawn as centroid -> hinge midpoint segments in each face
    mesh.faces.forEach((_, fi) => {
      const p = tree.parent[fi];
      if (p < 0) return;
      const E = mesh.edges[tree.parentEdge[fi]];
      const mid = mesh.vertices[E.a].map((x, i) => (x + mesh.vertices[E.b][i]) / 2);
      for (const h of [fi, p]) {
        const off = mesh.normals[h].map((x) => x * 0.004);
        keepPts[h].push(...mesh.centroids[h].map((x, i) => x + off[i]), ...mid.map((x, i) => x + off[i]));
      }
    });
    keepPts.forEach((pts, fi) => {
      if (!pts.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const obj = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x1565c0 }));
      const dotGeo = new THREE.BufferGeometry();
      const c = mesh.centroids[fi], off = mesh.normals[fi].map((x) => x * 0.004);
      dotGeo.setAttribute('position', new THREE.Float32BufferAttribute(c.map((x, i) => x + off[i]), 3));
      const dotObj = new THREE.Points(dotGeo, new THREE.PointsMaterial({ color: fi === tree.root ? 0xff8f00 : 0x1565c0, size: fi === tree.root ? 9 : 5, sizeAttenuation: false }));
      this.groups[fi].add(obj, dotObj);
      this.treeObjs.push(obj, dotObj);
    });
  }

  setFaceColors(colors /* array of css colors */, rootFace) {
    this.frontMats.forEach((m, fi) => {
      m.color.set(colors[fi]);
      m.emissive.set(fi === rootFace ? 0x553300 : 0x000000);
    });
  }

  setEdgeStyle(keep, highlightCut) {
    const mesh = this.mesh;
    this.lineObjs.forEach((lines, fi) => {
      const col = lines.geometry.getAttribute('color');
      mesh.faceEdges[fi].forEach((e, k) => {
        const c = !highlightCut ? PLAIN_EDGE : keep[e] ? HINGE_COLOR : CUT_COLOR;
        col.setXYZ(2 * k, c.r, c.g, c.b);
        col.setXYZ(2 * k + 1, c.r, c.g, c.b);
      });
      col.needsUpdate = true;
    });
  }

  setKeepTreeVisible(v) { this.treeObjs.forEach((o) => { o.visible = v; }); }

  setDirection(dir, visible) {
    this.arrow.visible = visible;
    if (dir) this.arrow.setDirection(new THREE.Vector3(...norm(dir)));
  }

  /** Apply per-face rigid motions (from unfold.faceTransforms). */
  setTransforms(M) {
    this.currentM = M;
    M.forEach((m, fi) => { this.groups[fi].matrix.fromArray(toMat4(m)); this.groups[fi].matrixWorldNeedsUpdate = true; });
  }

  /** Frame both the folded solid and the flat net (passed as transform sets). */
  fit(transformSets, viewNormal) {
    const pts = [];
    for (const M of transformSets) this.mesh.faces.forEach((f, fi) => f.forEach((v) => pts.push(applyAffine(M[fi], this.mesh.vertices[v]))));
    const box = new THREE.Box3().setFromPoints(pts.map((p) => new THREE.Vector3(...p)));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const fov = (this.camera.fov * Math.PI) / 180;
    const d = (sphere.radius / Math.sin(Math.min(fov, fov * this.camera.aspect) / 2)) * 1.05;
    let dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (viewNormal) {
      // look at the outside of the root face, a little from the side
      const n = new THREE.Vector3(...viewNormal);
      const side = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const perp = side.clone().sub(n.clone().multiplyScalar(side.dot(n))).normalize();
      dir = n.clone().multiplyScalar(0.85).add(perp.clone().multiplyScalar(0.55)).normalize();
      this.camera.up.copy(perp.clone().multiplyScalar(0.85).sub(n.clone().multiplyScalar(0.55))).normalize();
    }
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).add(dir.multiplyScalar(d));
    this.camera.near = d / 100; this.camera.far = d * 10;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(sphere.center);
  }

  exportPNG(filename, transparent) {
    const prev = this.renderer.getClearAlpha();
    if (transparent) this.renderer.setClearAlpha(0);
    this.renderer.render(this.scene, this.camera);
    this.renderer.domElement.toBlob((blob) => {
      download(blob, filename);
      this.renderer.setClearAlpha(prev);
    }, 'image/png');
  }

  _pick(e) {
    if (!this.onPick || !this.groups) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    const hit = this.raycaster.intersectObjects(this.groups, true).find((h) => h.object.isMesh);
    if (hit) this.onPick(hit.object.userData.face);
  }

  _dispose() {
    if (!this.groups) return;
    for (const g of this.groups) {
      g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      this.root.remove(g);
    }
    this.groups = null;
  }
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
