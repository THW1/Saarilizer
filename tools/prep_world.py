#!/usr/bin/env python3
# === CONTEXT ===
# Purpose:     Build the Saarilizer's territory data from Natural Earth 10m: all countries
#              (admin-0) and their first-level units (admin-1), each in its own planar
#              equal-area plane, as small static JSON files the page loads on demand.
# Decisions:   One file per country (country geometry + all its admin-1 units) plus one small
#              index: the page loads only what is selected (whole world would be tens of MB).
#              Each territory gets its own LAEA plane centred on its main part: exact area,
#              least shape distortion (design report, "Projection"). Very large countries are
#              distorted towards their edges; areas stay exact.
#              Simplification tolerance scales with size (sqrt(area)/1000 km): Saarland
#              ~0.05 km (no visible change), Russia ~4 km; keeps files small.
#              Natural Earth (public domain) instead of BKG VG250 / GADM: reachable from the
#              build machine, no licence obligations. Water areas are out of scope (land only).
# Constraints: shapely >= 2, pyproj >= 3. Inputs are untrusted data: only geometry, codes and
#              name fields are read; names are escaped by the page.
# Invariants:  Territory ids: countries = ADM0_A3 (e.g. "DEU"); admin-1 = ISO 3166-2 code when
#              present and unique within the country (e.g. "DE-BY"), else NE adm1_code.
#              "parts" = connected components (outer ring + holes), largest first; rings are
#              flat [x0,y0,x1,y1,...] in km, not closed; the page fills even-odd.
#              German Länder keep "official" (total area incl. inland water, Statistikportal
#              2023) for the page's German-only water ratio.
#              Easter egg: data/SOLAR.json ("Sonnensystem"), bodies as spheres, ratio only.
# Usage:       python3 tools/prep_world.py data/ne_admin0.geojson data/ne_admin1.geojson site/data
# === END CONTEXT ===
import json, math, os, sys
from shapely.geometry import shape
from shapely.ops import transform
from shapely.validation import make_valid
from pyproj import Transformer

OFFICIAL_DE = {  # km², Statistikportal des Bundes und der Länder, Fläche 2023
    "DE-BW": 35747.85, "DE-BY": 70541.77, "DE-BE": 891.12, "DE-BB": 29654.36, "DE-HB": 419.61,
    "DE-HH": 755.09, "DE-HE": 21115.64, "DE-MV": 23294.83, "DE-NI": 47709.90, "DE-NW": 34112.65,
    "DE-RP": 19857.96, "DE-SL": 2572.01, "DE-SN": 18449.86, "DE-ST": 20554.84, "DE-SH": 15804.31,
    "DE-TH": 16202.39,
}

# Easter egg: (id, German name, English name, mean radius km, gas giant?).
# Planets and dwarf planets: JPL Solar System Dynamics, "Planetary Physical Parameters";
# moons: JPL "Planetary Satellite Physical Parameters"; Sun: IAU 2015 Resolution B3 nominal
# solar radius (photosphere). Gas giants: radius at the 1-bar level (no solid surface).
# CTX: Ids are SOLAR-* because Natural Earth uses ADM0_A3 "SOL" for Somaliland.
# Used-by: tools/prep_world.py::main | Depends: site/index.html::pick (the "special" country)
SOLAR = [
    ("SUN", "Sonne", "Sun", 695700.0, True),
    ("MERCURY", "Merkur", "Mercury", 2439.4, False),
    ("VENUS", "Venus", "Venus", 6051.8, False),
    ("EARTH", "Erde", "Earth", 6371.0084, False),
    ("MOON", "Mond", "Moon", 1737.4, False),
    ("MARS", "Mars", "Mars", 3389.50, False),
    ("CERES", "Ceres", "Ceres", 469.7, False),
    ("JUPITER", "Jupiter", "Jupiter", 69911.0, True),
    ("IO", "Io", "Io", 1821.49, False),
    ("EUROPA", "Europa", "Europa", 1560.80, False),
    ("GANYMEDE", "Ganymed", "Ganymede", 2631.20, False),
    ("CALLISTO", "Kallisto", "Callisto", 2410.30, False),
    ("SATURN", "Saturn", "Saturn", 58232.0, True),
    ("TITAN", "Titan", "Titan", 2574.76, False),
    ("URANUS", "Uranus", "Uranus", 25362.0, True),
    ("NEPTUNE", "Neptun", "Neptune", 24622.0, True),
    ("TRITON", "Triton", "Triton", 1352.60, False),
    ("PLUTO", "Pluto", "Pluto", 1188.3, False),
    ("CHARON", "Charon", "Charon", 606.0, False),
    ("ERIS", "Eris", "Eris", 1200.0, False),
]

# Short common names where Natural Earth uses the long official form.
NAME_FIX = {"DE-HB": {"de": "Bremen", "en": "Bremen"}}

def polys(g):
    g = make_valid(g)
    if g.geom_type == "Polygon":
        return [g]
    return [p for p in getattr(g, "geoms", []) if p.geom_type == "Polygon"] + \
           [q for p in getattr(g, "geoms", []) if p.geom_type == "MultiPolygon" for q in p.geoms]

# CTX: Per-territory equal-area projection; every area and shape on the page comes from here.
# Used-by: tools/prep_world.py::main
# Rejected: centroid of the whole multipolygon — France's centre would fall in the Atlantic.
def planar(geom):
    """Project into the territory's own LAEA plane; return (area km², parts).
    Centre = centroid of the largest component: for France the centre of the whole
    multipolygon (with Guiana, Réunion, ...) would lie in the Atlantic and distort the
    mainland that most packing happens in."""
    c = max(polys(geom), key=lambda q: q.area).centroid
    tr = Transformer.from_crs("EPSG:4326",
        f"+proj=laea +lat_0={c.y:.5f} +lon_0={c.x:.5f} +ellps=GRS80 +units=km", always_xy=True)
    p = transform(tr.transform, make_valid(geom))
    area = sum(q.area for q in polys(p))
    tol = max(area, 1) ** 0.5 / 1000
    nd = 2 if area < 2e5 else 1
    parts = []
    for q in sorted(polys(p), key=lambda q: -q.area):
        s = q.simplify(tol, preserve_topology=True)
        if s.is_empty or s.area <= 0:
            continue
        for s1 in polys(s):
            rings = []
            for r in [s1.exterior, *s1.interiors]:
                xy = list(r.coords)[:-1]
                if len(xy) >= 3:
                    rings.append([round(v, nd) for pt in xy for v in pt])
            if rings:
                parts.append({"area": round(s1.area, 3), "rings": rings})
    parts.sort(key=lambda x: -x["area"])
    return round(area, 3), parts

# Territories below this land area are left out: at 1:10M they are crude boxes (Natural
# Earth gives Vatican City 0.012 km² instead of about 0.44 km²) and give absurd ratios.
MIN_AREA_KM2 = 5.0

def names(p, de, en, fallback):
    return {"de": p.get(de) or p.get(fallback), "en": p.get(en) or p.get(fallback)}

def main(a0, a1, outdir):
    os.makedirs(outdir, exist_ok=True)
    # Start clean: a territory dropped from the data must not leave a stale file behind.
    for fn in os.listdir(outdir):
        if fn.endswith(".json"):
            os.remove(os.path.join(outdir, fn))
    subs = {}
    for f in json.load(open(a1, encoding="utf-8"))["features"]:
        p = f["properties"]
        subs.setdefault(p["adm0_a3"], []).append(f)
    index = []
    for f in json.load(open(a0, encoding="utf-8"))["features"]:
        p = f["properties"]
        cid = p["ADM0_A3"]
        area, parts = planar(shape(f["geometry"]))
        if not parts or area < MIN_AREA_KM2:
            continue
        units = []
        feats = subs.get(cid, [])
        isos = [g["properties"].get("iso_3166_2") for g in feats]
        for g in feats:
            q = g["properties"]
            iso = q.get("iso_3166_2")
            uid = iso if iso and isos.count(iso) == 1 and not iso.endswith("~") else q["adm1_code"]
            ua, up = planar(shape(g["geometry"]))
            if not up or ua < MIN_AREA_KM2 or not (q.get("name") or q.get("name_en")):
                continue  # tiny, or an unnamed Natural Earth placeholder (ids like "RUS+99?")
            nmz = NAME_FIX.get(uid) or names(q, "name_de", "name_en", "name")
            # Natural Earth sometimes gives a region the country's name (DK-84 Hovedstaden
            # has name_en "Denmark"); fall back to the local name then.
            cn = names(p, "NAME_DE", "NAME_EN", "NAME")
            nmz = {k: (q.get("name") if v == cn[k] and q.get("name") else v) for k, v in nmz.items()}
            u = {"id": uid, "name": nmz, "area": ua, "parts": up}
            if uid in OFFICIAL_DE:
                u["official"] = OFFICIAL_DE[uid]
            units.append(u)
        units.sort(key=lambda u: u["name"]["en"] or "")
        doc = {"id": cid, "name": names(p, "NAME_DE", "NAME_EN", "NAME"), "area": area,
               "parts": parts, "subs": units}
        # Units of a single-unit country duplicate the country itself: keep only the country.
        if len(units) == 1:
            doc["subs"] = []
        with open(os.path.join(outdir, f"{cid}.json"), "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
        index.append({"id": cid, "name": doc["name"], "area": area,
                      "subs": [{"id": u["id"], "name": u["name"], "area": u["area"]} for u in doc["subs"]]})
        print(f"{cid} {doc['name']['en']:30s} {area:12.0f} km²  units {len(doc['subs'])}", file=sys.stderr)
    index.sort(key=lambda c: c["name"]["en"] or "")
    # Easter egg: solar-system bodies, ratio only (sphere surface 4 pi r², no outline).
    bodies = []
    for bid, de, en, r, gas in SOLAR:
        bodies.append({"id": f"SOLAR-{bid}", "name": {"de": de, "en": en}, "area": round(4 * math.pi * r * r, 1),
                       "radius": r, "sphere": True, "gas": gas, "parts": []})
    with open(os.path.join(outdir, "SOLAR.json"), "w", encoding="utf-8") as fh:
        json.dump({"id": "SOLAR", "name": {"de": "Sonnensystem", "en": "Solar system"}, "area": 0,
                   "special": True, "parts": [], "subs": bodies}, fh, ensure_ascii=False, separators=(",", ":"))
    index.append({"id": "SOLAR", "name": {"de": "Sonnensystem", "en": "Solar system"}, "area": 0, "special": True,
                  "subs": [{"id": b["id"], "name": b["name"], "area": b["area"]} for b in bodies]})
    with open(os.path.join(outdir, "index.json"), "w", encoding="utf-8") as fh:
        json.dump(index, fh, ensure_ascii=False, separators=(",", ":"))

if __name__ == "__main__":
    main(*sys.argv[1:4])
