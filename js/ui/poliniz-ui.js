/* ============ Panel e interacción del "Simulador de polinizadores" ============
   Plan: docs/poliniz/PLAN.md. Panel propio (#poliniz-panel, botón #btn-poliniz con la abejita), exclusivo con los demás
   (paneles-ui.js). Solo DOM y eventos: el estado vive en poliniz/state.js y el cálculo y el dibujo en render/systems/poliniz.js.

   Interacción (decisiones del dueño, 2026-12-04):
     Mouse    la nube sigue al puntero sin hacer clic; afuera del establecimiento se vacía. Clic = ancla una nube ahí (hasta
              POLINIZ.maxAnclas; con el cupo lleno se va la más vieja). Arrastrar una anclada la mueve (el mapa no se mueve
              durante ese arrastre); clic sin arrastrar sobre una anclada la quita. Con el mouse sobre una anclada no hay nube
              de puntero (no se pisan).
     Táctil   un toque pone la nube; otro toque en otro lado la mueve; un toque sobre la nube la ancla; arrastrar una anclada
              la mueve y tocarla la quita. El arrastre del mapa sigue como siempre.
   Rótulos: lectura numérica junto a cada nube (a prueba: el dueño decide si se queda). Se reubican en cada "render" del mapa. */
import { POLINIZ } from "../core/config.js?v=20261210";
import { on } from "../core/events.js?v=20261210";
import { map } from "../map/style.js?v=20261210";
import { especiesPorGrupo } from "../poliniz/model.js?v=20261210";
import { addAnchor, clearAnchors, moveAnchor, poliniz, removeAnchor, setCursor, setPoliniz, setRotulos } from "../poliniz/state.js?v=20261210";
import { registrarPanel } from "./paneles-ui.js?v=20261210";

const NOTA = "Simulación ilustrativa · no es un estudio de biodiversidad. Los bichitos no están a escala: el color es la " +
  "especie y la cantidad de puntitos, la de individuos. Cerca de corredores y parches de naturaleza hay más polinizadores y " +
  "más especies; hacia el centro del lote, menos. Probá cambiar de paisaje con la nube quieta.";
const AYUDA_MOUSE = "Mové el mouse sobre el campo: la nube lo sigue. Hacé clic para dejar una nube anclada (hasta " +
  POLINIZ.maxAnclas + "); arrastrala para moverla y hacé clic sobre ella para quitarla.";
const AYUDA_TACTIL = "Tocá el campo para poner la nube y tocá en otro lugar para moverla. Tocá la nube para anclarla (hasta " +
  POLINIZ.maxAnclas + "); arrastrá una nube anclada para moverla y tocala para quitarla.";

let btn, sw, cuerpo, estado, quitar, rotSw, capa;
let tactil = matchMedia("(hover: none)").matches;   // se corrige con el tipo del último puntero
const labels = new Map();   // id → div
let drag = null, suprimirClic = false;

/* ---------- panel ---------- */
function armar() {
  const panel = document.getElementById("poliniz-panel");
  if (!panel || document.getElementById("poliniz-section")) return;
  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "poliniz-section";
  sec.innerHTML =
    '<div class="poliniz-fila"><span id="poliniz-label">Simular polinizadores</span>' +
    '<button type="button" id="poliniz-sw" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="poliniz-label"><span class="poliniz-knob"></span></button></div>' +
    '<div id="poliniz-cuerpo" hidden>' +
    '  <p id="poliniz-estado" role="status" hidden></p>' +
    '  <p id="poliniz-ayuda"></p>' +
    '  <h3>Grupos</h3>' +
    '  <ul id="poliniz-leyenda"></ul>' +
    '  <p class="poliniz-clave">Color = especie · cantidad de puntitos = cantidad de individuos</p>' +
    '  <div class="poliniz-fila"><span id="poliniz-rot-label">Mostrar lectura numérica</span>' +
    '  <button type="button" id="poliniz-rot" class="poliniz-sw" role="switch" aria-checked="true" aria-labelledby="poliniz-rot-label"><span class="poliniz-knob"></span></button></div>' +
    '  <button type="button" id="poliniz-quitar">Quitar nubes ancladas</button>' +
    '</div>' +
    '<p class="poliniz-nota"></p>';
  sw = sec.querySelector("#poliniz-sw");
  cuerpo = sec.querySelector("#poliniz-cuerpo");
  estado = sec.querySelector("#poliniz-estado");
  quitar = sec.querySelector("#poliniz-quitar");
  rotSw = sec.querySelector("#poliniz-rot");
  sec.querySelector(".poliniz-nota").textContent = NOTA;
  const ley = sec.querySelector("#poliniz-leyenda");
  for (const g of especiesPorGrupo(POLINIZ)) {
    const li = document.createElement("li");
    li.innerHTML = '<span class="poliniz-tonos">' + g.especies.map(e => `<span class="poliniz-punto" style="background:${e.color}"></span>`).join("") +
      `</span><span>${g.label}</span>`;
    ley.appendChild(li);
  }
  sw.addEventListener("click", () => setPoliniz(!poliniz.on));
  rotSw.addEventListener("click", () => setRotulos(!poliniz.rotulos));
  quitar.addEventListener("click", () => clearAnchors());
  panel.append(sec);
  btn = document.getElementById("btn-poliniz");
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("poliniz-panel-close") });
  capa = document.createElement("div");
  capa.id = "poliniz-rotulos";
  (document.getElementById("map") || document.body).appendChild(capa);
  pintar();
}

function pintar() {
  if (!sw) return;
  sw.setAttribute("aria-checked", String(poliniz.on));
  rotSw.setAttribute("aria-checked", String(poliniz.rotulos));
  if (btn) btn.classList.toggle("poliniz-prendido", poliniz.on);   // puntito dorado: prendido con el panel cerrado
  cuerpo.hidden = !poliniz.on;
  const calc = poliniz.status === "calculando";
  estado.hidden = !calc; estado.textContent = calc ? "Calculando distancias a la naturaleza…" : "";
  document.getElementById("poliniz-ayuda").textContent = tactil ? AYUDA_TACTIL : AYUDA_MOUSE;
  quitar.disabled = !poliniz.anchors.length;
  quitar.textContent = poliniz.anchors.length ? `Quitar nubes ancladas (${poliniz.anchors.length})` : "Quitar nubes ancladas";
  if (!poliniz.on && map) map.getCanvas().style.cursor = "";
  rotulos();
}

/* ---------- geometría en pantalla ---------- */
const ll = e => [e.lngLat.lng, e.lngLat.lat];
/* centro y radio en píxeles de una nube (el radio sale de su R en metros, medido hacia el este) */
function enPantalla(inf) {
  if (!inf || !inf.lngLat) return null;
  const [lng, lat] = inf.lngLat;
  const p = map.project([lng, lat]);
  const dLng = inf.R / (111320 * Math.cos(lat * Math.PI / 180)), dLat = inf.R / 110540;
  const q = map.project([lng + dLng, lat]);
  // borde de la nube más bajo en pantalla (el más cercano a la cámara): ahí va el rótulo, con cualquier inclinación de la vista
  let yb = p.y;
  for (const c of [[lng + dLng, lat], [lng - dLng, lat], [lng, lat + dLat], [lng, lat - dLat]]) yb = Math.max(yb, map.project(c).y);
  return { x: p.x, y: p.y, r: Math.hypot(q.x - p.x, q.y - p.y), yb };
}
function anclaEn(pt) {
  let best = null, bd = Infinity;
  for (const a of poliniz.anchors) {
    const s = enPantalla(poliniz.info[a.id] || { lngLat: a.lngLat, R: POLINIZ.radio });
    if (!s) continue;
    const d = Math.hypot(pt.x - s.x, pt.y - s.y);
    if (d <= Math.max(s.r * 0.85, 22) && d < bd) { bd = d; best = a.id; }
  }
  return best;
}
const repintar = () => map && map.triggerRepaint();

/* ---------- interacción ---------- */
function armarEventos() {
  if (!map) return;
  const cv = map.getCanvas();
  const tipo = t => { if (t !== tactil) { tactil = t; pintar(); } };
  map.getCanvasContainer().addEventListener("pointerdown", e => tipo(e.pointerType === "touch" || e.pointerType === "pen"), true);
  // algunos navegadores (y la emulación de Playwright) mandan touchstart sin pointerdown de tipo "touch"
  map.getCanvasContainer().addEventListener("touchstart", () => tipo(true), { capture: true, passive: true });

  map.on("mousemove", e => {
    if (!poliniz.on || tactil) return;
    if (drag) { drag.moved = drag.moved || Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > 4; moveAnchor(drag.id, ll(e)); repintar(); return; }
    const id = anclaEn(e.point);
    setCursor(id ? null : ll(e));
    cv.style.cursor = id ? "grab" : "";
    repintar();
  });
  cv.addEventListener("mouseleave", () => { if (poliniz.on && !drag && !tactil) { setCursor(null); repintar(); } });   // en táctil la nube se queda donde se tocó

  map.on("mousedown", e => {
    if (!poliniz.on || e.originalEvent.button !== 0) return;
    const id = anclaEn(e.point);
    if (!id) return;
    e.preventDefault();   // MapLibre: no arrastra el mapa en este gesto
    drag = { id, x: e.point.x, y: e.point.y, moved: false };
    cv.style.cursor = "grabbing";
    window.addEventListener("mouseup", () => {
      if (drag && !drag.moved) removeAnchor(drag.id);
      suprimirClic = true; setTimeout(() => { suprimirClic = false; }, 0);
      drag = null; cv.style.cursor = "grab"; repintar();
    }, { once: true });
  });

  map.on("touchstart", e => {
    if (!poliniz.on || (e.points && e.points.length !== 1)) return;
    const id = anclaEn(e.point);
    if (!id) return;
    e.preventDefault();
    drag = { id, x: e.point.x, y: e.point.y, moved: false, touch: true };
  });
  map.on("touchmove", e => {
    if (!drag || !drag.touch) return;
    drag.moved = drag.moved || Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > 8;
    moveAnchor(drag.id, ll(e)); repintar();
  });
  map.on("touchend", () => {
    if (!drag || !drag.touch) return;
    if (!drag.moved) removeAnchor(drag.id);
    suprimirClic = true; setTimeout(() => { suprimirClic = false; }, 350);
    drag = null; repintar();
  });

  map.on("click", e => {
    if (!poliniz.on) return;
    if (suprimirClic) { suprimirClic = false; return; }
    if (anclaEn(e.point)) return;
    const q = poliniz.query ? poliniz.query(ll(e)) : null;
    if (tactil) {
      // tocar la nube la ancla; tocar en otro lado la mueve (o la pone)
      const s = enPantalla(poliniz.info.cursor);
      const inf = poliniz.info.cursor;
      if (poliniz.cursor && inf && inf.visible && s && Math.hypot(e.point.x - s.x, e.point.y - s.y) <= Math.max(s.r * 0.85, 26)) {
        addAnchor(poliniz.cursor.lngLat); setCursor(null);
      } else setCursor(ll(e));
    } else if (q && q.inside) {
      addAnchor(ll(e)); setCursor(null);   // el puntero queda sobre el ancla: sin nube propia hasta que se mueva
      cv.style.cursor = "grab";
    }
    repintar();
  });

  map.on("render", rotulos);
}

/* ---------- rótulos ---------- */
const fmtD = d => !Number.isFinite(d) ? "sin naturaleza cerca" : d < 4 ? "sobre la naturaleza" : `a ${Math.round(d / 5) * 5} m de la naturaleza`;
function rotulos() {
  if (!capa) return;
  const vivos = new Set();
  if (poliniz.on && poliniz.rotulos) {
    for (const id in poliniz.info) {
      const inf = poliniz.info[id];
      if (!inf.visible || (drag && drag.id === id)) continue;
      const s = enPantalla(inf);
      if (!s) continue;
      vivos.add(id);
      let el = labels.get(id);
      if (!el) { el = document.createElement("div"); el.className = "poliniz-rotulo"; capa.appendChild(el); labels.set(id, el); }
      el.classList.toggle("ancla", id !== "cursor");
      const txt = `<b>${inf.n}</b> individuos · <b>${inf.s}</b> especies<br><span>${fmtD(inf.d)}</span>`;
      if (el._t !== txt) { el.innerHTML = txt; el._t = txt; }
      el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.yb + 6)}px) translateX(-50%)`;
    }
  }
  for (const [id, el] of labels) if (!vivos.has(id)) { el.remove(); labels.delete(id); }
}

armar();
armarEventos();
on("poliniz", pintar);
on("scenario", rotulos);
