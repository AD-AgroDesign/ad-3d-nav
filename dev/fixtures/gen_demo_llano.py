#!/usr/bin/env python3
"""gen_demo_llano.py · campo sintético "demo_llano": un campo de llanura con altimetría precisa INVENTADA.

Sirve para ver en staging (sin login y sin datos de clientes) lo que hace la altimetría precisa: un campo que con el SRTM da
"llano" (el simulador queda deshabilitado) y que con sus curvas de nivel habilita el simulador, con vaguada, bajos y
encharcamiento.

Uso (desde la raíz del repo; necesita red para bajar el SRTM del entorno y numpy, scipy, shapely, pyproj, contourpy, pillow):
    python3 dev/fixtures/gen_demo_llano.py
Escribe fixtures/demo_llano/{inicial,multifuncional}.geojson, fixtures/demo_llano/meta.json,
fixtures/demo_llano/altimetria/** (con tools/altimetria.py) y agrega o actualiza la entrada "demo_llano" en
fixtures/campos.fixture.json sin tocar las demás. Determinista: semilla fija; el único dato externo es el SRTM del entorno.
Ojo: dev/fixtures/gen_demo_relieve.mjs reescribe campos.fixture.json entero; si se corre, correr este después.

TODO ES INVENTADO. El contorno, los lotes, el monte, el casco, el bajo y el relieve fino (las curvas cada 0,20 m) salen de
fórmulas y de números aleatorios con semilla. Lo único real es el SRTM público del entorno, que tools/altimetria.py usa
para empalmar el campo con lo que lo rodea. El lugar (al sur de Pehuajó, Buenos Aires) se eligió porque el SRTM ahí es
llano según la misma regla del visor (desvío residual ~1,2 m, pendiente p95 ~0,9 %) y no tiene relación con ningún cliente.

CÓMO ES EL RELIEVE INVENTADO (metros locales: x este, y norte, origen en el centro del campo)
  · La pendiente regional es la del SRTM del lugar (plano ajustado, ~0,04 %): así el campo empalma sin escalones.
  · Una vaguada que nace en el borde sudeste y serpentea hasta una laguna en el noroeste (cuenca cerrada), 0,15 → 0,7 m.
  · La laguna (0,9 m, el "Bajo" mapeado), un bajo chico aislado (0,35 m) y una loma suave (+0,6 m) con el monte.
  · Ondulación fina de pocos centímetros (suma de senos con fase aleatoria) para que las curvas no sean de manual.
Las curvas se trazan cada 0,20 m sobre una grilla de 5 m y se guardan en un GeoPackage temporal con el mismo formato que
entrega el equipo técnico (POSGAR 2007 / Argentina faja 4, capa de curvas con ZLEVEL y planimetría con LAYER).
"""
import json, math, os, sqlite3, struct, subprocess, sys, tempfile

import numpy as np
import contourpy
from pyproj import CRS, Transformer
from shapely import wkb
from shapely.geometry import LineString, Point, Polygon, mapping
from shapely.ops import split, unary_union

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SALIDA = os.path.join(RAIZ, "fixtures", "demo_llano")
SEMILLA = 20261214
LON0, LAT0 = -61.88, -36.02           # sur de Pehuajó: SRTM llano, lejos de cualquier cliente
EQUIDISTANCIA = 0.20
PASO = 5.0                            # m, grilla donde se trazan las curvas
EXAG = 2                              # exageración sugerida (la misma que se probó con los campos reales)
SUAVIZAR = 1500                       # m de entorno SRTM suavizado alrededor del campo

rng = np.random.default_rng(SEMILLA)
KX = 111320 * math.cos(math.radians(LAT0))   # m/° (misma escala que ringAreaHa de js/core/geo.js)
KY = 110574.0


def a_lonlat(x, y):
    return LON0 + np.asarray(x) / KX, LAT0 + np.asarray(y) / KY


def geom_lonlat(g):
    from shapely.ops import transform
    return transform(lambda x, y, z=None: a_lonlat(x, y), g)


# ---------- relieve inventado ----------
# La tendencia regional NO se inventa: es el plano que mejor ajusta al SRTM en 5 × 5 km alrededor del campo. Si el campo
# tuviera otra pendiente que su entorno, en el borde de aguas abajo la transición al SRTM armaría un "dique" falso y el
# simulador encharcaría medio campo (pasó con la primera versión, con 0,12 % inventado contra 0,04 % real).
# Sobre esa tendencia van las formas inventadas: una vaguada que nace en el sudeste y desagua en una laguna del noroeste
# (cuenca cerrada, lo típico del oeste bonaerense), un bajo chico aislado y una loma suave con el monte.
LAGUNA = (-650, 400, 0.90, 230)       # x, y, profundidad m, radio m (el bajo mapeado)
BAJOS = [LAGUNA, (700, 480, 0.35, 140)]
LOMA = (420, -380, 0.60, 420)
NACE = (1150, -560)                   # la vaguada nace acá (borde sudeste) y termina en la laguna
ONDAS = [(rng.uniform(0, 2 * np.pi), rng.uniform(0, 2 * np.pi), rng.uniform(250, 700), rng.uniform(0.008, 0.02))
         for _ in range(10)]   # (ángulo, fase, longitud de onda m, amplitud m)
PLANO = None                          # (gx, gy, c): se ajusta al SRTM en main()


def eje_vaguada(n=600):
    t = np.linspace(0, 1, n)
    x = NACE[0] + (LAGUNA[0] - NACE[0]) * t
    y = NACE[1] + (LAGUNA[1] - NACE[1]) * t
    nx_, ny_ = -(LAGUNA[1] - NACE[1]), LAGUNA[0] - NACE[0]
    nn = math.hypot(nx_, ny_)
    m = 160 * np.sin(t * 2.6 * np.pi) * np.sin(t * np.pi)   # meandros, nulos en las puntas
    return np.c_[x + m * nx_ / nn, y + m * ny_ / nn], t


def ajustar_plano():
    """Plano h = gx·x + gy·y + c ajustado al SRTM (terrarium z13) en ±2,5 km alrededor del centro."""
    sys.path.insert(0, os.path.join(RAIZ, "tools")); sys.dont_write_bytecode = True
    import altimetria as A
    cache = os.path.join(os.environ.get("TMPDIR", "/tmp"), "terrarium-cache"); os.makedirs(cache, exist_ok=True)
    xs = np.arange(-2500, 2501, 100.0); X, Y = np.meshgrid(xs, xs)
    px, py = A.lonlat_a_px(*a_lonlat(X, Y), 13)
    teselas, Hs = {}, np.empty(X.shape)
    for k, (u, v) in enumerate(zip(px.ravel(), py.ravel())):
        t = (int(u // 256), int(v // 256))
        if t not in teselas: teselas[t] = A.decodificar(A.bajar_tesela(13, *t, cache))
        Hs.flat[k] = teselas[t][int(v % 256), int(u % 256)]
    c, *_ = np.linalg.lstsq(np.c_[X.ravel(), Y.ravel(), np.ones(X.size)], Hs.ravel(), rcond=None)
    return tuple(float(v) for v in c)


def cota(x, y):
    x = np.asarray(x, float); y = np.asarray(y, float)
    gx, gy, c0 = PLANO
    h = c0 + gx * x + gy * y
    from scipy.spatial import cKDTree
    eje, t = eje_vaguada()
    d, k = cKDTree(eje).query(np.c_[x.ravel(), y.ravel()])
    prof = 0.15 + 0.55 * t[k] ** 1.3                                  # más honda aguas abajo: el fondo baja hacia la laguna
    nace = np.clip(np.hypot(x.ravel() - NACE[0], y.ravel() - NACE[1]) / 300, 0, 1)   # se esfuma en la naciente (borde)
    h = h - (prof * nace * np.exp(-(d / 110) ** 2)).reshape(x.shape)
    for bx, by, p, r in BAJOS:
        h -= p * np.exp(-((x - bx) ** 2 + (y - by) ** 2) / r ** 2)
    lx, ly, p, r = LOMA
    h += p * np.exp(-((x - lx) ** 2 + (y - ly) ** 2) / r ** 2)
    for ang, fase, lam, amp in ONDAS:
        h += amp * np.sin((x * np.cos(ang) + y * np.sin(ang)) * 2 * np.pi / lam + fase)
    return h


# ---------- geometría inventada ----------
def contorno():
    """Polígono convexo de 9 vértices (~500 ha) con jitter y un giro leve."""
    ang = np.linspace(0, 2 * np.pi, 9, endpoint=False) + rng.uniform(-0.15, 0.15, 9)
    rx, ry, giro = 1350, 950, math.radians(8)
    pts = []
    for a in ang:
        f = rng.uniform(0.93, 1.05)
        x, y = rx * f * math.cos(a), ry * f * math.sin(a)
        pts.append((x * math.cos(giro) - y * math.sin(giro), x * math.sin(giro) + y * math.cos(giro)))
    return Polygon(pts).convex_hull


def lotes(campo):
    """Corta el campo en 3 franjas N-S y cada franja en 2 (6 lotes convexos)."""
    x0, y0, x1, y1 = campo.bounds
    piezas = [campo]
    for xc in (x0 + (x1 - x0) * 0.34 + rng.uniform(-60, 60), x0 + (x1 - x0) * 0.67 + rng.uniform(-60, 60)):
        corte = LineString([(xc - 40, y0 - 10), (xc + 40, y1 + 10)])
        piezas = [p for q in piezas for p in split(q, corte).geoms]
    out = []
    for p in piezas:
        px0, py0, px1, py1 = p.bounds
        yc = (py0 + py1) / 2 + rng.uniform(-80, 80)
        out += [q for q in split(p, LineString([(px0 - 10, yc - 25), (px1 + 10, yc + 25)])).geoms]
    return sorted(out, key=lambda g: (-round(g.centroid.y, -2), g.centroid.x))


def construir():
    campo = contorno()
    monte = Point(LOMA[0] + 40, LOMA[1] - 30).buffer(95, 6)                       # parche de monte en la loma (~2,8 ha)
    casco = Polygon([(-320, -640), (-200, -620), (-215, -520), (-335, -540)])     # casco/instalaciones (~1,2 ha)
    bajo = Point(LAGUNA[0], LAGUNA[1]).buffer(190, 8).intersection(campo)         # bajo mapeado: la laguna (~11 ha)
    corredor = LineString(eje_vaguada()[0]).buffer(30, cap_style=2).intersection(campo)   # solo en el multifuncional
    monte, casco = monte.intersection(campo), casco.intersection(campo)
    huecos = unary_union([monte, casco, bajo])
    base = [("Ag-secano", l.difference(huecos)) for l in lotes(campo)]
    especiales = [("Parche-LE", monte), ("Instalaciones", casco), ("Bajo", bajo)]
    inicial = base + especiales
    multi = [(u, g.difference(corredor)) for u, g in base] + \
            [("Corredor herbáceo", corredor.difference(huecos))] + especiales
    return campo, inicial, multi


def fc(unidades, nombres_lote=True):
    feats, n = [], 0
    for u, g in unidades:
        if g.is_empty: continue
        props = {"UNIDAD": u, "Sup": round(g.area / 1e4, 4)}
        if u == "Ag-secano" and nombres_lote:
            n += 1; props["Lote"] = f"L{n}"
        gl = geom_lonlat(g)
        m = mapping(gl)
        feats.append({"type": "Feature", "properties": props, "geometry": _redondear(m)})
    return {"type": "FeatureCollection", "features": feats}


def _redondear(m):
    def r(c):
        return [round(c[0], 7), round(c[1], 7)] if isinstance(c[0], float) else [r(k) for k in c]
    return {"type": m["type"], "coordinates": r(m["coordinates"])}


def verificar_particion(campo, unidades):
    suma = sum(g.area for _, g in unidades)
    assert abs(suma - campo.area) / campo.area < 1e-6, f"Σ áreas {suma:.0f} ≠ campo {campo.area:.0f}"
    pts = rng.uniform(campo.bounds[:2], campo.bounds[2:], (3000, 2))
    for x, y in pts:
        p = Point(x, y)
        if campo.buffer(-0.5).contains(p):
            n = sum(g.buffer(-1e-6).contains(p) or g.boundary.distance(p) < 1e-3 for _, g in unidades)
            assert n >= 1, f"punto ({x:.0f},{y:.0f}) sin unidad"


# ---------- curvas y GeoPackage ----------
def curvas(campo):
    x0, y0, x1, y1 = campo.buffer(60).bounds
    xs = np.arange(x0, x1 + PASO, PASO); ys = np.arange(y0, y1 + PASO, PASO)
    X, Y = np.meshgrid(xs, ys)
    Z = cota(X, Y)
    gen = contourpy.contour_generator(xs, ys, Z, line_type=contourpy.LineType.Separate)
    zona = campo.buffer(30)
    out = []
    nivel0 = math.ceil(Z.min() / EQUIDISTANCIA) * EQUIDISTANCIA
    for nivel in np.arange(nivel0, Z.max(), EQUIDISTANCIA):
        nivel = round(float(nivel), 2)
        for linea in gen.lines(nivel):
            if len(linea) < 2: continue
            g = LineString(linea).simplify(0.5).intersection(zona)
            for ls in getattr(g, "geoms", [g]):
                if isinstance(ls, LineString) and ls.length > 1: out.append((ls, nivel))
    return out, float(Z.min()), float(Z.max())


def blob(g, srs):
    return b"GP" + bytes([0, 1]) + struct.pack("<i", srs) + wkb.dumps(g)   # cabecera sin envolvente, little endian


def escribir_gpkg(path, curvas_xy, unidades):
    crs = CRS.from_epsg(5346)   # POSGAR 2007 / Argentina 4, como los archivos del equipo técnico
    t = Transformer.from_crs(4326, 5346, always_xy=True)
    from shapely.ops import transform

    def a_posgar(g):
        return transform(lambda x, y, z=None: t.transform(*a_lonlat(x, y)), g)

    c = sqlite3.connect(path)
    c.executescript("""
      create table gpkg_spatial_ref_sys (srs_name text, srs_id integer primary key, organization text,
        organization_coordsys_id integer, definition text, description text);
      create table gpkg_contents (table_name text primary key, data_type text, identifier text, srs_id integer);
      create table gpkg_geometry_columns (table_name text, column_name text, geometry_type_name text, srs_id integer,
        z integer, m integer);
      create table curvas (fid integer primary key, geom blob, ZLEVEL real);
      create table planimetria (fid integer primary key, geom blob, LAYER text);""")
    c.execute("insert into gpkg_spatial_ref_sys values (?,?,?,?,?,?)",
              ("POSGAR 2007 / Argentina 4", 5346, "EPSG", 5346, crs.to_wkt(), ""))
    for tabla, tipo in (("curvas", "LINESTRING"), ("planimetria", "POLYGON")):
        c.execute("insert into gpkg_contents values (?,?,?,?)", (tabla, "features", tabla, 5346))
        c.execute("insert into gpkg_geometry_columns values (?,?,?,?,?,?)", (tabla, "geom", tipo, 5346, 0, 0))
    c.executemany("insert into curvas (geom, ZLEVEL) values (?,?)", [(blob(a_posgar(g), 5346), z) for g, z in curvas_xy])
    capa = {"Ag-secano": "Lote", "Parche-LE": "Monte", "Instalaciones": "Instalaciones", "Bajo": "Bajo"}
    c.executemany("insert into planimetria (geom, LAYER) values (?,?)",
                  [(blob(a_posgar(g), 5346), capa[u]) for u, g in unidades if not g.is_empty])
    c.commit(); c.close()


def main():
    global PLANO
    PLANO = ajustar_plano()
    campo, inicial, multi = construir()
    verificar_particion(campo, inicial); verificar_particion(campo, multi)
    cv, zmin, zmax = curvas(campo)
    os.makedirs(SALIDA, exist_ok=True)
    for nombre, u in (("inicial", inicial), ("multifuncional", multi)):
        with open(os.path.join(SALIDA, f"{nombre}.geojson"), "w") as f:
            json.dump(fc(u), f, ensure_ascii=False, separators=(",", ":"))
    with tempfile.TemporaryDirectory() as tmp:
        gpkg = os.path.join(tmp, "demo_llano.gpkg")
        escribir_gpkg(gpkg, cv, inicial)
        r = subprocess.run([sys.executable, os.path.join(RAIZ, "tools", "altimetria.py"), gpkg,
                            "--out", os.path.join(SALIDA, "altimetria"), "--slug", "demo_llano",
                            "--suavizar", str(SUAVIZAR), "--exag", str(EXAG)],
                           check=True, capture_output=True, text=True)
    man_path = os.path.join(SALIDA, "altimetria", "manifest.json")
    man = json.load(open(man_path))
    man["generado"] = "sintético"            # sin fecha: así el generador da los mismos bytes en cada corrida
    man["fuente"] = "campo sintético · curvas inventadas cada 0,20 m"   # el visor lo muestra en terrain.reason
    json.dump(man, open(man_path, "w"), ensure_ascii=False, indent=1)
    meta = {
        "aviso": "Campo SINTÉTICO generado por dev/fixtures/gen_demo_llano.py. Todo inventado salvo el SRTM público del "
                 "entorno, que se usa para empalmar el campo con lo que lo rodea.",
        "semilla": SEMILLA,
        "lugar": {"zona": "sur de Pehuajó (llanura)", "centro": {"lat": LAT0, "lon": LON0}},
        "campoHa": round(campo.area / 1e4, 1),
        "relieveInventado": {"cotaMin": round(zmin, 2), "cotaMax": round(zmax, 2), "equidistancia": EQUIDISTANCIA,
                             "curvas": len(cv), "bajos": len(BAJOS),
                             "planoSrtm": {"gx": round(PLANO[0], 6), "gy": round(PLANO[1], 6), "c": round(PLANO[2], 2),
                                           "pendientePct": round(100 * math.hypot(PLANO[0], PLANO[1]), 3)}},
        "altimetria": {k: man.get(k) for k in ("offsetM", "exag", "suavizadoM", "stats")},
    }
    json.dump(meta, open(os.path.join(SALIDA, "meta.json"), "w"), ensure_ascii=False, indent=2)
    # entrada en campos.fixture.json (sin tocar las demás)
    pf = os.path.join(RAIZ, "fixtures", "campos.fixture.json")
    campos = [c for c in json.load(open(pf)) if c.get("id") != "demo_llano"]
    campos.append({"id": "demo_llano", "nombre": "Campo sintético (llanura con altimetría)", "cliente": "Demo",
                   "maxzoom": 17, "pathInicial": "demo_llano/inicial.geojson",
                   "pathMulti": "demo_llano/multifuncional.geojson",
                   "altimetria": "demo_llano/altimetria/manifest.json"})
    with open(pf, "w") as f:
        json.dump(campos, f, ensure_ascii=False, indent=2); f.write("\n")
    print(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
