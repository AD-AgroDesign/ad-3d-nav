/* ============ Biodiversidad · estado de la capa "distancia al borde vegetado" ============
   Puente entre la UI (ui/biodiv-ui.js) y el sistema de render (render/systems/biodiv.js), sin imports cruzados entre ellos.
   Cada cambio emite "biodiv" con este mismo objeto.
     on       la capa está prendida
     status   "off" | "calculando" | "listo"
     result   null hasta el primer cálculo; después { inicial, multi }, cada uno con
              { ha, pctRef, bands: [{ from, to, ha, pct }], hasSources, cell }
     ms       tiempo del cálculo de los dos escenarios (grillas + mallas)
   Con la capa apagada no se calcula nada (costo cero): el cálculo corre la primera vez que se prende. */
import { emit } from "../core/events.js?v=20261201";

export const biodiv = { on: false, status: "off", result: null, ms: 0 };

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
