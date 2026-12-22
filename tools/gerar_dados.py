#!/usr/bin/env python3
"""
Estradas que Já Percorri — gerador de dados por estado
=====================================================

Gera os arquivos de dados do app a partir de fontes públicas oficiais:

* Marcos de km das rodovias federais (SNV / DNIT, eixo principal construído)
* Malha municipal do IBGE (polígonos) e lista de municípios do IBGE

As três fontes são as cópias versionadas mantidas no repositório público
https://github.com/murkiriel/sabia (pasta gerador/). O script baixa as cópias
automaticamente se elas não estiverem em ./fontes/.

Fontes adicionais (v2 — Região Sul, 100% das rodovias):
* tools/fontes/osm-sul-<UF>.json.gz — vias do OpenStreetMap baixadas pelo
  coletor tools/coletar-dados-sul.html (rodovias estaduais + traçado das BRs
  + cidades com população). Sem esses arquivos, só as federais são geradas.
* Sedes municipais: github.com/kelvins/municipios-brasileiros (baixado sozinho)

Uso:
    pip install shapely networkx scipy numpy
    python tools/gerar_dados.py                 # PR, SC e RS
    python tools/gerar_dados.py --ufs PR        # só um estado

Saídas (relativas à raiz do projeto):
    roads.json                     modelo canônico (Fase 1: Paraná)
    data/states/<UF>.js            pacote do estado (rodovias + trechos GeoJSON)
    data/states/<UF>-base.js       base cartográfica do estado (municípios)
    data/base/brasil-ufs.js        contornos de todas as UFs (mapa offline)

Regras de modelagem:
    * Trechos de ~10 km alinhados aos marcos oficiais de km (km 120–130).
    * ID estável do trecho: "<BR>/<UF>/<kmInicio>"  ex.: "BR-277/PR/120".
    * Trechos coincidentes (ex.: BR-369 sobre a BR-376 entre Arapongas e
      Maringá) são compartilhados: um único trecho físico pertence às duas
      rodovias, então nunca é contado em dobro no total.
"""
import argparse, csv, gzip, io, json, math, os, re, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collections import defaultdict
from datetime import date

try:
    from shapely.geometry import shape, Point, LineString, MultiLineString
    from shapely.ops import unary_union, linemerge
    from shapely import STRtree
except ImportError:
    sys.exit("Instale a dependência: pip install shapely")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTES = os.path.join(ROOT, "tools", "fontes")
BASE_URL = "https://raw.githubusercontent.com/murkiriel/sabia/main/gerador/"
ARQS = ["dnit_snv_marcos.json.gz", "ibge_malha_municipios.json.gz", "ibge_municipios.json.gz"]

SEG_KM = 10          # tamanho alvo do trecho
MIN_PIECE = 3        # pedaços menores que isso são fundidos ao vizinho
MIN_RUN = 2          # trechos isolados menores que isso são descartados
GAP_BRIDGE = 3       # lacunas de até N km entre marcos são ligadas direto

# Estados: nome, gentílico (usado nas conquistas automáticas), ativo por padrão
ESTADOS = {
    "PR": ("Paraná", "Paranaense", True),
    "SC": ("Santa Catarina", "Catarinense", True),
    "RS": ("Rio Grande do Sul", "Gaúcho", True),
}
UF_COD = {"PR": 41, "SC": 42, "RS": 43}
KELVINS_URL = "https://raw.githubusercontent.com/kelvins/municipios-brasileiros/main/csv/municipios.csv"
# preposição usada nos títulos de conquista ("Mestre do Paraná", "Mestre de Goiás")
ARTIGO = {"PR": "do", "MS": "de", "SP": "de", "SC": "de", "RS": "do", "GO": "de", "MG": "de"}
# Rodovias estaduais sugeridas para o importador OpenStreetMap (editáveis no app)
SUGESTOES_ESTADUAIS = {
    "PR": ["PR-445", "PR-317", "PR-323", "PR-151", "PR-090", "PR-092", "PR-170", "PR-158", "PR-466",
           "PR-182", "PR-180", "PR-280", "PR-340", "PR-160", "PR-239", "PR-218", "PR-407", "PR-412", "PR-508"],
    "SC": ["SC-401", "SC-390", "SC-135", "SC-283", "SC-480", "SC-350", "SC-110", "SC-477", "SC-114"],
    "SP": ["SP-330", "SP-348", "SP-280", "SP-310", "SP-300", "SP-270", "SP-070", "SP-055", "SP-150", "SP-160", "SP-225", "SP-255"],
    "RS": ["RS-020", "RS-030", "RS-040", "RS-122", "RS-135", "RS-239", "RS-240", "RS-324", "RS-342", "RS-389", "RS-453"],
    "MS": ["MS-040", "MS-080", "MS-112", "MS-141", "MS-156", "MS-162", "MS-164", "MS-276", "MS-306", "MS-338", "MS-382", "MS-395"],
    "GO": ["GO-020", "GO-060", "GO-070", "GO-080", "GO-118", "GO-164", "GO-174", "GO-184", "GO-206", "GO-210", "GO-330"],
    "MG": ["MG-010", "MG-030", "MG-050", "MG-120", "MG-129", "MG-188", "MG-223", "MG-290", "MG-424", "MG-431", "MG-452"],
}
# Prefixos aceitos no campo ref do OSM (o RS usa ERS/RSC além de RS)
PREFIXOS = {"RS": ["RS", "ERS", "RSC"]}

# Rodovias que entram como "monitoradas" por padrão (as demais aparecem no
# mapa e podem ser monitoradas com um clique). None = todas.
MONITORADAS_PADRAO = {}   # v2: 100% das rodovias monitoradas por padrão

APELIDOS = {
    ("BR-116", "PR"): "Régis Bittencourt · Curitiba–Rio Negro",
    ("BR-277", "PR"): "Do porto de Paranaguá às Cataratas",
    ("BR-376", "PR"): "Rodovia do Café / Corredor Norte",
    ("BR-369", "PR"): "Rodovia Mello Peixoto (Norte Pioneiro)",
    ("BR-476", "PR"): "Rodovia do Xisto / Estrada da Ribeira",
    ("BR-153", "PR"): "Rodovia Transbrasiliana",
    ("BR-373", "PR"): "Ponta Grossa · Guarapuava · Sudoeste",
    ("BR-163", "PR"): "Cascavel · Toledo · Guaíra / Sudoeste",
    ("BR-487", "PR"): "Estrada Boiadeira",
    ("BR-469", "PR"): "Rodovia das Cataratas",
}

# Cidades de referência (rótulos do mapa). nível 1 = sempre, 2 = zoom ≥ 7, 3 = zoom ≥ 9
CIDADES = {
 "PR": [
  ("Curitiba",-25.4284,-49.2733,1),("Londrina",-23.3045,-51.1696,1),("Maringá",-23.4205,-51.9333,1),
  ("Ponta Grossa",-25.0950,-50.1619,1),("Cascavel",-24.9555,-53.4552,1),("Foz do Iguaçu",-25.5163,-54.5854,1),
  ("Guarapuava",-25.3935,-51.4562,1),("Paranaguá",-25.5161,-48.5225,1),("São José dos Pinhais",-25.5302,-49.2061,2),
  ("Toledo",-24.7246,-53.7412,2),("Apucarana",-23.5508,-51.4608,2),("Arapongas",-23.4153,-51.4259,2),
  ("Umuarama",-23.7656,-53.3201,2),("Campo Mourão",-24.0463,-52.3780,2),("Paranavaí",-23.0732,-52.4650,2),
  ("Francisco Beltrão",-26.0817,-53.0535,2),("Pato Branco",-26.2295,-52.6705,2),("Cianorte",-23.6599,-52.6054,2),
  ("Telêmaco Borba",-24.3245,-50.6176,2),("Castro",-24.7911,-50.0119,2),("Irati",-25.4672,-50.6511,2),
  ("União da Vitória",-26.2273,-51.0873,2),("Cornélio Procópio",-23.1814,-50.6464,2),("Jacarezinho",-23.1606,-49.9739,2),
  ("Campo Largo",-25.4525,-49.5274,3),("Colombo",-25.2925,-49.2262,3),("Araucária",-25.5859,-49.4047,3),
  ("Cambé",-23.2766,-51.2779,3),("Rolândia",-23.3101,-51.3659,3),("Sarandi",-23.4441,-51.8738,3),
  ("Marechal Cândido Rondon",-24.5560,-54.0567,3),("Prudentópolis",-25.2111,-50.9783,3),("Palmas",-26.4842,-51.9888,3),
  ("Lapa",-25.7671,-49.7168,3),("Medianeira",-25.2977,-54.0943,3),("Santo Antônio da Platina",-23.2959,-50.0779,3),
  ("Jaguariaíva",-24.2439,-49.7066,2),("Laranjeiras do Sul",-25.4077,-52.4109,3),("Guaíra",-24.0806,-54.2565,2),
  ("Ivaiporã",-24.2485,-51.6847,3),("Rio Negro",-26.1059,-49.7977,3),("São Mateus do Sul",-25.8677,-50.3842,3),
  ("Palmeira",-25.4257,-50.0060,3),("Guaratuba",-25.8817,-48.5752,3),("Matinhos",-25.8237,-48.5426,3),
  ("Morretes",-25.4744,-48.8345,3),("Assis Chateaubriand",-24.4168,-53.5213,3),("Dois Vizinhos",-25.7407,-53.0570,3),
  ("Pitanga",-24.7588,-51.7596,3),("Bandeirantes",-23.1078,-50.3704,3),("Loanda",-22.9232,-53.1366,3),
  ("Goioerê",-24.1835,-53.0248,3),("Wenceslau Braz",-23.8742,-49.8032,3),("Arapoti",-24.1576,-49.8270,3),
  ("Adrianópolis",-24.6606,-48.9922,3),("Ibiporã",-23.2659,-51.0522,3),("Mandaguari",-23.5446,-51.6710,3),
 ],
 "SC": [("Florianópolis",-27.5954,-48.5480,1),("Joinville",-26.3045,-48.8487,1),("Blumenau",-26.9194,-49.0661,1),
  ("Chapecó",-27.1004,-52.6152,1),("Lages",-27.8150,-50.3259,1),("Criciúma",-28.6775,-49.3697,2),("Itajaí",-26.9078,-48.6619,2),
  ("Jaraguá do Sul",-26.4851,-49.0713,2),("Joaçaba",-27.1721,-51.5108,2),("Mafra",-26.1115,-49.8053,2),("Tubarão",-28.4713,-49.0144,2),
  ("São Miguel do Oeste",-26.7242,-53.5163,2),("Caçador",-26.7757,-51.0150,2),("Canoinhas",-26.1766,-50.3900,3)],
 "SP": [("São Paulo",-23.5505,-46.6333,1),("Campinas",-22.9099,-47.0626,1),("Ribeirão Preto",-21.1704,-47.8103,1),
  ("Sorocaba",-23.5015,-47.4526,1),("São José dos Campos",-23.1791,-45.8872,1),("Santos",-23.9608,-46.3336,2),("Bauru",-22.3246,-49.0871,1),
  ("São José do Rio Preto",-20.8113,-49.3758,1),("Presidente Prudente",-22.1207,-51.3925,1),("Marília",-22.2139,-49.9458,2),
  ("Araçatuba",-21.2089,-50.4328,2),("Itapeva",-23.9822,-48.8756,2),("Registro",-24.4979,-47.8449,2),("Ourinhos",-22.9797,-49.8697,2),
  ("Botucatu",-22.8837,-48.4437,2),("Assis",-22.6619,-50.4116,2),("Piracicaba",-22.7253,-47.6492,2),("Franca",-20.5352,-47.4039,2)],
 "MS": [("Campo Grande",-20.4697,-54.6201,1),("Dourados",-22.2231,-54.8120,1),("Três Lagoas",-20.7849,-51.7007,1),
  ("Corumbá",-19.0077,-57.6510,1),("Ponta Porã",-22.5296,-55.7203,2),("Naviraí",-23.0618,-54.1990,2),("Nova Andradina",-22.2332,-53.3437,2),
  ("Aquidauana",-20.4666,-55.7868,2),("Coxim",-18.5067,-54.7600,2),("Paranaíba",-19.6746,-51.1909,2),("Mundo Novo",-23.9381,-54.2810,3)],
 "RS": [("Porto Alegre",-30.0346,-51.2177,1),("Caxias do Sul",-29.1678,-51.1794,1),("Pelotas",-31.7654,-52.3376,1),
  ("Santa Maria",-29.6842,-53.8069,1),("Passo Fundo",-28.2620,-52.4083,1),("Uruguaiana",-29.7547,-57.0883,1),("Rio Grande",-32.0350,-52.0986,2),
  ("Santo Ângelo",-28.2992,-54.2633,2),("Erechim",-27.6364,-52.2697,2),("Bagé",-31.3289,-54.1069,2),("Santa Cruz do Sul",-29.7175,-52.4258,2),
  ("Vacaria",-28.5079,-50.9339,2),("Ijuí",-28.3880,-53.9140,2),("Santana do Livramento",-30.8908,-55.5328,2),("Lajeado",-29.4669,-51.9614,3),
  ("Torres",-29.3353,-49.7270,3)],
 "GO": [("Goiânia",-16.6869,-49.2648,1),("Anápolis",-16.3281,-48.9530,1),("Rio Verde",-17.7923,-50.9192,1),("Jataí",-17.8814,-51.7144,2),
  ("Catalão",-18.1656,-47.9440,2),("Itumbiara",-18.4093,-49.2158,2),("Luziânia",-16.2525,-47.9502,2),("Formosa",-15.5372,-47.3346,2),
  ("Porangatu",-13.4391,-49.1487,2),("Uruaçu",-14.5238,-49.1396,2),("Ceres",-15.3061,-49.5997,3),("Mineiros",-17.5654,-52.5537,2)],
 "MG": [("Belo Horizonte",-19.9167,-43.9345,1),("Uberlândia",-18.9186,-48.2772,1),("Juiz de Fora",-21.7642,-43.3496,1),
  ("Montes Claros",-16.7350,-43.8617,1),("Uberaba",-19.7472,-47.9381,1),("Governador Valadares",-18.8545,-41.9555,1),
  ("Ipatinga",-19.4683,-42.5367,2),("Divinópolis",-20.1446,-44.8912,2),("Teófilo Otoni",-17.8595,-41.5087,2),("Varginha",-21.5513,-45.4302,2),
  ("Pouso Alegre",-22.2266,-45.9389,2),("Patos de Minas",-18.5789,-46.5181,2),("Paracatu",-17.2252,-46.8711,2),("Lavras",-21.2453,-44.9997,3),
  ("Barbacena",-21.2214,-43.7736,3),("Poços de Caldas",-21.7878,-46.5613,3),("Araxá",-19.5902,-46.9438,3),("Janaúba",-15.8025,-43.3089,3),
  ("Unaí",-16.3592,-46.9061,3),("Muriaé",-21.1306,-42.3693,3)],
}

# ---------------------------------------------------------------- utilidades
def hav(a, b):
    """distância em km entre (lat, lon)"""
    R = 6371.0088
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2-la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2-lo1)/2)**2
    return 2*R*math.asin(math.sqrt(h))

def encode_polyline(coords, precision=4):
    """Google encoded polyline (lon,lat list -> str). Compacta ~4x vs JSON."""
    f = 10**precision
    out, plat, plon = [], 0, 0
    for lon, lat in coords:
        ilat, ilon = int(round(lat*f)), int(round(lon*f))
        for v in (ilat-plat, ilon-plon):
            v = ~(v << 1) if v < 0 else (v << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63)); v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return "".join(out)

def baixar_fontes():
    os.makedirs(FONTES, exist_ok=True)
    for a in ARQS:
        p = os.path.join(FONTES, a)
        if not os.path.exists(p):
            print("baixando", a, "...")
            urllib.request.urlretrieve(BASE_URL + a, p)

def js_wrap(fn, obj):
    return "/* Gerado por tools/gerar_dados.py — não editar à mão */\n" + \
        f"EQP.{fn}(" + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ");\n"

# ---------------------------------------------------------------- pipeline
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ufs", nargs="*", default=list(ESTADOS.keys()))
    args = ap.parse_args()
    baixar_fontes()

    snv = json.load(gzip.open(os.path.join(FONTES, ARQS[0])))
    malha = json.load(gzip.open(os.path.join(FONTES, ARQS[1])))
    muni_list = json.load(gzip.open(os.path.join(FONTES, ARQS[2])))
    muni = {m["municipio-id"]: m for m in muni_list}
    print("SNV versão", snv["version"], "—", len(snv["markers"]), "marcos")

    geoms, codes = [], []
    for f in malha["features"]:
        geoms.append(shape(f["geometry"]).buffer(0)); codes.append(int(f["properties"]["codarea"]))
    tree = STRtree(geoms)
    uf_of = lambda c: muni[c]["UF-sigla"] if c in muni else None

    # 1) marcos -> (BR, UF) com município
    por_rod = defaultdict(dict)       # (br, uf) -> {km: (lat, lon, cod_mun)}
    for lab, lat, lon in snv["markers"]:
        m = re.match(r"(BR-\d+) km (\d+)", lab)
        if not m: continue
        p = Point(lon, lat)
        idx = tree.query(p, predicate="intersects")
        c = codes[idx[0]] if len(idx) else codes[tree.nearest(p)]
        uf = uf_of(c)
        if uf not in args.ufs: continue
        por_rod[(m.group(1), uf)].setdefault(int(m.group(2)), (lat, lon, c))

    # contornos das UFs (todas, para o mapa base)
    print("dissolvendo UFs ...")
    by_uf = defaultdict(list)
    for g, c in zip(geoms, codes):
        u = uf_of(c)
        if u: by_uf[u].append(g)
    uf_shapes = {u: unary_union(gs) for u, gs in by_uf.items()}
    write_base_ufs(uf_shapes)

    seats = load_seats()
    roads_json = None
    for uf in args.ufs:
        prev = read_previous(uf)
        pack = build_state(uf, {k[0]: v for k, v in por_rod.items() if k[1] == uf}, muni, snv)
        items = [(g, c) for g, c in zip(geoms, codes) if uf_of(c) == uf]
        enrich_with_osm(uf, pack, items, muni, seats.get(uf, []))
        if prev:
            pack["aliases"] = compute_aliases(prev, pack)
            if pack["aliases"]:
                print(f"  {uf}: {len(pack['aliases'])} trechos antigos mapeados para os novos (histórico preservado)")
        write_state(uf, pack)
        write_state_base(uf, [(g, c) for g, c in zip(geoms, codes) if uf_of(c) == uf], muni, uf_shapes[uf])
        if uf == "PR":
            roads_json = pack
    if roads_json:
        with open(os.path.join(ROOT, "roads.json"), "w", encoding="utf-8") as fh:
            json.dump(roads_json, fh, ensure_ascii=False, indent=1)
        print("roads.json gravado")
    write_manifest()


# ---------------------------------------------------------------- v2: OSM, cidades, aliases
def load_seats():
    p = os.path.join(FONTES, "municipios.csv")
    if not os.path.exists(p):
        print("baixando sedes municipais (kelvins/municipios-brasileiros) ...")
        urllib.request.urlretrieve(KELVINS_URL, p)
    out = defaultdict(list)
    cod2uf = {v: k for k, v in UF_COD.items()}
    with open(p, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            uf = cod2uf.get(int(r["codigo_uf"]))
            if uf:
                out[uf].append({"nome": r["nome"], "lat": float(r["latitude"]), "lon": float(r["longitude"]),
                                "capital": r["capital"] == "1", "cod": int(r["codigo_ibge"])})
    return out


def read_previous(uf):
    p = os.path.join(ROOT, "data", "states", f"{uf}.js")
    if not os.path.exists(p):
        return None
    s = open(p, encoding="utf-8").read()
    try:
        return json.loads(s[s.index("(") + 1: s.rindex(")")])
    except Exception:
        return None


def compute_aliases(prev, pack):
    """IDs que existiam na versão anterior e sumiram -> trechos novos no mesmo lugar"""
    from shapely import STRtree as _T
    new_ids = {f["id"] for f in pack["trechos"]["features"]}
    gone = [f for f in prev["trechos"]["features"] if f["id"] not in new_ids]
    if not gone:
        return {}
    lines = [LineString(f["geometry"]["coordinates"]) for f in pack["trechos"]["features"]]
    ids = [f["id"] for f in pack["trechos"]["features"]]
    tree = _T(lines)
    out = {}
    for f in gone:
        old = LineString(f["geometry"]["coordinates"])
        cand = set()
        for t in (0.25, 0.5, 0.75):
            p = old.interpolate(t, normalized=True)
            j = tree.nearest(p)
            if lines[j].distance(p) < 0.002:     # ~200 m
                cand.add(ids[j])
        if cand:
            out[f["id"]] = sorted(cand)
    return out


def tier_from(c, curated):
    if c.get("capital"):
        return 0
    p = c.get("pop")
    if p:
        return 0 if p >= 400000 else 1 if p >= 150000 else 2 if p >= 60000 else 3 if p >= 25000 else 4 if p >= 10000 else 5
    lv = curated.get(c["nome"])
    if lv:
        return {1: 1, 2: 2, 3: 3}[lv]
    return {"city": 3, "town": 4}.get(c.get("tipo"), 5)


_OSM_CACHE = {}


def load_osm_source(uf):
    """osm-sul-<UF>.json.gz (por estado) ou osm-sul.json.gz / osm-sul-parcial-*.json.gz (região inteira)"""
    import glob
    cands = [os.path.join(FONTES, f"osm-sul-{uf}.json.gz"), os.path.join(FONTES, f"osm-sul-{uf}.json"),
             os.path.join(FONTES, "osm-sul.json.gz"), os.path.join(FONTES, "osm-sul.json")]
    cands += sorted(glob.glob(os.path.join(FONTES, "osm-sul-parcial-*.json*")), key=os.path.getmtime, reverse=True)
    for p in cands:
        if os.path.exists(p):
            if p not in _OSM_CACHE:
                print("  lendo", os.path.basename(p), "...")
                _OSM_CACHE[p] = json.load(gzip.open(p) if p.endswith(".gz") else open(p, encoding="utf-8"))
                if _OSM_CACHE[p].get("completo") is False:
                    print(f"  ATENÇÃO: arquivo parcial ({_OSM_CACHE[p].get('blocos')}/{_OSM_CACHE[p].get('totalBlocos')} blocos)")
            return _OSM_CACHE[p]
    return None


def enrich_with_osm(uf, pack, muni_items, muni, seats):
    import rede_osm as R
    curated = {n: lv for n, _, _, lv in CIDADES.get(uf, [])}
    obj = load_osm_source(uf)
    places = []
    if obj is None:
        print(f"  {uf}: sem arquivo OSM em tools/fontes/ (osm-sul.json.gz) — só federais do SNV")
    else:
        ways, places = R.load_osm(obj, uf)
        osm_date = (obj.get("osm3s") or {}).get("timestamp_osm_base", "")[:10]
        print(f"  {uf}: OSM {osm_date} — {len(ways)} vias, {len(places)} lugares")
        lat0 = sum(m[1] for m in [(0, s['lat']) for s in seats]) / max(1, len(seats)) if seats else -27
        proj = R.Proj(lat0)
        mtree = STRtree([g for g, _ in muni_items])
        from shapely.prepared import prep
        uf_poly = prep(unary_union([g for g, _ in muni_items]).buffer(0.01))
        inside = lambda lat, lon: uf_poly.contains(Point(lon, lat))
        mnames = [muni[c]["municipio-nome"] for _, c in muni_items]
        net = R.Network(proj, mtree, mnames)
        feats = pack["trechos"]["features"]
        ok, tot = R.refine_federal(net, feats, ways, proj)
        print(f"  {uf}: {ok}/{tot} trechos federais ajustados ao traçado do OSM")
        for f in feats:
            xy = f.pop("_xy")
            net.add_seg(f["id"], xy, f["properties"], fed=True)
            f["geometry"]["coordinates"] = [[round(proj.ll(*q)[1], 5), round(proj.ll(*q)[0], 5)] for q in xy]
        roads = {r["id"]: r for r in pack["rodovias"]}
        # 2) federais: trechos com ref BR no OSM que o SNV não cobre
        by_ref = defaultdict(list)
        for w in ways:
            for r in w["refs"]:
                by_ref[r].append(w)
        extra_fed = 0
        for br in sorted([r for r in by_ref if r.startswith("BR-")], key=lambda r: -sum(len(w["pts"]) for w in by_ref[r])):
            G, xy = R.build_graph(by_ref[br], proj, frozenset([br]))
            parts = R.extract_parts(G, xy)
            if not parts:
                continue
            res = R.build_road(net, br, uf, parts, "federal", id_prefix=f"{br}/{uf}/osm", min_own_m=2000, keep=inside)
            if not res:
                continue
            order, _ = res
            rid = f"{br}_{uf}"
            own_new = [sid for sid in order if net.segs[sid].get("origem") == "osm" and net.segs[sid]["dono"] == rid]
            if not own_new:
                continue
            extra_fed += len(own_new)
            if rid in roads:
                base = roads[rid]["segmentos"]
                for sid in own_new:           # insere depois do vizinho mais próximo na ordem do OSM
                    i = order.index(sid)
                    prev_known = next((order[j] for j in range(i - 1, -1, -1) if order[j] in base), None)
                    base.insert(base.index(prev_known) + 1 if prev_known else 0, sid)
            else:
                roads[rid] = {"id": rid, "nome": br, "estado": uf, "tipo": "federal", "extensaoKm": 0,
                              "descricao": "", "apelido": APELIDOS.get((br, uf), ""), "monitoradaPadrao": True,
                              "segmentos": order}
        print(f"  {uf}: {extra_fed} trechos federais complementares (fora do SNV)")
        # 3) estaduais
        prefs = R.PREFIXOS[uf]
        est = [r for r in by_ref if r.split("-")[0] in prefs]
        est.sort(key=lambda r: -sum(len(w["pts"]) for w in by_ref[r]))
        n_est = 0
        for ref in est:
            G, xy = R.build_graph(by_ref[ref], proj)
            parts = R.extract_parts(G, xy)
            if not parts:
                continue
            res = R.build_road(net, ref, uf, parts, "estadual", keep=inside)
            if not res:
                continue
            order, km = res
            if km < 1:
                continue
            roads[f"{ref}_{uf}"] = {"id": f"{ref}_{uf}", "nome": ref, "estado": uf, "tipo": "estadual",
                                    "extensaoKm": 0, "descricao": "", "apelido": APELIDOS.get((ref, uf), ""),
                                    "monitoradaPadrao": True, "segmentos": order}
            n_est += 1
        print(f"  {uf}: {n_est} rodovias estaduais")
        # reconstrói features com os novos trechos
        feats_by_id = {f["id"]: f for f in feats}
        for sid, sg in net.segs.items():
            props = {k: v for k, v in sg.items() if k != "xy"}
            coords = [[round(proj.ll(*q)[1], 5), round(proj.ll(*q)[0], 5)] for q in sg["xy"]]
            if sid in feats_by_id:
                feats_by_id[sid]["properties"]["rodovias"] = props["rodovias"]
            else:
                feats.append({"type": "Feature", "id": sid, "properties": props,
                              "geometry": {"type": "LineString", "coordinates": coords}})
        seglen = {f["id"]: f["properties"]["extensaoKm"] for f in feats}
        segm = {f["id"]: f["properties"]["municipios"] for f in feats}
        lst = []
        for r in roads.values():
            r["segmentos"] = [s for s in r["segmentos"] if s in seglen]
            if not r["segmentos"]:
                continue
            r["extensaoKm"] = round(sum(seglen[s] for s in r["segmentos"]), 1)
            if not r.get("descricao"):
                a, b = segm[r["segmentos"][0]], segm[r["segmentos"][-1]]
                r["descricao"] = f"{a[0] if a else ''} → {b[-1] if b else ''}"
            lst.append(r)
        num = lambda r: int(re.sub(r"\D", "", r["nome"]) or 0)
        lst.sort(key=lambda r: (r["tipo"] != "federal", r["nome"].split("-")[0] if r["tipo"] != "federal" else "", num(r)))
        pack["rodovias"] = lst
        pack["temEstaduais"] = True
        pack["versao"] = f"SNV {pack['versao'].split()[-1]} + OSM {osm_date}"
        pack["fontes"].append("© colaboradores do OpenStreetMap (ODbL) — traçado das BRs e rodovias estaduais")
        fis = sum(f["properties"]["extensaoKm"] for f in feats)
        print(f"  {uf}: total {len(lst)} rodovias, {len(feats)} trechos, {fis:.0f} km físicos")
    # cidades: todas as sedes municipais, com população do OSM quando houver
    cs = R.cidades(seats, places)
    for c in cs:
        c["tier"] = tier_from(c, curated)
    pack["cidades"] = cs


def runs_of(kms, pts=None):
    """lista ordenada de kms -> runs contínuos, ligando lacunas pequenas.
    Com `pts`, também quebra o run quando dois marcos seguidos estão longe
    demais no terreno (marco de outra UF caído do lado errado da divisa)."""
    ks = sorted(kms)
    runs, cur = [], [ks[0]]
    for k in ks[1:]:
        ok = k - cur[-1] <= GAP_BRIDGE
        if ok and pts is not None:
            a, b = pts[cur[-1]], pts[k]
            ok = hav(a[:2], b[:2]) <= (k - cur[-1]) * 1.6 + 1.5
        if ok: cur.append(k)
        else: runs.append(cur); cur = [k]
    runs.append(cur)
    return runs


def build_state(uf, roads, muni, snv):
    """Monta a rede física do estado.

    As BRs são processadas em ordem numérica. Quando os marcos de uma BR caem
    sobre um trecho físico já criado por outra BR (trecho coincidente — o SNV
    registra os dois eixos sobrepostos), a BR "toma emprestado" o trecho já
    existente em vez de criar um novo. Assim cada quilômetro físico existe uma
    única vez e pode pertencer a várias rodovias.
    """
    nome, gent, ativo = ESTADOS[uf]
    segs = {}                 # id -> dict
    order = {}                # br -> [ (km_mid, seg_id) ]
    run_ends = {}             # br -> list of runs (lists of km)
    owned_lines, owned_ids = [], []
    coinc_by = {}
    TOL = 0.2 / 111.0         # 200 m em graus (aprox.)
    for br in sorted(roads, key=lambda x: int(x[3:])):
        pts = roads[br]
        # 2a) marcos que caem sobre trechos já existentes (coincidentes)
        flagged = {}
        if owned_lines:
            tree = STRtree(owned_lines)
            for k, (la, lo, _) in pts.items():
                p = Point(lo, la)
                j = tree.nearest(p)
                if owned_lines[j].distance(p) < TOL:
                    flagged[k] = owned_ids[j]
        # só vale como coincidência se houver 3+ marcos seguidos
        ks = sorted(pts)
        coinc = {}
        i = 0
        while i < len(ks):
            if ks[i] in flagged:
                j = i
                while j + 1 < len(ks) and ks[j+1] in flagged and ks[j+1] - ks[j] <= GAP_BRIDGE: j += 1
                if j - i + 1 >= 3:
                    for t in range(i, j + 1): coinc[ks[t]] = flagged[ks[t]]
                i = j + 1
            else:
                i += 1
        own = [k for k in ks if k not in coinc]
        runs = [r for r in runs_of(own, pts) if r[-1] - r[0] >= MIN_RUN] if own else []
        if not runs and not coinc: continue
        run_ends[br] = runs
        coinc_by[br] = coinc
        order[br] = []
        # trechos emprestados, na posição do km da própria BR
        seen_b = set()
        for k in sorted(coinc):
            sid = coinc[k]
            if sid in seen_b: continue
            seen_b.add(sid)
            order[br].append((k, sid))
            if f"{br}_{uf}" not in segs[sid]["rodovias"]:
                segs[sid]["rodovias"].append(f"{br}_{uf}")
        for run in runs:
            a, b = run[0], run[-1]
            cuts = [a] + [k for k in range((a // SEG_KM + 1) * SEG_KM, b, SEG_KM)] + [b]
            pieces = [[cuts[i], cuts[i+1]] for i in range(len(cuts)-1)]
            # funde pedaços pequenos nas pontas
            if len(pieces) > 1 and pieces[0][1]-pieces[0][0] < MIN_PIECE:
                pieces[1][0] = pieces[0][0]; pieces.pop(0)
            if len(pieces) > 1 and pieces[-1][1]-pieces[-1][0] < MIN_PIECE:
                pieces[-2][1] = pieces[-1][1]; pieces.pop()
            for s, e in pieces:
                ks = [k for k in run if s <= k <= e]
                # garante continuidade visual quando o km de corte não tem marco
                if s not in pts or s not in run:
                    prev = [k for k in run if k < s]
                    if prev: ks.insert(0, prev[-1])
                if e not in run:
                    nxt = [k for k in run if k > e]
                    if nxt: ks.append(nxt[0])
                if len(ks) < 2: continue
                coords = [[round(pts[k][1], 5), round(pts[k][0], 5)] for k in ks]
                munis = []
                for k in ks:
                    n = muni[pts[k][2]]["municipio-nome"]
                    if n not in munis: munis.append(n)
                sid = f"{br}/{uf}/{s}"
                segs[sid] = {
                    "id": sid, "dono": f"{br}_{uf}", "rodovias": [f"{br}_{uf}"],
                    "kmInicio": s, "kmFim": e, "extensaoKm": e - s,
                    "municipios": munis[:3], "coords": coords,
                }
                order[br].append(((s + e) / 2, sid))
                owned_lines.append(LineString([(c[0], c[1]) for c in coords]))
                owned_ids.append(sid)
        if not order[br]:
            del order[br]; run_ends.pop(br, None)

    # 2) trechos coincidentes: lacunas de uma BR cobertas por outra BR
    def nearest_marker(br, latlon):
        best = None
        for k, (la, lo, _) in roads[br].items():
            d = hav(latlon, (la, lo))
            if best is None or d < best[0]: best = (d, k)
        return best
    shared_log = []
    for br, runs in run_ends.items():
        for r1, r2 in zip(runs, runs[1:]):
            ka, kb = r1[-1], r2[0]
            gap = kb - ka
            if any(ka < k < kb for k in coinc_by.get(br, {})):
                continue   # lacuna já resolvida como trecho coincidente
            pa, pb = roads[br][ka][:2], roads[br][kb][:2]
            best = None
            for other in run_ends:
                if other == br: continue
                ma, mb = nearest_marker(other, pa), nearest_marker(other, pb)
                if ma[0] > 2.5 or mb[0] > 2.5: continue
                span = abs(mb[1] - ma[1])
                if span < 1 or not (0.55 * gap <= span <= 1.6 * gap + 2): continue
                score = ma[0] + mb[0] + abs(span - gap) * 0.05
                if best is None or score < best[0]: best = (score, other, ma[1], mb[1])
            if not best: continue
            _, other, k1, k2 = best
            lo_, hi_ = min(k1, k2), max(k1, k2)
            borrowed = [sid for mid, sid in order[other] if lo_ <= mid <= hi_]
            if k1 > k2: borrowed.reverse()
            if not borrowed: continue
            # insere na ordem da BR entre os dois runs
            pos_mid = ka + 0.5
            for i, sid in enumerate(borrowed):
                order[br].append((pos_mid + i * 1e-3, sid))
                if f"{br}_{uf}" not in segs[sid]["rodovias"]:
                    segs[sid]["rodovias"].append(f"{br}_{uf}")
            shared_log.append(f"{br} km {ka}->{kb} coincide com {other} km {lo_}-{hi_} ({len(borrowed)} trechos)")
    for l in shared_log: print("  ", uf, l)

    monit = MONITORADAS_PADRAO.get(uf)
    rodovias = []
    for br in sorted(order, key=lambda x: int(x[3:])):
        ids = [sid for _, sid in sorted(order[br])]
        # remove duplicatas preservando ordem
        seen, ids2 = set(), []
        for s in ids:
            if s not in seen: seen.add(s); ids2.append(s)
        ext = sum(segs[s]["extensaoKm"] for s in ids2)
        if ext < 5: continue
        first, last = segs[ids2[0]], segs[ids2[-1]]
        desc = f"{first['municipios'][0]} → {last['municipios'][-1]}"
        rodovias.append({
            "id": f"{br}_{uf}", "nome": br, "estado": uf, "tipo": "federal",
            "extensaoKm": ext, "descricao": desc,
            "apelido": APELIDOS.get((br, uf), ""),
            "monitoradaPadrao": (monit is None or br in monit),
            "segmentos": ids2,
        })
    # remove trechos órfãos
    valid = {r["id"] for r in rodovias}
    feats = []
    for s in segs.values():
        s["rodovias"] = [r for r in s["rodovias"] if r in valid]
        if not s["rodovias"]: continue
        props = {k: v for k, v in s.items() if k != "coords"}
        feats.append({"type": "Feature", "id": s["id"], "properties": props,
                      "geometry": {"type": "LineString", "coordinates": s["coords"]}})
    total_fis = sum(f["properties"]["extensaoKm"] for f in feats)
    print(f"{uf}: {len(rodovias)} rodovias, {len(feats)} trechos, {total_fis} km físicos")
    return {
        "formato": "eqp-estado/1",
        "uf": uf, "nome": nome, "gentilico": gent,
        "versao": f"SNV {snv['version']}",
        "geradoEm": date.today().isoformat(),
        "fontes": ["DNIT — Sistema Nacional de Viação (marcos de km, eixo principal construído)",
                   "IBGE — Malha municipal e cadastro de municípios"],
        "cidades": [{"nome": n, "lat": la, "lon": lo, "nivel": nv} for n, la, lo, nv in CIDADES.get(uf, [])],
        "rodovias": rodovias,
        "trechos": {"type": "FeatureCollection", "features": feats},
    }


def write_state(uf, pack):
    p = os.path.join(ROOT, "data", "states", f"{uf}.js")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(js_wrap("registerState", pack))
    print("  ->", os.path.relpath(p, ROOT), os.path.getsize(p) // 1024, "KB")


def rings_of(geom):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    return [list(p.exterior.coords) for p in polys]


def write_state_base(uf, items, muni, uf_shape):
    # divisas municipais: uma linha por fronteira (sem duplicar arestas compartilhadas)
    bounds = unary_union([g.boundary for g, _ in items])
    merged = linemerge(bounds) if bounds.geom_type != "LineString" else bounds
    merged = merged.simplify(0.004, preserve_topology=False)
    lines = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
    enc = [encode_polyline(list(l.coords)) for l in lines if l.length > 0.003]
    labels = []
    for g, c in items:
        rp = g.representative_point()
        labels.append([muni[c]["municipio-nome"], round(rp.y, 4), round(rp.x, 4)])
    outline = uf_shape.simplify(0.002)
    obj = {"uf": uf, "divisas": enc, "municipios": labels,
           "contorno": [encode_polyline(r) for r in rings_of(outline) if len(r) > 4]}
    p = os.path.join(ROOT, "data", "states", f"{uf}-base.js")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(js_wrap("registerBase", obj))
    print("  ->", os.path.relpath(p, ROOT), os.path.getsize(p) // 1024, "KB")


def write_base_ufs(uf_shapes):
    out = {}
    for u, g in uf_shapes.items():
        s = g.simplify(0.02)
        polys = [s] if s.geom_type == "Polygon" else list(s.geoms)
        rings = [encode_polyline(list(p.exterior.coords), 3) for p in polys if p.area > 0.002]
        c = g.representative_point()
        out[u] = {"aneis": rings, "rotulo": [round(c.y, 2), round(c.x, 2)]}
    p = os.path.join(ROOT, "data", "base", "brasil-ufs.js")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(js_wrap("registerUFs", {"precisao": 3, "ufs": out}))
    print("  ->", os.path.relpath(p, ROOT), os.path.getsize(p) // 1024, "KB")


def write_manifest():
    estados = []
    for uf, (nome, gent, ativo) in ESTADOS.items():
        if os.path.exists(os.path.join(ROOT, "data", "states", f"{uf}.js")):
            estados.append({"uf": uf, "nome": nome, "gentilico": gent, "artigo": ARTIGO.get(uf, "de"),
                            "ativoPadrao": ativo,
                            "arquivo": f"data/states/{uf}.js", "base": f"data/states/{uf}-base.js",
                            "extras": [],
                            "prefixosEstaduais": PREFIXOS.get(uf, [uf]),
                            "sugestoesEstaduais": SUGESTOES_ESTADUAIS.get(uf, [])})
    man = {"versao": 1, "estados": estados}
    p = os.path.join(ROOT, "data", "manifest.js")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write("/* Lista de estados disponíveis. Para incluir um estado novo basta\n"
                 "   adicionar uma linha aqui e o arquivo data/states/<UF>.js. */\n")
        fh.write("EQP.registerManifest(" + json.dumps(man, ensure_ascii=False, indent=1) + ");\n")
    print("manifest gravado:", [e["uf"] for e in estados])


if __name__ == "__main__":
    main()
