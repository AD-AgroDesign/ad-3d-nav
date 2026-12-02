/* ============ Simulador de cultivos · estado ============
   Puente entre la UI y el sistema de render (render/systems/cultivos.js), sin imports cruzados entre ellos.
   Cada cambio emite "cultivos" con este mismo objeto.
     asignado  { zonaN: "soja" | "maiz" | "trigo" | "girasol" | null }   cultivo elegido por macroambiente
     zonas     [{ cls, label, ha }]   macroambientes presentes en el paisaje multifuncional (los llena el render al construir)
   Sin ningún cultivo asignado no se construye ni se dibuja nada (costo cero). */
import { emit } from "../core/events.js?v=20261204";
import { CULTIVOS } from "../core/config.js?v=20261204";

export const cultivos = { asignado: {}, zonas: [] };

export const hayCultivos = () => Object.values(cultivos.asignado).some(Boolean);

/* setCultivo("zona1", "soja") · setCultivo("zona1", null) quita. */
export function setCultivo(zona, tipo) {
  const t = tipo && CULTIVOS.tipos[tipo] ? tipo : null;
  if ((cultivos.asignado[zona] || null) === t) return;
  cultivos.asignado[zona] = t;
  emit("cultivos", cultivos);
}

/* Varios a la vez (QA y "Quitar cultivos"): { zona1: "soja", zona2: null, … }; con `reemplazar` borra lo que no venga. */
export function setCultivos(mapa, { reemplazar = false } = {}) {
  const nuevo = reemplazar ? {} : { ...cultivos.asignado };
  for (const z in mapa) nuevo[z] = mapa[z] && CULTIVOS.tipos[mapa[z]] ? mapa[z] : null;
  cultivos.asignado = nuevo;
  emit("cultivos", cultivos);
}

export function setZonas(z) { cultivos.zonas = z; emit("cultivos", cultivos); }
