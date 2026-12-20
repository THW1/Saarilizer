# Saarilizer

How many Saarlands fit into a German Land? The Saarilizer fits as many **whole** copies of
the Saarland as it can into a Land, moved and rotated, and prints the count next to the
plain area ratio. A playful tool in the spirit of [The True Size](https://thetruesize.com/).

Status: first version (proof of concept), 16 German Länder as targets, Saarland as the only reference.

## How it works

- **Geometry**: every Land is projected into its own Lambert azimuthal equal-area plane
  (centred on the Land), so areas are exact and shapes are faithful.
- **Ratio**: land area of the target ÷ land area of the Saarland, from the same geometry
  that is packed. This is the upper limit.
- **Packing**: raster greedy search in a Web Worker (`site/engine.js`). The Saarland mask covers
  every cell the outline touches; free cells are those fully inside the Land. Disjoint cells
  therefore guarantee no overlap and full containment. Copies are placed bottom-left first,
  preferring tight fits; restarts with random global rotations run until the time budget ends.
- **Cheat mode**: optionally allows mirrored Saarlands.

The count is a lower bound: a heuristic, not an optimum. Currently about 50–57 % of the
area ratio on the larger Länder (e.g. Bayern: 15 copies at a ratio of 26.4).

## Layout

```
site/            the deployed page: index.html, engine.js (packing worker), laender.json (data)
tools/           prep_laender.py (data build), test_engine.js (tests), render_svg.js (debug render)
.gitlab-ci.yml   tests + GitLab Pages deployment
```

## Run locally

```sh
python3 -m http.server -d site 8000     # then open http://localhost:8000/
node tools/test_engine.js               # all Länder, 3 s each; SAARI_BUDGET_MS=500 for a quick run
node tools/render_svg.js Bayern 3000 3000 bayern.svg   # debug picture of one result
```

## Rebuild the data

```sh
mkdir -p data
curl -o data/ne_admin1.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
pip install shapely pyproj
python3 tools/prep_laender.py data/ne_admin1.geojson site/laender.json
```

## Deployment (GitLab Pages)

The code lives on GitHub; GitLab builds and hosts it. `.gitlab-ci.yml` tests the engine and
publishes `site/` as `public/` on every commit to the default branch, at
`https://<namespace>.gitlab.io/<project>/`. All paths in the page are relative, so it works under any sub-path.

GitLab needs its own copy of the repo. Two ways to get it there:

- **Pull mirror / "Run CI/CD for external repository"** on GitLab: simplest, but a
  Premium/Ultimate feature on GitLab.com.
- **Push from GitHub** (free tier): a GitHub Actions workflow pushes every commit on `main`
  to the GitLab project, using a GitLab project access token stored as a GitHub secret.
  Not set up yet.

Make sure Pages is enabled for the GitLab project.

## Data and licences

- Code: MIT (see `LICENSE`).
- Boundaries: [Natural Earth](https://www.naturalearthdata.com/) 1:10M admin-1, public domain.
  At this scale the Saarland measures 2,654 km² (official: 2,571 km²) and Hamburg lacks Neuwerk.
  The design aims at BKG VG250 (dl-de/by-2-0) once the data pipeline can reach it.

## Roadmap

1. M0/M1 – Länder data, ratio, raster packer (this version)
2. M2 – better packing (lattice seed, vector refinement, local search)
3. M3 – any reference territory (Hamburg with Neuwerk, Bremen with Bremerhaven), component policies
4. M4 – international states, territories and sub-entities
5. M5 – image export, English UI, mobile polish
