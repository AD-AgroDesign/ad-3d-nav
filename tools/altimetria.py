#!/usr/bin/env python3
"""altimetria.py · Curvas de nivel precisas (GeoPackage) -> teselas terrarium parchadas para el visor.

POR QUÉ: en los campos llanos el SRTM (lo que usa el visor, ~30 m) tiene 1,5–2,5 m de ruido y mide la copa de los
montes (+2 a +8 m), mientras que el relieve real del lote es de 0,5–1 m. Cuando AgroDesign tiene altimetría propia
(curvas cada 0,20 m), esta herramienta arma un DEM del campo con esas curvas y lo "cose" sobre el SRTM:

  1. Interpolación armónica (Laplace) entre curvas sobre la grilla de píxeles Web Mercator del visor (z13 = la misma
     grilla que A6_TERRAIN.demZoom): cada píxel que cruza una curva queda fijo en su cota; el resto resuelve
     ∇²h = 0. A diferencia del TIN no deja triángulos planos ni aristas rectas entre curvas.
  2. Corrimiento vertical: las curvas no comparten referencia con el SRTM (EGM96). Se suma la mediana de
     (SRTM - curvas) fuera de montes e instalaciones, así el campo empalma con su entorno sin escalón.
  3. Fuera del campo, una banda de transición (smoothstep) lleva del borde del campo al SRTM.
  4. Se reescriben SOLO las teselas que tocan el campo + banda; los píxeles que no cambian conservan sus bytes.
  5. Pirámide hasta --zmin (diezmado con convención de esquina) para que la vista alejada tampoco vuelva al SRTM.
  6. Opcional: --suavizar M suaviza el SRTM del entorno hasta M metros del campo (cosmética: no es dato medido);
     --exag N guarda en el manifest una exageración vertical sugerida para el campo.

Convención de píxel: el valor del píxel (i, j) corresponde a la ESQUINA (i, j) en píxeles globales (la que mide
heightfield.js y usa MapLibre). Por eso la grilla se evalúa en esquinas, no en centros.

La salida (teselas + manifest.json) es dato de cliente: va a data/ (ignorado por git) o al bucket privado gis3d.
NUNCA al repo.

Uso:
  python3 tools/altimetria.py <curvas.gpkg> --out data/altimetria/<campo> [--z 13] [--banda 250] [--qc]
  python3 tools/altimetria.py <curvas.gpkg> --validar          # validación cruzada (sin escribir teselas)
Requiere: numpy, scipy, pyproj, shapely, pillow.
"""
import argparse, io, json, math, os, sqlite3, sys, time, urllib.request
from datetime import date

import numpy as np
from PIL import Image
from pyproj import CRS, Transformer
from scipy import sparse
from scipy.ndimage import distance_transform_edt, gaussian_filter, median_filter
from scipy.sparse.linalg import spsolve
from shapely import contains_xy, wkb
from shapely.ops import unary_union

TS = 256
TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
EXCLUIR_OFFSET = ("mont", "instal")   # capas de planimetría donde el SRTM mide copas o techos, no suelo


# ---------- GeoPackage ----------
def _geom(blob):
    """Geometría de un blob GeoPackage (cabecera GP + WKB)."""
    env = (blob[3] >> 1) & 7
    return wkb.loads(bytes(blob[8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]:]))


def leer_gpkg(path):
    """Devuelve (crs, curvas [(LineString, z)], planimetria [(geom, capa)]). Detecta las capas por su tipo/atributos."""
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    curvas, plan, crs = [], [], None
    for tabla, col, tipo, srs in c.execute("select table_name, column_name, geometry_type_name, srs_id from gpkg_geometry_columns"):
        defi = c.execute("select definition from gpkg_spatial_ref_sys where srs_id=?", (srs,)).fetchone()[0]
        t_crs = CRS.from_wkt(defi)
        if crs is None: crs = t_crs
        cols = [r[1] for r in c.execute(f'pragma table_info("{tabla}")')]
        zcol = next((k for k in cols if k.upper() in ("ZLEVEL", "ELEV", "ELEVATION", "COTA", "Z", "CONTOUR")), None)
        if "LINESTRING" in tipo.upper() and zcol:
            for g, z in c.execute(f'select "{col}", "{zcol}" from "{tabla}"'):
                if g is None or z is None: continue
                gg = _geom(g)
                for ls in getattr(gg, "geoms", [gg]): curvas.append((ls, float(z)))
        elif "POLYGON" in tipo.upper():
            capa = next((k for k in cols if k.lower() in ("layer", "capa", "unidad")), None)
            q = f'select "{col}", "{capa}" from "{tabla}"' if capa else f'select "{col}", \'\' from "{tabla}"'
            for g, l in c.execute(q):
                if g is not None: plan.append((_geom(g), (l or "").strip()))
    if not curvas: sys.exit("No encontré una capa de líneas con cota (ZLEVEL/ELEV/COTA) en " + path)
    if not plan: sys.exit("No encontré la planimetría (polígonos) en " + path + ": hace falta para recortar el campo")
    return crs, curvas, plan


# ---------- grilla Web Mercator ----------
def lonlat_a_px(lon, lat, z):
    n = TS * 2 ** z
    s = np.sin(np.radians(np.clip(lat, -85.0511, 85.0511)))
    return (np.asarray(lon) + 180) / 360 * n, (0.5 - np.log((1 + s) / (1 - s)) / (4 * np.pi)) * n


def px_a_lonlat(x, y, z):
    n = TS * 2 ** z
    return np.asarray(x) / n * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.asarray(y) / n))))


def bajar_tesela(z, x, y, cache):
    p = os.path.join(cache, f"{z}_{x}_{y}.png") if cache else None
    if p and os.path.exists(p):
        raw = open(p, "rb").read()
    else:
        for i in range(4):
            try:
                raw = urllib.request.urlopen(TERRARIUM.format(z=z, x=x, y=y), timeout=30).read(); break
            except Exception:
                if i == 3: raise
                time.sleep(2 ** i)
        if p: open(p, "wb").write(raw)
    return np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"))


def decodificar(rgb):
    rgb = rgb.astype(np.float64)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def codificar(h):
    v = np.clip(h + 32768, 0, 65535.996)
    r = np.floor(v / 256); g = np.floor(v - r * 256); b = np.round((v - r * 256 - g) * 256)
    carry = b > 255; b[carry] = 0; g[carry] += 1          # redondeo que desborda B
    carry = g > 255; g[carry] = 0; r[carry] += 1
    return np.stack([r, g, b], -1).astype(np.uint8)


# ---------- interpolación ----------
def rasterizar_curvas(curvas, a_px, x0, y0, W, H, paso_px=0.25):
    """Suma y cuenta de cotas por esquina de píxel (redondeo al nodo más cercano), densificando cada curva."""
    S = np.zeros((H, W)); N = np.zeros((H, W))
    for ls, z in curvas:
        co = np.asarray(ls.coords)[:, :2]
        px, py = a_px(co[:, 0], co[:, 1])
        seg = np.hypot(np.diff(px), np.diff(py))
        pts_x, pts_y = [px[:1]], [py[:1]]
        for k in range(len(seg)):
            n = max(1, int(math.ceil(seg[k] / paso_px)))
            t = np.arange(1, n + 1) / n
            pts_x.append(px[k] + (px[k + 1] - px[k]) * t); pts_y.append(py[k] + (py[k + 1] - py[k]) * t)
        ix = np.rint(np.concatenate(pts_x) - x0).astype(int); iy = np.rint(np.concatenate(pts_y) - y0).astype(int)
        ok = (ix >= 0) & (iy >= 0) & (ix < W) & (iy < H)
        # una curva aporta UNA vez por nodo (si no, las curvas con más vértices pesarían más en el promedio)
        key = np.unique(iy[ok] * W + ix[ok])
        S.flat[key] += z; N.flat[key] += 1
    return S, N


def laplace(fijo, valor, dominio, ancla, eps=1e-4):
    """∇²h = 0 en `dominio` con Dirichlet en `fijo` y flujo nulo en el borde del dominio.
    `ancla` (SRTM corrido) entra con peso `eps`: solo evita que una isla sin curvas deje el sistema singular."""
    H, W = dominio.shape
    idx = -np.ones((H, W), int)
    libres = dominio & ~fijo
    idx[libres] = np.arange(libres.sum())
    n = int(libres.sum())
    filas, cols, vals = [], [], []
    b = eps * ancla[libres].astype(np.float64)
    diag = np.full(n, eps)
    jj, ii = np.nonzero(libres)
    me = idx[jj, ii]
    for dj, di in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        vj, vi = jj + dj, ii + di
        ok = (vj >= 0) & (vi >= 0) & (vj < H) & (vi < W)
        ok[ok] &= dominio[vj[ok], vi[ok]]
        diag[ok] += 1                                   # cada vecino dentro del dominio suma al Laplaciano
        m = me[ok]; vj2, vi2 = vj[ok], vi[ok]
        f = fijo[vj2, vi2]
        b[m[f]] += valor[vj2[f], vi2[f]]                # vecino fijo: pasa al término independiente
        filas.append(m[~f]); cols.append(idx[vj2[~f], vi2[~f]]); vals.append(-np.ones((~f).sum()))
    A = sparse.csr_matrix((np.concatenate(vals + [diag]), (np.concatenate(filas + [np.arange(n)]), np.concatenate(cols + [np.arange(n)]))), shape=(n, n))
    out = np.where(fijo, valor, np.nan)
    out[libres] = spsolve(A.tocsc(), b)
    return out


def interpolar(curvas, a_px, x0, y0, W, H, dominio, ancla):
    S, N = rasterizar_curvas(curvas, a_px, x0, y0, W, H)
    fijo = (N > 0) & dominio
    valor = np.where(N > 0, S / np.maximum(N, 1), 0.0)
    h = laplace(fijo, valor, dominio, ancla)
    # suavizado leve (σ = 0,6 px) que borra el quiebre de pendiente sobre cada curva sin mover las cotas más de unos cm
    hs = gaussian_filter(np.where(dominio, h, 0.0), 0.6); ws = gaussian_filter(dominio.astype(float), 0.6)
    return np.where(dominio, hs / np.maximum(ws, 1e-9), np.nan), fijo


# ---------- proceso principal ----------
def preparar(gpkg, z, margen, cache):
    crs, curvas, plan = leer_gpkg(gpkg)
    a_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    de_ll = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    a_px = lambda x, y: lonlat_a_px(*a_ll.transform(x, y), z)
    campo = unary_union([g for g, _ in plan])
    excl = unary_union([g for g, l in plan if l.lower().startswith(EXCLUIR_OFFSET)] or [campo.buffer(-1e6)])
    # ventana de teselas que cubre el campo + banda (+1 px de holgura)
    mx0, my0, mx1, my1 = campo.buffer(margen + 50).bounds
    xs, ys = a_px(np.array([mx0, mx1, mx0, mx1]), np.array([my0, my0, my1, my1]))
    tx0, tx1, ty0, ty1 = int(xs.min() // TS), int(xs.max() // TS), int(ys.min() // TS), int(ys.max() // TS)
    x0, y0 = tx0 * TS, ty0 * TS
    W, H = (tx1 - tx0 + 1) * TS, (ty1 - ty0 + 1) * TS
    rgb = np.zeros((H, W, 3), np.uint8)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            rgb[(ty - ty0) * TS:(ty - ty0 + 1) * TS, (tx - tx0) * TS:(tx - tx0 + 1) * TS] = bajar_tesela(z, tx, ty, cache)
    srtm = decodificar(rgb)
    # coordenadas del campo de cada ESQUINA de píxel
    gy, gx = np.mgrid[0:H, 0:W]
    lon, lat = px_a_lonlat(gx + x0, gy + y0, z)
    ex, ny = de_ll.transform(lon, lat)
    adentro = contains_xy(campo, ex, ny)
    lado = 40075016.686 * math.cos(math.radians(float(lat.mean()))) / (TS * 2 ** z)   # m por píxel
    # dominio = campo + 1 px (las curvas llegan justo al borde: el píxel de afuera también tiene dato cerca)
    dominio = distance_transform_edt(~adentro) <= 1.01
    return dict(crs=crs, curvas=curvas, plan=plan, campo=campo, excl=excl, a_px=a_px, z=z, x0=x0, y0=y0, W=W, H=H,
                tx=(tx0, tx1), ty=(ty0, ty1), rgb=rgb, srtm=srtm, ex=ex, ny=ny, adentro=adentro, dominio=dominio, lado=lado,
                lon=lon, lat=lat)


def fusionar(P, banda, suav=0.0, suav_fade=500.0):
    srtm_m = median_filter(P["srtm"], 3)
    # ancla provisoria (solo para islas sin curvas): SRTM con la mediana de la cota de las curvas
    zc = np.median([z for _, z in P["curvas"]])
    ancla = srtm_m - np.median(srtm_m[P["dominio"]]) + zc
    dem, fijo = interpolar(P["curvas"], P["a_px"], P["x0"], P["y0"], P["W"], P["H"], P["dominio"], ancla)
    suelo = P["adentro"] & ~contains_xy(P["excl"], P["ex"], P["ny"])
    offset = float(np.median((srtm_m - dem)[suelo]))
    dem_ref = dem + offset
    # banda: afuera sigue la FORMA REGIONAL del SRTM (muy suavizada: ~120 m, borra copas, cortinas y ruido) corrida en lo que el
    # campo difiere de ella en su borde (corrección del vecino más cercano, suavizada), y se funde al SRTM. En llanura la forma
    # regional es casi plana y queda como antes (el borde extendido); en un campo ondulado conserva la pendiente de afuera: extender
    # el borde plano armaba un "collar" chato (en el ensayo ondulado, error de 1 m en la banda y pendiente p95 6,2 → 4,2 %).
    d_px, (iy, ix) = distance_transform_edt(~P["dominio"], return_indices=True)
    regional = gaussian_filter(srtm_m, 120.0 / P["lado"])
    borde = regional + gaussian_filter((dem_ref - regional)[iy, ix], 2.0)
    d = d_px * P["lado"]
    t = np.clip(d / banda, 0, 1); w = 1 - t * t * (3 - 2 * t)
    w[P["dominio"]] = 1
    # Entorno suavizado (opcional, --suavizar): con el campo preciso, el SRTM de los vecinos queda como "ruido alrededor de una isla
    # lisa" (cortinas y montes ajenos como lomas). Mediana 5×5 (~80 m: borra cortinas y montes chicos) + gaussiana leve, hasta `suav` m
    # del campo; después se funde al SRTM crudo en `suav_fade` m y, por seguridad, también antes del borde de la ventana (si no, la
    # tesela vecina de AWS quedaría con un escalón). No es un dato medido: es cosmética del entorno, y lo dice el manifest.
    base = P["srtm"]
    ws = np.zeros_like(w)
    if suav > 0:
        liso = gaussian_filter(median_filter(P["srtm"], 5), 1.5)
        t2 = np.clip((d - suav) / suav_fade, 0, 1); ws = 1 - t2 * t2 * (3 - 2 * t2)
        Hh, Ww = d.shape
        jj, ii = np.mgrid[0:Hh, 0:Ww]
        e = np.minimum(np.minimum(jj, Hh - 1 - jj), np.minimum(ii, Ww - 1 - ii)) * P["lado"]
        te = np.clip(e / 300.0, 0, 1); ws *= te * te * (3 - 2 * te)
        base = ws * liso + (1 - ws) * P["srtm"]
    final = np.where(P["dominio"], dem_ref, w * borde + (1 - w) * base)
    peso = 1 - (1 - w) * (1 - ws)            # cuánto se aparta cada píxel del SRTM crudo (lo usa la pirámide)
    toca = peso > 1e-3
    return dict(final=final, toca=toca, offset=offset, dem=dem, fijo=fijo, srtm_m=srtm_m, suelo=suelo, w=w, peso=peso)


def validar(gpkg, z, cache):
    """Validación cruzada: interpola con la MITAD de las curvas (cota par / impar) y mide el error en las retiradas."""
    P = preparar(gpkg, z, 100, cache)
    niveles = sorted({round(zz, 3) for _, zz in P["curvas"]})
    res = {}
    for nombre, keep in (("pares", 0), ("impares", 1)):
        quedan = {lv for i, lv in enumerate(niveles) if i % 2 == keep}
        usa = [(ls, zz) for ls, zz in P["curvas"] if round(zz, 3) in quedan]
        prueba = [(ls, zz) for ls, zz in P["curvas"] if round(zz, 3) not in quedan]
        ancla = np.full((P["H"], P["W"]), float(np.median([zz for _, zz in usa])))
        dem, _ = interpolar(usa, P["a_px"], P["x0"], P["y0"], P["W"], P["H"], P["dominio"], ancla)
        S, N = rasterizar_curvas(prueba, P["a_px"], P["x0"], P["y0"], P["W"], P["H"])
        m = (N > 0) & P["adentro"]
        e = dem[m] - S[m] / N[m]
        res[nombre] = dict(n=int(m.sum()), sesgo=round(float(e.mean()), 3), rmse=round(float(np.sqrt((e ** 2).mean())), 3),
                           p95=round(float(np.percentile(np.abs(e), 95)), 3))
    return res


def _diezmar(G):
    """Medio nivel de zoom con convención de esquina: el píxel (I, J) de z-1 es la esquina (2I, 2J) de z, filtrada con una
    carpa [1 2 1]/4 (antialias). Requiere que el origen de la ventana sea par (lo es: múltiplo de 256)."""
    P = np.pad(G, 1, mode="edge")
    k = np.array([1.0, 2.0, 1.0]) / 4
    H = sum(k[d] * P[d:d + G.shape[0], :] for d in range(3))
    H = sum(k[d] * H[:, d:d + G.shape[1]] for d in range(3))
    return H[::2, ::2]


def _guardar_teselas(out, z, x0, y0, rgb, cambia, tiles):
    H, W = cambia.shape
    for j0 in range(0, H, TS):
        for i0 in range(0, W, TS):
            if not cambia[j0:j0 + TS, i0:i0 + TS].any(): continue
            tx, ty = (x0 + i0) // TS, (y0 + j0) // TS
            d = os.path.join(out, str(z), str(tx)); os.makedirs(d, exist_ok=True)
            Image.fromarray(rgb[j0:j0 + TS, i0:i0 + TS]).save(os.path.join(d, f"{ty}.png"), optimize=True)
            tiles.append(f"{z}/{tx}/{ty}")


def escribir(P, F, out, slug, zmin, cache, exag=None, suav=0.0):
    os.makedirs(out, exist_ok=True)
    z = P["z"]; tiles = []
    nuevo = codificar(F["final"])
    cambia = F["toca"] & np.any(nuevo != P["rgb"], -1)
    _guardar_teselas(out, z, P["x0"], P["y0"], np.where(cambia[..., None], nuevo, P["rgb"]), cambia, tiles)
    # Pirámide: con la vista alejada MapLibre pide teselas de zoom menor. Si vinieran del SRTM sin parchar, la malla de MapLibre volvería a
    # tener las "lomas" de los montes mientras Three usa el dato preciso (árboles flotando). Se diezma el resultado y se funde con el
    # SRTM de cada nivel con el mismo peso diezmado (continuidad en el borde de la banda).
    G, Wt, x0, y0 = F["final"], np.where(F["toca"], F["peso"], 0.0), P["x0"], P["y0"]
    for zl in range(z - 1, zmin - 1, -1):
        G, Wt, x0, y0 = _diezmar(G), _diezmar(Wt), x0 // 2, y0 // 2
        # ventana alineada a teselas de este nivel que contiene lo diezmado
        tx0, ty0 = x0 // TS, y0 // TS
        tx1, ty1 = (x0 + G.shape[1] - 1) // TS, (y0 + G.shape[0] - 1) // TS
        WW, HH = (tx1 - tx0 + 1) * TS, (ty1 - ty0 + 1) * TS
        rgb = np.zeros((HH, WW, 3), np.uint8)
        for ty in range(ty0, ty1 + 1):
            for tx in range(tx0, tx1 + 1):
                rgb[(ty - ty0) * TS:(ty - ty0 + 1) * TS, (tx - tx0) * TS:(tx - tx0 + 1) * TS] = bajar_tesela(zl, tx, ty, cache)
        oi, oj = x0 - tx0 * TS, y0 - ty0 * TS
        Gp = np.zeros((HH, WW)); Wp = np.zeros((HH, WW))
        Gp[oj:oj + G.shape[0], oi:oi + G.shape[1]] = G; Wp[oj:oj + G.shape[0], oi:oi + G.shape[1]] = Wt
        base = decodificar(rgb)
        nuevo = codificar(Wp * Gp + (1 - Wp) * base)
        cam = (Wp > 1e-3) & np.any(nuevo != rgb, -1)
        _guardar_teselas(out, zl, tx0 * TS, ty0 * TS, np.where(cam[..., None], nuevo, rgb), cam, tiles)
    # estadísticos para el informe (y para que el visor los muestre en ?debug)
    a = P["adentro"]
    def resid(v):
        jj, ii = np.nonzero(a); A = np.c_[ii, jj, np.ones(len(ii))]
        co = np.linalg.lstsq(A, v[a], rcond=None)[0]; return float(np.std(v[a] - A @ co))
    man = {
        "formato": 1, "campo": slug, "z": z, "zmin": zmin, "encoding": "terrarium", "tiles": tiles,
        "offsetM": round(F["offset"], 3),
        **({"exag": exag} if exag else {}),                 # exageración vertical sugerida para el campo (el visor la usa si no hay otra)
        "suavizadoM": suav,                                  # entorno SRTM suavizado hasta esta distancia del campo (0 = crudo)
        "fuente": "AgroDesign · curvas de nivel 0,20 m",
        "generado": date.today().isoformat(),
        "stats": {
            "cotaMin": round(float(np.nanmin(F["dem"][a])), 2), "cotaMax": round(float(np.nanmax(F["dem"][a])), 2),
            "desvioResidualCurvas": round(resid(F["dem"]), 3), "desvioResidualSrtm": round(resid(F["srtm_m"]), 3),
            "srtmMenosCurvasMontes": round(float(np.nanmean((F["srtm_m"] - F["dem"] - F["offset"])[a & ~F["suelo"]])), 2) if (a & ~F["suelo"]).any() else None,
            "pixelesCampo": int(a.sum()), "pixelesCambiados": int(cambia.sum()), "ladoPixelM": round(P["lado"], 2)
        }
    }
    json.dump(man, open(os.path.join(out, "manifest.json"), "w"), ensure_ascii=False, indent=1)
    return man, cambia


def qc_png(P, F, path):
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.colors import LightSource
    ls = LightSource(azdeg=315, altdeg=35)
    m = F["toca"]; jj, ii = np.nonzero(m); s = np.s_[jj.min():jj.max() + 1, ii.min():ii.max() + 1]
    a = P["adentro"][s]
    vmin, vmax = np.nanpercentile(F["final"][s][a], [1, 99])
    fig, ax = plt.subplots(1, 3, figsize=(18, 6))
    for k, (G, t) in enumerate(((P["srtm"][s], "Antes: SRTM"), (F["final"][s], "Después: curvas + transición"))):
        ax[k].imshow(ls.shade(G, cmap=plt.cm.terrain, vmin=vmin, vmax=vmax, vert_exag=30, dx=P["lado"], dy=P["lado"], blend_mode="soft"))
        ax[k].contour(a, [0.5], colors="k", linewidths=0.6); ax[k].set_title(t + " (sombreado ×30)"); ax[k].axis("off")
    im = ax[2].imshow(F["final"][s] - P["srtm"][s], cmap="RdBu_r", vmin=-6, vmax=6)
    ax[2].contour(a, [0.5], colors="k", linewidths=0.6); ax[2].set_title("Después − antes (m)"); ax[2].axis("off")
    plt.colorbar(im, ax=ax[2], fraction=0.03)
    plt.tight_layout(); plt.savefig(path, dpi=80); plt.close(fig)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("gpkg")
    ap.add_argument("--out", help="carpeta de salida (data/altimetria/<campo>)")
    ap.add_argument("--slug", help="id del campo (default: nombre de la carpeta de salida)")
    ap.add_argument("--z", type=int, default=13, help="zoom de las teselas (= A6_TERRAIN.demZoom; default 13)")
    ap.add_argument("--zmin", type=int, default=8, help="zoom mínimo de la pirámide (vista alejada; default 8)")
    ap.add_argument("--suavizar", type=float, default=0, help="suaviza el SRTM del entorno hasta esta distancia (m) del campo (0 = no)")
    ap.add_argument("--exag", type=float, default=None, help="exageración vertical sugerida para el campo (va al manifest)")
    ap.add_argument("--banda", type=float, default=250, help="ancho (m) de la transición al SRTM fuera del campo")
    ap.add_argument("--cache", default=os.path.join(os.environ.get("TMPDIR", "/tmp"), "terrarium-cache"))
    ap.add_argument("--qc", action="store_true", help="escribe qc.png (antes/después) junto al manifest")
    ap.add_argument("--validar", action="store_true", help="solo validación cruzada de la interpolación")
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    if a.validar:
        print(json.dumps(validar(a.gpkg, a.z, a.cache), ensure_ascii=False)); return
    if not a.out: ap.error("--out es obligatorio (salvo con --validar)")
    t0 = time.time()
    P = preparar(a.gpkg, a.z, a.banda + (a.suavizar + 600 if a.suavizar > 0 else 0), a.cache)
    F = fusionar(P, a.banda, a.suavizar)
    man, _ = escribir(P, F, a.out, a.slug or os.path.basename(os.path.normpath(a.out)), a.zmin, a.cache, a.exag, a.suavizar)
    if a.qc: qc_png(P, F, os.path.join(a.out, "qc.png"))
    print(json.dumps(man, ensure_ascii=False))
    print(f"listo en {time.time() - t0:.1f} s → {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
