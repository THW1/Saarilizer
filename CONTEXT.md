# Project context: Saarilizer
Verified-at: dfb17f0 (plus context-only comments)

## Purpose
Static web page: how many whole copies of a reference territory (default: the Saarland) fit into
a target territory, packed with translation and rotation, shown next to the area ratio.
Countries and first-level regions worldwide; solar-system bodies as an easter egg.

## Layout (load-bearing files only)
```
site/index.html            page: UI (de/en), data loading, map and globe drawing, permalinks
site/engine.js             packing engine (Web Worker; also a Node module for tests)
site/data/index.json       names, areas, regions of all countries (loaded at start)
site/data/<ADM0_A3>.json   one country + its regions (loaded on demand); SOLAR.json = easter egg
site/fonts/                self-hosted Libre Franklin (no third-party requests)
tools/prep_world.py        builds site/data from Natural Earth (data/ is the raw download, ignored)
tools/test_engine.js       correctness: no overlap, containment, multi-part cases
tools/test_data.js         data sanity: files, ids, areas, names
tools/bench.js             packing quality on the 12 large German Länder
tools/render_svg.js        debug picture of one result
.github/workflows/pages.yml  tests on push/PR, GitHub Pages deploy on main
```

## Flow
1. `tools/prep_world.py` → `site/data/*.json` (planar km per territory, parts largest first).
2. `site/index.html::run` loads two territories, builds globe faces for a body if needed
   (`sphereParts`), posts them to the worker.
3. `site/engine.js::pack` restarts greedy runs until the time budget, posts `progress`, then `done`.
4. The page draws the map (`draw`) or the globe (`drawGlobe`) and the result (`showResult`).

## Relationships
- site/index.html::run → site/engine.js::self.onmessage (message contract)
- site/engine.js::pack → site/index.html::run (result arrays incl. `board`)
- site/index.html::sphereParts ↔ site/index.html::globeCopies3d (face order)
- .github/workflows/pages.yml → site/index.html::BUILD (placeholder replaced at deploy)
- tools/prep_world.py::SOLAR → site/index.html::pick (special "country")
- site/index.html::resolve ↔ site/index.html::writeHash (permalink format)

## Run and test
```sh
python3 -m http.server -d site 8000
node tools/test_data.js && node tools/test_engine.js   # SAARI_BUDGET_MS=500 for a quick run
node tools/bench.js                                     # quality benchmark (68 copies baseline)
```

## Conventions
- Design rationale lives in the file headers (`=== CONTEXT ===`) and `CTX:` blocks; this file only maps.
- Territory ids: ADM0_A3 for countries, ISO 3166-2 for regions where unique, `SOLAR-*` for bodies.
- Coordinates: planar km in each territory's own LAEA plane; rings flat `[x0,y0,x1,y1,...]`, not closed.
- Changes reach users via pull requests to `main`; never commit to `main` directly.

## Known limitations
See the `Limitations:` fields in site/engine.js, site/index.html and tools/prep_world.py
(heuristic lower bound, ~51 % of the ratio; Natural Earth 1:10M; edge distortion of huge countries).
