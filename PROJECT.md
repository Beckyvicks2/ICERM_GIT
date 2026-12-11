# PROJECT.md — Polyhedral Unfolding Visualizer

Living project context. Read this first, then the source. Keep it current: record what is **implemented and tested** separately from what is **planned**.

## 1. Goals and requirements

A self-contained static web page (HTML/CSS/vanilla JS + three.js, bundled into one classic script), hosted on GitHub Pages, that visualizes how polyhedra unfold into nets.

| Requirement (from the owner) | Status |
|---|---|
| Choose a polyhedron from a list | Done: 76 solids (5 Platonic, 13 Archimedean, 8 prisms, 8 antiprisms, 42 Johnson) |
| Upload your own polyhedron | Done: OBJ upload (closed, orientable, manifold surfaces; optional merge of coplanar faces) |
| Methods for the cut-tree / keep-tree: BFS, DFS, steepest edge | Done (+ extra "random spanning tree" for comparison) |
| Steepest edge: random direction with reseed, or set manually | Done (x, y, z inputs, "Random direction" button, arrow shown in 3D) |
| BFS/DFS: user picks the root face | Done (number input, or click a face in the 3D or 2D view). The root face is also the face that stays fixed for every method |
| 3D view with unfolding animation, play button and draggable slider | Done. Three fold orders: level by level (default), one hinge at a time, all together; speed slider |
| Trackball camera | Done (three.js `TrackballControls`) |
| 2D view of the net, export as image | Done: SVG export at a physical scale (mm), cut lines solid, fold lines dashed |
| PNG export of the 3D view | Done (optional transparent background) |
| Highlight overlapping faces in the net | Done: red fill; only true interior overlap counts (edge or vertex contact does not) |

Owner's answers to the kickoff questions: "use the best" polyhedra list and fold order; yes to random + manual + reseed direction and root picking; yes to "interior overlap only, red fill"; SVG for 2D and PNG for 3D; CDN for three.js was OK, but see the bundling decision in §4; no GitHub repo yet (setup steps in §8).

## 2. Mathematical definitions

* **Polyhedral surface** `P`: vertices `V`, edges `E`, faces `F`, each face a planar polygon listed counter-clockwise seen from outside (outward normal by right-hand rule).
* **Dual graph** `P*`: one node per face, one dual edge per edge of `P` joining the two incident faces.
* **Keep-tree** `T*`: spanning tree of `P*`. Its edges are the **hinges** (folds) of the net.
* **Cut-tree** `T`: the edges not in `T*`. For a genus-0 surface, `T` is a spanning tree of the vertex–edge graph (Euler: `|E| − (|F|−1) = |V|−1`). Cutting along `T` and unfolding along `T*` gives a connected planar layout: the **net** (or "unfolding").
* An unfolding is a **(non-overlapping) net** if no two faces share interior area in the plane. Touching along edges or at vertices is allowed.

### Methods (W. Schlickenrieder, *Nets of Polyhedra*, Diplomarbeit, TU Berlin, 1997)

* **BFS**: keep-tree = breadth-first search tree of `P*` from the root face; neighbours visited in the face's edge order.
* **DFS**: keep-tree = depth-first search tree of `P*` from the root face (recursive DFS, neighbours in edge order; implemented iteratively).
* **Steepest edge**: choose a direction `c` (generic). For every vertex `v` except the `c`-maximal one, cut the edge `vw` maximising `c·(w−v)/|w−v|` (steepest ascent). For convex `P` every non-top vertex has an ascending edge, so these `|V|−1` edges form a cut-tree (paths ascend to the top vertex) and the complement is a keep-tree. Empirically this rarely overlaps (Schlickenrieder); our own run found 0 overlaps in 1520 random directions over the whole catalogue.
* **Random (extra)**: uniformly random spanning tree of `P*` via Wilson's algorithm (loop-erased random walks), seeded PRNG (mulberry32). Useful to show that arbitrary trees often overlap.

### Unfolding along a rooted keep-tree

Root `T*` at face `r`. Each non-root face `f` has parent `p` and hinge edge `(a, b)`; `u = (b−a)/|b−a|`. Fold angle

```
θ_f = atan2( u · (n_f × n_p), n_f · n_p )
```

is the signed rotation about `u` that maps outward normal `n_f` onto `n_p`, which brings `f` flat into `p`'s plane on the far side of the hinge. With per-hinge progress `s_f ∈ [0,1]` the rigid motion of each face is

```
M_r = identity,     M_f = M_p ∘ Rot(axis through a, direction u, s_f·θ_f)
```

(hinge axes are in the original folded coordinates; composition is in BFS order of `T*`). `s ≡ 1` gives the flat net in the root plane. The 2D net is the image of all faces under `M_f(1)`, expressed in the orthonormal frame `(u₀, n_r × u₀)` of the root face (`u₀` = its first edge), i.e. seen from outside, then rotated (never reflected) for a compact layout (see §4).

### Animation schedules (`unfold.js: schedule`)

Each hinge opens during a time interval `[t0, t1] ⊂ [0,1]` with smoothstep easing:
* *level* (default): faces at depth `d` open in `[(d−1)/D, d/D]`, `D` = tree depth.
* *sequential*: one hinge at a time in BFS order.
* *simultaneous*: all in `[0,1]`.

### Overlap test (`overlap.js`)

Faces are triangulated (ear clipping, so non-convex faces work). Two faces overlap iff some pair of their triangles overlaps; triangles overlap iff on every one of their 6 edge normals the projection intervals overlap by more than `eps = 1e-7 × net size` (separating axis theorem with a tolerance, so contact along edges/at vertices is not an overlap). Bounding-box prefilter; O(F²) pairs, fine for F ≤ ~100.

## 3. Polyhedron construction (`polyhedra.js`)

Every solid is a point cloud; `hull.js` (incremental 3D convex hull + merging of coplanar adjacent triangles into polygons, dropping collinear points) recovers its faces. Sources of points:

* Platonic: standard coordinates (golden ratio φ).
* Archimedean: truncation at the fraction `t = 1/(2 + 2cos(π/n))` along each edge (turns n-gons into regular 2n-gons) or `t = 1/2` (rectification), or published coordinates (rhombi-/truncated cuboctahedron, rhombi-/truncated icosidodecahedron).
* Snub cube / snub dodecahedron: each face of the cube/dodecahedron (circumradius 1) is rotated by `θ` about its normal and pushed out to distance `R`; `(R, θ)` were solved numerically so all edges are equal (`tests/solve-snub.mjs`, Nelder–Mead; constants `SNUB_CUBE`, `SNUB_DODECA`).
* Prisms / antiprisms: rings of edge-length-1 regular polygons.
* Johnson solids: `stack(cap, middle, bottom, gyro)` with caps = pyramid / cupola / pentagonal rotunda (half an icosidodecahedron), middle = prism or antiprism, bottom = mirrored cap (gyro = rotated by one base-ring step). Johnson numbers in the names. Not included: J26, J32–J33, J40–J41, J47, J49–J92 (augmented/diminished/gyrate and the irregular ones).

All meshes are normalised to centroid 0 and circumradius 1 (`mesh.js: buildMesh`).

## 4. Architecture and decisions

```
index.html          page layout; loads js/app.bundle.js (classic script)
js/app.bundle.js    GENERATED: js/main.js + all modules + three.js 0.170.0 (tools/build.sh). Do not edit
tools/build.sh      esbuild bundling command (npm run build)
css/style.css       layout (sidebar + two views; stacks below 1000 px)
js/vec.js           3-vector helpers, rotation matrices, seeded PRNG
js/hull.js          convex hull + coplanar merge
js/polyhedra.js     catalogue (CATALOGUE, buildSolid)
js/mesh.js          adjacency (edges, faceEdges, vertexEdges, normals), triangulation
js/obj.js           OBJ parser: weld, orient consistently + outward, merge coplanar
js/trees.js         METHODS, computeTree (bfs/dfs/steepest/random), rootTree, validateTree
js/unfold.js        hinge angles, face transforms, schedules, flat net + auto-orient
js/overlap.js       interior-overlap detection
js/view3d.js        three.js scene: one Group per face, matrices updated per frame; picking; PNG
js/view2d.js        inline SVG net with pan/zoom/click; standalone SVG export
js/main.js          state + wiring; URL parameters; exposes window.unfolder for tests
tests/run-tests.mjs math tests (node --test)
tests/browser-smoke.mjs  headless-Chrome smoke test (CDP, no npm deps)
tests/solve-snub.mjs     solver for the snub constants
examples/*.obj      sample uploads (non-convex L-prism, triangulated cube)
```

Decisions and reasons:
* **One bundled classic script instead of ES modules + CDN importmap.** The owner opened `index.html` by double-clicking (file://), where browsers block ES modules, and got a blank page. The bundle works from file://, offline, and on GitHub Pages. Cost: after editing anything in `js/`, run `npm install && npm run build` and commit `js/app.bundle.js`. The source modules stay the source of truth (tests import them directly).
* **Core math has no three.js dependency** (plain arrays), so it runs in Node tests. three.js is only used in `view3d.js`.
* **Hull-based catalogue** instead of hand-entered face lists: compact, and the tests can check counts, regularity and equal edges for every solid.
* **Per-face rigid transforms** (not re-meshing): geometry built once per tree; animation only sets 76×16 floats. Front side coloured, back side beige so the inside is visible while unfolding.
* **Fixed (root) face is shared by all methods**: for steepest edge and random it only chooses which face stays put.
* **Steepest edge on non-convex OBJ** may produce a cut set with cycles (vertices with no ascending edge). We then take the dual spanning tree that keeps as many non-cut edges as possible (Kruskal) and warn in the UI (`tree.info.repaired`).
* **Net orientation**: rotate so some face edge is axis-parallel and the bounding box area is minimal, landscape (keeps cube nets on a grid; good for printing).
* **SVG export** in mm: `mean edge = N mm` (default 25); stroke widths 0.35 mm (cut) / 0.25 mm dashed (fold).
* **3D fit** frames both the folded solid and the flat net so the whole animation stays in view; the camera looks at the outside of the root face.
* URL parameters (read-only): `?solid=<id>&method=bfs|dfs|steepest|random&root=N&t=0..1&schedule=level|sequential|simultaneous&seed=N&dir=x,y,z`.

## 5. Correctness criteria and tests

`node --test tests/run-tests.mjs` (Node ≥ 18, no dependencies). Currently **11/11 pass**. They check:
1. Every catalogue solid: expected (V, F), Euler characteristic 2, all edges equal (rel. 1e-7), every face regular (vertices equidistant from centroid), outward normals.
2. Ortho vs gyro Johnson variants differ (mirror symmetry / adjacency counts).
3. For every solid × {BFS, DFS from 3 roots, steepest from 3 random directions, random ×2}: keep-tree spans the dual (F−1 edges), cut edges form a spanning tree of the vertices; steepest never needs repair on convex solids.
4. BFS depths equal dual-graph distances.
5. Steepest edge cuts exactly the steepest ascending edge at each non-top vertex.
6. Unfolding: identity at s=0; at s=1 the net is planar (<1e-9), isometric (every edge length preserved, <1e-9), no face mirrored, hinge endpoints coincide.
7. Schedules: all 0 at T=0, all 1 at T=1, children never start before parents.
8. Triangle predicate: shared edge / shared vertex / partial edge contact are not overlaps; true overlaps are.
9. Overlap detector agrees pair-by-pair with exact convex clipping area on 30 random nets (>1000 pairs), finds some overlaps, and cube nets never overlap.
10–11. OBJ: triangulated cube with flipped faces becomes a 6-square cube with outward normals; non-convex L-prism unfolds isometrically.

Browser smoke test (`tests/browser-smoke.mjs`, instructions in its header; also run from file://): every solid × method × schedule runs without exceptions; SVG parses with the right numbers of faces, cut and fold lines; PNG non-empty; clicking faces in 2D and 3D sets the root; trackball drag moves the camera. **Passing** (headless Chrome, SwiftShader).

## 6. Development plan

Done: everything in §1, tests in §5, OBJ samples.

Outstanding / ideas (not started):
* More Schlickenrieder heuristics (e.g. flat spanning tree, rightmost ascending edge, normal order, longest/shortest cut tree) and an automatic "search until no overlap" option.
* Remaining Johnson solids (augmented/diminished/gyrate, J84 snub disphenoid, …) and Catalan solids (duals).
* Glue tabs in the SVG export; page tiling for large nets.
* Writing state back into the URL for shareable links (reading works).
* Labels in the 3D view; highlight the overlapping pair on hover.

## 7. Known limitations

* Overlap test is O(F²) triangle pairs; fine for the catalogue (≤ 92 faces), may be slow for OBJ files with thousands of faces.
* OBJ: must be closed, manifold and orientable; faces should be planar (non-planar faces are drawn via their Newell normal and will distort). Surfaces of genus > 0 load, but their cut edges cannot form a tree (shown as a warning).
* WebGL lines are 1 px wide on most platforms (cut-tree highlight is colour only).
* `js/app.bundle.js` must be rebuilt after source edits, or the page will run stale code.

## 8. Running, testing, deploying

* **Run locally**: double-click `index.html` (works from file://), or serve the folder, e.g. `python3 -m http.server 8000`.
* **Build** (only after editing `js/*.js`): `npm install && npm run build`.
* **Tests**: `node --test tests/run-tests.mjs`; browser smoke test as described in `tests/browser-smoke.mjs`.
* **Deploy to GitHub Pages** (first time):
  1. Create a free account at github.com, then **New repository** (e.g. `polyhedral-unfolder`), set it **Public** (Pages on free accounts needs a public repo), create.
  2. Upload: on the repo page choose **Add file → Upload files**, drag in *the contents* of this folder (`index.html`, `css/`, `js/`, `examples/`, `tests/`, `tools/`, `PROJECT.md`, `README.md`, `.nojekyll`, `package.json`), commit. Or with git: `git init && git add . && git commit -m "Initial" && git branch -M main && git remote add origin https://github.com/<you>/<repo>.git && git push -u origin main`.
  3. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, Branch `main`, folder `/ (root)`, Save.
  4. After a minute the site is at `https://<you>.github.io/<repo>/`. Later pushes redeploy automatically.
