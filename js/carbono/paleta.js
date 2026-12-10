/* ============ Simulador de carbono · paleta del modo continuo ============
   Una sola definición, dos salidas: `colorCss(s, v)` para la barra de la leyenda y `glslPaleta(v)` para los shaders, así la leyenda y el
   mapa nunca se desfasan (mismo criterio que runoff-turbo.js). Sin Three ni DOM.

   s ∈ [−1, 1] es la tasa normalizada con signo (ver `normal`): +1 atrapa mucho (verde), 0 sin intercambio, −1 pierde mucho (rojo).
   Variantes (propuestas para el dueño, docs/carbono/bocetos):
     A  el MISMO degradado del mapa de velocidad de escorrentía (turbo): verde → amarillo → naranja → rojo oscuro.
     B  degradado "natural": verde monte → verde claro → crema → naranja → rojo ladrillo (más apagado, se lee como suelo). */
import { turboCss, GLSL_TURBO } from "../render/systems/runoff-turbo.js?v=20261225";

/* Tasa (t CO₂e/ha·año) → s. La emisión usa su propia referencia (más chica) para que el lote agrícola llegue al naranja-rojo. */
export function normal(cc, r) {
  if (!r) return 0;
  const ref = r > 0 ? cc.refCap : cc.refEm;
  return Math.sign(r) * Math.min(1, Math.pow(Math.abs(r) / ref, cc.expColor));
}

/* A: tramo de turbo. s = +1 → 0,38 (verde), 0 → 0,60 (amarillo), −1 → 0,94 (rojo oscuro). */
const turboX = s => s >= 0 ? 0.60 - 0.22 * s : 0.60 - 0.34 * s;

/* B: paradas [s, "#rrggbb"] de −1 a +1. */
const PARADAS_B = [[-1, "#a3231f"], [-0.7, "#d9532f"], [-0.35, "#f3a35f"], [0, "#f1e7bd"], [0.18, "#c9e59c"], [0.55, "#6dbd5e"], [1, "#1f7a3a"]];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

export function colorRgb(s, v) {
  s = Math.max(-1, Math.min(1, +s || 0));
  if (v === "a") return turboCss(turboX(s)).match(/\d+/g).map(Number);
  for (let i = 1; i < PARADAS_B.length; i++) {
    const [s1, c1] = PARADAS_B[i];
    if (s <= s1) {
      const [s0, c0] = PARADAS_B[i - 1], t = (s - s0) / (s1 - s0), a = rgb(c0), b = rgb(c1);
      return a.map((x, k) => Math.round(x + (b[k] - x) * t));
    }
  }
  return rgb(PARADAS_B[PARADAS_B.length - 1][1]);
}
export const colorCss = (s, v) => `rgb(${colorRgb(s, v).join(", ")})`;

/* GLSL: `vec3 paleta(float s)` en sRGB. */
export function glslPaleta(v) {
  if (v === "a") return GLSL_TURBO + "vec3 paleta(float s) { s = clamp(s, -1.0, 1.0); return turbo(s >= 0.0 ? 0.60 - 0.22 * s : 0.60 - 0.34 * s); }\n";
  const f = x => x.toFixed(4);
  let g = "vec3 paleta(float s) {\n  s = clamp(s, -1.0, 1.0);\n";
  for (let i = 1; i < PARADAS_B.length; i++) {
    const [s0, c0] = PARADAS_B[i - 1], [s1, c1] = PARADAS_B[i];
    const a = rgb(c0).map(x => f(x / 255)).join(", "), b = rgb(c1).map(x => f(x / 255)).join(", ");
    g += `  if (s <= ${f(s1)}) return mix(vec3(${a}), vec3(${b}), (s - ${f(s0)}) / ${f(s1 - s0)});\n`;
  }
  return g + "  return vec3(0.0);\n}\n";
}
