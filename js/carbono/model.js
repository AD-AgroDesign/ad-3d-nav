/* ============ Simulador de carbono · modelo (cálculo puro) ============
   Sin Three ni DOM: corre igual en el navegador y en Node (dev/test/carbono.test.mjs). Recibe la config (CARBONO de core/config.js)
   como argumento porque config.js toca `window` y no se puede importar desde Node.

   Qué modela: la tasa neta de intercambio de carbono de cada ambiente del campo (t C/ha/año; la UI la muestra en t CO₂e/ha·año).
   Positiva: el ambiente atrapa carbono (sobre todo en el suelo: raíces y materia orgánica; en el monte también en la madera).
   Negativa: lo pierde (agricultura continua, barbecho, suelo desnudo). Es ILUSTRATIVO: tasas orientativas de los primeros años, sin
   horizonte ni saturación (decisión del dueño, 2026-12-04).
     - Ambientes fijos: cfg.clases[cls].c
     - Macroambientes (zona1/2/3): según el cultivo elegido (sin elegir = agricultura continua) × la lluvia del macroambiente (cfg.pp). */

const ZONAS = ["zona1", "zona2", "zona3"];
export const esZona = cls => ZONAS.includes(cls);

/* Tasa en t C/ha/año. `cultivo`: "soja" | "csSoja" | "maiz" | "csMaiz" | "trigo" | "girasol" | null (solo cuenta en los macroambientes). */
export function tasaC(cfg, cls, cultivo) {
  if (esZona(cls)) {
    const base = cfg.cultivos[cultivo && cfg.cultivos[cultivo] !== undefined ? cultivo : "sin"];
    return base * (cfg.pp[cls] ?? 1);
  }
  return cfg.clases[cls] ? cfg.clases[cls].c : 0;
}
export const tasaCO2 = (cfg, cls, cultivo) => tasaC(cfg, cls, cultivo) * cfg.co2;

/* Nombre corto del ambiente para los rótulos ("monte", "macroambiente con soja", "barbecho"). */
export function nombre(cfg, cls, cultivo) {
  if (esZona(cls)) {
    if (cultivo === "barbecho") return "macroambiente en barbecho";
    return cultivo && cfg.nombreCultivo[cultivo] ? `macroambiente con ${cfg.nombreCultivo[cultivo]}` : "macroambiente agrícola";
  }
  return cfg.clases[cls] ? cfg.clases[cls].nombre : "sin intercambio";
}

/* Probabilidad (0..1) de que nazca una bolita en un punto con tasa r (t CO₂e/ha·año): flujo pleno con la tasa de referencia y
   proporción^exponente por debajo (las tasas chicas se levantan un poco para que se vean). */
export function flujo(cfg, r) {
  const a = Math.abs(r);
  if (a < 1e-6) return 0;
  return Math.min(1, Math.pow(a / cfg.refCO2, cfg.exponente));
}

/* Balance del campo (t CO₂e/año): sum ha × tasa. ha: { cls: hectáreas }, asignado: { zonaN: cultivo }. */
export function balance(cfg, ha, asignado = {}) {
  let t = 0;
  for (const cls in ha) t += ha[cls] * tasaCO2(cfg, cls, asignado[cls]);
  return t;
}

/* Área (con signo) de un anillo [[x, z], …]. */
export function areaAnillo(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return a / 2;
}

/* Un punto bien adentro del polígono (anillos: exterior + huecos), para apoyar un rótulo: grilla gruesa sobre su caja, distancia
   (chaflán 3-4) desde lo de afuera, y la celda más alejada. Sirve para corredores en L o en U, donde el centroide cae afuera. */
export function puntoInterior(rings, n = 48) {
  return masAdentro(distanciaInterior(rings, n));
}
function masAdentro({ d, W, c, gx, gz, x0, x1, z0, z1 }) {
  let best = 0, bk = -1;
  for (let k = d.length - 1; k >= 0; k--) if (d[k] > best) { best = d[k]; bk = k; }
  if (bk < 0) return [(x0 + x1) / 2, (z0 + z1) / 2];
  return [gx + (bk % W + 0.5) * c, gz + (Math.floor(bk / W) + 0.5) * c];
}

/* Varios puntos bien adentro del polígono, para repetir el rótulo en los lotes grandes o alargados: el de puntoInterior primero y después,
   del más holgado al más justo, los que queden a más de sepM de los ya elegidos y a más de minR m del borde. */
export function puntosInteriores(rings, { sepM, minR, max = 8 }, n = 48) {
  let g = distanciaInterior(rings, n);
  if (!g.d.some(v => v > 0)) g = distanciaInterior(rings, n * 4);   // franja más angosta que una celda: grilla más fina
  const { d, W, c, gx, gz } = g, out = [masAdentro(g)];
  const cand = [];
  for (let k = 0; k < d.length; k++) if (d[k] / 3 * c >= minR) cand.push(k);
  cand.sort((p, q) => d[q] - d[p]);
  for (const k of cand) {
    if (out.length >= max) break;
    const x = gx + (k % W + 0.5) * c, z = gz + (Math.floor(k / W) + 0.5) * c;
    if (out.every(o => (o[0] - x) ** 2 + (o[1] - z) ** 2 >= sepM * sepM)) out.push([x, z]);
  }
  return out;
}

/* Grilla gruesa sobre la caja del polígono con la distancia al borde (chaflán 3-4: 3 = una celda). */
function distanciaInterior(rings, n) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of rings[0]) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1]; }
  const c = Math.max(x1 - x0, z1 - z0) / n || 1;
  const W = Math.ceil((x1 - x0) / c) + 2, H = Math.ceil((z1 - z0) / c) + 2, gx = x0 - c, gz = z0 - c;
  const d = new Float64Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = gx + (i + 0.5) * c, z = gz + (j + 0.5) * c;
    let inside = false;
    for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
      const za = r[b][1], zb = r[a][1];
      if ((za <= z) !== (zb <= z) && x < r[b][0] + (z - za) / (zb - za) * (r[a][0] - r[b][0])) inside = !inside;
    }
    d[j * W + i] = inside ? 1e9 : 0;
  }
  const at = (i, j) => (i < 0 || j < 0 || i >= W || j >= H) ? 0 : d[j * W + i];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i; if (!d[k]) continue;
    d[k] = Math.min(d[k], at(i - 1, j) + 3, at(i, j - 1) + 3, at(i - 1, j - 1) + 4, at(i + 1, j - 1) + 4);
  }
  for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
    const k = j * W + i; if (!d[k]) continue;
    d[k] = Math.min(d[k], at(i + 1, j) + 3, at(i, j + 1) + 3, at(i + 1, j + 1) + 4, at(i - 1, j + 1) + 4);
  }
  return { d, W, c, gx, gz, x0, x1, z0, z1 };
}

/* Puntos de muestreo dentro del disco unitario (girasol de Vogel): parejos, sin azar. */
export function girasol(n) {
  const out = [], ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) { const r = Math.sqrt((i + 0.5) / n), a = i * ga; out.push([Math.cos(a) * r, Math.sin(a) * r]); }
  return out;
}

/* Formato rioplatense con signo: +7,3 · −1,1 · 0 */
export function fmtTasa(v, dec = 1) {
  const s = Math.abs(v).toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  if (Math.abs(v) < 0.5 * Math.pow(10, -dec)) return "0";
  return (v > 0 ? "+" : "−") + s;
}
