"""
rede_osm.py — processamento das vias do OpenStreetMap para o app
=================================================================

Usado por gerar_dados.py. Recebe as vias baixadas pelo coletor
(tools/coletar-dados-sul.html → osm-sul-<UF>.json.gz) e:

1. AJUSTA AS FEDERAIS: cada trecho do SNV (km oficiais, 1 ponto por km) é
   "encaixado" no traçado real da BR no OSM (menor caminho entre os marcos).
   O ID e a quilometragem oficiais não mudam — só o desenho das curvas.
2. COMPLETA AS FEDERAIS: trechos com ref BR no OSM que o SNV não cobre
   (ex.: pedaços sob jurisdição estadual) entram na BR como trechos extras.
3. MONTA AS ESTADUAIS: todas as vias com ref estadual (PR, SC, ERS…) viram
   linhas contínuas por rodovia (pistas duplas viram uma só, ramais
   relevantes são mantidos), divididas em trechos de ~10 km.
4. TRECHOS COINCIDENTES são compartilhados: se a PR-317 usa a mesma pista
   da BR-369, o trecho é um só e pertence às duas rodovias.

Toda a geometria é processada em metros (projeção equiretangular local).
"""
import math
import re
from collections import defaultdict

import networkx as nx
import numpy as np
import shapely
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import LineString, Point
from shapely.ops import substring

SEG_M = 10_000          # tamanho alvo do trecho
MIN_PIECE_M = 3_000     # pedaços menores são fundidos ao vizinho
MIN_PART_M = 1_000      # partes menores são descartadas
COVER_M = 120           # distância para considerar "mesma pista" (geral)
COVER_BR_M = 400        # idem, para vias marcadas BR contra o traçado do SNV
MIN_COVER_RUN_M = 1_200 # coincidência mais curta que isso é só cruzamento
BRANCH_M = 150          # nós a até 150 m do eixo pertencem a ele (pista dupla)

PREFIXOS = {
    "PR": {"PR", "PRC", "PRT"},
    "SC": {"SC", "SCT", "SCD", "SCH", "SCL"},
    "RS": {"ERS", "RS", "RSC", "VRS", "RST"},
}


# ------------------------------------------------------------------ projeção
class Proj:
    def __init__(self, lat0):
        self.kx = 111_320.0 * math.cos(math.radians(lat0))
        self.ky = 110_574.0

    def xy(self, lat, lon):
        return (lon * self.kx, lat * self.ky)

    def ll(self, x, y):
        return (y / self.ky, x / self.kx)


def norm_ref(r, uf=None):
    m = re.match(r"^\s*([A-Za-z]+)\s*-?\s*0*(\d+)\s*([A-Za-z]?)\s*$", r)
    if not m:
        return None
    pre, num, suf = m.group(1).upper(), int(m.group(2)), m.group(3).upper()
    if uf == "RS" and pre == "RS":
        pre = "ERS"          # designação oficial do DAER
    return f"{pre}-{num:03d}{suf}"


def refs_of(tags, uf):
    out = set()
    for r in re.split(r"[;,/]", (tags or {}).get("ref", "")):
        n = norm_ref(r, uf)
        if n:
            out.add(n)
    return out


def load_osm(obj, uf):
    """elements da Overpass -> (vias, lugares)"""
    ways, places = [], []
    for e in obj.get("elements", []):
        if e.get("type") == "way" and e.get("geometry"):
            if e.get("tags", {}).get("highway") in ("dummy", "construction", "proposed", "abandoned"):
                continue
            pts = [(g["lat"], g["lon"]) for g in e["geometry"] if g]
            if len(pts) < 2:
                continue
            ways.append({"refs": refs_of(e.get("tags"), uf), "hw": e.get("tags", {}).get("highway", ""), "pts": pts})
        elif e.get("type") == "node" and e.get("tags", {}).get("name"):
            t = e["tags"]
            pop = None
            try:
                pop = int(re.sub(r"[^\d]", "", t.get("population", "")) or 0) or None
            except ValueError:
                pass
            places.append({"nome": t["name"], "lat": e["lat"], "lon": e["lon"], "pop": pop, "place": t.get("place")})
    return ways, places


# ------------------------------------------------------------------ grafo
def key(lat, lon):
    return (round(lat * 1e7), round(lon * 1e7))


def build_graph(ways, proj, br_refs=frozenset()):
    G = nx.Graph()
    xy = {}
    for w in ways:
        br = bool(w["refs"] & br_refs) if br_refs else any(r.startswith("BR-") for r in w["refs"])
        ks = [key(*p) for p in w["pts"]]
        for k, p in zip(ks, w["pts"]):
            if k not in xy:
                xy[k] = proj.xy(*p)
        for a, b in zip(ks, ks[1:]):
            if a == b:
                continue
            d = math.dist(xy[a], xy[b])
            if G.has_edge(a, b):
                if d < G[a][b]["w"]:
                    G[a][b]["w"] = d
                G[a][b]["br"] = G[a][b]["br"] or br
            else:
                G.add_edge(a, b, w=d, br=br)
    return G, xy


def _diameter(H):
    src = next(iter(H.nodes))
    d = nx.single_source_dijkstra_path_length(H, src, weight="w")
    A = max(d, key=d.get)
    dist, paths = nx.single_source_dijkstra(H, A, weight="w")
    B = max(dist, key=dist.get)
    return paths[B], dist[B]


def _near_mask(points_xy, lines, tol):
    """True para cada ponto a até `tol` m de alguma das linhas"""
    if not lines or not len(points_xy):
        return np.zeros(len(points_xy), dtype=bool)
    tree = STRtree(lines)
    pts = shapely.points(np.asarray(points_xy))
    idx_pts, _ = tree.query_nearest(pts, max_distance=tol, all_matches=False)
    mask = np.zeros(len(points_xy), dtype=bool)
    mask[idx_pts] = True
    return mask


def extract_parts(G, xy):
    """Eixos principais de cada componente + ramais relevantes.
    Retorna lista de (coords_xy, br_flags_por_vértice)."""
    parts = []
    comps = sorted(nx.connected_components(G), key=lambda c: -sum(G[u][v]["w"] for u, v in G.subgraph(c).edges))
    for comp in comps:
        stack = [G.subgraph(comp).copy()]
        accepted_lines = []
        while stack:
            H = stack.pop()
            if H.number_of_edges() == 0 or H.size(weight="w") < MIN_PART_M:
                continue
            path, L = _diameter(H)
            if L < MIN_PART_M:
                continue
            coords = [xy[k] for k in path]
            br = [False] * len(path)
            for i, (a, b) in enumerate(zip(path, path[1:])):
                if H[a][b].get("br"):
                    br[i] = br[i + 1] = True
            # liga o ramal ao eixo já aceito (evita "buraco" na junção)
            if accepted_lines:
                for end in (0, -1):
                    p = Point(coords[end])
                    best = min(accepted_lines, key=lambda ln: ln.distance(p))
                    if best.distance(p) < BRANCH_M * 1.6:
                        q = best.interpolate(best.project(p)).coords[0]
                        if end == 0:
                            coords.insert(0, q); br.insert(0, br[0])
                        else:
                            coords.append(q); br.append(br[-1])
            parts.append((coords, br))
            line = LineString(coords)
            accepted_lines.append(line)
            # remove os nós cobertos pelo eixo (inclui a outra pista) e segue nos ramais
            nodes = list(H.nodes)
            mask = _near_mask([xy[n] for n in nodes], [line], BRANCH_M)
            H.remove_nodes_from([n for n, m in zip(nodes, mask) if m])
            for c in nx.connected_components(H):
                sub = H.subgraph(c)
                if sub.size(weight="w") >= MIN_PART_M:
                    stack.append(sub.copy())
    return parts


def order_parts(parts):
    if len(parts) < 2:
        return parts
    ends = [(p[0][0], p[0][-1]) for p in parts]
    allp = np.array([e for pair in ends for e in pair])
    c = allp.mean(axis=0)
    bi, bend = max(((i, j) for i in range(len(parts)) for j in (0, 1)), key=lambda t: math.dist(ends[t[0]][t[1]], c))
    used = {bi}
    first = parts[bi] if bend == 0 else (parts[bi][0][::-1], parts[bi][1][::-1])
    out = [first]
    while len(used) < len(parts):
        tail = out[-1][0][-1]
        best = None
        for i, p in enumerate(parts):
            if i in used:
                continue
            d0, d1 = math.dist(tail, p[0][0]), math.dist(tail, p[0][-1])
            d = min(d0, d1)
            if best is None or d < best[0]:
                best = (d, i, d1 < d0)
        used.add(best[1])
        p = parts[best[1]]
        out.append((p[0][::-1], p[1][::-1]) if best[2] else p)
    return out


def _self_overlap(coords, cum, tol=150.0, gap=2000.0):
    """Vértices que voltam por cima do próprio eixo (eixo que "vai e volta"
    pelas duas pistas de uma avenida). Curvas de serra não entram porque a
    sobreposição precisa durar mais que MIN_COVER_RUN_M."""
    n = len(coords)
    mask = np.zeros(n, dtype=bool)
    if n < 4:
        return mask
    segs = shapely.linestrings(np.stack([np.asarray(coords[:-1]), np.asarray(coords[1:])], axis=1))
    tree = STRtree(segs)
    ip, isg = tree.query(shapely.points(np.asarray(coords)), predicate="dwithin", distance=tol)
    c = np.asarray(cum)
    hit = c[isg + 1] < c[ip] - gap
    mask[ip[hit]] = True
    return mask


def runs_vs(coords, br, idx_all, idx_fed):
    """Divide um eixo em trechos próprios e cobertos (já existentes)."""
    n = len(coords)
    cum = [0.0]
    for a, b in zip(coords, coords[1:]):
        cum.append(cum[-1] + math.dist(a, b))
    cov_all = _near_mask(coords, idx_all, COVER_M)
    cov_fed = _near_mask(coords, idx_fed, COVER_BR_M)
    selfm = _self_overlap(coords, cum)
    cov = [bool(cov_all[i] or (br[i] and cov_fed[i]) or selfm[i]) for i in range(n)]
    runs = []
    i = 0
    while i < n:
        j = i
        while j + 1 < n and cov[j + 1] == cov[i]:
            j += 1
        runs.append([cov[i], i, j])
        i = j + 1
    for r in runs:   # coincidência curta = cruzamento → mantém
        if r[0] and cum[min(r[2] + 1, n - 1)] - cum[max(r[1] - 1, 0)] < MIN_COVER_RUN_M:
            r[0] = False
    merged = []
    for r in runs:
        if merged and merged[-1][0] == r[0]:
            merged[-1][2] = r[2]
        else:
            merged.append(r)
    out = []
    for k, (c, a, b) in enumerate(merged):
        a2 = a - 1 if k > 0 else a
        own_back = bool(c and selfm[a:b + 1].mean() > 0.6)   # volta pela outra pista: só descarta
        out.append({"covered": c, "a": a2, "b": b, "len": cum[b] - cum[a2], "self": own_back})
    return out, cum


# ------------------------------------------------------------------ montagem de uma rodovia
class Network:
    """Acumula os trechos (em metros) de um estado e indexa para coincidências."""

    def __init__(self, proj, munis_tree, munis_names):
        self.proj = proj
        self.segs = {}          # id -> dict(props + 'xy')
        self.fed_lines = []     # LineStrings (m) das federais
        self.all_lines = []     # LineStrings (m) de todos os trechos
        self.all_ids = []
        self.munis_tree = munis_tree
        self.munis_names = munis_names

    def add_seg(self, sid, xy, props, fed=False):
        props = dict(props)
        props["xy"] = xy
        self.segs[sid] = props
        ln = LineString(xy)
        self.all_lines.append(ln)
        self.all_ids.append(sid)
        if fed:
            self.fed_lines.append(ln)

    def municipios(self, xy):
        out = []
        n = len(xy)
        for p in (xy[0], xy[n // 2], xy[-1]):
            lat, lon = self.proj.ll(*p)
            idx = self.munis_tree.query(Point(lon, lat), predicate="intersects")
            nm = self.munis_names[idx[0]] if len(idx) else None
            if nm and nm not in out:
                out.append(nm)
        return out[:2]

    def borrow(self, xy_run, tol=150):
        """trechos existentes sob um eixo coberto"""
        if not self.all_lines:
            return []
        tree = STRtree(self.all_lines)
        step = max(1, len(xy_run) // 25)
        pts = shapely.points(np.asarray(xy_run[::step]))
        _, idx = tree.query_nearest(pts, max_distance=tol, all_matches=False)
        seen, out = set(), []
        for i in idx:
            sid = self.all_ids[i]
            if sid not in seen:
                seen.add(sid)
                out.append(sid)
        return out


def build_road(net, ref, uf, parts, kind, id_prefix=None, min_own_m=MIN_PART_M, keep=None):
    """id_prefix: prefixo do ID do trecho antes do km (padrão "<ref>/<uf>/")."""
    """Cria os trechos próprios de uma rodovia e empresta os coincidentes.
    Retorna (seg_ids_ordenados, extensao_km) ou None."""
    rid = f"{ref}_{uf}"
    parts = order_parts(parts)
    prefix = id_prefix or f"{ref}/{uf}/"
    own, borrowed = [], []          # (pos_m, sid)
    offset = 0.0
    used_ids = set()
    for coords, br in parts:
        runs, cum = runs_vs(coords, br, net.all_lines, net.fed_lines)
        for r in runs:
            xy = coords[r["a"]: r["b"] + 1]
            p0 = offset + cum[r["a"]]
            if r["covered"]:
                if r.get("self"):
                    continue
                for sid in net.borrow(xy, COVER_BR_M if any(br[r["a"]: r["b"] + 1]) else 150):
                    borrowed.append((p0, sid))
                continue
            if r["len"] < min_own_m or len(xy) < 2:
                continue
            line = LineString(xy)
            L = line.length
            # cortes em múltiplos de 10 km da posição acumulada na rodovia
            cuts = [0.0] + [k * SEG_M - p0 for k in range(int(p0 // SEG_M) + 1, int((p0 + L) // SEG_M) + 1)] + [L]
            cuts = sorted(set(c for c in cuts if 0 <= c <= L))
            pieces = [[cuts[i], cuts[i + 1]] for i in range(len(cuts) - 1)]
            if len(pieces) > 1 and pieces[0][1] - pieces[0][0] < MIN_PIECE_M:
                pieces[1][0] = pieces[0][0]; pieces.pop(0)
            if len(pieces) > 1 and pieces[-1][1] - pieces[-1][0] < MIN_PIECE_M:
                pieces[-2][1] = pieces[-1][1]; pieces.pop()
            for s, e in pieces:
                g = substring(line, s, e)
                if g.is_empty or g.length < 50:
                    continue
                if keep is not None:          # só trechos dentro do estado
                    mid = g.interpolate(0.5, normalized=True)
                    if not keep(*net.proj.ll(mid.x, mid.y)):
                        continue
                g = g.simplify(12)
                pxy = list(g.coords)
                km0 = int((p0 + s) / 1000)
                sid = f"{prefix}{km0}"
                n = 2
                while sid in used_ids or sid in net.segs:
                    sid = f"{prefix}{km0}-{n}"; n += 1
                used_ids.add(sid)
                props = {
                    "id": sid, "dono": rid, "rodovias": [rid],
                    "kmInicio": round((p0 + s) / 1000), "kmFim": round((p0 + e) / 1000),
                    "extensaoKm": round((e - s) / 1000, 1),
                    "municipios": net.municipios(pxy), "kmAproximado": True, "origem": "osm",
                }
                net.add_seg(sid, pxy, props, fed=(kind == "federal"))
                own.append((p0 + s, sid))
        offset += cum[-1] + 1.0
    if not own and not borrowed:
        return None
    seen, ordered = set(), []
    for _, sid in sorted(own + borrowed, key=lambda t: t[0]):
        if sid in seen:
            continue
        seen.add(sid)
        ordered.append(sid)
        rods = net.segs[sid]["rodovias"]
        if rid not in rods:
            rods.append(rid)
    km = sum(net.segs[s]["extensaoKm"] for s in ordered)
    return ordered, km


# ------------------------------------------------------------------ federais: ajuste fino ao OSM
def _bridge_gaps(G, xy, tol=50.0):
    """liga pontas soltas a vias vizinhas (vias do OSM que se tocam sem nó comum)"""
    nodes = list(G.nodes)
    if len(nodes) < 2:
        return
    kd = cKDTree(np.array([xy[n] for n in nodes]))
    for n in [n for n in nodes if G.degree(n) == 1]:
        for d, j in zip(*kd.query(xy[n], k=min(6, len(nodes)), distance_upper_bound=tol)):
            if not np.isfinite(d) or j >= len(nodes):
                continue
            m = nodes[j]
            if m != n and not G.has_edge(n, m):
                G.add_edge(n, m, w=max(d, 1.0), br=False)
                break


def _try_snap(G, xy, keys, kd, mk, official):
    d0, i0 = kd.query(mk[0]); d1, i1 = kd.query(mk[-1])
    if d0 > 500 or d1 > 500 or i0 == i1:
        return None
    try:
        L, path = nx.bidirectional_dijkstra(G, keys[i0], keys[i1], weight="w")
    except nx.NetworkXNoPath:
        return None
    ratio = L / max(official, math.dist(mk[0], mk[-1]))
    lo, hi = (0.6, 1.6) if official < 3000 else (0.82, 1.25)
    if not (lo <= ratio <= hi):
        return None
    line = LineString([xy[k] for k in path])
    if max(line.distance(Point(q)) for q in mk) > 450:
        return None
    return list(line.simplify(8).coords)


def refine_federal(net, fed_features, ways, proj):
    """Encaixa cada trecho do SNV no traçado real da BR (mesmo ID/km).
    1ª tentativa: só as vias com a ref da BR; 2ª: todas as vias numeradas
    perto do trecho, com as pontas soltas religadas (cobre vias sem a ref BR
    ou com pequenas falhas de conexão no OSM)."""
    by_br = defaultdict(list)
    for w in ways:
        for r in w["refs"]:
            if r.startswith("BR-"):
                by_br[r].append(w)
    graphs = {}
    way_lines = [LineString([proj.xy(*p) for p in w["pts"]]) for w in ways]
    way_tree = STRtree(way_lines) if way_lines else None

    def graph_for(br):
        if br not in graphs:
            ws = by_br.get(br, [])
            if not ws:
                graphs[br] = None
            else:
                G, xy = build_graph(ws, proj, frozenset([br]))
                _bridge_gaps(G, xy, 40)
                keys = list(xy.keys())
                graphs[br] = (G, xy, keys, cKDTree(np.array([xy[k] for k in keys])))
        return graphs[br]

    ok = tot = 0
    for f in fed_features:
        p = f["properties"]
        tot += 1
        mk = [proj.xy(c[1], c[0]) for c in f["geometry"]["coordinates"]]
        official = max(1.0, (p["kmFim"] - p["kmInicio"])) * 1000
        res = None
        for rid in p["rodovias"]:
            g = graph_for(rid.split("_")[0])
            if g:
                res = _try_snap(*g, mk, official)
                if res:
                    break
        if res is None and way_tree is not None:
            idx = way_tree.query(LineString(mk).buffer(1500), predicate="intersects")
            if len(idx):
                G, xy = build_graph([ways[i] for i in idx], proj)
                _bridge_gaps(G, xy, 50)
                keys = list(xy.keys())
                res = _try_snap(G, xy, keys, cKDTree(np.array([xy[k] for k in keys])), mk, official)
        if res:
            f["_xy"] = res
            ok += 1
        else:
            f["_xy"] = mk
    return ok, tot


def cidades(seats, places, proj_ll_dist=None):
    """Sedes municipais (lista completa) + população do OSM quando houver."""
    def nrm(s):
        s = "".join(c for c in __import__("unicodedata").normalize("NFD", s) if not __import__("unicodedata").combining(c))
        return re.sub(r"[^a-z0-9]", "", s.lower())
    by_name = defaultdict(list)
    for p in places:
        by_name[nrm(p["nome"])].append(p)
    out = []
    for s in seats:
        pop, tipo = None, None
        for p in by_name.get(nrm(s["nome"]), []):
            if abs(p["lat"] - s["lat"]) < 0.25 and abs(p["lon"] - s["lon"]) < 0.25:
                if p.get("pop"):
                    pop = max(pop or 0, p["pop"])
                if p.get("place") in ("city", "town") and tipo != "city":
                    tipo = p["place"]
        c = {"nome": s["nome"], "lat": round(s["lat"], 4), "lon": round(s["lon"], 4)}
        if pop:
            c["pop"] = pop
        if tipo:
            c["tipo"] = tipo
        if s.get("capital"):
            c["capital"] = True
        out.append(c)
    return out
