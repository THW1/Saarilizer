# Saarilizer

How many Saarlands fit into France? The Saarilizer fits as many **whole** copies of a
reference territory (default: the German Saarland) as it can into a target territory, moved
and rotated, and prints the count next to the plain area ratio. Countries and their
first-level regions worldwide; German and English UI. A playful tool in the spirit of [The True Size](https://thetruesize.com/).

Status: all countries and first-level regions in Natural Earth (about 250 countries).

## How it works

- **Geometry**: every territory is projected into its own Lambert azimuthal equal-area plane
  (centred on its main part), so areas are exact. Very large countries are distorted towards
  their edges. Multi-part targets (France with its overseas départements) are packed part by part.
- **Ratio**: land area of the target ÷ land area of the reference, from the same geometry
  that is packed. This is the upper limit. For German Länder optionally *with water*:
  official total areas (Statistikportal 2023); this changes the ratio only.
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

Easter egg: the last entry of the country list, *Sonnensystem / Solar system*, holds the Sun,
planets, dwarf planets and large moons as spheres (area 4πr² from the mean radius per JPL/NASA,
Sun per IAU 2015 Resolution B3; gas giants at the 1-bar level). With a country or
region as unit and up to 3,000 copies, the body is puzzled on a turning globe: the sphere is cut
into the 20 faces of an icosahedron, each projected equal-area and packed like a map part (no
copy crosses a face edge), e.g. `#solar-moon--deu` (59 Germanys on the Moon). Larger counts, or a
body as unit, give the ratio only, e.g. `#solar-mars` ≈ 54,394 Saarlands.

## Layout

```
site/            the deployed page: index.html, engine.js (packing worker),
                 data/index.json + data/<ISO3>.json (one file per country with its regions)
tools/           prep_world.py (data build), test_engine.js (tests), bench.js (packing quality),
                 render_svg.js (debug render)
.github/workflows/pages.yml   tests + GitHub Pages deployment
```

## Run locally

```sh
python3 -m http.server -d site 8000     # then open http://localhost:8000/
node tools/test_data.js                 # sanity checks on site/data
node tools/test_engine.js               # all Länder, 3 s each; SAARI_BUDGET_MS=500 for a quick run
node tools/render_svg.js Bayern 3000 3000 bayern.svg   # debug picture of one result
```

Permalinks: `#<target>--<unit>` with lowercase ids, e.g. `#fra`, `#us-tx--deu`, `#de-by--de-hh`
(Saarland is the default unit). Older German links like `#bayern--hamburg` still work.

## Rebuild the data

```sh
mkdir -p data
curl -o data/ne_admin0.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson
curl -o data/ne_admin1.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
pip install shapely pyproj
python3 tools/prep_world.py data/ne_admin0.geojson data/ne_admin1.geojson site/data
```

## Deployment (GitHub Pages)

`.github/workflows/pages.yml` runs the engine tests on every push and pull request and, on
pushes to `main`, publishes `site/` at https://thw1.github.io/Saarilizer/. A failing test
blocks the deployment. All paths in the page are relative, so it works under the sub-path.

One-time setting: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Data and licences

- Code: MIT (see `LICENSE`).
- Font: Libre Franklin, SIL Open Font License 1.1 (`site/fonts/OFL.txt`), served from this site, so
  the page makes no third-party requests.
- Boundaries: [Natural Earth](https://www.naturalearthdata.com/) 1:10M admin-0 and admin-1,
  public domain. They imply no position on disputed areas. Territories under 5 km² are left out
  (at this scale they are crude boxes). At this scale the Saarland measures
  2,654 km² (official: 2,572 km²) and Hamburg lacks Neuwerk.
- Official total areas of the German Länder: Statistikportal des Bundes und der Länder, 2023.

## Roadmap

1. M0/M1 – Länder data, ratio, raster packer (this version)
2. M2 – better packing: min-conflict rule added (done; small gain, see benchmark)
3. M3 – any Land as reference, multi-part references, optional water ratio, English UI (done)
4. M4 – countries and first-level regions worldwide (done)
5. M5 – image export, mobile polish
