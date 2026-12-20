# Saarilizer

How many Saarlands fit into a German Land? The Saarilizer fits as many **whole** copies of
a reference Land (default: the Saarland) as it can into a target Land, moved and rotated, and
prints the count next to the plain area ratio. German and English UI. A playful tool in the spirit of [The True Size](https://thetruesize.com/).

Status: 16 German Länder as targets and as references.

## How it works

- **Geometry**: every Land is projected into its own Lambert azimuthal equal-area plane
  (centred on the Land), so areas are exact and shapes are faithful.
- **Ratio**: land area of the target ÷ land area of the reference, from the same geometry
  that is packed. This is the upper limit. Optionally *with water*: official total areas
  (Statistikportal 2023) instead; this changes the ratio only, packing stays on land.
- **Multi-part references** (Bremen with Bremerhaven, islands): either every part is placed
  freely and a copy counts once all its parts are placed, or only the main part is used.
  Parts below 0.5 % of the area are left out.
- **Packing**: raster greedy search in a Web Worker (`site/engine.js`). The Saarland mask covers
  every cell the outline touches; free cells are those fully inside the Land. Disjoint cells
  therefore guarantee no overlap and full containment. Two greedy rules alternate over restarts:
  *bottom-left* (fast, tight fits first) and *min-conflict* (place the copy that rules out the
  fewest other possible placements). Restarts use random global rotations until the time budget ends.
- **Cheat mode**: optionally allows mirrored Saarlands.

The count is a lower bound: a heuristic, not an optimum. Over the 12 Länder larger than two
Saarlands it places 68 copies against a summed area ratio of 133 (51 %), e.g. Bayern 16 of 26.4.
`node tools/bench.js` measures this; tested ideas that brought no gain are listed in the engine header.

## Layout

```
site/            the deployed page: index.html, engine.js (packing worker), laender.json (data)
tools/           prep_laender.py (data build), test_engine.js (tests), bench.js (packing quality),
                 render_svg.js (debug render)
.github/workflows/pages.yml   tests + GitHub Pages deployment
```

## Run locally

```sh
python3 -m http.server -d site 8000     # then open http://localhost:8000/
node tools/test_engine.js               # all Länder, 3 s each; SAARI_BUDGET_MS=500 for a quick run
node tools/render_svg.js Bayern 3000 3000 bayern.svg   # debug picture of one result
```

Permalinks: `#bayern` (Saarland as reference) or `#bayern--hamburg` (target--reference).

## Rebuild the data

```sh
mkdir -p data
curl -o data/ne_admin1.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
pip install shapely pyproj
python3 tools/prep_laender.py data/ne_admin1.geojson site/laender.json
```

## Deployment (GitHub Pages)

`.github/workflows/pages.yml` runs the engine tests on every push and pull request and, on
pushes to `main`, publishes `site/` at https://thw1.github.io/Saarilizer/. A failing test
blocks the deployment. All paths in the page are relative, so it works under the sub-path.

One-time setting: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Data and licences

- Code: MIT (see `LICENSE`).
- Boundaries: [Natural Earth](https://www.naturalearthdata.com/) 1:10M admin-1, public domain.
  At this scale the Saarland measures 2,654 km² (official: 2,571 km²) and Hamburg lacks Neuwerk.
  The design aims at BKG VG250 (dl-de/by-2-0) once the data pipeline can reach it.

## Roadmap

1. M0/M1 – Länder data, ratio, raster packer (this version)
2. M2 – better packing: min-conflict rule added (done; small gain, see benchmark)
3. M3 – any Land as reference, multi-part references, optional water ratio, English UI (done)
4. M4 – international states, territories and sub-entities
5. M5 – image export, mobile polish
