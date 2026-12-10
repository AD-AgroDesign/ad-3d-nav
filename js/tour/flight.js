import { state } from "../core/state.js?v=20261230";
import { map } from "../map/style.js?v=20261230";
import { heightAt, terrain } from "../terrain/terrain.js?v=20261230";

/* Eje central aproximado de un corredor (polígono alargado): vértices del
   anillo exterior proyectados sobre el eje principal (PCA) y promediados
   por franjas. Sirve de ruta para el vuelo rasante que sigue el recorrido. */
export function corridorCenterline(feature) {
  let ring = null, bestA = 0;
  for (const poly of feature.geometry.coordinates) {
    const r = poly && poly[0];
    if (!r || r.length < 4) continue;
    let a = 0;
    for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
    a = Math.abs(a);
    if (a > bestA) { bestA = a; ring = r; }
  }
  if (!ring) return null;
  const kx = 111320 * Math.cos(ring[0][1] * Math.PI / 180), ky = 110540;  // grados → m
  const pts = ring.map(([x, y]) => [x * kx, y * ky]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const [x, y] of pts) {
    const dx = x - cx, dy = y - cy;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const proj = pts.map(([x, y]) => [(x - cx) * ux + (y - cy) * uy, x, y]);
  let tMin = Infinity, tMax = -Infinity;
  for (const [t] of proj) { if (t < tMin) tMin = t; if (t > tMax) tMax = t; }
  const span = tMax - tMin;
  if (span < 300) return null;                       // muy corto para un rasante
  const bins = Math.max(8, Math.min(40, Math.round(span / 80)));
  const acc = Array.from({ length: bins }, () => [0, 0, 0]);
  for (const [t, x, y] of proj) {
    const b = Math.min(bins - 1, Math.floor(((t - tMin) / span) * bins));
    acc[b][0] += x; acc[b][1] += y; acc[b][2]++;
  }
  let line = acc.filter(a => a[2]).map(a => [a[0] / a[2], a[1] / a[2]]);
  if (line.length < 2) return null;
  for (let pass = 0; pass < 2; pass++) {             // doble media móvil de 3
    line = line.map((p, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
      return [(a[0] + p[0] + b[0]) / 3, (a[1] + p[1] + b[1]) / 3];
    });
  }
  let lenM = 0;
  for (let i = 1; i < line.length; i++) lenM += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return { path: line.map(([x, y]) => [x / kx, y / ky]), lenM };
}

/* Ruta densificada con spline Catmull-Rom en espacio métrico: convierte la
   polilínea del eje (vértices cada ~80 m, quiebre en cada uno) en una curva
   continua muestreada cada pocos metros. */
export function densifyPath(path, stepM = 8) {
  const kx = 111320 * Math.cos(path[0][1] * Math.PI / 180), ky = 110540;
  const pts = path.map(([x, y]) => [x * kx, y * ky]);
  const cr = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return [
      0.5 * (2 * p1[0] + (p2[0] - p0[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (3 * p1[0] - p0[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * (2 * p1[1] + (p2[1] - p0[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (3 * p1[1] - p0[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  };
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / stepM));
    for (let k = 0; k < n; k++) out.push(cr(p0, p1, p2, p3, k / n));
  }
  out.push(pts[pts.length - 1]);
  return out.map(([x, y]) => [x / kx, y / ky]);
}

/* Pose de crucero del rasante: la comparten la aproximación y el vuelo,
   así la cámara llega exactamente en la pose donde arranca el recorrido. */
export const RAZANTE_CAM = { zoom: 17.6, pitch: 79 };   // G2: v2 elegida por Mike (~76 m sobre el suelo; antes 17.25/76 ≈ 123 m)

/* Variantes de rasante más bajo para que elija el dueño (ajuste G2). SOLO QA/local:
   ?rasante=v1|v2|v3 con ?qa/?debug o con ?local en un host de desarrollo. Sin el
   parámetro (o en producción) RAZANTE_CAM queda como está. Se muta el mismo objeto,
   así lo ven tour, vuelo y vistas del harness. Altura ∝ cos(pitch)/2^zoom; maxPitch = 80. */
export const RAZANTE_VARIANTES = {
  v1: { zoom: 17.45, pitch: 78 },     // ≈ −25 % de altura sobre el suelo
  v2: { zoom: 17.6, pitch: 79 },      // ≈ −38 %
  v3: { zoom: 17.8, pitch: 80 }       // ≈ −50 % (tope: maxZoom 17.8 y maxPitch 80 del mapa)
};
(() => {
  const q = new URLSearchParams(location.search);
  const dev = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(location.hostname);
  const v = RAZANTE_VARIANTES[q.get("rasante")];
  if (v && (q.has("qa") || q.has("debug") || (dev && q.has("local")))) Object.assign(RAZANTE_CAM, v);
})();

/* Geometría del rasante precalculada: posición y rumbo continuos por
   distancia a lo largo de la ruta suavizada. */
export function makeFlight(rawPath) {
  const path = densifyPath(rawPath);
  const kx = 111320 * Math.cos(path[0][1] * Math.PI / 180), ky = 110540;
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + Math.hypot((path[i][0] - path[i - 1][0]) * kx, (path[i][1] - path[i - 1][1]) * ky));
  }
  const total = cum[cum.length - 1];
  const at = d => {
    d = Math.max(0, Math.min(total, d));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const f = (d - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-9);
    return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f,
            path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f];
  };
  const bearingAt = d => {
    const a = at(d - 20), b = at(d + 50);            // leve anticipación de la curva
    return Math.atan2((b[0] - a[0]) * kx, (b[1] - a[1]) * ky) * 180 / Math.PI;
  };
  /* Perfil de velocidad por curvatura: como un dron real, frena en las
     curvas para que el paneo nunca sea un latigazo. Se limita la tasa de
     giro a ~RATE °/s bajando la velocidad donde el eje dobla fuerte. */
  const CRUISE = 75, RATE = 28, VMIN = 20;           // m/s, °/s, m/s
  let curv = path.map((_, i) => {
    if (i === 0 || i === path.length - 1) return 0;
    const b1 = Math.atan2((path[i][0] - path[i - 1][0]) * kx, (path[i][1] - path[i - 1][1]) * ky);
    const b2 = Math.atan2((path[i + 1][0] - path[i][0]) * kx, (path[i + 1][1] - path[i][1]) * ky);
    const db = Math.abs((((b2 - b1) * 180 / Math.PI) % 360 + 540) % 360 - 180);
    return db / Math.max((cum[i + 1] - cum[i - 1]) / 2, 1e-6);   // °/m
  });
  curv = curv.map((_, i) => {                        // suavizado ±5 muestras (~40 m)
    let s = 0, n = 0;
    for (let k = Math.max(0, i - 5); k <= Math.min(curv.length - 1, i + 5); k++) { s += curv[k]; n++; }
    return s / n;
  });
  const spd = curv.map(c => Math.max(VMIN, Math.min(CRUISE, RATE / Math.max(c, 1e-6))));
  const tcum = [0];
  for (let i = 1; i < path.length; i++) {
    tcum.push(tcum[i - 1] + (cum[i] - cum[i - 1]) * 2 / (spd[i - 1] + spd[i]));
  }
  const timeTotal = tcum[tcum.length - 1];           // segundos a velocidad real
  const distAtTime = tau => {
    tau = Math.max(0, Math.min(timeTotal, tau));
    let i = 1;
    while (i < tcum.length - 1 && tcum[i] < tau) i++;
    const f = (tau - tcum[i - 1]) / Math.max(tcum[i] - tcum[i - 1], 1e-9);
    return cum[i - 1] + (cum[i] - cum[i - 1]) * f;
  };
  /* Envolvente del relieve (2026-12-10, Mike: "el dron queda por debajo de la superficie"). Antes la cámara volaba a altura fija
     sobre el suelo del PUNTO MIRADO (~390 m por delante): en una loma el suelo bajo la cámara quedaba más alto que ella, y además
     la altura copiaba cada bache del centro. Ahora se precalcula, para cada tramo, el suelo más alto de toda la franja que barre
     la cámara (desde el punto mirado hacia atrás hasta 1,5 veces la distancia horizontal cámara-objetivo, ±LAT m a los costados)
     y se la suaviza: filtro de máximo de radio R y después tres medias móviles cuyos radios suman R. Así la curva queda suave y
     nunca por debajo del máximo crudo (cada media promedia valores del filtro de máximo que ya cubren el punto).
     Las alturas son las del relieve COMPLETO (k = 1); en vuelo se multiplican por el factor vivo k. */
  const envM = new Float32Array(path.length);
  if (terrain.active && terrain.hf) {
    const hNom = razanteGeom(path[0][1]).hNom;
    const BACK = 1.5 * hNom, STEP = 25, LAT = 70;
    for (let i = 0; i < path.length; i++) {
      const b = bearingAt(cum[i]) * Math.PI / 180;
      const ux = Math.sin(b), uy = Math.cos(b);          // adelante (este, norte) en m
      let mx = -Infinity;
      for (let sb = 0; sb <= BACK; sb += STEP) {
        for (const l of [-LAT, 0, LAT]) {
          const ex = -sb * ux + l * uy, ny = -sb * uy - l * ux;
          const h = heightAt(path[i][0] + ex / kx, path[i][1] + ny / ky);
          if (h > mx) mx = h;
        }
      }
      envM[i] = mx;
    }
    const dStep = total / Math.max(1, path.length - 1);
    const R = 240, n = Math.max(1, Math.round(R / dStep)), r3 = Math.max(1, Math.floor(n / 3));
    const maxF = (a, w) => a.map((_, i) => { let m = -Infinity; for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++) if (a[k] > m) m = a[k]; return m; });
    const boxF = (a, w) => a.map((_, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++) { s += a[k]; c++; } return s / c; });
    let e = maxF(envM, n);
    for (let p = 0; p < 3; p++) e = boxF(e, r3);
    envM.set(e);
  }
  const envAt = d => {
    d = Math.max(0, Math.min(total, d));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const f = (d - cum[i - 1]) / Math.max(cum[i] - cum[i - 1], 1e-9);
    return envM[i - 1] + (envM[i] - envM[i - 1]) * f;
  };
  /* Pose de MapLibre para la distancia d y el rumbo dado (ver razantePose). */
  const poseAt = (d, bearing = bearingAt(d), dA = 0) => razantePose(at(d), bearing, envAt(d), kx, ky, dA);
  return { at, bearingAt, total, timeTotal, distAtTime, envAt, poseAt };
}

/* Geometría nominal del rasante con el lienzo actual: altura de la cámara sobre el suelo (hAlt) y distancia horizontal
   cámara-objetivo (hNom) que da RAZANTE_CAM en llano. Depende del alto del lienzo (cameraToCenterDistance en px). */
const CIRC = 40075016.686;
const mPerPx = (z, lat) => CIRC * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, z));
function razanteGeom(lat) {
  const p = RAZANTE_CAM.pitch * Math.PI / 180;
  const ctdPx = map.transform.cameraToCenterDistance;
  const ctdM = ctdPx * mPerPx(RAZANTE_CAM.zoom, lat);
  return { p, ctdPx, hAlt: ctdM * Math.cos(p), hNom: ctdM * Math.sin(p) };
}

/* Suelo tal como lo dibuja MapLibre en este momento (m): DEM × exageración × k con la malla prendida, 0 sin malla. */
const groundK = () => (terrain.active && terrain.hf && terrain.mesh ? terrain.k : 0);

/* Pose del rasante con altitud estabilizada. La cámara se ubica donde estaría en llano (hNom detrás del objetivo, con el rumbo dado)
   pero a una altitud ABSOLUTA suave: k·envolvente + hAlt (siempre hAlt por encima del suelo más alto de su franja). MapLibre no deja
   fijar la cámara directo (4.7.1 no tiene setFreeCameraOptions): pone el centro sobre el suelo y la cámara a ctd·cos(pitch) por encima.
   Entonces se busca dónde el rayo central de la cámara toca el suelo (marcha + bisección) y se usa ese punto como centro, con el zoom
   que da exactamente esa distancia. La pose de cámara resultante es suave aunque el centro salte entre lomas (el centro no se ve).
   En llano (o con el relieve apagado) da exactamente RAZANTE_CAM. */
export function razantePose(target, bearing, env, kx, ky, dA = 0) {
  const lat = target[1];
  if (!kx) { kx = 111320 * Math.cos(lat * Math.PI / 180); ky = 110540; }
  const { p, ctdPx, hAlt, hNom } = razanteGeom(lat);
  const k = groundK();
  const g = (lon, la) => (k ? heightAt(lon, la) * k : 0);
  const A = k * env + hAlt + dA;                           // altitud absoluta de la cámara (m); dA: empalme con la aproximación (flyAlongPath)
  const b = bearing * Math.PI / 180, ux = Math.sin(b), uy = Math.cos(b);
  const cx = target[0] - hNom * ux / kx, cy = target[1] - hNom * uy / ky;   // cámara (lon, lat)
  const tp = Math.tan(p);
  const pt = s => [cx + s * ux / kx, cy + s * uy / ky];
  const over = s => { const q = pt(s); return A - s / tp - g(q[0], q[1]); };  // altura del rayo sobre el suelo a s m (horizontal)
  let s1 = A / tp;                                         // con suelo 0 el rayo lo toca acá
  if (k) {
    const STEP = 10, sMax = 6 * hNom;                      // ~2,4 km: más lejos solo si el suelo cae > ~450 m (no pasa en un campo)
    let s0 = 0; s1 = 0;
    while (s1 < sMax && over(s1) > 0) { s0 = s1; s1 += STEP; }
    if (s1 >= sMax) s1 = sMax;
    else for (let it = 0; it < 14; it++) { const m = (s0 + s1) / 2; if (over(m) > 0) s0 = m; else s1 = m; }
  }
  const center = pt(s1);
  const elev = g(center[0], center[1]);
  const ctdM = Math.max(1, (A - elev) / Math.cos(p));
  let zoom = Math.log2(ctdPx * CIRC * Math.cos(center[1] * Math.PI / 180) / (512 * ctdM));
  zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
  return { center, zoom, pitch: RAZANTE_CAM.pitch, bearing, elev, A, hAlt };
}

/* Aplica una pose de razantePose. OJO (MapLibre 4.7.1 vendorizado): todo easeTo con terreno deja map._elevationFreeze en true y solo lo
   libera el fin de un arrastre del usuario; mientras tanto map.transform.elevation (el suelo del centro, la base de la altitud de la
   cámara) NO se actualiza. Tras la aproximación del tour el rasante volaba entonces a altitud ABSOLUTA fija = suelo del arranque + 76 m
   y se metía en cualquier loma que subiera: ese era el "dron bajo la superficie". Por eso la elevación del centro se fija acá, en el
   mismo transform que va a aplicar jumpTo (con la elevación descongelada MapLibre la recalcula igual: coincide con heightAt a ±0,05 m). */
export function jumpToPose(pose) {
  const { elev, A, hAlt, ...cam } = pose;
  map.stop();   // jumpTo hace stop() al empezar: si eso cerrara una animación, el moveend descartaría el transform preparado abajo
  if (map.terrain && typeof map._getTransformForUpdate === "function") map._getTransformForUpdate().elevation = elev;
  map.jumpTo(cam);
}

/* Vuelo rasante: la cámara recorre la ruta a baja altura con el rumbo
   acompañando las curvas (jumpTo por frame, como la órbita). El amortiguado
   del rumbo es por tiempo, independiente de los FPS del equipo. La altitud
   sale de la envolvente suavizada del relieve (poseAt), no del suelo del centro. */
export function flyAlongPath(flight, duration, onDone) {
  const t0 = performance.now();
  let bear = flight.bearingAt(0), last = t0;
  /* Empalme con la aproximación (2026-12-10, Mike: "pequeño salto antes de empezar el rasante" en Silesia y Chapadmalal). La aproximación
     es un easeTo: durante él MapLibre congela la elevación del centro en un valor que calcula AL EMPEZAR (con las teselas DEM y el zoom de
     ese momento), y al terminar la cámara queda unos metros más arriba o más abajo de lo planeado. El primer cuadro del rasante fijaba la
     elevación correcta de golpe y la cámara saltaba esa diferencia. Ahora se mide la altitud REAL con la que terminó la aproximación y la
     diferencia se absorbe en BLEND ms (smoothstep): mismo centro, zoom, pitch y rumbo, así que la posición horizontal ya coincide. */
  const BLEND = 1500;
  const p0 = flight.poseAt(0, bear);
  let dA0 = map.transform.getCameraPosition().altitude - p0.A;
  if (!Number.isFinite(dA0)) dA0 = 0;
  dA0 = Math.max(-0.5 * p0.hAlt, Math.min(3 * p0.hAlt, dA0));   // nunca por debajo de media altura nominal sobre la envolvente
  const step = now => {
    if (!state.tour.running) return;
    const dt = Math.min(now - last, 100); last = now;
    const t = Math.min((now - t0) / duration, 1);
    // suave al arrancar y frenar + desaceleración en curvas (perfil del vuelo)
    const d = flight.distAtTime(flight.timeTotal * t * t * (3 - 2 * t));
    const delta = (((flight.bearingAt(d) - bear) % 360) + 540) % 360 - 180;
    bear += delta * (1 - Math.exp(-dt / 350));
    const u = Math.min(Math.max(0, now - t0) / BLEND, 1);
    jumpToPose(flight.poseAt(d, bear, dA0 * (1 - u * u * (3 - 2 * u))));
    if (t < 1) state.tour.raf = requestAnimationFrame(step);
    else onDone();
  };
  state.tour.raf = requestAnimationFrame(step);
}
