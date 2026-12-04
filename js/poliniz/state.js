/* ============ Simulador de polinizadores · estado ============
   Puente entre la UI (ui/poliniz-ui.js: panel, mouse, rótulos) y el sistema de render (render/systems/poliniz.js), sin imports
   cruzados entre ellos. Emite "poliniz" en los cambios "de fondo" (prender/apagar, calculando/listo, anclas, rótulos);
   el movimiento del puntero NO emite (el sistema lo lee en cada frame).
     on       el simulador está prendido
     status   "off" | "calculando" | "listo"
     cursor   null (sin nube: mouse afuera del mapa o sobre una ancla) | { lngLat: [lng, lat] }
     anchors  [{ id, lngLat }] nubes ancladas (hasta POLINIZ.maxAnclas)
     rotulos  mostrar la lectura numérica junto a cada nube
     info     id → { inside, d, n, s, R, lngLat }: lo escribe el sistema en cada frame ("cursor" o el id de cada ancla)
     query    (lngLat) → { inside, d } | null: lo pone el sistema cuando la grilla está lista (la UI lo usa para tocar en el celular) */
import { emit } from "../core/events.js?v=20261214";
import { POLINIZ } from "../core/config.js?v=20261214";

/* Paleta vigente: la de config, salvo ?polpal=<nombre> (para comparar paletas con el dueño sin tocar código). */
const pedida = new URLSearchParams(location.search).get("polpal");
export const PALETA = pedida && POLINIZ.paletas[pedida] ? pedida : POLINIZ.paleta;

let nextId = 1;
export const poliniz = { on: false, status: "off", cursor: null, anchors: [], rotulos: true, info: {}, query: null, ready: false };

export function setPoliniz(on) {
  on = !!on;
  if (on === poliniz.on) return;
  poliniz.on = on;
  poliniz.status = !on ? "off" : poliniz.ready ? "listo" : "calculando";
  if (!on) { poliniz.cursor = null; poliniz.anchors = []; }
  emit("poliniz", poliniz);
}

/* Lo llama el sistema de render al terminar el cálculo de las grillas. */
export function setPolinizReady() {
  poliniz.ready = true;
  if (poliniz.on) poliniz.status = "listo";
  emit("poliniz", poliniz);
}

export function setCursor(lngLat) { poliniz.cursor = lngLat ? { lngLat } : null; }

export function setRotulos(v) { poliniz.rotulos = !!v; emit("poliniz", poliniz); }

/* Ancla una nube en lngLat. Con el cupo lleno se va la más vieja (la primera). Devuelve el id. */
export function addAnchor(lngLat) {
  if (poliniz.anchors.length >= POLINIZ.maxAnclas) poliniz.anchors.shift();
  const a = { id: "a" + nextId++, lngLat };
  poliniz.anchors.push(a);
  emit("poliniz", poliniz);
  return a.id;
}
export function moveAnchor(id, lngLat) { const a = poliniz.anchors.find(x => x.id === id); if (a) a.lngLat = lngLat; }
export function removeAnchor(id) { poliniz.anchors = poliniz.anchors.filter(x => x.id !== id); emit("poliniz", poliniz); }
export function clearAnchors() { if (!poliniz.anchors.length) return; poliniz.anchors = []; emit("poliniz", poliniz); }
