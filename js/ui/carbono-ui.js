/* ============ Panel e interacción del "Simulador de carbono" ============
   Plan: docs/carbono/PLAN.md. Panel propio (#carbono-panel, botón #btn-carbono con la C en un círculo), exclusivo con los demás
   (paneles-ui.js). Solo DOM y eventos: el estado vive en carbono/state.js y el cálculo y el dibujo en render/systems/carbono.js.

   Interacción: la misma del simulador de polinizadores (dueño, 2026-12-04): la nube sigue al mouse; clic ancla (hasta 3); arrastrar
   una anclada la mueve; clic sobre una anclada la quita. Táctil: un toque pone la nube, otro la mueve, tocar la nube la ancla.
   Excluyente con polinizadores (las dos nubes siguen al mouse): prender uno apaga el otro.
   Rótulos: lectura numérica junto a cada nube y, con su interruptor (apagado de arranque), un rótulo fijo por tipo de ambiente.
   Modos: "bolitas" (oculto desde 2026-12-15) | "continuo" (en la UI, "Nube") | "mapa". El modo mapa (dueño, 2026-12-14) es el continuo (misma nube, vectores y copos) con todo el campo
   pintado con su escala, y muestra su deslizador de opacidad (mismo patrón que "Opacidad de la capa" de Impacto en la Producción). */
import { CARBONO } from "../core/config.js?v=20261253";
import { on } from "../core/events.js?v=20261253";
import { state as appState } from "../core/state.js?v=20261253";
import { map } from "../map/style.js?v=20261253";
import { fmtTasa, nombre, tasaCO2 } from "../carbono/model.js?v=20261253";
import { addAnchor, carbono, clearAnchors, moveAnchor, removeAnchor, setAmbientes, setCarbono, setCursor, setModo, setOpacidad, setRotulos } from "../carbono/state.js?v=20261253";
import { colorCss, normal } from "../carbono/paleta.js?v=20261253";   // barra del modo continuo: la misma paleta que el shader
import { cultivos } from "../cultivos/state.js?v=20261253";
import { poliniz, setPoliniz } from "../poliniz/state.js?v=20261253";
import { registrarPanel } from "./paneles-ui.js?v=20261253";

const NOTA = "Simulación ilustrativa. No es un estudio de carbono: las tasas son orientativas, de los primeros años, y las bolitas no " +
  "están a escala. El monte y las pasturas perennes atrapan carbono, sobre todo en el suelo; la agricultura continua lo pierde, y " +
  "cada cultivo de los macroambientes cambia la cuenta. Probá cambiar de paisaje o de cultivo con la nube quieta.";
const CLAVE = "Bolitas que caen y se hunden = carbono que el suelo atrapa. Bolitas que salen del suelo y se alejan = carbono que se " +
  "pierde. Más bolitas = más rápido.";
const CLAVE_CONT = "Dentro de la nube, el suelo se pinta según lo que atrapa (verde) o pierde (rojo). Vectores que bajan = carbono que " +
  "se atrapa; los que suben = carbono que se pierde; más largos y más rápidos = más tasa. Sobre lo que pierde se juntan copos de CO₂ que " +
  "el viento se lleva cuando la nube se va.";
const CLAVE_MAPA = "Todo el campo se pinta según lo que atrapa (verde) o pierde (rojo) cada ambiente, con la misma escala que " +
  "Nube, y en todo el campo nacen vectores: los que bajan = carbono que se atrapa; los que suben = carbono que se pierde; más largos y " +
  "más rápidos = más tasa. Cambiá los cultivos de los macroambientes y mirá cómo cambia. La nube sigue al mouse para leer la tasa.";
const UNI = "t CO₂e/ha·año";
const SVG = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  mover: SVG('<rect x="8" y="4" width="8" height="13" rx="4"/><path d="M12 4v4"/><path d="M4.5 9.5 2.5 11.5 4.5 13.5M19.5 9.5l2 2-2 2"/><path d="M8 21h8"/>'),
  tocar: SVG('<path d="M9.5 16.6V10a1.5 1.5 0 0 1 3 0v4.4"/><path d="M12.5 13.4a1.5 1.5 0 0 1 3 0v1"/>' +
    '<path d="M15.5 14a1.5 1.5 0 0 1 3 0v3a5 5 0 0 1-5 5h-1.2a5 5 0 0 1-4.1-2.1l-2.4-3.3a1.4 1.4 0 0 1 2.2-1.7l1.5 1.7"/>' +
    '<path d="M7.6 9.6a3.4 3.4 0 0 1 6.8 0"/>'),
  anclar: SVG('<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>'),
  arrastrar: SVG('<path d="M12 3v18M3 12h18"/><path d="M9.5 5.5 12 3l2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5"/>'),
  quitar: SVG('<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>')
};
const AYUDA_MOUSE = [   // una línea cada una (dueño, 2026-12-10); mismos textos en polinizadores y carbono
  ["mover", "Mové el mouse: la nube te sigue."],
  ["anclar", `Clic: ancla una nube (hasta ${CARBONO.maxAnclas}).`],
  ["arrastrar", "Arrastrá una anclada para moverla."],
  ["quitar", "Clic sobre una anclada: la quita."]
];
const AYUDA_TACTIL = [
  ["tocar", "Tocá el campo: pone o mueve la nube."],
  ["anclar", `Tocá la nube: la ancla (hasta ${CARBONO.maxAnclas}).`],
  ["arrastrar", "Arrastrá una anclada para moverla."],
  ["quitar", "Tocá una anclada: la quita."]
];

let btn, sw, cuerpo, estado, quitar, rotSw, ambSw, kpi, tasasUl, capa, opFila, opIn, opVal;
let tactil = matchMedia("(hover: none)").matches;
const labels = new Map();   // id → div (nubes y ambientes)
let drag = null, suprimirClic = false;

const cultivoDe = (key, cls) => key === "multi" ? (cultivos.asignado || {})[cls] || null : null;
const fmtT = v => Math.round(v).toLocaleString("es-AR");
const fmtBal = v => (v > 0.5 ? "+" : v < -0.5 ? "−" : "") + fmtT(Math.abs(v));

/* ---------- panel ---------- */
function armar() {
  const panel = document.getElementById("carbono-panel");
  if (!panel || document.getElementById("carbono-section")) return;
  const op = CARBONO.mapa.opacidad, pc = x => Math.round(x * 100);
  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "carbono-section";
  sec.innerHTML =
    '<div class="poliniz-fila"><span id="carbono-label">Simular carbono</span>' +
    '<button type="button" id="carbono-sw" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="carbono-label"><span class="poliniz-knob"></span></button></div>' +
    '<div id="carbono-cuerpo" hidden>' +
    '  <p id="carbono-estado" role="status" hidden></p>' +
    '  <div id="carbono-seg" role="group" aria-label="Forma de mostrar el carbono">' +
    // Bolitas: oculto por pedido del equipo (dueño 2026-12-15), no eliminado; se recupera quitando `hidden`
    '    <button type="button" class="carbono-modo" data-modo="bolitas" hidden>Bolitas</button>' +
    '    <button type="button" class="carbono-modo" data-modo="continuo">Nube</button>' +
    '    <button type="button" class="carbono-modo" data-modo="mapa">Mapa</button>' +
    '  </div>' +
    '  <div id="carbono-opacidad" hidden><h3>Opacidad del mapa</h3><div class="opacity-row">' +
    `<input type="range" id="carbono-opacity-slider" min="${pc(op.min)}" max="${pc(op.max)}" step="${pc(op.step)}" value="${pc(carbono.opacidad)}" aria-label="Opacidad del mapa">` +
    '<span id="carbono-opacity-val"></span></div></div>' +
    '  <div id="carbono-degradado" hidden><div class="carbono-dg-barra"></div><div class="carbono-dg-marcas"></div>' +
    '  <div class="carbono-dg-pie"><span>atrapa</span><span>pierde</span></div></div>' +
    '  <ul id="carbono-ayuda"></ul>' +
    '  <div id="carbono-kpi"></div>' +
    '  <h3>Tasa por ambiente <span class="carbono-uni">(' + UNI + ')</span></h3>' +
    '  <ul id="carbono-tasas"></ul>' +
    '  <p class="carbono-clave"></p>' +
    '  <div class="poliniz-fila" id="carbono-rot-fila"><span id="carbono-rot-label">Mostrar lectura numérica</span>' +
    '  <button type="button" id="carbono-rot" class="poliniz-sw" role="switch" aria-checked="true" aria-labelledby="carbono-rot-label"><span class="poliniz-knob"></span></button></div>' +
    '  <div class="poliniz-fila carbono-fila2"><span id="carbono-amb-label">Rótulos de ambientes</span>' +
    '  <button type="button" id="carbono-amb" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="carbono-amb-label"><span class="poliniz-knob"></span></button></div>' +
    '  <button type="button" id="carbono-quitar">Quitar nubes ancladas</button>' +
    '</div>' +
    '<p class="carbono-nota"></p>';
  sw = sec.querySelector("#carbono-sw");
  cuerpo = sec.querySelector("#carbono-cuerpo");
  estado = sec.querySelector("#carbono-estado");
  quitar = sec.querySelector("#carbono-quitar");
  rotSw = sec.querySelector("#carbono-rot");
  ambSw = sec.querySelector("#carbono-amb");
  kpi = sec.querySelector("#carbono-kpi");
  tasasUl = sec.querySelector("#carbono-tasas");
  opFila = sec.querySelector("#carbono-opacidad");
  opIn = sec.querySelector("#carbono-opacity-slider");
  opVal = sec.querySelector("#carbono-opacity-val");
  opIn.addEventListener("input", () => setOpacidad(Number(opIn.value) / 100));
  sec.querySelector(".carbono-nota").textContent = NOTA;
  sec.querySelector(".carbono-clave").textContent = CLAVE;
  sw.addEventListener("click", () => {
    const v = !carbono.on;
    if (v && poliniz.on) setPoliniz(false);   // excluyentes: las dos nubes siguen al mouse
    setCarbono(v);
  });
  rotSw.addEventListener("click", () => setRotulos(!carbono.rotulos));
  ambSw.addEventListener("click", () => setAmbientes(!carbono.ambientes));
  quitar.addEventListener("click", () => clearAnchors());
  for (const b of sec.querySelectorAll(".carbono-modo")) b.addEventListener("click", () => setModo(b.dataset.modo));
  panel.append(sec);
  btn = document.getElementById("btn-carbono");
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("carbono-panel-close") });
  capa = document.createElement("div");
  capa.id = "carbono-rotulos";
  (document.getElementById("map") || document.body).appendChild(capa);
  pintar();
}

/* Barra del modo continuo: la misma paleta que el shader (carbono/paleta.js), de +refCap (verde) a −refEm (rojo), con marcas en tasas
   redondas. La escala no es lineal (s = signo·(|tasa|/ref)^exp): las marcas se ubican con la misma cuenta. */
function pintarDegradado() {
  const dg = document.getElementById("carbono-degradado"), cc = CARBONO.continuo;
  if (dg.dataset.ok) return;
  dg.dataset.ok = "1";
  const pos = r => (1 - normal(cc, r)) / 2 * 100;   // +ref → 0 %, 0 → 50 %, −ref → 100 %
  const paradas = [];
  for (let i = 0; i <= 24; i++) { const s = 1 - i / 12; paradas.push(`${colorCss(s)} ${(i / 24 * 100).toFixed(1)}%`); }
  dg.querySelector(".carbono-dg-barra").style.background = `linear-gradient(90deg, ${paradas.join(", ")})`;
  dg.querySelector(".carbono-dg-marcas").innerHTML = [7.3, 3.3, 1, 0, -1, -2.2]
    .map(r => `<span style="left:${pos(r).toFixed(1)}%">${r > 0 ? "+" : r < 0 ? "−" : ""}${String(Math.abs(r)).replace(".", ",")}</span>`).join("");
}

/* Tarjeta del balance de todo el campo, en los dos paisajes (el visible resaltado). */
function pintarKpi() {
  const b = carbono.balance;
  if (!b) { kpi.innerHTML = ""; return; }
  const fila = (key, label) => b[key] === undefined ? "" :
    `<div class="carbono-kpi-fila${appState.scenario === key ? " actual" : ""}"><span>${label}</span>` +
    `<b class="${b[key] >= 0 ? "cap" : "em"}">${fmtBal(b[key])}</b></div>`;
  const dif = b.multi !== undefined && b.inicial !== undefined ? b.multi - b.inicial : null;
  kpi.innerHTML = '<div class="carbono-kpi-tit">Balance del campo <span>t CO₂e por año</span></div>' +
    fila("inicial", "Paisaje Actual") + fila("multi", "Paisaje Multifuncional") +
    (dif !== null ? `<div class="carbono-kpi-dif">El diseño suma <b>${fmtBal(dif)}</b> t CO₂e por año</div>` : "") +
    '<div class="carbono-kpi-pie">Con los cultivos elegidos en el simulador de cultivos.</div>';
}

/* Lista de ambientes presentes en el paisaje visible, de mayor a menor tasa. */
function pintarTasas() {
  const key = appState.scenario, ha = carbono.ha && carbono.ha[key];
  if (!ha) { tasasUl.innerHTML = ""; return; }
  const filas = Object.keys(ha).map(cls => ({ cls, r: tasaCO2(CARBONO, cls, cultivoDe(key, cls)), n: nombre(CARBONO, cls, cultivoDe(key, cls)) }))
    .filter(f => Math.abs(f.r) > 1e-6).sort((a, b) => b.r - a.r);
  const max = Math.max(...filas.map(f => Math.abs(f.r)), 1);
  tasasUl.innerHTML = filas.map(f => `<li><span class="carbono-n">${f.n[0].toUpperCase() + f.n.slice(1)}</span>` +
    `<span class="carbono-barra ${f.r > 0 ? "cap" : "em"}" style="width:${Math.max(4, Math.round(54 * Math.abs(f.r) / max))}px"></span>` +
    `<b>${fmtTasa(f.r)}</b></li>`).join("");
}

function pintar() {
  if (!sw) return;
  sw.setAttribute("aria-checked", String(carbono.on));
  rotSw.setAttribute("aria-checked", String(carbono.rotulos));
  ambSw.setAttribute("aria-checked", String(carbono.ambientes));
  if (btn) btn.classList.toggle("carbono-prendido", carbono.on);
  cuerpo.hidden = !carbono.on;
  const cont = carbono.modo === "continuo", mapa = carbono.modo === "mapa";
  for (const b of document.querySelectorAll("#carbono-seg .carbono-modo")) b.setAttribute("aria-pressed", String(b.dataset.modo === carbono.modo));
  document.getElementById("carbono-degradado").hidden = !cont && !mapa;   // la misma escala en los dos
  document.querySelector("#carbono-section .carbono-clave").textContent = mapa ? CLAVE_MAPA : cont ? CLAVE_CONT : CLAVE;
  opFila.hidden = !mapa;
  const v = String(Math.round(carbono.opacidad * 100));
  if (opIn.value !== v) opIn.value = v;
  opVal.textContent = v + "%";
  opIn.setAttribute("aria-valuetext", v + " por ciento");
  pintarDegradado();
  const calc = carbono.status === "calculando";
  estado.hidden = !calc; estado.textContent = calc ? "Calculando ambientes del campo…" : "";
  const ay = document.getElementById("carbono-ayuda"), modo = tactil ? "tactil" : "mouse";
  if (ay.dataset.modo !== modo) {
    ay.dataset.modo = modo;
    ay.innerHTML = (tactil ? AYUDA_TACTIL : AYUDA_MOUSE).map(([i, t]) => `<li>${ICO[i]}<span>${t}</span></li>`).join("");
  }
  quitar.disabled = !carbono.anchors.length;
  quitar.textContent = carbono.anchors.length ? `Quitar nubes ancladas (${carbono.anchors.length})` : "Quitar nubes ancladas";
  if (!carbono.on && map) map.getCanvas().style.cursor = "";
  pintarKpi(); pintarTasas();
  rotulos();
}

/* ---------- geometría en pantalla ---------- */
const ll = e => [e.lngLat.lng, e.lngLat.lat];
function enPantalla(inf) {
  if (!inf || !inf.lngLat) return null;
  const [lng, lat] = inf.lngLat;
  const p = map.project([lng, lat]);
  const dLng = inf.R / (111320 * Math.cos(lat * Math.PI / 180)), dLat = inf.R / 110540;
  const q = map.project([lng + dLng, lat]);
  let yb = p.y;
  for (const c of [[lng + dLng, lat], [lng - dLng, lat], [lng, lat + dLat], [lng, lat - dLat]]) yb = Math.max(yb, map.project(c).y);
  return { x: p.x, y: p.y, r: Math.hypot(q.x - p.x, q.y - p.y), yb };
}
function anclaEn(pt) {
  let best = null, bd = Infinity;
  for (const a of carbono.anchors) {
    const s = enPantalla(carbono.info[a.id] || { lngLat: a.lngLat, R: CARBONO.radio });
    if (!s) continue;
    const d = Math.hypot(pt.x - s.x, pt.y - s.y);
    if (d <= Math.max(s.r * 0.85, 22) && d < bd) { bd = d; best = a.id; }
  }
  return best;
}
const repintar = () => map && map.triggerRepaint();

/* ---------- interacción (calcada de polinizadores) ---------- */
const nubes = () => carbono.on;   // los dos modos usan la misma nube (puntero y anclas)
function armarEventos() {
  if (!map) return;
  const cv = map.getCanvas();
  const tipo = t => { if (t !== tactil) { tactil = t; pintar(); } };
  map.getCanvasContainer().addEventListener("pointerdown", e => tipo(e.pointerType === "touch" || e.pointerType === "pen"), true);
  map.getCanvasContainer().addEventListener("touchstart", () => tipo(true), { capture: true, passive: true });

  map.on("mousemove", e => {
    if (!nubes() || tactil) return;
    if (drag) { drag.moved = drag.moved || Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > 4; moveAnchor(drag.id, ll(e)); repintar(); return; }
    const id = anclaEn(e.point);
    setCursor(id ? null : ll(e));
    cv.style.cursor = id ? "grab" : "";
    repintar();
  });
  cv.addEventListener("mouseleave", () => { if (nubes() && !drag && !tactil) { setCursor(null); repintar(); } });

  map.on("mousedown", e => {
    if (!nubes() || e.originalEvent.button !== 0) return;
    const id = anclaEn(e.point);
    if (!id) return;
    e.preventDefault();
    drag = { id, x: e.point.x, y: e.point.y, moved: false };
    cv.style.cursor = "grabbing";
    window.addEventListener("mouseup", () => {
      if (drag && !drag.moved) removeAnchor(drag.id);
      suprimirClic = true; setTimeout(() => { suprimirClic = false; }, 0);
      drag = null; cv.style.cursor = "grab"; repintar();
    }, { once: true });
  });

  map.on("touchstart", e => {
    if (!nubes() || (e.points && e.points.length !== 1)) return;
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
    if (!nubes()) return;
    if (suprimirClic) { suprimirClic = false; return; }
    if (anclaEn(e.point)) return;
    const q = carbono.query ? carbono.query(ll(e)) : null;
    if (tactil) {
      const s = enPantalla(carbono.info.cursor), inf = carbono.info.cursor;
      if (carbono.cursor && inf && inf.visible && s && Math.hypot(e.point.x - s.x, e.point.y - s.y) <= Math.max(s.r * 0.85, 26)) {
        addAnchor(carbono.cursor.lngLat); setCursor(null);
      } else setCursor(ll(e));
    } else if (q && q.inside) {
      addAnchor(ll(e)); setCursor(null);
      cv.style.cursor = "grab";
    }
    repintar();
  });

  map.on("render", rotulos);
}

/* ---------- rótulos ---------- */
function rotulo(id, clase) {
  let el = labels.get(id);
  if (!el) { el = document.createElement("div"); el.className = clase; capa.appendChild(el); labels.set(id, el); }
  return el;
}
function texto(el, html) { if (el._t !== html) { el.innerHTML = html; el._t = html; } }
function rotulos() {
  if (!capa) return;
  const vivos = new Set(), key = appState.scenario;
  const puestos = [];   // rectángulos ya ocupados (px): las nubes primero, los ambientes los esquivan
  if (nubes() && carbono.rotulos) {
    for (const id in carbono.info) {
      const inf = carbono.info[id];
      if (!inf.visible || (drag && drag.id === id)) continue;
      const s = enPantalla(inf);
      if (!s) continue;
      vivos.add(id);
      const el = rotulo(id, "poliniz-rotulo carbono-rotulo");
      el.classList.toggle("ancla", id !== "cursor");
      const cul = inf.dom ? cultivoDe(key, inf.dom) : null;
      const sub = inf.dom ? `mayormente ${nombre(CARBONO, inf.dom, cul)}` : "";
      const r = inf.r;
      texto(el, `<b class="${r > 0.05 ? "cap" : r < -0.05 ? "em" : ""}">${fmtTasa(r)}</b> ${UNI}<br><span>${sub}</span>`);
      el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.yb + 6)}px) translateX(-50%)`;
      puestos.push({ x: s.x - el.offsetWidth / 2, y: s.yb + 6, w: el.offsetWidth, h: el.offsetHeight });
    }
  }
  if (carbono.on && carbono.ambientes && carbono.etiquetas && carbono.etiquetas[key]) {
    const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight;
    carbono.etiquetas[key].forEach((et, idx) => {   // un rótulo por mancha del ambiente, en los tres modos (dueño 2026-12-15)
      const cul = cultivoDe(key, et.cls), r = tasaCO2(CARBONO, et.cls, cul);
      if (Math.abs(r) < 1e-6) return;
      const p = map.project(et.lngLat);
      if (p.x < -60 || p.y < -30 || p.x > W + 60 || p.y > H + 30) return;
      const id = et.principal ? "amb-" + et.cls : "amb-" + et.cls + "-" + idx;
      vivos.add(id);
      const el = rotulo(id, "carbono-amb");
      el.classList.toggle("em", r < 0);
      const n = nombre(CARBONO, et.cls, cul);
      texto(el, `${n[0].toUpperCase() + n.slice(1)} · <b>${fmtTasa(r)}</b>`);
      // sin pisar a los rótulos ya puestos (dos corredores que se cruzan tienen su punto más adentro en el cruce); los extra
      // (otras manchas del mismo ambiente) no se corren: si se pisan con otro, no se muestran (en la vista de lejos quedan los principales)
      const w = el.offsetWidth, h = el.offsetHeight;
      let x = p.x - w / 2, y = p.y - h / 2;
      const pisa = () => puestos.some(q => x < q.x + q.w && q.x < x + w && y < q.y + q.h + 2 && q.y < y + h + 2);
      if (!et.principal && pisa()) { vivos.delete(id); return; }
      for (let k = 0; k < 6 && pisa(); k++) y += h + 3;
      puestos.push({ x, y, w, h });
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    });
  }
  for (const [id, el] of labels) if (!vivos.has(id)) { el.remove(); labels.delete(id); }
}

armar();
armarEventos();
on("carbono", pintar);
on("cultivos", pintar);
on("scenario", pintar);
on("poliniz", p => { if (p.on && carbono.on) setCarbono(false); });   // excluyentes (sin tocar el código de polinizadores)
