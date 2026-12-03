/* ============ Biodiversidad · estado de la capa "distancia al borde vegetado" ============
   Puente entre la UI (ui/biodiv-ui.js) y el sistema de render (render/systems/biodiv.js), sin imports cruzados entre ellos.
   Cada cambio emite "biodiv" con este mismo objeto.
     on       la capa está prendida
     status   "off" | "calculando" | "listo"
     result   null hasta el primer cálculo; después { inicial, multi }, cada uno con
              { ha, pctRef, bands: [{ from, to, ha, pct }], hasSources, cell }
     ms       tiempo del cálculo de los dos escenarios (grillas + mallas)
     modo     "franjas" | "continuo": cómo se pinta la distancia (solo visual, no recalcula)
     opacity  opacidad propia de la capa (slider de su panel; independiente de la "Opacidad del diseño" de la tabla)
   Con la capa apagada no se calcula nada (costo cero): el cálculo corre la primera vez que se prende. */
import { emit } from "../core/events.js?v=20261207";
import { BIODIV } from "../core/config.js?v=20261207";

export const biodiv = { on: false, status: "off", result: null, ms: 0, opacity: BIODIV.opacidad.default,
  modo: BIODIV.modo === "continuo" ? "continuo" : "franjas" };

/* Solo visual: el shader alterna entre franjas y degradado con un uniform. */
export function setBiodivModo(m) {
  m = m === "continuo" ? "continuo" : "franjas";
  if (m === biodiv.modo) return biodiv.modo;
  biodiv.modo = m;
  emit("biodiv", biodiv);
  return biodiv.modo;
}

/* Solo visual: no recalcula nada. Acotada a BIODIV.opacidad. */
export function setBiodivOpacity(v) {
  const o = BIODIV.opacidad, n = Number(v);
  biodiv.opacity = Math.min(o.max, Math.max(o.min, Number.isFinite(n) ? n : o.default));
  emit("biodiv", biodiv);
  return biodiv.opacity;
}

export function setBiodiv(on) {
  on = !!on;
  if (on === biodiv.on) return;
  biodiv.on = on;
  biodiv.status = !on ? "off" : biodiv.result ? "listo" : "calculando";
  emit("biodiv", biodiv);
}

/* Lo llama el sistema de render al terminar el cálculo. */
export function setBiodivResult(result, ms) {
  biodiv.result = result;
  biodiv.ms = ms;
  if (biodiv.on) biodiv.status = "listo";
  emit("biodiv", biodiv);
}
