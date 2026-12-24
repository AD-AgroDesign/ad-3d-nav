/* limpieza.js · Picos falsos del modelo de terreno público (2026-12-24)
 *
 * POR QUÉ: las teselas terrarium de AWS de zoom ≤ 12 (las que MapLibre pide para el terreno lejano) traen píxeles corruptos sueltos:
 * grupitos de 1 a 20 píxeles con saltos de ±60 a ±1500 m en plena llanura, que en z13 no existen. En el horizonte se veían como una torre
 * de cientos de metros (el dueño la vio en un campo real: +241 m a unos 11 km, duplicados por la exageración del campo).
 *
 * QUÉ HACE: un protocolo de MapLibre (demlimpio://z/x/y) que baja la tesela, y si encuentra picos los reemplaza por la mediana de su
 * entorno. Solo toca el entorno LEJANO: z < A6_TERRAIN.demZoom. El zoom del campo (el que leen heightAt y la textura de relieve de Three)
 * pasa sin decodificar, así la alineación de ±0,05 m con Three no cambia. No toca datos GIS ni la altimetría precisa del campo.
 *
 * Criterio (limpiarPicos): un píxel es falso si se aparta de la mediana de 24 vecinos (radios 2, 4 y 6) más que
 * max(minM, k · desvío mediano de esos vecinos). En la llanura ese desvío es de 1 a 3 m y el pico salta; en la montaña es de decenas o
 * cientos de metros y las cumbres reales quedan. Medido contra z13 en cinco zonas: ver docs/altimetria.md. */
import { decodePngRGB } from "./heightfield.js?v=20261255";

const TS = 256;
export const LIMPIEZA = { minM: 45, minVecinoM: 12, k: 6, pasadas: 3, maxSospechosos: 0.06 };
const DX = [], DY = [];
for (const r of [2, 4, 6]) for (const [a, b] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) { DX.push(a * r); DY.push(b * r); }
const N = DX.length;
const clamp = v => (v < 0 ? 0 : v > TS - 1 ? TS - 1 : v);

function ordenar(a) { for (let i = 1; i < N; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; } a[j + 1] = v; } }

/* h: Float32Array de 256×256 (m). Corrige en el lugar y devuelve cuántos píxeles cambió. */
export function limpiarPicos(h, C = LIMPIEZA) {
  const v = new Float64Array(N), w = new Float64Array(N);
  let total = 0, cerca = null;   // cerca: píxeles a ≤ 3 de uno ya corregido; ahí el resto del pico se busca con un umbral más fino
  for (let p = 0; p < C.pasadas; p++) {
    // sospechosos: saltan más de m contra un vecino a 2 px. Barato, y en la llanura no queda casi nada para el paso caro. En la sierra
    // saltan demasiados: se sube m hasta que queden pocos (ahí solo importan los picos grandes)
    let sos, m = C.minM / 2;
    for (;; m *= 1.6) {
    sos = [];
    for (let y = 0; y < TS; y++) for (let x = 0; x < TS; x++) {
      const k = y * TS + x, a = h[k];
      if (Math.abs(a - h[y * TS + clamp(x + 2)]) > m || Math.abs(a - h[y * TS + clamp(x - 2)]) > m ||
          Math.abs(a - h[clamp(y + 2) * TS + x]) > m || Math.abs(a - h[clamp(y - 2) * TS + x]) > m) sos.push(k);
    }
    if (sos.length <= TS * TS * C.maxSospechosos) break;
    }
    if (cerca) { const ya = new Set(sos); for (const k of cerca) if (!ya.has(k)) sos.push(k); }
    const cambios = [];
    for (const k of sos) {
      const x = k % TS, y = (k - x) / TS;
      for (let i = 0; i < N; i++) v[i] = h[clamp(y + DY[i]) * TS + clamp(x + DX[i])];
      ordenar(v);
      const med = (v[N / 2 - 1] + v[N / 2]) / 2;
      for (let i = 0; i < N; i++) w[i] = Math.abs(v[i] - med);
      ordenar(w);
      if (Math.abs(h[k] - med) > Math.max(cerca && cerca.has(k) ? C.minVecinoM : C.minM, C.k * (w[N / 2 - 1] + w[N / 2]) / 2)) cambios.push(k, med);
    }
    for (let i = 0; i < cambios.length; i += 2) h[cambios[i]] = cambios[i + 1];
    total += cambios.length / 2;
    if (!cambios.length) break;
    cerca = cerca || new Set();
    for (let i = 0; i < cambios.length; i += 2) {
      const x = cambios[i] % TS, y = (cambios[i] - x) / TS;
      for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) cerca.add(clamp(y + b) * TS + clamp(x + a));
    }
  }
  return total;
}

/* Alturas → píxeles terrarium (RGBA opaco). */
export function aTerrarium(h) {
  const d = new Uint8ClampedArray(h.length * 4);
  for (let i = 0; i < h.length; i++) {
    const n = Math.round((h[i] + 32768) * 256);
    d[i * 4] = n >> 16; d[i * 4 + 1] = (n >> 8) & 255; d[i * 4 + 2] = n & 255; d[i * 4 + 3] = 255;
  }
  return d;
}

/* PNG → tesela para MapLibre: los mismos bytes si no hay nada que corregir (o si algo falla), un ImageBitmap si se corrigió. */
export async function limpiarTesela(buf) {
  try {
    const h = await decodePngRGB(buf);
    if (!h || !limpiarPicos(h)) return buf;
    return await createImageBitmap(new ImageData(aTerrarium(h), TS, TS), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  } catch (e) { return buf; }
}

const PROTO = "demlimpio";
let _url = "", _z = 13;
/* Plantilla de teselas para las fuentes raster-dem de MapLibre: demUrl con los picos lejanos corregidos (o demUrl si no hay protocolos). */
export function plantillaLimpia(demUrl, zCampo) {
  if (typeof maplibregl === "undefined" || !maplibregl.addProtocol || typeof DecompressionStream === "undefined") return demUrl;
  _url = demUrl; _z = zCampo;
  if (!plantillaLimpia.ok) {
    maplibregl.addProtocol(PROTO, async (params, ctrl) => {
      const m = /^demlimpio:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m) throw new Error("terreno: URL inválida " + params.url);
      const res = await fetch(_url.replace("{z}", m[1]).replace("{x}", m[2]).replace("{y}", m[3]), { mode: "cors", signal: ctrl && ctrl.signal });
      if (!res.ok) throw new Error("terrarium " + res.status);
      const buf = await res.arrayBuffer();
      return { data: +m[1] < _z ? await limpiarTesela(buf) : buf };
    });
    plantillaLimpia.ok = true;
  }
  return PROTO + "://{z}/{x}/{y}";
}
