/* hydro/engine.js · orquestación PURA del cálculo (la usan el worker y los tests). Sin Three/DOM/MapLibre.
   Todo lo que depende de la lluvia está aparte (`evaluar`) del resto, porque Ae = acumulación de C·A no depende de la lluvia:
   un cambio del deslizador solo repite Manning + suavizado (milisegundos), no el relleno ni el flujo. */
import { medianFilter, cellCenters } from "./grid.js?v=20261242";
import { priorityFlood } from "./fill.js?v=20261242";
import { mfdWeights, meanDirection, localSlope, NB_DI, NB_DJ } from "./flow.js?v=20261242";
import { tablaClases, rasterizarClases } from "./classes.js?v=20261242";
import { acumular, manning, encharcar, suavizarLog, diferenciaLog, estadisticos, haFrena } from "./runoff.js?v=20261242";

const ahora = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/* Parte del terreno (sin escenarios): H → relleno → pesos MFD → dirección y pendiente. */
export function prepararTerreno(H, meta, P, cubierto = null) {
  const { nx, ny, cell } = meta, ms = {};
  let t = ahora();
  const { F, order } = P.bordeNeutral && cubierto ? rellenoBordeNeutral(H, nx, ny, P.epsFill, cubierto) : priorityFlood(H, nx, ny, P.epsFill);
  ms.relleno = ahora() - t; t = ahora();
  const W = mfdWeights(F, nx, ny, cell, P); ms.pesos = ahora() - t; t = ahora();
  const { dirX, dirY } = meanDirection(W, nx, ny, P);
  /* Con altimetría (P.encharque): dentro de un bajo el agua está quieta. Dirección nula → el flowmap no la mueve y las partículas no
     arman estela (si no, seguirían las rectas paralelas que el relleno con épsilon traza sobre el plano del charco). */
  if (P.encharque) for (let id = 0; id < dirX.length; id++) if (F[id] - H[id] > P.encharque.hMinM) { dirX[id] = 0; dirY[id] = 0; }
  const S = localSlope(H, nx, ny, cell, P); ms.dirPendiente = ahora() - t;
  return { meta, H, F, order, W, dirX, dirY, S, ms };
}

/* Borde neutral (solo con altimetría, MODELO §8). Afuera del campo el único dato es el SRTM (escalones de 1 m, error de 1,5–2,5 m):
   no puede afirmar un umbral de decímetros, así que no debe embalsar el agua del campo. Relleno MIXTO:
     · adentro del campo, el relleno sembrado también en la primera celda de afuera (anilloExterior): el agua que llega al límite
       sale a la cota medida en el límite y solo se encharca lo que cierra la altimetría;
     · afuera, el relleno de siempre: el agua que viene de afuera sigue su camino y entra al campo como antes (sembrar el anillo
       en todo el dominio lo volvía sumidero y cortaba cientos de ha de aporte).
   Como F ya no sale de un solo relleno, el orden (no decreciente en F) se rearma ordenando. */
export function rellenoBordeNeutral(H, nx, ny, eps, cubierto) {
  const { anillo, fuera } = exterior(cubierto, nx, ny);
  const normal = priorityFlood(H, nx, ny, eps), neutral = priorityFlood(H, nx, ny, eps, anillo).F;
  const F = normal.F;
  for (let id = 0; id < F.length; id++) if (!fuera[id]) F[id] = neutral[id];
  const order = new Int32Array(F.length);
  for (let id = 0; id < order.length; id++) order[id] = id;
  order.sort((a, b) => F[a] - F[b]);
  return { F, order };
}

/* La primera celda de afuera del campo, pegada a su límite. "Afuera" = celdas no cubiertas conectadas con el borde de la grilla
   (un hueco interior de la cobertura no cuenta). */
export function anilloExterior(cubierto, nx, ny) { return exterior(cubierto, nx, ny).anillo; }

function exterior(cubierto, nx, ny) {
  const n = nx * ny, fuera = new Uint8Array(n), pila = new Int32Array(n);
  let k = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i && i !== nx - 1 && j && j !== ny - 1) continue;
    const id = j * nx + i;
    if (!cubierto[id] && !fuera[id]) { fuera[id] = 1; pila[k++] = id; }
  }
  while (k > 0) {
    const id = pila[--k], i = id % nx, j = (id - i) / nx;
    for (let d = 0; d < 8; d++) {
      const a = i + NB_DI[d], b = j + NB_DJ[d];
      if (a < 0 || a >= nx || b < 0 || b >= ny) continue;
      const v = b * nx + a;
      if (!cubierto[v] && !fuera[v]) { fuera[v] = 1; pila[k++] = v; }
    }
  }
  const anillo = new Uint8Array(n);
  for (let id = 0; id < n; id++) {
    if (!fuera[id]) continue;
    const i = id % nx, j = (id - i) / nx;
    for (let d = 0; d < 8; d++) {
      const a = i + NB_DI[d], b = j + NB_DJ[d];
      if (a >= 0 && a < nx && b >= 0 && b < ny && cubierto[b * nx + a]) { anillo[id] = 1; break; }
    }
  }
  return { anillo, fuera };
}

/* Un escenario: clases → C, n → Ae. features = [{ cls, type, coordinates }]. */
export function prepararEscenario(terreno, features, centros, P) {
  const { meta, W, order } = terreno, n = meta.nx * meta.ny;
  const tabla = tablaClases(P);
  let t = ahora();
  const { cls, cubierto } = rasterizarClases(features, centros, tabla, P);
  const msClases = ahora() - t; t = ahora();
  const peso = new Float64Array(n), nM = new Float64Array(n);
  for (let id = 0; id < n; id++) { peso[id] = tabla.C[cls[id]] * meta.area; nM[id] = tabla.n[cls[id]]; }
  const Ae = acumular(W, order, peso, meta.nx);
  return { cls, cubierto, nM, peso, Ae, nombresClase: tabla.nombres, ms: { clases: msClases, acumulacion: ahora() - t } };
}

/* Todo lo que depende de la lluvia. Devuelve el resultado listo para transferir (Float32Array). */
export function evaluar(terreno, esc, rainMmH, P) {
  const { meta } = terreno, { nx, ny } = meta;
  const t = ahora();
  const { h, vRaw } = manning(esc.Ae, terreno.S, esc.nM, meta.cell, rainMmH, P);
  const charco = encharcar(h, vRaw, terreno.F, terreno.H, P);   // sin P.encharque (SRTM) no toca nada
  const v = suavizarLog(vRaw, nx, ny, P);
  const iMs = rainMmH / 1000 / 3600, Q = new Float64Array(h.length);   // caudal pico por celda (m³/s) = i · Ae, el mismo que usa Manning
  for (let id = 0; id < Q.length; id++) Q[id] = iMs * esc.Ae[id];
  return { h, v, Q, charco, ms: ahora() - t };
}

const f32 = a => Float32Array.from(a);
const haCharco = (c, inside, area) => { let k = 0; for (let id = 0; id < c.length; id++) if (c[id] && inside[id]) k++; return k * area / 1e4; };

/* Corre todo: raw (Float32Array del DEM de la grilla), features por escenario. Devuelve { terreno, esc, resultado }.
   `resultado` = { meta, rainMmH, h/v/Q por escenario, dlog, dirX, dirY, inside, stats }. */
export function correrTodo(raw, meta, featuresPorEscenario, rainMmH, P) {
  const t0 = ahora();
  const H = medianFilter(raw, meta.nx, meta.ny);
  const centros = cellCenters(meta);
  // el borde neutral necesita el contorno del campo antes del relleno (los dos escenarios cubren el mismo campo)
  const cubierto = P.bordeNeutral ? rasterizarClases(featuresPorEscenario.inicial, centros, tablaClases(P), P).cubierto : null;
  const terreno = prepararTerreno(H, meta, P, cubierto);
  const ini = prepararEscenario(terreno, featuresPorEscenario.inicial, centros, P);
  const mul = prepararEscenario(terreno, featuresPorEscenario.multi, centros, P);
  const cache = { terreno, esc: { inicial: ini, multi: mul }, inside: ini.cubierto, centros };
  const resultado = resultadoDe(cache, rainMmH, P);
  resultado.stats.ms.total = ahora() - t0;
  resultado.stats.ms.relleno = terreno.ms.relleno; resultado.stats.ms.pesos = terreno.ms.pesos; resultado.stats.ms.dirPendiente = terreno.ms.dirPendiente;
  resultado.stats.ms.clases = ini.ms.clases + mul.ms.clases; resultado.stats.ms.acumulacion = ini.ms.acumulacion + mul.ms.acumulacion;
  return { cache, resultado };
}

/* Resultado para una lluvia dada a partir de lo ya calculado (sirve también para el recálculo del deslizador). */
export function resultadoDe(cache, rainMmH, P) {
  const { terreno, esc, inside } = cache, { meta } = terreno;
  const t = ahora();
  const ei = evaluar(terreno, esc.inicial, rainMmH, P), em = evaluar(terreno, esc.multi, rainMmH, P);
  const dlog = diferenciaLog(em.v, ei.v, P);
  const insideU8 = Uint8Array.from(inside);
  const si = estadisticos(ei.v, esc.inicial.Ae, insideU8, meta.area, rainMmH, P);
  const sm = estadisticos(em.v, esc.multi.Ae, insideU8, meta.area, rainMmH, P);
  let nIn = 0; for (let id = 0; id < insideU8.length; id++) nIn += insideU8[id];
  const stats = {
    rainMmH, campoHa: nIn * meta.area / 1e4, cellM: meta.cell, nx: meta.nx, ny: meta.ny,
    inicial: si, multi: sm,
    frenaHa: haFrena(dlog, insideU8, meta.area, P),
    encharcadoHa: haCharco(ei.charco, insideU8, meta.area), fuenteDem: P.fuenteDem || "srtm",
    reduccionVMediaPct: si.vMediaMs ? 100 * (1 - sm.vMediaMs / si.vMediaMs) : 0,
    ms: { evaluar: ahora() - t }
  };
  return {
    meta, rainMmH, stats,
    inicial: { h: f32(ei.h), v: f32(ei.v), Q: f32(ei.Q) },
    multi: { h: f32(em.h), v: f32(em.v), Q: f32(em.Q) },
    dlog, dirX: terreno.dirX.slice(), dirY: terreno.dirY.slice(), inside: insideU8   // copias: lo que se transfiere se desprende y el cache tiene que seguir vivo
  };
}
