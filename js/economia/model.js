/* ============ Simulador económico · modelo (cálculo puro) ============
   Sin Three ni DOM: corre igual en el navegador y en Node (dev/test/economia.test.mjs). Plan: docs/economia/PLAN.md.

   Dos alturas que se comparan, las dos en qq/ha:
     - rinde de cada celda (el "relieve económico"): TEÓRICO. El promedio del área agrícola de hoy es cfg.rinde; cómo se reparte sale de la
       productividad satelital del campo si la hay (archivo de potencial) y, si no, de los macroambientes del diseño.
       Con el "efecto de la naturaleza cercana" (conNaturaleza) el paisaje rediseñado suma rinde al lado de los corredores y parches NUEVOS.
     - rinde de indiferencia (la "marea"): costos / precio, igual en todo el campo.
   Una hectárea que pasa a naturaleza deja de sumar rinde y también deja de tener costos (sin implantación ni alquiler que se siga pagando). */

import { edt1d } from "../biodiv/distance.js?v=20261256";

export const AFUERA = 0, AGRI = 1, OTROS = 2, NATURA = 3;   // clase de una celda

/* Rinde (qq/ha) necesario para cubrir los costos. Porcentajes de cambio: −20 = 20 % menos. */
export function indiferencia(cfg, { precio = 0, insumos = 0, alquiler = 0 } = {}) {
  return (cfg.costos.insumos * (1 + insumos / 100) + cfg.costos.alquiler * (1 + alquiler / 100)) / (1 + precio / 100);
}

/* Desenfoque de caja separable, tres pasadas (≈ gaussiana), O(N) sea cual sea el radio. Afuera de la grilla vale 0. */
export function desenfocar(a, W, H, r) {
  let src = Float32Array.from(a), dst = new Float32Array(a.length);
  const n = 2 * r + 1;
  const pasada = (largo, otros, paso, salto) => {
    for (let o = 0; o < otros; o++) {
      const b = o * salto; let s = 0;
      for (let i = 0; i < Math.min(r, largo); i++) s += src[b + i * paso];
      for (let i = 0; i < largo; i++) {
        if (i + r < largo) s += src[b + (i + r) * paso];
        if (i - r - 1 >= 0) s -= src[b + (i - r - 1) * paso];
        dst[b + i * paso] = s / n;
      }
    }
    [src, dst] = [dst, src];
  };
  for (let k = 0; k < 3; k++) { pasada(W, H, 1, W); pasada(H, W, W, 1); }
  return src;
}

/* Completa las celdas sin dato con el promedio de las vecinas que sí lo tienen (cada vez más lejos). */
function completar(val, ok, W, H, radios) {
  const N = W * H, out = new Float32Array(N), listo = new Uint8Array(N), num = new Float32Array(N), den = new Float32Array(N);
  let suma = 0, n = 0;
  for (let k = 0; k < N; k++) if (ok[k]) { num[k] = val[k]; den[k] = 1; suma += val[k]; n++; }
  if (!n) return null;
  for (const r of radios) {
    const a = desenfocar(num, W, H, r), b = desenfocar(den, W, H, r);
    for (let k = 0; k < N; k++) if (!listo[k] && b[k] > 0.05) { out[k] = a[k] / b[k]; listo[k] = 1; }
  }
  for (let k = 0; k < N; k++) if (!listo[k]) out[k] = suma / n;
  return out;
}

/* Achica una máscara 0/1 en n celdas. */
function erosionar(m, W, H, n) {
  let a = Uint8Array.from(m);
  while (n-- > 0) {
    const b = new Uint8Array(a.length);
    for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i; b[k] = a[k] & a[k - 1] & a[k + 1] & a[k - W] & a[k + W]; }
    a = b;
  }
  return a;
}

/* Rinde por celda (Float32Array, qq/ha), definido en toda la grilla.
     g         { W, H, c, inicial, multi (Uint8Array de clases), zona (Uint8Array: 0 sin macroambiente, 1|2|3) }
     potencial Float32Array de productividad 0..1 (NaN = sin dato) ya remuestreada a la grilla, o null */
export function rindes(cfg, g, potencial = null) {
  const { W, H, inicial, multi, zona } = g, N = W * H, ok = new Uint8Array(N), val = new Float32Array(N);
  let base;
  if (potencial) {
    // cerca de un monte o un camino el píxel del satélite mezcla dos cosas: esas celdas no se usan
    const m = new Uint8Array(N);
    for (let k = 0; k < N; k++) m[k] = inicial[k] === AGRI ? 1 : 0;
    const lejos = erosionar(m, W, H, Math.round(cfg.potencial.bordeM / g.c));
    for (let k = 0; k < N; k++) if (lejos[k] && potencial[k] === potencial[k]) { ok[k] = 1; val[k] = potencial[k]; }
    base = completar(val, ok, W, H, [2, 5, 15, 50, 150]);
  }
  const satelital = !!base;
  if (!base) {
    for (let k = 0; k < N; k++) if (multi[k] === AGRI) { ok[k] = 1; val[k] = zona[k] ? cfg.macroambientes[zona[k] - 1] : 1; }
    base = completar(val, ok, W, H, [Math.max(1, Math.round(cfg.potencial.suaveM / g.c)), 15, 50, 150]);
    if (!base) { base = new Float32Array(N).fill(1); }
  }
  let s = 0, n = 0;
  for (let k = 0; k < N; k++) if (inicial[k] === AGRI) { s += base[k]; n++; }
  if (!n) for (let k = 0; k < N; k++) if (multi[k] === AGRI) { s += base[k]; n++; }
  const media = n && s > 0 ? s / n : 1, [a, b] = satelital ? cfg.potencial.recta : [0, 1];
  const y = new Float32Array(N);
  for (let k = 0; k < N; k++) y[k] = Math.min(cfg.regla[1], Math.max(cfg.regla[0], cfg.rinde * (a + b * base[k] / media)));
  return { y, satelital };
}

/* Distancia (m) de cada celda a la naturaleza más cercana; Infinity si no hay. Misma transformada exacta que Impacto en la Producción. */
export function distanciaNatura(cls, W, H, c) {
  const INF = 1e20, g = new Float64Array(W * H), out = new Float32Array(W * H).fill(Infinity);
  let hay = false;
  for (let k = 0; k < g.length; k++) { const s = cls[k] === NATURA; g[k] = s ? 0 : INF; hay = hay || s; }
  if (!hay) return out;
  const n = Math.max(W, H), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = g[j * W + i]; edt1d(f, H, d, v, z); for (let j = 0; j < H; j++) g[j * W + i] = d[j]; }
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = g[j * W + i]; edt1d(f, W, d, v, z); for (let i = 0; i < W; i++) out[j * W + i] = Math.max(0, Math.sqrt(d[i]) * c - c / 2); }
  return out;
}

/* Aumento teórico del rinde a d metros de la naturaleza: máximo en el borde, baja en línea recta y se anula en cfg.naturaleza.hastaM. */
export const aumento = (cfg, d) => cfg.naturaleza.max * Math.max(0, 1 - d / cfg.naturaleza.hastaM);

/* Rinde del paisaje rediseñado con el efecto de la naturaleza cercana. El rinde de base ya trae el efecto de la naturaleza que hay hoy
   (es lo que ve el satélite), así que solo se suma la diferencia: contar todo sería contar dos veces lo que ya existe. */
export function conNaturaleza(cfg, g, y) {
  const a = distanciaNatura(g.inicial, g.W, g.H, g.c), b = distanciaNatura(g.multi, g.W, g.H, g.c), out = new Float32Array(y.length);
  for (let k = 0; k < y.length; k++) out[k] = Math.min(cfg.regla[1], y[k] * (1 + aumento(cfg, b[k])) / (1 + aumento(cfg, a[k])));
  return out;
}

/* Tabla acumulada por paisaje: el balance para cualquier nivel de marea sale sin recorrer la grilla (el deslizador se mueve en vivo). */
export function tabla(cfg, g, y, key) {
  const [r0, r1] = cfg.regla, PASO = 0.02, nb = Math.ceil((r1 - r0) / PASO) + 1, cls = g[key], ha = g.c * g.c / 1e4;
  const n = new Float64Array(nb + 1), haTot = { v: 0 };
  let suma = 0;
  for (let k = 0; k < y.length; k++) if (cls[k] === AGRI) { n[Math.min(nb - 1, Math.floor((y[k] - r0) / PASO))] += ha; haTot.v += ha; suma += y[k] * ha; }
  let ac = 0;
  for (let i = 0; i < n.length; i++) { const v = n[i]; n[i] = ac; ac += v; }   // n[i] = ha con rinde < r0 + i·PASO
  return { ha: haTot.v, rinde: haTot.v ? suma / haTot.v : 0,
    en(L) {
      const i = Math.min(n.length - 1, Math.max(0, Math.round((L - r0) / PASO)));
      const bajo = L <= r0 ? 0 : n[i];
      return { ha: haTot.v, bajoHa: bajo, bajoPct: haTot.v ? bajo / haTot.v * 100 : 0, resultado: suma - L * haTot.v };
    } };
}

/* Qué tierra ocupa el diseño: hectáreas agrícolas de hoy que pasan a naturaleza y su rinde medio, contra las que siguen produciendo. */
export function convertidas(g, y) {
  let a = 0, na = 0, b = 0, nb = 0;
  for (let k = 0; k < y.length; k++) if (g.inicial[k] === AGRI) { if (g.multi[k] === NATURA) { a += y[k]; na++; } else if (g.multi[k] === AGRI) { b += y[k]; nb++; } }
  return { ha: na * g.c * g.c / 1e4, rinde: na ? a / na : 0, resto: nb ? b / nb : 0 };
}

/* Archivo de potencial (docs/economia/PLAN.md): grilla regular en lon/lat, un byte por celda (0..250 = 0..1; 255 = sin dato).
   Devuelve un muestreador bilineal (lon, lat) → 0..1 o NaN. */
export function leerPotencial(j) {
  if (!j || j.formato !== 1 || !(j.W > 1) || !(j.H > 1) || !j.dlon || !j.dlat || typeof j.valores !== "string") throw new Error("archivo de potencial con formato desconocido");
  const bin = atob(j.valores);
  if (bin.length !== j.W * j.H) throw new Error("archivo de potencial incompleto");
  const { W, H } = j, v = new Float32Array(W * H);
  for (let k = 0; k < v.length; k++) { const u = bin.charCodeAt(k); v[k] = u > 250 ? NaN : u / 250; }
  return (lon, lat) => {
    const x = (lon - j.lon0) / j.dlon, y = (lat - j.lat0) / j.dlat;
    if (!(x > -0.5 && y > -0.5 && x < W - 0.5 && y < H - 0.5)) return NaN;
    const i = Math.min(W - 2, Math.max(0, Math.floor(x))), k = Math.min(H - 2, Math.max(0, Math.floor(y))), tx = Math.min(1, Math.max(0, x - i)), ty = Math.min(1, Math.max(0, y - k));
    let s = 0, p = 0;
    for (const [q, w] of [[k * W + i, (1 - tx) * (1 - ty)], [k * W + i + 1, tx * (1 - ty)], [(k + 1) * W + i, (1 - tx) * ty], [(k + 1) * W + i + 1, tx * ty]]) if (v[q] === v[q]) { s += v[q] * w; p += w; }
    return p > 0.3 ? s / p : NaN;
  };
}
