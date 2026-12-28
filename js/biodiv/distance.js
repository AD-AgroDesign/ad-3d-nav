/* ============ Biodiversidad · distancia al borde vegetado (cálculo puro) ============
   Sin Three ni DOM: corre igual en el navegador y en Node (dev/test/biodiv.test.mjs).

   Qué calcula: para cada punto de los lotes agrícolas, la distancia (m) a la vegetación seminatural más cercana
   (corredores y parches, herbáceos y leñosos). Es pura geometría del GeoJSON: no inventa datos de biodiversidad.
   El porqué: los insectos polinizadores y los enemigos naturales de plagas son más abundantes cerca de la vegetación
   seminatural y disminuyen hacia el interior del lote (Ricketts et al. 2008; Albrecht et al. 2020). La distancia es el
   indicador más simple y defendible de cuánto del lote queda "al alcance" de ese hábitat.

   Método: se rasterizan fuentes y lotes en una grilla de `c` m (centro de celda dentro del polígono, regla par-impar para
   los huecos) y se aplica la transformada de distancia euclídea exacta (Felzenszwalb–Huttenlocher 2012) desde las celdas
   fuente. Distancia de una celda = distancia entre centros − c/2 (≈ distancia al borde de la celda fuente).
   Error ≤ c/√2 respecto de la distancia exacta al polígono: con c = 4 m es irrelevante para bandas de 50 m.

   Entrada: anillos YA en metros (x este, z sur o norte: da igual, es euclídeo).
     sources: [[outer, hole1, …], …]   polígonos de vegetación
     targets: [[outer, hole1, …], …]   polígonos agrícolas (donde se mide y se dibuja)
   Salida: { W, H, c, x0, z0, dist (Float32Array W·H, m; Infinity si no hay fuentes), target (Uint8Array W·H),
             targetCells, bandCells[], bands, pctWithin(m) } */

const INF = 1e20;

/* Transformada de distancia cuadrada 1D (Felzenszwalb–Huttenlocher). f, d: Float64Array; v: Int32Array; z: Float64Array(n+1). */
export function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k]) k--; else break; }   // z[0] = −∞ corta el lazo
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const t = q - v[k]; d[q] = t * t + f[v[k]]; }
}

/* Rellena con `val` las celdas cuyo centro cae dentro del polígono (anillos: exterior + huecos, par-impar). */
export function fillPoly(grid, W, H, x0, z0, c, rings, val) {
  let zmin = Infinity, zmax = -Infinity;
  for (const p of rings[0]) { if (p[1] < zmin) zmin = p[1]; if (p[1] > zmax) zmax = p[1]; }
  const j0 = Math.max(0, Math.floor((zmin - z0) / c)), j1 = Math.min(H - 1, Math.ceil((zmax - z0) / c));
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const zc = z0 + (j + 0.5) * c;
    xs.length = 0;
    for (const r of rings) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
      const za = r[b][1], zb = r[a][1];
      if ((za <= zc) !== (zb <= zc)) xs.push(r[b][0] + (zc - za) / (zb - za) * (r[a][0] - r[b][0]));
    }
    xs.sort((u, w) => u - w);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const ia = Math.max(0, Math.ceil((xs[k] - x0) / c - 0.5)), ib = Math.min(W - 1, Math.ceil((xs[k + 1] - x0) / c - 0.5) - 1);
      for (let i = ia; i <= ib; i++) grid[j * W + i] = val;
    }
  }
}

/* bands: umbrales crecientes en m (p. ej. [50, 100, 200]) → bandCells tiene bands.length + 1 entradas. */
export function distanceField({ sources, targets, cell = 4, maxCells = 2048, bands = [50, 100, 200], margin = 0 }) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const poly of [...targets, ...sources]) for (const p of poly[0]) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1];
  }
  if (!(x1 > x0 && z1 > z0)) return null;
  // celda: la pedida, salvo que la grilla pase de maxCells por lado (campos muy grandes: la textura tiene un tope)
  const c = Math.max(cell, (Math.max(x1 - x0, z1 - z0) + 2 * margin) / (maxCells - 4));
  x0 -= margin + c; z0 -= margin + c;
  const W = Math.ceil((x1 + margin - x0) / c) + 2, H = Math.ceil((z1 + margin - z0) / c) + 2;

  const src = new Uint8Array(W * H), target = new Uint8Array(W * H);
  for (const poly of sources) fillPoly(src, W, H, x0, z0, c, poly, 1);
  for (const poly of targets) fillPoly(target, W, H, x0, z0, c, poly, 1);

  const dist = new Float32Array(W * H);
  let any = false;
  for (let k = 0; k < src.length; k++) if (src[k]) { any = true; break; }
  if (!any) dist.fill(Infinity);
  else {
    // dos pasadas 1D (columnas y filas) sobre la distancia cuadrada en celdas
    const g = new Float64Array(W * H);
    for (let k = 0; k < g.length; k++) g[k] = src[k] ? 0 : INF;
    const n = Math.max(W, H), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = g[j * W + i]; edt1d(f, H, d, v, z); for (let j = 0; j < H; j++) g[j * W + i] = d[j]; }
    for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = g[j * W + i]; edt1d(f, W, d, v, z); for (let i = 0; i < W; i++) g[j * W + i] = d[i]; }
    for (let k = 0; k < g.length; k++) dist[k] = src[k] ? 0 : Math.max(0, Math.sqrt(g[k]) * c - c / 2);
  }

  // superficie agrícola por banda (las celdas agrícolas que también son fuente cuentan en la primera banda)
  const bandCells = new Array(bands.length + 1).fill(0);
  let targetCells = 0;
  for (let k = 0; k < target.length; k++) {
    if (!target[k]) continue;
    targetCells++;
    const dk = dist[k];
    let b = 0; while (b < bands.length && dk >= bands[b]) b++;
    bandCells[b]++;
  }
  const res = { W, H, c, x0, z0, dist, target, targetCells, bandCells, bands, hasSources: any };
  res.cellHa = c * c / 10000;
  /* Fracción (0..1) del área agrícola a menos de `m` metros de un borde vegetado (cuenta celdas: no exige que m sea un umbral de banda). */
  res.pctWithin = m => {
    if (!targetCells) return 0;
    let n = 0;
    for (let k = 0; k < target.length; k++) if (target[k] && dist[k] < m) n++;
    return n / targetCells;
  };
  return res;
}
