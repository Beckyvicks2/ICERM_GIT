# Polyhedral Unfolding Visualizer

Interactive nets of polyhedra in the browser. Pick a solid (Platonic, Archimedean, prisms, antiprisms, 42 Johnson solids, or upload an OBJ), generate the keep-tree with **BFS**, **DFS** or **steepest edge**, watch it unfold in 3D (trackball camera, play button and slider), inspect the flat net in 2D with overlapping faces highlighted in red, and export the net as SVG or the 3D view as PNG.

Static site: HTML/CSS plus one bundled script (`js/app.bundle.js`, includes three.js). Works by double-clicking `index.html`, offline, and on GitHub Pages.

* Run locally: double-click `index.html`
* After editing `js/*.js`: `npm install && npm run build`
* Tests: `node --test tests/run-tests.mjs`
* Deploy: see section 8 of [PROJECT.md](PROJECT.md) (GitHub Pages)

Methods follow W. Schlickenrieder, *Nets of Polyhedra*, TU Berlin, 1997. Developer documentation: [PROJECT.md](PROJECT.md).
