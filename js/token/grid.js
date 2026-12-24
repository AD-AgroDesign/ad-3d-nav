/* ============ Tokenización de naturaleza · grilla y claves (sin DOM, sin Three) ============
   Cada parche y corredor se divide en cuadrículas de TOKEN.cellM m de lado (10 m → 100 m²) alineadas con la grilla
   MGRS/UTM. Así la clave de cada cuadrícula es la referencia MGRS a 10 m de su esquina suroeste: un identificador
   estándar en todo el mundo (p. ej. "21H UB 2348 0648"), único sin depender del campo, del escenario ni de cómo
   se dibuje el mapa. Si el polígono cambia, las cuadrículas que siguen adentro conservan su clave.

   Todo lo "de negocio" de este módulo (estado, custodio, carbono, biodiversidad, valor) es DE DEMOSTRACIÓN: sale de un
   hash determinista de la clave, para que la misma cuadrícula muestre siempre lo mismo (y el shader pinte el mismo
   estado que el popup: la función de hash está escrita igual en GLSL, ver GLSL_TOKEN_HASH). */
import { CARBONO, TOKEN } from "../core/config.js?v=20261255";
import { tasaCO2 } from "../carbono/model.js?v=20261255";

/* ---------- UTM (WGS84) ----------
   Proyección directa de Snyder (USGS PP 1395, §8): error < 1 mm dentro de la zona. Sin las excepciones de Noruega y
   Svalbard (no hay campos ahí). */
const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996;
const E2 = F * (2 - F), EP2 = E2 / (1 - E2), E4 = E2 * E2, E6 = E4 * E2;
const M1 = 1 - E2 / 4 - 3 * E4 / 64 - 5 * E6 / 256, M2 = 3 * E2 / 8 + 3 * E4 / 32 + 45 * E6 / 1024,
  M3 = 15 * E4 / 256 + 45 * E6 / 1024, M4 = 35 * E6 / 3072;

export const utmZone = lon => Math.min(60, Math.floor((lon + 180) / 6) + 1);

/* lon/lat → { E, N, zone, south } en la zona pedida (por defecto la propia del punto). N con falso norte en el sur. */
export function toUTM(lon, lat, zone = utmZone(lon)) {
  const phi = lat * Math.PI / 180, lam0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const n = A / Math.sqrt(1 - E2 * s * s), T = t * t, C = EP2 * c * c, a = c * (lon * Math.PI / 180 - lam0);
  const m = A * (M1 * phi - M2 * Math.sin(2 * phi) + M3 * Math.sin(4 * phi) - M4 * Math.sin(6 * phi));
  const E = K0 * n * (a + (1 - T + C) * a ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * a ** 5 / 120) + 500000;
  let N = K0 * (m + n * t * (a * a / 2 + (5 - T + 9 * C + 4 * C * C) * a ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * a ** 6 / 720));
  if (lat < 0) N += 10000000;
  return { E, N, zone, south: lat < 0 };
}

/* ---------- MGRS ----------
   Zona + banda de latitud + cuadrado de 100 km (dos letras) + este/norte dentro del cuadrado. A 10 m: 4 + 4 dígitos. */
const BANDS = "CDEFGHJKLMNPQRSTUVWX";
const COLS = ["ABCDEFGH", "JKLMNPQR", "STUVWXYZ"];
const ROWS = "ABCDEFGHJKLMNPQRSTUV";
const pad = (v, n) => String(v).padStart(n, "0");

/* Clave MGRS de la cuadrícula de índices globales (i, j) = (floor(E/cellM), floor(N/cellM)) en `zone`, latitud de referencia `lat`. */
export function mgrsKey(zone, lat, i, j, cellM = TOKEN.cellM) {
  const E = i * cellM, N = j * cellM;
  const band = BANDS[Math.max(0, Math.min(19, Math.floor((lat + 80) / 8)))];
  const col = COLS[(zone - 1) % 3][Math.floor(E / 100000) - 1] || "?";
  const row = ROWS[(Math.floor(N / 100000) + (zone % 2 === 0 ? 5 : 0)) % 20];
  const digits = Math.max(1, 5 - Math.round(Math.log10(cellM)));   // 10 m → 4 dígitos
  const q = 10 ** (5 - digits);
  return `${zone}${band} ${col}${row} ${pad(Math.floor((E % 100000) / q), digits)} ${pad(Math.floor((N % 100000) / q), digits)}`;
}

/* ---------- hash determinista (idéntico en JS y GLSL) ----------
   Entero de 32 bits a partir de los índices globales de la cuadrícula (o de su lote). Mezcla tipo "lowbias32". */
export function hash2(x, y) {
  let h = (Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}
export const GLSL_TOKEN_HASH =
  "uint tkHash(ivec2 p) {\n" +
  "  uint h = (uint(p.x) * 0x8da6b343u) ^ (uint(p.y) * 0xd8163841u);\n" +
  "  h ^= h >> 16u; h *= 0x7feb352du;\n" +
  "  h ^= h >> 15u; h *= 0x846ca68bu;\n" +
  "  h ^= h >> 16u;\n" +
  "  return h;\n" +
  "}\n";

/* Estado de una cuadrícula: se decide por LOTE (TOKEN.lotCells × lotCells cuadrículas), como se custodiaría en la práctica
   (nadie toma una cuadrícula suelta en medio de otras): así el mosaico se lee por manchas y no como ruido.
   Devuelve el índice en TOKEN.states. Espejo en GLSL: GLSL_TOKEN_STATE. */
const fdiv = (a, b) => Math.floor(a / b);
export function cellState(i, j) {
  const L = TOKEN.lotCells, u = (hash2(fdiv(i, L), fdiv(j, L)) & 0xffff) / 65536;
  let acc = 0;
  for (let s = 0; s < TOKEN.states.length; s++) { acc += TOKEN.states[s].share; if (u < acc) return s; }
  return TOKEN.states.length - 1;
}
export function glslTokenState() {
  const L = TOKEN.lotCells;
  let s = "int tkState(ivec2 c) {\n" +
    "  ivec2 lot = ivec2(floor(vec2(c) / " + L.toFixed(1) + "));\n" +
    "  float u = float(tkHash(lot) & 0xffffu) / 65536.0;\n";
  let acc = 0;
  TOKEN.states.forEach((st, k) => {
    acc += st.share;
    if (k < TOKEN.states.length - 1) s += "  if (u < " + acc.toFixed(6) + ") return " + k + ";\n";
  });
  return s + "  return " + (TOKEN.states.length - 1) + ";\n}\n";
}

/* ---------- marco de la grilla para un campo ----------
   El shader no puede trabajar con E/N absolutos (5–7 cifras: float32 pierde el metro). Se usa un origen local (E0, N0)
   múltiplo de 1 km y una afín escena(x, z) → (E−E0, N−N0) ajustada por diferencias finitas en el centro del campo
   (la UTM es casi afín a escala de un campo: el error en 3 km es de milímetros).
   toScene / toLngLat: las del host (metros de escena: x este, z sur). */
export function makeFrame(center, toScene, toLngLat) {
  const zone = utmZone(center[0]), lat = center[1];
  const c = toScene(center[0], center[1]);
  const u = (x, z) => { const [lo, la] = toLngLat(x, z); return toUTM(lo, la, zone); };
  const p0 = u(c[0], c[1]), d = 500;
  const px = u(c[0] + d, c[1]), pz = u(c[0], c[1] + d);
  const E0 = Math.floor(p0.E / 1000) * 1000, N0 = Math.floor(p0.N / 1000) * 1000;
  const ax = (px.E - p0.E) / d, az = (pz.E - p0.E) / d, bx = (px.N - p0.N) / d, bz = (pz.N - p0.N) / d;
  // (e, n) = (a0 + ax·x + az·z, b0 + bx·x + bz·z), relativo a (E0, N0)
  const a0 = p0.E - E0 - ax * c[0] - az * c[1], b0 = p0.N - N0 - bx * c[0] - bz * c[1];
  const det = ax * bz - az * bx;
  return {
    zone, lat, E0, N0, aff: [a0, ax, az, b0, bx, bz],
    cellM: TOKEN.cellM,
    // índice global de la base (E0/cellM, N0/cellM): enteros exactos
    base: [Math.round(E0 / TOKEN.cellM), Math.round(N0 / TOKEN.cellM)],
    /* lon/lat → índices globales (i, j) de la cuadrícula (exacto: UTM directa, no la afín) */
    cellAt(lon, lat_) { const q = toUTM(lon, lat_, zone); return [Math.floor(q.E / TOKEN.cellM), Math.floor(q.N / TOKEN.cellM)]; },
    /* local (e, n) → escena (x, z): inversa de la afín */
    toSceneLocal(e, n) { const ee = e - a0, nn = n - b0; return [(bz * ee - az * nn) / det, (-bx * ee + ax * nn) / det]; },
    /* escena → local (e, n) */
    toLocal(x, z) { return [a0 + ax * x + az * z, b0 + bx * x + bz * z]; }
  };
}

/* ---------- cuadrículas de un escenario (barrido por filas) ----------
   Decisión del dueño (2026-12-14): una cuadrícula que toca una unidad de naturaleza cuenta COMPLETA (aunque una parte caiga sobre
   el cultivo); no se dibuja recortada por el borde del polígono. Para cada cuadrícula se guarda qué fracción es naturaleza (`share`)
   y la unidad que más la ocupa (`fi`, índice en fc.features): la ficha lo informa.
   Método: SUB sub-filas por fila de cuadrículas (intervalos dentro del polígono por par/impar, respeta huecos) + un recorrido de cada
   arista cada EDGE_STEP m, para no perder las astillas de borde más finas que una sub-fila. Anillos en coordenadas locales (e, n).
   Devuelve { cells: Map("i,j" → { i, j, fi, share }) con índices GLOBALES, total, byState, byClass }. */
const SUB = 4, EDGE_STEP = 1;
export function buildCells(frame, fc, classes, toScene) {
  const cm = frame.cellM, [bi, bj] = frame.base, acc = new Map();   // "i,j" → Map(fi → largo cubierto en m)
  const add = (i, j, fi, len) => {
    const k = (bi + i) + "," + (bj + j);
    let m = acc.get(k); if (!m) acc.set(k, (m = new Map()));
    m.set(fi, (m.get(fi) || 0) + len);
  };
  fc.features.forEach((f, fi) => {
    if (!classes.includes(f.properties._cls)) return;
    for (const poly of f.geometry.coordinates) {
      const rings = poly.map(r => r.map(p => frame.toLocal(...toScene(p[0], p[1]))));
      let n0 = Infinity, n1 = -Infinity;
      for (const p of rings[0]) { if (p[1] < n0) n0 = p[1]; if (p[1] > n1) n1 = p[1]; }
      for (let j = Math.floor(n0 / cm); j * cm <= n1; j++) for (let s = 0; s < SUB; s++) {
        const y = (j + (s + 0.5) / SUB) * cm, xs = [];
        for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
          const [xa, ya] = r[a], [xb, yb] = r[b];
          if ((ya > y) !== (yb > y)) xs.push(xa + (y - ya) / (yb - ya) * (xb - xa));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const x0 = xs[k], x1 = xs[k + 1];
          for (let i = Math.floor(x0 / cm); i * cm < x1; i++) add(i, j, fi, Math.min(x1, (i + 1) * cm) - Math.max(x0, i * cm));
        }
      }
      // aristas: toda cuadrícula que el borde atraviesa entra, aunque ninguna sub-fila la haya tocado
      for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        const [xa, ya] = r[b], [xb, yb] = r[a], n = Math.max(1, Math.ceil(Math.hypot(xb - xa, yb - ya) / EDGE_STEP));
        for (let t = 0; t <= n; t++) add(Math.floor((xa + (xb - xa) * t / n) / cm), Math.floor((ya + (yb - ya) * t / n) / cm), fi, 0);
      }
    }
  });
  const out = { cells: new Map(), total: 0, byState: TOKEN.states.map(() => 0), byClass: {} };
  for (const [k, m] of acc) {
    let best = -1, bl = -1, sum = 0;
    for (const [fi, l] of m) { sum += l; if (l > bl) { bl = l; best = fi; } }
    const [i, j] = k.split(",").map(Number);
    const share = Math.min(1, sum / (SUB * cm));   // largo cubierto en las SUB sub-filas / largo total
    out.cells.set(k, { i, j, fi: best, share });
    out.total++;
    out.byState[cellState(i, j)]++;
    const cls = fc.features[best].properties._cls;
    out.byClass[cls] = (out.byClass[cls] || 0) + 1;
  }
  return out;
}

/* ---------- ficha de demostración de una cuadrícula ----------
   Todo sale del hash de la clave: valores verosímiles por tipo de unidad, nunca datos reales. */
const CUSTODIOS = ["Fondo Pampa Viva", "Cooperativa Monte Nativo", "Red de Custodios del Espinal", "Inversor particular", "Fundación Paisajes Vivos", "Empresa adherida"];
/* Captura de carbono de una cuadrícula (t CO₂e/año): la MISMA tasa por ambiente del simulador de carbono (CARBONO.clases,
   carbono/model.js: monte 2,0 y pastura perenne 0,9 t C/ha·año × 44/12) × la superficie de la cuadrícula × la fracción que es
   naturaleza (`share`, en las de borde). No hay número propio: si se recalibra el simulador, la ficha lo sigue sola. */
export const tasaCelda = cls => tasaCO2(CARBONO, cls);                          // t CO₂e/ha·año
export const capturaCelda = (cls, share = 1) => tasaCelda(cls) * (TOKEN.cellM * TOKEN.cellM / 10000) * share;

export function demoCell(frame, i, j, cls) {
  const h = hash2(i, j), r = k => ((hash2(h, k) & 0xffff) / 65535);
  const st = TOKEN.states[cellState(i, j)];
  const woody = cls === "parche-le" || cls === "corr-le";
  const P = TOKEN.demo[woody ? "lenoso" : "herbaceo"];
  const lerp = (rng, t) => rng[0] + (rng[1] - rng[0]) * t;
  const lot = [Math.floor(i / TOKEN.lotCells), Math.floor(j / TOKEN.lotCells)];
  const lh = hash2(lot[0], lot[1]);
  const fecha = new Date(Date.UTC(2026, 8 + (h % 3), 1 + (h >>> 8) % 28));
  return {
    key: mgrsKey(frame.zone, frame.lat, i, j),
    token: "ADN-" + (h >>> 0).toString(16).toUpperCase().padStart(8, "0"),
    lote: "L-" + (lh % 100000).toString().padStart(5, "0"),
    estado: st,
    custodio: st.id === "custodia" ? CUSTODIOS[lh % CUSTODIOS.length] + " (demo)" : st.id === "reservada" ? "Reserva en trámite (demo)" : "—",
    desde: st.id === "custodia" ? 2025 + (lh >>> 4) % 2 : null,
    tasa: tasaCelda(cls),                // t CO₂e/ha·año del ambiente (simulador de carbono): la captura la escala token-ui por share
    cobertura: Math.round(lerp(P.cob, r(3))),
    biodiv: Math.round(lerp(P.bio, r(4))),
    especies: Math.round(lerp(P.esp, r(5))),
    valor: lerp(TOKEN.demo.valorUSD, r(6)) * (woody ? 1.25 : 1),
    monitoreo: fecha.toISOString().slice(0, 10)
  };
}
