/* ============ Simulador económico · estado ============
   Puente entre la UI (ui/economia-ui.js, ui/economia-regla.js) y el render (render/systems/economia.js), sin imports cruzados.
   Emite "economia" en los cambios de fondo; el movimiento del puntero NO emite (se lee en cada frame).
     on        el simulador está prendido
     status    "off" | "calculando" | "listo"
     precio, insumos, alquiler   cambio en % respecto de la referencia (deslizadores)
     L         rinde de indiferencia en qq/ha (la marea) con esos valores; L0 = el de referencia
     Lviva     el que se está dibujando (la marea sube y baja en ECONOMIA.mareaMs): lo escribe el sistema
     natu      cuenta el efecto de la naturaleza cercana (solo cambia el Paisaje Multifuncional)
     cursor    null | { x, z, y, ym, inicial, multi }   punto bajo el mouse (escena), rinde de base, con naturaleza cercana, y clase en cada paisaje
     anchors   [{ id, x, z, y, ym, inicial, multi }]   postes fijos (hasta ECONOMIA.maxPuntos)
     tablas    { inicial, multi, multiNat } balance para cualquier L (model.tabla); conv = model.convertidas
     satelital el relieve sale de la productividad satelital del campo (si no, de los macroambientes)
     geo       lo que la regla necesita para dibujarse (lo pone el sistema): { pantalla(x, h, z), alto(qq), esquinas, listo() }
     pick      (px, py) → { x, z, y } | null: celda del relieve bajo un punto de la pantalla (lo pone el sistema) */
import { emit } from "../core/events.js?v=20261256";
import { ECONOMIA } from "../core/config.js?v=20261256";
import { indiferencia } from "./model.js?v=20261256";

let nextId = 1;
const L0 = indiferencia(ECONOMIA);
export const economia = { on: false, status: "off", ready: false, precio: 0, insumos: 0, alquiler: 0, L: L0, L0, Lviva: L0,
  cursor: null, anchors: [], tablas: null, conv: null, satelital: false, natu: ECONOMIA.naturaleza.arranque, geo: null, pick: null };

const avisar = () => emit("economia", economia);

export function setEconomia(on) {
  on = !!on;
  if (on === economia.on) return;
  economia.on = on;
  economia.status = !on ? "off" : economia.ready ? "listo" : "calculando";
  if (!on) { economia.cursor = null; economia.anchors = []; }
  avisar();
}
export function setEconomiaReady(datos) {
  Object.assign(economia, datos, { ready: true });
  if (economia.on) economia.status = "listo";
  avisar();
}
/* setMarea({ precio: -20 }) cambia solo lo que viene. */
export function setMarea(cambios) {
  let algo = false;
  for (const k of ["precio", "insumos", "alquiler"]) if (cambios[k] !== undefined) {
    const d = ECONOMIA.deslizadores[k], v = Math.max(d.min, Math.min(d.max, Math.round(+cambios[k] || 0)));
    if (v !== economia[k]) { economia[k] = v; algo = true; }
  }
  if (!algo) return;
  economia.L = indiferencia(ECONOMIA, economia);
  avisar();
}
export const setCursor = p => { economia.cursor = p; };
export function addPunto(p) {
  if (economia.anchors.length >= ECONOMIA.maxPuntos) economia.anchors.shift();
  economia.anchors.push({ id: "e" + nextId++, ...p });
  avisar();
}
export function moverPunto(id, p) { const a = economia.anchors.find(q => q.id === id); if (a) Object.assign(a, p); }
export function quitarPunto(id) { economia.anchors = economia.anchors.filter(a => a.id !== id); avisar(); }
export function quitarPuntos() { if (economia.anchors.length) { economia.anchors = []; avisar(); } }
export function setNatu(v) { v = !!v; if (v === economia.natu) return; economia.natu = v; avisar(); }

/* Lo que se lee en un punto con el paisaje a la vista: fuera de la cuenta (naturaleza u otros) o rinde y ganancia, con un decimal. */
export function leer(p, key, L = economia.L) {
  const r1 = v => Math.round(v * 10) / 10, cls = p[key], rinde = r1(key === "multi" && economia.natu ? p.ym : p.y), nec = r1(L);
  return { agri: cls === 1, natura: cls === 3, rinde, necesita: nec, dif: r1(rinde - nec), extra: key === "multi" && economia.natu ? r1(p.ym - p.y) : 0 };
}
