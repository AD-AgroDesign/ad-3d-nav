/* ============ Simulador de carbono · paleta del modo continuo ============
   Una sola definición, dos salidas: `colorCss(s)` para la barra de la leyenda y `GLSL_PALETA` para los shaders, así la leyenda y el
   suelo nunca se desfasan (mismo criterio que runoff-turbo.js). Sin Three ni DOM.

   s ∈ [−1, 1] es la tasa normalizada con signo (ver `normal`): +1 atrapa mucho (verde), 0 sin intercambio, −1 pierde mucho (rojo).
   Degradado "natural" (variante B de los bocetos, elegida por el dueño el 2026-12-10): verde monte → verde claro → crema → naranja →
   rojo ladrillo; se lee como suelo y no como mapa de datos. */

/* Tasa (t CO₂e/ha·año) → s. La emisión usa su propia referencia (más chica) para que el lote agrícola llegue al naranja-rojo. */
export function normal(cc, r) {
  if (!r) return 0;
  const ref = r > 0 ? cc.refCap : cc.refEm;
  return Math.sign(r) * Math.min(1, Math.pow(Math.abs(r) / ref, cc.expColor));
}

/* Paradas [s, "#rrggbb"] de −1 a +1. */
const PARADAS = [[-1, "#a3231f"], [-0.7, "#d9532f"], [-0.35, "#f3a35f"], [0, "#f1e7bd"], [0.18, "#c9e59c"], [0.55, "#6dbd5e"], [1, "#1f7a3a"]];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

export function colorRgb(s) {
  s = Math.max(-1, Math.min(1, +s || 0));
  for (let i = 1; i < PARADAS.length; i++) {
    const [s1, c1] = PARADAS[i];
    if (s <= s1) {
      const [s0, c0] = PARADAS[i - 1], t = (s - s0) / (s1 - s0), a = rgb(c0), b = rgb(c1);
      return a.map((x, k) => Math.round(x + (b[k] - x) * t));
    }
  }
  return rgb(PARADAS[PARADAS.length - 1][1]);
}
export const colorCss = s => `rgb(${colorRgb(s).join(", ")})`;

/* GLSL: `vec3 paleta(float s)` en sRGB, por tramos lineales entre las mismas paradas. */
export const GLSL_PALETA = (() => {
  const f = x => x.toFixed(4);
  let g = "vec3 paleta(float s) {\n  s = clamp(s, -1.0, 1.0);\n";
  for (let i = 1; i < PARADAS.length; i++) {
    const [s0, c0] = PARADAS[i - 1], [s1, c1] = PARADAS[i];
    const a = rgb(c0).map(x => f(x / 255)).join(", "), b = rgb(c1).map(x => f(x / 255)).join(", ");
    g += `  if (s <= ${f(s1)}) return mix(vec3(${a}), vec3(${b}), (s - ${f(s0)}) / ${f(s1 - s0)});\n`;
  }
  return g + "  return vec3(0.0);\n}\n";
})();
