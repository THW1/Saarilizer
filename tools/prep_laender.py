#!/usr/bin/env python3
# === CONTEXT ===
# Purpose:     Turn Natural Earth 10m admin-1 polygons of the 16 German Länder into the
#              compact planar data the Saarilizer page embeds (km, per-Land LAEA plane).
# Decisions:   Natural Earth (public domain) instead of BKG VG250 because the build
#              environment cannot reach the BKG download host; swap the reader, keep the output.
#              Each Land gets its own LAEA plane centred on its centroid: exact area, minimal
#              shape distortion for both target and reference (see design report, "Projection").
#              No simplification: NE 10m is already coarse (Saarland ~200 vertices).
# Constraints: shapely >= 2, pyproj >= 3. Input path is untrusted data; only geometry and
#              the ISO code are read, names come from the table below.
# Invariants:  Output rings are closed-free (last point != first), coordinates in km,
#              outer rings and holes both listed; the page uses even-odd fill, so ring
#              orientation does not matter.
# Limitations: NE admin-1 is clipped to coastlines (= land only) but keeps lakes such as
#              the Bodensee share inside Land polygons; Hamburg lacks Neuwerk at this scale.
# === END CONTEXT ===
import json, sys
from shapely.geometry import shape, mapping
from shapely.ops import transform
from pyproj import Transformer, Geod

NAMES = {  # ISO 3166-2 -> display name; official total areas km² (Statistikportal 2023, Saarland 2020)
    "DE-BW": ("Baden-Württemberg", 35747.85), "DE-BY": ("Bayern", 70541.77),
    "DE-BE": ("Berlin", 891.12), "DE-BB": ("Brandenburg", 29654.36),
    "DE-HB": ("Bremen", 419.61), "DE-HH": ("Hamburg", 755.09),
    "DE-HE": ("Hessen", 21115.64), "DE-MV": ("Mecklenburg-Vorpommern", None),
    "DE-NI": ("Niedersachsen", None), "DE-NW": ("Nordrhein-Westfalen", None),
    "DE-RP": ("Rheinland-Pfalz", None), "DE-SL": ("Saarland", 2571.1),
    "DE-SN": ("Sachsen", None), "DE-ST": ("Sachsen-Anhalt", None),
    "DE-SH": ("Schleswig-Holstein", None), "DE-TH": ("Thüringen", 16202.39),
}

def main(src, dst):
    feats = json.load(open(src, encoding="utf-8"))["features"]
    geod = Geod(ellps="WGS84")
    out = []
    for f in feats:
        code = f["properties"].get("iso_3166_2")
        if code not in NAMES:
            continue
        g = shape(f["geometry"])
        c = g.centroid
        tr = Transformer.from_crs("EPSG:4326",
            f"+proj=laea +lat_0={c.y:.5f} +lon_0={c.x:.5f} +ellps=GRS80 +units=km", always_xy=True)
        p = transform(tr.transform, g)
        rings = []
        for poly in getattr(p, "geoms", [p]):
            for r in [poly.exterior, *poly.interiors]:
                xy = list(r.coords)[:-1]
                rings.append([round(v, 2) for pt in xy for v in pt])
        geodesic = abs(geod.geometry_area_perimeter(g)[0]) / 1e6
        name, official = NAMES[code]
        out.append({"code": code, "name": name, "area": round(p.area, 1),
                    "areaGeodesic": round(geodesic, 1), "official": official, "rings": rings})
        print(f"{name:24s} planar {p.area:9.1f}  geodesic {geodesic:9.1f}  official {official}", file=sys.stderr)
    out.sort(key=lambda d: d["name"])
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
