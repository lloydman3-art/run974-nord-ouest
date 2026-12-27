#!/usr/bin/env python3
"""
Pipeline reproductible pour RUN974 · Nord & Ouest.
Télécharge (avec cache dans /tmp/run974_cache) :
  - Geofabrik OSM PBF : réunion-latest.osm.pbf
  - Copernicus DEM 30m : S21_E055 et S22_E055
Et génère les fichiers compacts statiques dans data/ :
  - data/graph.json   (graphe routable Nord & Ouest avec altitudes réelles)
  - data/heatmap.json (polylignes de fréquentation + zones douteuses/à éviter)
  - data/trails.json  (catalogue réel des GR / PR / sentiers ONF & boucles Nord & Ouest)
"""

import json
import math
import os
import re
import sys
import unicodedata
import urllib.request
from collections import defaultdict, deque

import numpy as np
import osmium
import rasterio

# -----------------------------------------------------------------------------
# Configuration
# -----------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(PROJECT_DIR, "data")
CACHE_DIR = "/tmp/run974_cache"

PBF_URL = "https://download.geofabrik.de/europe/france/reunion-latest.osm.pbf"
DEM_URLS = {
    "S21_E055.tif": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S21_00_E055_00_DEM/Copernicus_DSM_COG_10_S21_00_E055_00_DEM.tif",
    "S22_E055.tif": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S22_00_E055_00_DEM/Copernicus_DSM_COG_10_S22_00_E055_00_DEM.tif",
}

LAT_MIN, LAT_MAX = -21.225, -20.855
LON_MIN, LON_MAX = 55.205, 55.665

# Polygone strict Réunion Nord & Ouest (lat, lon)
# Inclut : Sainte-Suzanne, Sainte-Marie, Saint-Denis, Roche Écrite, La Possession,
# Dos d'Âne, bordure Nord/Ouest Mafate, Le Port, Saint-Paul, Tan Rouge, Maïdo,
# Trois-Bassins, Saint-Leu (Pointe au Sel).
# Exclut : Est (Saint-André, Salazie, Saint-Benoît) et Sud (Étang-Salé, Saint-Louis, Cilaos).
ZONE_POLY = [
    (-20.855, 55.205),
    (-20.855, 55.655),
    (-20.945, 55.655),
    (-20.985, 55.565),
    (-21.015, 55.475),
    (-21.075, 55.450),
    (-21.135, 55.410),
    (-21.185, 55.355),
    (-21.225, 55.310),
    (-21.225, 55.205),
]

FLAG_RISKY = 1
FLAG_NAMED_TRAIL = 2
FLAG_ROUTE_REL = 4
FLAG_GR = 8

ALLOWED_HIGHWAYS = {
    "path", "footway", "track", "steps", "bridleway", "cycleway",
    "pedestrian", "living_street", "residential", "unclassified",
    "tertiary", "secondary", "service",
}

HIGH_VISIBILITY = {"excellent", "good"}
BAD_VISIBILITY = {"bad", "horrible", "no"}
EXTREME_SAC = {"demanding_alpine_hiking", "difficult_alpine_hiking", "alpine_hiking"}
EASY_SAC = {"hiking", "mountain_hiking"}

TRAIL_SURFACES = {
    "dirt", "ground", "earth", "mud", "rock", "stone", "sand",
    "grass", "unpaved", "woodchips", "roots", "scree",
}
TRACK_SURFACES = {"gravel", "fine_gravel", "compacted", "pebblestone"}

TRAIL_NAME_KEYWORDS = (
    "sentier", "chemin", "piste", "littoral", "piton", "cap ", "forêt", "foret",
    "parc", "ravine", "cascade", "bassin", "belvédère", "belvedere", "crête",
    "crete", "canalisation", "glacière", "glaciere", "maïdo", "maido",
    "roche", "bénare", "benare", "orangers", "scout", "augustave", "anglais",
    "providence", "colorado", "savane", "kalla", "mercure", "dassy", "tamarins",
    "étang", "etang", "tour des roches", "dos d", "mafate", "marlat", "aurère",
    "aurere", "cayenne", "grand place", "îlet", "ilet", "rempart", "source",
    "calvaire", "col ", "boucle", "promenade", "parcours", "santé", "sante",
)

# Points de repère pour vérification DEM
LANDMARKS = [
    ("Barachois (Saint-Denis)", -20.8732, 55.4488, 0, 35),
    ("Saint-Paul (front de mer)", -21.0095, 55.2690, 0, 30),
    ("Tan Rouge (village)", -21.0460, 55.3130, 740, 860),
    ("Dos d'Âne (bourg)", -20.9855, 55.3775, 920, 1080),
    ("Piton Maïdo (parking/belv.)", -21.0695, 55.3860, 2140, 2240),
    ("Roche Écrite (sommet)", -21.0144, 55.4608, 2220, 2300),
]

# -----------------------------------------------------------------------------
# Outils géométriques
# -----------------------------------------------------------------------------
def point_in_poly(lat, lon, poly=ZONE_POLY):
    if lat < LAT_MIN or lat > LAT_MAX or lon < LON_MIN or lon > LON_MAX:
        return False
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        yi, xi = poly[i]
        yj, xj = poly[j]
        if ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) + 1e-12) + xi
        ):
            inside = not inside
        j = i
    return inside


def haversine_m(lat1, lon1, lat2, lon2):
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp * 0.5) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl * 0.5) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def point_to_seg_dist_m(lat, lon, lat1, lon1, lat2, lon2):
    # Projection équirectangulaire locale (très précise à l'échelle d'une île)
    cos_lat = math.cos(math.radians(lat))
    m_per_lat = 111320.0
    m_per_lon = 111320.0 * cos_lat
    px = (lon - lon1) * m_per_lon
    py = (lat - lat1) * m_per_lat
    bx = (lon2 - lon1) * m_per_lon
    by = (lat2 - lat1) * m_per_lat
    len_sq = bx * bx + by * by
    if len_sq < 1e-6:
        return math.hypot(px, py)
    t = max(0.0, min(1.0, (px * bx + py * by) / len_sq))
    return math.hypot(px - t * bx, py - t * by)


def douglas_peucker(pts, tol_m):
    """pts: list of (lat, lon, ele). Returns simplified list keeping endpoints."""
    if len(pts) <= 2:
        return pts
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a <= 1:
            continue
        p1 = pts[a]
        p2 = pts[b]
        max_d = -1.0
        idx = a
        for i in range(a + 1, b):
            p = pts[i]
            d = point_to_seg_dist_m(p[0], p[1], p1[0], p1[1], p2[0], p2[1])
            if d > max_d:
                max_d = d
                idx = i
        if max_d > tol_m:
            keep[idx] = True
            stack.append((a, idx))
            stack.append((idx, b))
    return [pts[i] for i in range(len(pts)) if keep[i]]


def smooth_elevations(eles, window=5):
    """Lissage léger pour éviter le bruit DEM 30m en bord de rempart/falaise."""
    n = len(eles)
    if n < 3 or window <= 1:
        return eles
    half = window // 2
    out = [0.0] * n
    for i in range(n):
        lo = max(0, i - half)
        hi = min(n, i + half + 1)
        out[i] = sum(eles[lo:hi]) / (hi - lo)
    return out


def compute_gain_loss(eles, hysteresis=6.0):
    """Calcule D+ et D- avec lissage léger et seuil d'hystérésis pour éviter le bruit DEM."""
    if len(eles) < 2:
        return 0.0, 0.0
    eles = smooth_elevations(eles, 5)
    gain = 0.0
    loss = 0.0
    ref = eles[0]
    trend = 0  # 0=init, 1=up, -1=down
    ext = ref
    for e in eles[1:]:
        if trend == 0:
            if e - ref >= hysteresis:
                trend = 1
                ext = e
            elif ref - e >= hysteresis:
                trend = -1
                ext = e
        elif trend == 1:
            if e > ext:
                ext = e
            elif ext - e >= hysteresis:
                gain += ext - ref
                ref = ext
                ext = e
                trend = -1
        else:
            if e < ext:
                ext = e
            elif e - ext >= hysteresis:
                loss += ref - ext
                ref = ext
                ext = e
                trend = 1
    if trend == 1 and ext > ref:
        gain += ext - ref
    elif trend == -1 and ref > ext:
        loss += ref - ext
    return gain, loss


def normalize_text(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s


# -----------------------------------------------------------------------------
# Téléchargement & DEM
# -----------------------------------------------------------------------------
def ensure_file(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 100_000:
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    print(f"Téléchargement : {url} -> {path}")
    req = urllib.request.Request(url, headers={"User-Agent": "RUN974-Builder/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, open(path, "wb") as f:
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
    print(f"  OK ({os.path.getsize(path) / 1e6:.2f} Mo)")
    return path


class DemSampler:
    def __init__(self, tif_paths):
        self.tiles = []
        for p in tif_paths:
            with rasterio.open(p) as src:
                arr = src.read(1).astype(np.float32)
                b = src.bounds
                t = src.transform
                nodata = src.nodata
                if nodata is not None:
                    arr = np.where(arr == nodata, 0.0, arr)
                arr = np.where(np.isfinite(arr), arr, 0.0)
                self.tiles.append({
                    "arr": arr,
                    "left": b.left,
                    "right": b.right,
                    "bottom": b.bottom,
                    "top": b.top,
                    "inv_a": 1.0 / t.a,
                    "inv_e": 1.0 / t.e,
                    "c": t.c,
                    "f": t.f,
                    "h": arr.shape[0],
                    "w": arr.shape[1],
                })

    def sample(self, lat, lon):
        for tile in self.tiles:
            if tile["left"] <= lon <= tile["right"] and tile["bottom"] <= lat <= tile["top"]:
                col = (lon - tile["c"]) * tile["inv_a"] - 0.5
                row = (lat - tile["f"]) * tile["inv_e"] - 0.5
                h, w = tile["h"], tile["w"]
                col = max(0.0, min(w - 1.001, col))
                row = max(0.0, min(h - 1.001, row))
                c0 = int(col)
                r0 = int(row)
                dc = col - c0
                dr = row - r0
                arr = tile["arr"]
                v00 = float(arr[r0, c0])
                v01 = float(arr[r0, c0 + 1])
                v10 = float(arr[r0 + 1, c0])
                v11 = float(arr[r0 + 1, c0 + 1])
                v = (
                    v00 * (1 - dc) * (1 - dr)
                    + v01 * dc * (1 - dr)
                    + v10 * (1 - dc) * dr
                    + v11 * dc * dr
                )
                return max(0.0, v)
        return 0.0


# -----------------------------------------------------------------------------
# Handlers Osmium
# -----------------------------------------------------------------------------
class RelationHandler(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.way_rels = defaultdict(list)  # way_id -> list of rel indices
        self.relations = []

    def relation(self, r):
        tags = r.tags
        if tags.get("type") != "route":
            return
        rtype = tags.get("route", "")
        if rtype not in {"hiking", "foot", "running", "fitness_trail"}:
            return
        way_ids = [m.ref for m in r.members if m.type == "w"]
        if not way_ids:
            return
        name = tags.get("name", "") or tags.get("official_name", "") or tags.get("ref", "")
        ref = tags.get("ref", "")
        network = tags.get("network", "")
        operator = tags.get("operator", "")
        desc = tags.get("description", "")
        is_gr = bool(
            network in {"nwn", "rwn"}
            or re.search(r"\bGR\s*R?\d|\bGRR\d", f"{ref} {name}", re.I)
        )
        idx = len(self.relations)
        self.relations.append({
            "osm_id": r.id,
            "name": name,
            "ref": ref,
            "network": network,
            "route": rtype,
            "operator": operator,
            "desc": desc,
            "is_gr": is_gr,
            "way_ids": way_ids,
        })
        for wid in way_ids:
            self.way_rels[wid].append(idx)


class WayHandler(osmium.SimpleHandler):
    def __init__(self, way_rels, relations):
        super().__init__()
        self.way_rels = way_rels
        self.relations = relations
        self.ways = {}       # way_id -> dict
        self.needed_nodes = set()

    def way(self, w):
        tags = w.tags
        hw = tags.get("highway", "")
        rel_idxs = self.way_rels.get(w.id, [])
        if not hw:
            return
        if hw not in ALLOWED_HIGHWAYS:
            if hw == "secondary" and (rel_idxs or tags.get("sidewalk", "no") not in {"no", "none"}):
                pass
            else:
                return

        if tags.get("area") == "yes" or tags.get("indoor") == "yes":
            return
        if tags.get("access") in {"no", "private"} and not rel_idxs:
            return
        if tags.get("foot") in {"no", "private"}:
            return
        if hw in {"proposed", "construction"}:
            return
        if any(k.startswith(("disused:", "abandoned:")) for k in ("highway",)):
            return

        nodes = [n.ref for n in w.nodes]
        if len(nodes) < 2:
            return

        surface = tags.get("surface", "").lower()
        tracktype = tags.get("tracktype", "").lower()
        vis = tags.get("trail_visibility", "").lower()
        sac = tags.get("sac_scale", "").lower()
        operator = tags.get("operator", "")
        name = (tags.get("name", "") or "").strip()
        ref = (tags.get("ref", "") or "").strip()
        informal = tags.get("informal", "").lower() == "yes"
        foot_discouraged = tags.get("foot", "").lower() == "discouraged"
        impassable = tags.get("smoothness", "").lower() == "impassable"

        # Relations info
        is_rel = len(rel_idxs) > 0
        is_gr = any(self.relations[i]["is_gr"] for i in rel_idxs)
        is_lwn = any(self.relations[i]["network"] == "lwn" for i in rel_idxs)
        if not name and is_rel:
            for ri in rel_idxs:
                rn = self.relations[ri]["name"] or self.relations[ri]["ref"]
                if rn and len(rn) <= 56:
                    name = rn
                    break

        is_onf = bool(re.search(r"onf|parc\s+national|office\s+national", operator, re.I))
        risky = bool(
            (informal and not is_rel)
            or (vis in BAD_VISIBILITY and not is_rel)
            or (sac in EXTREME_SAC)
            or foot_discouraged
            or impassable
            or (hw == "track" and tracktype == "grade5" and not name and not is_rel)
        )

        # Surface class: 0=trail, 1=track/piste, 2=road/urban
        if hw in {"path", "steps", "bridleway"} or (surface in TRAIL_SURFACES and hw != "cycleway"):
            cls = 0
        elif hw == "track" or surface in TRACK_SURFACES:
            cls = 1
        else:
            cls = 2

        # Popularity score 0..100
        name_lc = name.lower()
        looks_trail_name = bool(name and any(kw in name_lc for kw in TRAIL_NAME_KEYWORDS))

        if is_gr:
            pop = 95
        elif is_rel or is_lwn:
            pop = 88
        elif is_onf:
            pop = 85
        elif hw in {"path", "track", "steps", "bridleway", "footway"} and looks_trail_name:
            pop = 82 if hw in {"path", "steps"} else 77
        elif hw in {"path", "track", "steps", "bridleway"} and name:
            pop = 74
        elif hw in {"cycleway", "pedestrian"}:
            pop = 78 if name else 70
        elif hw == "track" and tracktype in {"grade1", "grade2", "grade3"}:
            pop = 66
        elif hw == "footway" and name:
            pop = 66
        elif hw in {"path", "footway", "steps"}:
            pop = 54
        elif hw == "track":
            pop = 50
        elif hw in {"living_street", "residential", "unclassified"}:
            pop = 40
        elif hw == "tertiary":
            pop = 30
        elif hw == "secondary":
            pop = 22
        else:  # service
            pop = 24

        if vis in HIGH_VISIBILITY or sac in EASY_SAC:
            pop = min(98, pop + 8)
        if tags.get("lit") == "yes" and hw in {"footway", "cycleway", "pedestrian"}:
            pop = min(95, pop + 4)
        if re.search(r"grand raid|diagonale|littoral|barachois|boucan|ermitage|ma[iï]do|orangers|scout|cap noir|providence|colorado", name_lc):
            pop = min(98, pop + 8)

        if risky:
            pop = min(pop, 12)

        flags = 0
        if risky:
            flags |= FLAG_RISKY
        if is_rel:
            flags |= FLAG_ROUTE_REL
        if is_gr:
            flags |= FLAG_GR
        if looks_trail_name or is_onf:
            flags |= FLAG_NAMED_TRAIL

        self.ways[w.id] = {
            "id": w.id,
            "nodes": nodes,
            "hw": hw,
            "cls": cls,
            "pop": int(pop),
            "flags": flags,
            "name": name,
            "ref": ref,
            "is_onf": is_onf,
            "rel_idxs": rel_idxs,
        }
        self.needed_nodes.update(nodes)


class NodeHandler(osmium.SimpleHandler):
    def __init__(self, needed_nodes):
        super().__init__()
        self.needed_nodes = needed_nodes
        self.coords = {}  # node_id -> (lat, lon)

    def node(self, n):
        if n.id in self.needed_nodes:
            self.coords[n.id] = (n.location.lat, n.location.lon)


# -----------------------------------------------------------------------------
# Construction graphe, heatmap & catalogue
# -----------------------------------------------------------------------------
def classify_sector(lat, lon):
    if lat >= -21.015 and lon >= 55.395:
        return "Nord"
    if lon >= 55.365 and lat <= -20.975 and lat >= -21.135:
        return "Mafate Bordure"
    if (lat < -21.015 and lon < 55.295) or (lat >= -21.015 and lon < 55.345):
        return "Littoral Ouest"
    return "Hauts Ouest"


def build_data():
    os.makedirs(DATA_DIR, exist_ok=True)
    pbf_path = ensure_file(PBF_URL, os.path.join(CACHE_DIR, "reunion-latest.osm.pbf"))
    dem_paths = [
        ensure_file(url, os.path.join(CACHE_DIR, fn)) for fn, url in DEM_URLS.items()
    ]

    print("Chargement Copernicus DEM 30m...")
    dem = DemSampler(dem_paths)
    for label, lat, lon, lo, hi in LANDMARKS:
        ele = dem.sample(lat, lon)
        status = "OK" if lo <= ele <= hi else "CHECK!"
        print(f"  DEM {label:28s} : {ele:7.1f} m  [{status}] (attendu {lo}-{hi} m)")

    print("Passe 1 : Relations hiking/running/foot...")
    rel_h = RelationHandler()
    rel_h.apply_file(pbf_path, locations=False)
    print(f"  {len(rel_h.relations)} relations trouvées.")

    print("Passe 2 : Filtrage des ways...")
    way_h = WayHandler(rel_h.way_rels, rel_h.relations)
    way_h.apply_file(pbf_path, locations=False)
    print(f"  {len(way_h.ways)} ways candidats, {len(way_h.needed_nodes)} nœuds référencés.")

    print("Passe 3 : Lecture des coordonnées nœuds...")
    node_h = NodeHandler(way_h.needed_nodes)
    node_h.apply_file(pbf_path, locations=False)
    coords = node_h.coords
    print(f"  {len(coords)} nœuds chargés.")

    # Découpe des ways au polygone Nord & Ouest (on conserve les segments dont les 2 extrémités sont dans le polygone)
    kept_ways = {}
    node_deg = defaultdict(int)
    node_edge_sigs = defaultdict(set)
    node_elevs = {}

    def get_ele(nid):
        if nid not in node_elevs:
            la, lo = coords[nid]
            node_elevs[nid] = dem.sample(la, lo)
        return node_elevs[nid]

    for wid, w in way_h.ways.items():
        # Découper en sous-chaînes dans le polygone
        ns = w["nodes"]
        run = []
        sub_idx = 0
        for nid in ns:
            c = coords.get(nid)
            if c is not None and point_in_poly(c[0], c[1]):
                run.append(nid)
            else:
                if len(run) >= 2:
                    key = (wid, sub_idx)
                    sub_idx += 1
                    kept_ways[key] = {**w, "nodes": run, "sub_key": key}
                run = []
        if len(run) >= 2:
            key = (wid, sub_idx)
            kept_ways[key] = {**w, "nodes": run, "sub_key": key}

    print(f"  {len(kept_ways)} segments de ways dans le polygone Réunion Nord & Ouest.")

    # Exclure les rues de service anonymes ultra-courtes non reliées si besoin
    # Compter le degré de chaque nœud OSM et détecter les changements d'attributs
    for key, w in kept_ways.items():
        ns = w["nodes"]
        sig = (w["cls"], w["flags"] & FLAG_RISKY, w["pop"] // 15, w["name"])
        for i, nid in enumerate(ns):
            if i == 0 or i == len(ns) - 1:
                node_deg[nid] += 1
            else:
                node_deg[nid] += 2
            node_edge_sigs[nid].add(sig)

    junctions = set()
    for nid, deg in node_deg.items():
        if deg != 2 or len(node_edge_sigs[nid]) > 1:
            junctions.add(nid)

    # Aussi forcer les extrémités des ways en jonctions
    for w in kept_ways.values():
        junctions.add(w["nodes"][0])
        junctions.add(w["nodes"][-1])

    # Contraction des chaînes entre jonctions
    raw_edges = []
    for key, w in kept_ways.items():
        ns = w["nodes"]
        cls = w["cls"]
        flags = w["flags"]
        pop = w["pop"]
        name = w["name"]

        start_i = 0
        for i in range(1, len(ns)):
            if ns[i] in junctions or i == len(ns) - 1:
                chain = ns[start_i:i + 1]
                start_i = i
                if len(chain) < 2 or chain[0] == chain[-1] and len(chain) == 2:
                    continue
                pts = [(coords[nid][0], coords[nid][1], get_ele(nid)) for nid in chain]
                dist_m = 0.0
                for k in range(len(pts) - 1):
                    dist_m += haversine_m(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1])
                if dist_m < 1.0:
                    continue
                eles = [p[2] for p in pts]
                up_m, dn_m = compute_gain_loss(eles, hysteresis=5.0)
                # Tolérance DP adaptative pour optimiser la taille de graph.json
                if cls == 0:
                    tol = 8.0
                elif cls == 1:
                    tol = 11.0
                else:
                    tol = 18.0
                simp = douglas_peucker(pts, tol)
                raw_edges.append({
                    "u_osm": chain[0],
                    "v_osm": chain[-1],
                    "dist": dist_m,
                    "up": up_m,
                    "dn": dn_m,
                    "pop": pop,
                    "cls": cls,
                    "flags": flags,
                    "name": name,
                    "pts": simp,
                })

    print(f"  {len(raw_edges)} arêtes contractées avant filtrage de connexité.")

    # Composantes connexes : garder la composante principale + composantes sentiers > 1.5 km
    adj_tmp = defaultdict(list)
    for idx, e in enumerate(raw_edges):
        adj_tmp[e["u_osm"]].append((e["v_osm"], idx))
        adj_tmp[e["v_osm"]].append((e["u_osm"], idx))

    visited = set()
    comps = []
    for nid in adj_tmp:
        if nid in visited:
            continue
        q = deque([nid])
        visited.add(nid)
        comp_nodes = set()
        comp_edges = set()
        comp_len = 0.0
        comp_trail_len = 0.0
        while q:
            cur = q.popleft()
            comp_nodes.add(cur)
            for nb, eidx in adj_tmp[cur]:
                if eidx not in comp_edges:
                    comp_edges.add(eidx)
                    e = raw_edges[eidx]
                    comp_len += e["dist"]
                    if e["cls"] <= 1:
                        comp_trail_len += e["dist"]
                if nb not in visited:
                    visited.add(nb)
                    q.append(nb)
        comps.append((comp_len, comp_trail_len, comp_nodes, comp_edges))

    comps.sort(key=lambda x: x[0], reverse=True)
    kept_edge_idxs = set()
    if comps:
        kept_edge_idxs.update(comps[0][3])
        print(f"  Composante principale : {len(comps[0][2])} nœuds, {comps[0][0]/1000:.1f} km.")
        extra = 0
        for comp_len, comp_trail_len, comp_nodes, comp_edges in comps[1:]:
            if comp_trail_len >= 1500.0:
                kept_edge_idxs.update(comp_edges)
                extra += 1
        print(f"  Composantes sentier secondaires conservées (>1.5 km) : {extra}.")

    final_edges_raw = [raw_edges[i] for i in sorted(kept_edge_idxs)]

    # Vérifier si graph.json serait trop lourd : simplification supplémentaire des routes service si > 32000 arêtes
    if len(final_edges_raw) > 40000:
        print(f"  Beaucoup d'arêtes ({len(final_edges_raw)}), élagage des impasses 'service' courtes...")
        deg_f = defaultdict(int)
        for e in final_edges_raw:
            deg_f[e["u_osm"]] += 1
            deg_f[e["v_osm"]] += 1
        pruned = []
        for e in final_edges_raw:
            if e["cls"] == 2 and e["pop"] <= 24 and not e["name"] and (
                deg_f[e["u_osm"]] == 1 or deg_f[e["v_osm"]] == 1
            ) and e["dist"] < 250:
                continue
            pruned.append(e)
        final_edges_raw = pruned
        print(f"  Après élagage impasses service : {len(final_edges_raw)} arêtes.")

    # Indexation compacte des nœuds et des noms
    node_id_map = {}
    nodes_flat = []

    def get_compact_node(osm_id):
        if osm_id not in node_id_map:
            idx = len(node_id_map)
            node_id_map[osm_id] = idx
            la, lo = coords[osm_id]
            el = get_ele(osm_id)
            nodes_flat.extend([int(round(la * 1e5)), int(round(lo * 1e5)), int(round(el))])
        return node_id_map[osm_id]

    name_counts = defaultdict(int)
    for e in final_edges_raw:
        if e["name"]:
            name_counts[e["name"]] += 1
    names = sorted(name_counts.keys(), key=lambda x: (-name_counts[x], x))
    name_map = {n: i for i, n in enumerate(names)}

    edges_compact = []
    for e in final_edges_raw:
        u = get_compact_node(e["u_osm"])
        v = get_compact_node(e["v_osm"])
        pts = e["pts"]
        # Delta-encodage des points intermédiaires uniquement
        pts_flat = []
        if len(pts) > 2:
            prev_la = int(round(pts[0][0] * 1e5))
            prev_lo = int(round(pts[0][1] * 1e5))
            prev_el = int(round(pts[0][2]))
            for p in pts[1:-1]:
                la = int(round(p[0] * 1e5))
                lo = int(round(p[1] * 1e5))
                el = int(round(p[2]))
                pts_flat.extend([la - prev_la, lo - prev_lo, el - prev_el])
                prev_la, prev_lo, prev_el = la, lo, el
        n_idx = name_map[e["name"]] if e["name"] else -1
        edges_compact.append([
            u,
            v,
            int(round(e["dist"])),
            int(round(e["up"])),
            int(round(e["dn"])),
            int(e["pop"]),
            int(e["cls"]),
            int(e["flags"]),
            n_idx,
            pts_flat,
        ])

    # Stats globales graphe
    total_km = sum(e[2] for e in edges_compact) / 1000.0
    trail_km = sum(e[2] for e in edges_compact if e[6] == 0) / 1000.0
    track_km = sum(e[2] for e in edges_compact if e[6] == 1) / 1000.0
    risky_km = sum(e[2] for e in edges_compact if e[7] & FLAG_RISKY) / 1000.0

    graph_obj = {
        "meta": {
            "region": "La Réunion — Nord & Ouest",
            "bbox": [LAT_MIN, LON_MIN, LAT_MAX, LON_MAX],
            "polygon": [[round(p[0], 4), round(p[1], 4)] for p in ZONE_POLY],
            "nodes": len(node_id_map),
            "edges": len(edges_compact),
            "totalKm": round(total_km, 1),
            "trailKm": round(trail_km, 1),
            "trackKm": round(track_km, 1),
            "riskyKm": round(risky_km, 1),
        },
        "names": names,
        "nodes": nodes_flat,
        "edges": edges_compact,
    }

    graph_path = os.path.join(DATA_DIR, "graph.json")
    with open(graph_path, "w", encoding="utf-8") as f:
        json.dump(graph_obj, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Écrit {graph_path} : {os.path.getsize(graph_path)/1e6:.2f} Mo "
          f"({len(node_id_map)} nœuds, {len(edges_compact)} arêtes, {total_km:.0f} km dont {trail_km:.0f} km sentiers)")

    # -------------------------------------------------------------------------
    # Génération heatmap.json
    # -------------------------------------------------------------------------
    print("Génération heatmap.json...")
    hot_lines = []
    warm_lines = []
    mild_lines = []
    avoid_lines = []

    for key, w in kept_ways.items():
        cls = w["cls"]
        pop = w["pop"]
        risky = bool(w["flags"] & FLAG_RISKY)
        if not risky:
            # On garde tous les sentiers/pistes + les voies vertes/front de mer/routes populaires (>= 68)
            if cls == 2 and pop < 68:
                continue
        pts = [(coords[nid][0], coords[nid][1], 0.0) for nid in w["nodes"]]
        if len(pts) < 2:
            continue
        simp = douglas_peucker(pts, 14.0)
        flat = []
        for p in simp:
            flat.append(int(round(p[0] * 1e5)))
            flat.append(int(round(p[1] * 1e5)))
        if risky:
            avoid_lines.append(flat)
        elif pop >= 82:
            hot_lines.append(flat)
        elif pop >= 64:
            warm_lines.append(flat)
        elif pop >= 48:
            mild_lines.append(flat)

    heatmap_obj = {
        "hot": hot_lines,
        "warm": warm_lines,
        "mild": mild_lines,
        "avoid": avoid_lines,
    }
    heatmap_path = os.path.join(DATA_DIR, "heatmap.json")
    with open(heatmap_path, "w", encoding="utf-8") as f:
        json.dump(heatmap_obj, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Écrit {heatmap_path} : {os.path.getsize(heatmap_path)/1e3:.0f} Ko "
          f"(hot={len(hot_lines)}, warm={len(warm_lines)}, mild={len(mild_lines)}, avoid={len(avoid_lines)})")

    # -------------------------------------------------------------------------
    # Génération trails.json (catalogue réel des sentiers, GR/PR, boucles)
    # -------------------------------------------------------------------------
    print("Génération trails.json...")

    def chain_ways(way_list):
        """Assemble une liste de segments OSM (chacun list of node_ids) en polylignes continues."""
        if not way_list:
            return []
        remaining = [list(w) for w in way_list if len(w) >= 2]
        chains = []
        while remaining:
            cur = remaining.pop(0)
            changed = True
            while changed:
                changed = False
                for i in range(len(remaining) - 1, -1, -1):
                    cand = remaining[i]
                    if cand[0] == cur[-1]:
                        cur.extend(cand[1:])
                        remaining.pop(i)
                        changed = True
                    elif cand[-1] == cur[-1]:
                        cur.extend(reversed(cand[:-1]))
                        remaining.pop(i)
                        changed = True
                    elif cand[-1] == cur[0]:
                        cur = cand[:-1] + cur
                        remaining.pop(i)
                        changed = True
                    elif cand[0] == cur[0]:
                        cur = list(reversed(cand[1:])) + cur
                        remaining.pop(i)
                        changed = True
            chains.append(cur)
        chains.sort(key=len, reverse=True)
        return chains

    def build_trail_entry(tid, name, ttype, nodes_chain, pop, trail_pct, extra_tags):
        pts = [(coords[nid][0], coords[nid][1], get_ele(nid)) for nid in nodes_chain]
        if len(pts) < 2:
            return None
        dist_m = 0.0
        for i in range(len(pts) - 1):
            dist_m += haversine_m(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
        if dist_m < 1400.0:
            return None
        eles = [p[2] for p in pts]
        gain_m, loss_m = compute_gain_loss(eles, hysteresis=4.0)
        min_e = min(eles)
        max_e = max(eles)
        # Simplification adaptative pour garder max ~220 pts par sentier
        tol = 15.0
        simp = douglas_peucker(pts, tol)
        while len(simp) > 220 and tol < 120.0:
            tol *= 1.4
            simp = douglas_peucker(pts, tol)

        lats = [p[0] for p in simp]
        lons = [p[1] for p in simp]
        mid_lat = sum(lats) / len(lats)
        mid_lon = sum(lons) / len(lons)
        end_dist = haversine_m(pts[0][0], pts[0][1], pts[-1][0], pts[-1][1])
        is_loop = end_dist < max(250.0, dist_m * 0.08)

        sector = classify_sector(mid_lat, mid_lon)
        if not is_loop and ttype == "Sentier Trail":
            if sector == "Littoral Ouest" and max_e < 120:
                ttype = "Littoral"
        if is_loop and ttype == "Sentier Trail":
            ttype = "Boucle"

        return {
            "id": tid,
            "name": name.strip(),
            "sector": sector,
            "type": ttype,
            "distanceM": int(round(dist_m)),
            "gainM": int(round(gain_m)),
            "lossM": int(round(loss_m)),
            "minEle": int(round(min_e)),
            "maxEle": int(round(max_e)),
            "popularity": int(pop),
            "surfaceTrailPct": int(round(trail_pct)),
            "isLoop": is_loop,
            "start": [round(pts[0][0], 5), round(pts[0][1], 5)],
            "end": [round(pts[-1][0], 5), round(pts[-1][1], 5)],
            "bounds": [
                round(min(lats), 5), round(min(lons), 5),
                round(max(lats), 5), round(max(lons), 5),
            ],
            "tags": extra_tags,
            "coords": [[round(p[0], 5), round(p[1], 5), int(round(p[2]))] for p in simp],
        }

    trails = []
    seen_norm = set()

    # 1) Relations OSM hiking / running / foot
    for ri, rel in enumerate(rel_h.relations):
        rname = (rel["name"] or rel["ref"]).strip()
        if not rname or len(rname) < 3:
            continue
        # Ignorer les relations de randonnées purement hors zone
        sub_ways = []
        trail_dist = 0.0
        tot_dist = 0.0
        for wid in rel["way_ids"]:
            # Trouver tous les sous-segments kept_ways de ce way_id
            for (k_wid, _), kw in kept_ways.items():
                if k_wid == wid:
                    sub_ways.append(kw["nodes"])
                    d = sum(
                        haversine_m(coords[kw["nodes"][j]][0], coords[kw["nodes"][j]][1],
                                    coords[kw["nodes"][j + 1]][0], coords[kw["nodes"][j + 1]][1])
                        for j in range(len(kw["nodes"]) - 1)
                    )
                    tot_dist += d
                    if kw["cls"] <= 1:
                        trail_dist += d
        if not sub_ways or tot_dist < 1800:
            continue
        chains = chain_ways(sub_ways)
        if not chains:
            continue
        best_chain = chains[0]
        # Éviter de couper une énorme relation avec label ambigu
        label = rname
        if rel["ref"] and rel["ref"].lower() not in rname.lower() and len(rel["ref"]) <= 12:
            label = f"{rel['ref']} · {rname}"
        if rel["is_gr"] and "nord/ouest" not in label.lower() and tot_dist > 25000:
            label = f"{label} (portion Nord/Ouest)"
        trail_pct = 100.0 * trail_dist / max(1.0, tot_dist)
        tags = []
        if rel["is_gr"]:
            tags.append("GR")
        elif rel["network"] == "lwn":
            tags.append("PR")
        if rel["route"] == "running":
            tags.append("Running")
        if rel["operator"]:
            if "onf" in rel["operator"].lower():
                tags.append("ONF")
        entry = build_trail_entry(
            f"rel-{rel['osm_id']}",
            label,
            "GR / PR",
            best_chain,
            96 if rel["is_gr"] else 90,
            trail_pct,
            tags,
        )
        if entry:
            trails.append(entry)
            seen_norm.add(normalize_text(rname))

    # 2) Grands sentiers / pistes / chemins nommés (ONF / trails emblématiques)
    grouped_named = defaultdict(list)
    grouped_meta = {}
    for key, w in kept_ways.items():
        if w["cls"] > 1 and not (w["hw"] in {"footway", "cycleway", "pedestrian"} and w["pop"] >= 76):
            continue
        if w["flags"] & FLAG_RISKY:
            continue
        name = w["name"]
        if not name or len(name) < 5 or len(name) > 58:
            continue
        # Ignorer les rues classiques / chemins résidentiels génériques
        norm = normalize_text(name)
        if norm in seen_norm:
            continue
        if re.match(r"^(rue|avenue|impasse|allee|boulevard|lotissement|place|square|rd\s*\d|rn\s*\d|n\s*\d|d\s*\d)", norm):
            continue
        if not any(kw in name.lower() for kw in TRAIL_NAME_KEYWORDS):
            continue
        grouped_named[norm].append(w["nodes"])
        if norm not in grouped_meta:
            grouped_meta[norm] = {
                "name": name,
                "pop": w["pop"],
                "onf": w["is_onf"],
                "trail_len": 0.0,
                "tot_len": 0.0,
            }
        else:
            grouped_meta[norm]["pop"] = max(grouped_meta[norm]["pop"], w["pop"])
            grouped_meta[norm]["onf"] = grouped_meta[norm]["onf"] or w["is_onf"]
        seg_d = sum(
            haversine_m(coords[w["nodes"][j]][0], coords[w["nodes"][j]][1],
                        coords[w["nodes"][j + 1]][0], coords[w["nodes"][j + 1]][1])
            for j in range(len(w["nodes"]) - 1)
        )
        grouped_meta[norm]["tot_len"] += seg_d
        if w["cls"] <= 1:
            grouped_meta[norm]["trail_len"] += seg_d

    named_candidates = []
    for norm, ways_list in grouped_named.items():
        meta = grouped_meta[norm]
        if meta["tot_len"] < 1800:
            continue
        chains = chain_ways(ways_list)
        if not chains:
            continue
        best_chain = chains[0]
        trail_pct = 100.0 * meta["trail_len"] / max(1.0, meta["tot_len"])
        tags = []
        if meta["onf"]:
            tags.append("ONF")
        if trail_pct >= 80:
            tags.append("Trail")
        elif trail_pct >= 40:
            tags.append("Mixte")
        entry = build_trail_entry(
            f"osm-{norm.replace(' ', '-')[:28]}",
            meta["name"],
            "Sentier Trail",
            best_chain,
            meta["pop"],
            trail_pct,
            tags,
        )
        if entry:
            # Score pour sélectionner les plus pertinents
            score = (
                entry["popularity"] * 1.4
                + min(entry["distanceM"], 12000) / 300.0
                + (15 if meta["onf"] else 0)
                + (12 if entry["isLoop"] else 0)
            )
            named_candidates.append((score, entry))

    named_candidates.sort(key=lambda x: x[0], reverse=True)
    # Limiter le catalogue à ~65 sentiers majeurs pour rester rapide & lisible
    max_named = max(35, 65 - len(trails))
    for _, entry in named_candidates[:max_named]:
        trails.append(entry)

    # Tri final : GR/PR puis popularité puis distance
    trails.sort(key=lambda t: (0 if t["type"] == "GR / PR" else 1, -t["popularity"], -t["distanceM"]))

    trails_path = os.path.join(DATA_DIR, "trails.json")
    with open(trails_path, "w", encoding="utf-8") as f:
        json.dump({"trails": trails}, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Écrit {trails_path} : {os.path.getsize(trails_path)/1e3:.0f} Ko ({len(trails)} sentiers au catalogue)")
    print("\nTop 15 sentiers extraits :")
    for t in trails[:15]:
        print(f"  - [{t['type']:13s}] {t['name'][:42]:42s} | {t['sector']:14s} | "
              f"{t['distanceM']/1000:5.1f} km | D+ {t['gainM']:4d} m | pop {t['popularity']}")


if __name__ == "__main__":
    build_data()
