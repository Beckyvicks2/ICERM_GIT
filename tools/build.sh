#!/bin/sh
# Bundles js/main.js + three.js into one classic script (js/app.bundle.js) so the
# page works from file:// (double-clicked) and offline. Run after editing js/*.js:
#   npm install          (installs three@0.170.0 and esbuild as dev dependencies)
#   sh tools/build.sh
set -e
cd "$(dirname "$0")/.."
npx esbuild js/main.js --bundle --format=iife --minify --target=es2020 \
  --alias:three/addons=./node_modules/three/examples/jsm --alias:three=./node_modules/three \
  --outfile=js/app.bundle.js
