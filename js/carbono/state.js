/* ============ Simulador de carbono · estado ============
   Puente entre la UI (ui/carbono-ui.js) y el sistema de render (render/systems/carbono.js), sin imports cruzados entre ellos.
   Emite "carbono" en los cambios "de fondo" (prender/apagar, calculando/listo, anclas, rótulos, balance); el movimiento del puntero
   NO emite (el sistema lo lee en cada frame).
     on        el simulador está prendido
     status    "off" | "calculando" | "listo"
     cursor    null | { lngLat }
     anchors   [{ id, lngLat }] nubes ancladas (hasta CARBONO.maxAnclas)
     rotulos   lectura numérica junto a cada nube
     ambientes rótulos fijos sobre cada tipo de ambiente (apagado de arranque)
     info      id → { inside, r, dom, R, lngLat, visible }: lo escribe el sistema en cada frame
     query     (lngLat) → { inside, cls } | null: lo pone el sistema cuando la grilla está lista
     balance   { inicial, multi } t CO₂e/año de todo el campo; ha: { inicial: {cls: ha}, multi: {...} }
     etiquetas { inicial: [{ cls, lngLat, principal }], multi: [...] } dónde van los rótulos de ambiente: principal = uno por tipo
               (siempre visible); los demás, uno por mancha del mismo ambiente (se ocultan si se pisan con otro)
     modo      "bolitas" | "continuo" | "mapa": cómo se dibuja (bolitas o suelo pintado + vectores + copos de CO₂ dentro de cada nube;
               "mapa": suelo pintado y vectores en todo el campo). En la UI "continuo" se llama "Nube"; "bolitas" está oculto
               (2026-12-15) y el modo de arranque es "continuo"
     opacidad  del suelo pintado en el modo mapa (deslizador del panel) */
import { emit } from "../core/events.js?v=20261243";
import { CARBONO } from "../core/config.js?v=20261243";

let nextId = 1;
export const carbono = { on: false, status: "off", cursor: null, anchors: [], rotulos: true, ambientes: false, info: {}, query: null,
  ready: false, balance: null, ha: null, etiquetas: null, modo: "continuo", opacidad: CARBONO.mapa.opacidad.default };

const MODOS = ["bolitas", "continuo", "mapa"];
export function setModo(m) {
  m = MODOS.includes(m) ? m : "bolitas";
  if (m === carbono.modo) return;
  carbono.modo = m;
  emit("carbono", carbono);
}

export function setOpacidad(v) {
  const o = CARBONO.mapa.opacidad;
  v = Math.max(o.min, Math.min(o.max, +v || 0));
  if (v === carbono.opacidad) return;
  carbono.opacidad = v;
  emit("carbono", carbono);
}

export function setCarbono(on) {
  on = !!on;
  if (on === carbono.on) return;
  carbono.on = on;
  carbono.status = !on ? "off" : carbono.ready ? "listo" : "calculando";
  if (!on) { carbono.cursor = null; carbono.anchors = []; }
  emit("carbono", carbono);
}

/* Lo llama el sistema de render al terminar la grilla (y cada vez que recalcula el balance). */
export function setCarbonoReady() {
  carbono.ready = true;
  if (carbono.on) carbono.status = "listo";
  emit("carbono", carbono);
}

export function setCursor(lngLat) { carbono.cursor = lngLat ? { lngLat } : null; }
export function setRotulos(v) { carbono.rotulos = !!v; emit("carbono", carbono); }
export function setAmbientes(v) { carbono.ambientes = !!v; emit("carbono", carbono); }

export function addAnchor(lngLat) {
  if (carbono.anchors.length >= CARBONO.maxAnclas) carbono.anchors.shift();
  const a = { id: "c" + nextId++, lngLat };
  carbono.anchors.push(a);
  emit("carbono", carbono);
  return a.id;
}
export function moveAnchor(id, lngLat) { const a = carbono.anchors.find(x => x.id === id); if (a) a.lngLat = lngLat; }
export function removeAnchor(id) { carbono.anchors = carbono.anchors.filter(x => x.id !== id); emit("carbono", carbono); }
export function clearAnchors() { if (!carbono.anchors.length) return; carbono.anchors = []; emit("carbono", carbono); }
