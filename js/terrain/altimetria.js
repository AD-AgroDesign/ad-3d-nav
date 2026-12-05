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
const PROTO = "adalt";
let _activa = null;   // { man, urls: Map("z/x/y" → URL firmada), fallback }

function base(path) { const i = path.lastIndexOf("/"); return i >= 0 ? path.slice(0, i + 1) : ""; }

/* Registra el protocolo una sola vez por página. MapLibre 4.x: (params, abortController) → { data: ArrayBuffer }. */
function registrar() {
  if (registrar.ok || typeof maplibregl === "undefined" || !maplibregl.addProtocol) return !!registrar.ok;
  maplibregl.addProtocol(PROTO, async (params, ctrl) => {
    const m = /^adalt:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m || !_activa) throw new Error("altimetría: URL inválida " + params.url);
    const url = tileUrl(+m[1], +m[2], +m[3]);
    const res = await fetch(url, { mode: "cors", signal: ctrl && ctrl.signal });
    if (!res.ok) throw new Error("altimetría " + res.status + " " + url);
    return { data: await res.arrayBuffer() };
  });
  registrar.ok = true;
  return true;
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
  const pares = await Promise.all(man.tiles.map(async t => [t, await firmar(dir + t + ".png")]));
  if (!registrar()) throw new Error("MapLibre sin addProtocol");
  _activa = { man, urls: new Map(pares), fallback: fallbackUrl };
  return {
    man,
    template: PROTO + "://{z}/{x}/{y}",            // para la fuente raster-dem de MapLibre
    url: (z, x, y) => tileUrl(z, x, y)             // para loadHeightfield (Three)
  };
}
