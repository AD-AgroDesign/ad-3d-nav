/* altimetria.js · Altimetría precisa del campo (prototipo 2026-12)
 *
 * POR QUÉ: en los campos llanos el SRTM tiene más ruido (1,5–2,5 m) que relieve real (0,5–1 m) y mide la copa de los montes
 * (+2 a +8 m). Cuando AgroDesign tiene altimetría propia del campo (curvas de nivel cada 0,20 m), tools/altimetria.py arma
 * teselas terrarium "parchadas": el SRTM de AWS con el campo (y una banda de transición) reemplazado por el DEM de las curvas,
 * más una pirámide de zooms menores. Este módulo las sirve con un protocolo de MapLibre y cae a AWS para todo lo demás.
 *
 * Así Three (heightAt / textura de relieve) y la malla de MapLibre siguen leyendo LAS MISMAS teselas: la alineación de ±0,05 m
 * del spike A6-1 no cambia y no hay que tocar ningún sistema de render.
 *
 * Contrato: el campo trae `altimetria` = ruta (en el bucket privado gis3d, o en data/ con ?local) de un manifest.json:
 *   { formato: 1, z, zmin, encoding: "terrarium", tiles: ["z/x/y", …], offsetM, fuente, generado, stats }
 * Las teselas viven al lado del manifest (<carpeta>/<z>/<x>/<y>.png) y se piden con URL firmada, como los GeoJSON.
 * Si algo falla, el campo sigue con el SRTM (nunca deja al usuario sin relieve). `?altimetria=0` la apaga (comparar antes/después).
 */
import { limpiarTesela } from "./limpieza.js?v=20261255";

const PROTO = "adalt";
let _activa = null;   // { man, urls: Map("z/x/y" → URL firmada), dir, firmadas: ms, fallback }
const VIDA_FIRMA_MS = 50 * 60 * 1000;   // las URLs firmadas duran 1 h (SIGNED_URL_TTL de auth.js): se renuevan antes

function base(path) { const i = path.lastIndexOf("/"); return i >= 0 ? path.slice(0, i + 1) : ""; }

/* Registra el protocolo una sola vez por página. MapLibre 4.x: (params, abortController) → { data: ArrayBuffer }. */
function registrar() {
  if (registrar.ok || typeof maplibregl === "undefined" || !maplibregl.addProtocol) return !!registrar.ok;
  maplibregl.addProtocol(PROTO, async (params, ctrl) => {
    const m = /^adalt:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m || !_activa) throw new Error("altimetría: URL inválida " + params.url);
    if (Date.now() - _activa.firmadas > VIDA_FIRMA_MS) await refirmar();   // sesión larga: MapLibre pide teselas al acercarse
    const url = tileUrl(+m[1], +m[2], +m[3]);
    const res = await fetch(url, { mode: "cors", signal: ctrl && ctrl.signal });
    if (!res.ok) throw new Error("altimetría " + res.status + " " + url);
    const buf = await res.arrayBuffer();
    // las de AWS de zoom menor traen picos falsos (limpieza.js); las parchadas salen de z13 y van como están
    const deAws = !_activa.urls.has(m[1] + "/" + m[2] + "/" + m[3]);
    return { data: deAws && +m[1] < _activa.man.z ? await limpiarTesela(buf) : buf };
  });
  registrar.ok = true;
  return true;
}

/* Firma todas las teselas: en un solo pedido si auth.js lo ofrece (signedUrlsFor), si no una por una. */
async function firmarTeselas(dir, tiles) {
  const A = window.AD_AUTH, rutas = tiles.map(t => dir + t + ".png");
  const urls = A.signedUrlsFor ? await A.signedUrlsFor(rutas) : await Promise.all(rutas.map(r => A.signedUrlFor(r)));
  return new Map(tiles.map((t, i) => [t, urls[i]]));
}

let _refirmando = null;
function refirmar() {
  if (!_refirmando) {
    const a = _activa;
    _refirmando = firmarTeselas(a.dir, a.man.tiles)
      .then(urls => { if (_activa === a) { a.urls = urls; a.firmadas = Date.now(); } })
      .catch(err => console.warn("altimetría: no se pudieron renovar las URLs firmadas", err))
      .finally(() => { _refirmando = null; });
  }
  return _refirmando;
}

/* URL real de una tesela: la parchada si el manifest la trae, si no la de AWS (fallback = A6_TERRAIN.demUrl). */
export function tileUrl(z, x, y) {
  const u = _activa && _activa.urls.get(z + "/" + x + "/" + y);
  return u || _activa.fallback.replace("{z}", z).replace("{x}", x).replace("{y}", y);
}

/* Carga el manifest y firma las URLs de sus teselas. Devuelve null si el campo no tiene altimetría (o con ?altimetria=0);
   lanza si la tiene pero no se pudo cargar (initTerrain decide: sigue con el SRTM y lo avisa por consola). */
export async function cargarAltimetria(campo, fallbackUrl, params) {
  _activa = null;
  if (!campo || !campo.altimetria || (params && params.get("altimetria") === "0")) return null;
  const firmar = p => window.AD_AUTH.signedUrlFor(p);
  const res = await fetch(await firmar(campo.altimetria), { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error("manifest " + res.status);
  const man = await res.json();
  if (man.formato !== 1 || man.encoding !== "terrarium" || !Array.isArray(man.tiles) || !(man.z > 0))
    throw new Error("manifest de altimetría con formato desconocido");
  const dir = base(campo.altimetria);
  const urls = await firmarTeselas(dir, man.tiles);
  if (!registrar()) throw new Error("MapLibre sin addProtocol");
  _activa = { man, urls, dir, firmadas: Date.now(), fallback: fallbackUrl };
  return {
    man,
    template: PROTO + "://{z}/{x}/{y}",            // para la fuente raster-dem de MapLibre
    url: (z, x, y) => tileUrl(z, x, y)             // para loadHeightfield (Three)
  };
}
