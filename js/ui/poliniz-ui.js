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
import { POLINIZ } from "../core/config.js?v=20261226";
import { on } from "../core/events.js?v=20261226";
import { map } from "../map/style.js?v=20261226";
import { especiesPorGrupo } from "../poliniz/model.js?v=20261226";
import { addAnchor, clearAnchors, moveAnchor, poliniz, removeAnchor, setCursor, setPoliniz, setRotulos } from "../poliniz/state.js?v=20261226";
import { registrarPanel } from "./paneles-ui.js?v=20261226";

/* Respaldo de los valores (pedido del dueño, 2026-12-10): sin nombrar estudios, fuentes ni campos (repo público); sigue diciendo
   que es ilustrativo y que las cantidades se amplían, porque los números del modelo están exagerados a propósito. */
const NOTA = "Simulación ilustrativa basada en estudios científicos y mediciones estadísticas a campo, con el respaldo de grupos de " +
  "investigación certificadores. Respeta la tendencia medida sobre cantidad de polinizadores y especies cerca de la naturaleza. " +
  "Cantidades ampliadas; individuos fuera de escala. Probá cambiar de paisaje con la nube quieta.";
const CLAVE = "Color = especie. Cantidad de puntos = cantidad de individuos.";
/* Iconos de las instrucciones (trazo, color del texto dorado por CSS). 24×24 como los de la barra. */
const SVG = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  mover: SVG('<rect x="8" y="4" width="8" height="13" rx="4"/><path d="M12 4v4"/><path d="M4.5 9.5 2.5 11.5 4.5 13.5M19.5 9.5l2 2-2 2"/><path d="M8 21h8"/>'),
  /* toque (pedido del dueño): mano con el índice hacia arriba y un arco de toque sobre la punta del dedo */
  tocar: SVG('<path d="M9.5 16.6V10a1.5 1.5 0 0 1 3 0v4.4"/><path d="M12.5 13.4a1.5 1.5 0 0 1 3 0v1"/>' +
    '<path d="M15.5 14a1.5 1.5 0 0 1 3 0v3a5 5 0 0 1-5 5h-1.2a5 5 0 0 1-4.1-2.1l-2.4-3.3a1.4 1.4 0 0 1 2.2-1.7l1.5 1.7"/>' +
    '<path d="M7.6 9.6a3.4 3.4 0 0 1 6.8 0"/>'),
  anclar: SVG('<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>'),
  arrastrar: SVG('<path d="M12 3v18M3 12h18"/><path d="M9.5 5.5 12 3l2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5"/>'),
  quitar: SVG('<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>')
};
const AYUDA_MOUSE = [   // una línea cada una (dueño, 2026-12-10); mismos textos en polinizadores y carbono
  ["mover", "Mové el mouse: la nube te sigue."],
  ["anclar", `Clic: ancla una nube (hasta ${POLINIZ.maxAnclas}).`],
  ["arrastrar", "Arrastrá una anclada para moverla."],
  ["quitar", "Clic sobre una anclada: la quita."]
];
const AYUDA_TACTIL = [
  ["tocar", "Tocá el campo: pone o mueve la nube."],
  ["anclar", `Tocá la nube: la ancla (hasta ${POLINIZ.maxAnclas}).`],
  ["arrastrar", "Arrastrá una anclada para moverla."],
  ["quitar", "Tocá una anclada: la quita."]
];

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
    '  <ul id="poliniz-ayuda"></ul>' +
    '  <h3>Grupos</h3>' +
    '  <ul id="poliniz-leyenda"></ul>' +
    '  <p class="poliniz-clave"></p>' +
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
  sec.querySelector(".poliniz-clave").textContent = CLAVE;
  const ley = sec.querySelector("#poliniz-leyenda");
  for (const g of especiesPorGrupo(POLINIZ)) {
    const li = document.createElement("li");
    li.innerHTML = '<span class="poliniz-tonos">' + g.especies.map(e => e.color).map(c => `<span class="poliniz-punto" style="background:${c}"></span>`).join("") +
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
  const ay = document.getElementById("poliniz-ayuda"), modo = tactil ? "tactil" : "mouse";
  if (ay.dataset.modo !== modo) {
    ay.dataset.modo = modo;
    ay.innerHTML = (tactil ? AYUDA_TACTIL : AYUDA_MOUSE).map(([i, t]) => `<li>${ICO[i]}<span>${t}</span></li>`).join("");
  }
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
