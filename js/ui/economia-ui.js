/* ============ Panel e interacción del "Simulador económico" ============
   Plan: docs/economia/PLAN.md. Panel propio (#economia-panel, botón #btn-economia con el $ en un círculo), exclusivo con los demás
   (paneles-ui.js). Solo DOM y eventos: el estado vive en economia/state.js, el cálculo en economia/model.js, el relieve en
   render/systems/economia.js y el bastón con los postes en economia-regla.js.

   Interacción: la de polinizadores y carbono. Un poste sigue al mouse; clic lo deja fijo (hasta 3); arrastrar uno fijo lo mueve; clic sobre
   uno fijo lo quita. Táctil: un toque pone el poste, otro lo mueve, tocar el poste lo deja fijo.
   Excluyente con polinizadores, carbono y custodia: los cuatro usan el mouse sobre el mapa. */
import { ECONOMIA } from "../core/config.js?v=20261256";
import { on } from "../core/events.js?v=20261256";
import { state as appState } from "../core/state.js?v=20261256";
import { map } from "../map/style.js?v=20261256";
import { addPunto, economia, leer, moverPunto, quitarPunto, quitarPuntos, setCursor, setEconomia, setMarea, setNatu } from "../economia/state.js?v=20261256";
import { carbono, setCarbono } from "../carbono/state.js?v=20261256";
import { poliniz, setPoliniz } from "../poliniz/state.js?v=20261256";
import { setTokenMode } from "./token-ui.js?v=20261256";
import { armarRegla, dibujar, num, posteEn } from "./economia-regla.js?v=20261256";
import { registrarPanel } from "./paneles-ui.js?v=20261256";

const D = ECONOMIA.deslizadores, N = ECONOMIA.naturaleza, C = ECONOMIA.colores;
const NOTA = `Simulación ilustrativa. No es un estudio económico: los rindes y los costos son teóricos (promedio de ${ECONOMIA.rinde} qq/ha y costos de ` +
  `${ECONOMIA.costos.insumos + ECONOMIA.costos.alquiler} qq/ha, iguales en todo el campo). Las hectáreas que pasan a naturaleza dejan de rendir y también de tener costos; ` +
  "no se cuenta la implantación.";
const CLAVE = "La altura es el rinde de cada lugar, no la topografía. El plano violeta es el rinde de indiferencia: lo que asoma gana; lo que queda abajo no cubre sus costos.";
const AYUDA = {
  mouse: ["Mové el mouse: el poste te sigue.", `Clic: lo deja fijo (hasta ${ECONOMIA.maxPuntos}).`, "Arrastrá uno fijo para moverlo; clic sobre él, lo quita.", "Tocá el bastón de la esquina: amplía la regla."],
  tactil: ["Tocá el campo: pone o mueve el poste.", `Tocá el poste: lo deja fijo (hasta ${ECONOMIA.maxPuntos}).`, "Tocá uno fijo: lo quita.", "Tocá el bastón de la esquina: amplía la regla."]
};
const NOMBRES = { precio: "Precio del grano", insumos: "Insumos y labores", alquiler: "Alquiler" };
let btn, sw, cuerpo, estado, natSw, quitar, tactil = matchMedia("(hover: none)").matches, drag = null, suprimirClic = false;
const $ = id => document.getElementById(id);
const pct = v => v === 0 ? "igual" : (v > 0 ? "+" : "−") + Math.abs(v) + " %";
const ent = v => Math.round(v).toLocaleString("es-AR");
const conSigno = v => (v > 0.5 ? "+" : v < -0.5 ? "−" : "") + ent(Math.abs(v));

function armar() {
  const panel = $("economia-panel");
  if (!panel || $("economia-section")) return;
  const interruptor = (id, texto) => `<div class="poliniz-fila"><span id="${id}-label">${texto}</span><button type="button" id="${id}" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="${id}-label"><span class="poliniz-knob"></span></button></div>`;
  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "economia-section";
  sec.innerHTML = interruptor("economia-sw", "Simular la marea") +
    '<div id="economia-cuerpo" hidden><p id="economia-estado" role="status" hidden></p>' +
    '<h3>Mové la marea</h3>' +
    Object.keys(D).map(k => `<div class="eco-desl"><div><label for="eco-${k}">${NOMBRES[k]}</label><b id="eco-${k}-val"></b></div><input type="range" id="eco-${k}" min="${D[k].min}" max="${D[k].max}" step="${D[k].step}" value="0"></div>`).join("") +
    '<div class="eco-ind"><span>Rinde de indiferencia</span><b id="eco-ind-val"></b></div>' +
    '<button type="button" id="eco-volver" class="eco-boton">Volver a la referencia</button>' +
    `<div class="eco-nat">${interruptor("eco-nat-sw", "Efecto de la naturaleza cercana")}<p>Hasta +${Math.round(N.max * 100)} % de rinde al lado de los corredores y parches nuevos, que baja hasta cero a los ${N.hastaM} m. Valor teórico; cambia según el cultivo.</p></div>` +
    '<div id="eco-kpi"></div>' +
    `<ul class="eco-leyenda"><li><i style="background:${C.gana}"></i>Gana</li><li><i style="background:${C.bajo}"></i>No cubre costos</li><li><i style="background:${C.naturaleza}"></i>Naturaleza</li></ul>` +
    `<p class="eco-clave">${CLAVE}</p><ul id="eco-ayuda"></ul><button type="button" id="eco-quitar" class="eco-boton">Quitar postes fijos</button></div>` +
    `<p class="carbono-nota">${NOTA} <span id="eco-fuente"></span></p>`;
  panel.append(sec);
  sw = $("economia-sw"); cuerpo = $("economia-cuerpo"); estado = $("economia-estado"); natSw = $("eco-nat-sw"); quitar = $("eco-quitar");
  sw.addEventListener("click", () => prender(!economia.on));
  natSw.addEventListener("click", () => setNatu(!economia.natu));
  quitar.addEventListener("click", quitarPuntos);
  $("eco-volver").addEventListener("click", () => setMarea({ precio: 0, insumos: 0, alquiler: 0 }));
  for (const k in D) $("eco-" + k).addEventListener("input", e => setMarea({ [k]: +e.target.value }));
  btn = $("btn-economia");
  registrarPanel(panel, { boton: btn, cerrar: $("economia-panel-close") });
  armarRegla();
  document.addEventListener("transitionend", e => { if (e.target.matches && e.target.matches("aside")) dibujar(); });   // un panel que se abre o cierra corre la regla ampliada
  pintar();
}

export function prender(v) {
  if (v) { if (poliniz.on) setPoliniz(false); if (carbono.on) setCarbono(false); if (appState.tokenMode) setTokenMode(false); }
  setEconomia(v);
}

function pintarKpi() {
  const t = economia.tablas, kpi = $("eco-kpi");
  if (!t) { kpi.innerHTML = ""; return; }
  const L = economia.L, a = t.inicial.en(L), m = (economia.natu ? t.multiNat : t.multi).en(L), k = appState.scenario;
  const fila = (n, x, y) => `<tr><th scope="row">${n}</th><td class="${k === "inicial" ? "ve" : ""}">${x}</td><td class="${k === "multi" ? "ve" : ""}">${y}</td></tr>`;
  const cv = economia.conv;
  kpi.innerHTML = '<table><thead><tr><td></td><th scope="col">Actual</th><th scope="col">Multifunc.</th></tr></thead><tbody>' +
    fila("Área agrícola", ent(a.ha) + " ha", ent(m.ha) + " ha") + fila("No cubre costos", ent(a.bajoPct) + " %", ent(m.bajoPct) + " %") +
    fila("Resultado (qq)", conSigno(a.resultado), conSigno(m.resultado)) + "</tbody></table>" +
    (cv && cv.ha > 0.5 ? `<p>El diseño ocupa ${ent(cv.ha)} ha que rinden ${num(cv.rinde)} qq/ha; el resto rinde ${num(cv.resto)}.</p>` : "");
}

function pintar() {
  if (!sw) return;
  const e = economia;
  document.body.classList.toggle("eco-on", e.on);   // el bloque tapa el campo: se esconden los rótulos de otras capas
  sw.setAttribute("aria-checked", String(e.on)); natSw.setAttribute("aria-checked", String(e.natu));
  btn.classList.toggle("carbono-prendido", e.on);
  cuerpo.hidden = !e.on;
  const calc = e.status === "calculando";
  estado.hidden = !calc; estado.textContent = calc ? "Calculando el relieve económico…" : "";
  for (const k in D) { const i = $("eco-" + k); if (+i.value !== e[k]) i.value = e[k]; $(`eco-${k}-val`).textContent = pct(e[k]); i.setAttribute("aria-valuetext", pct(e[k])); }
  $("eco-ind-val").innerHTML = (Math.abs(e.L - e.L0) > 0.04 ? `${num(e.L0)} → ` : "") + `${num(e.L)} qq/ha`;
  $("eco-volver").disabled = !(e.precio || e.insumos || e.alquiler);
  const ay = $("eco-ayuda"), modo = tactil ? "tactil" : "mouse";
  if (ay.dataset.modo !== modo) { ay.dataset.modo = modo; ay.innerHTML = AYUDA[modo].map(t => `<li>${t}</li>`).join(""); }
  quitar.disabled = !e.anchors.length;
  quitar.textContent = "Quitar postes fijos" + (e.anchors.length ? ` (${e.anchors.length})` : "");
  $("eco-fuente").textContent = !e.ready ? "" : e.satelital ? "El relieve sale de la productividad satelital del campo." : "El relieve sale de los macroambientes del diseño.";
  if (!e.on && map) map.getCanvas().style.cursor = "";
  pintarKpi(); dibujar();
}

/* ---------- interacción ---------- */
function armarEventos() {
  if (!map) return;
  const cv = map.getCanvas(), cont = map.getCanvasContainer(), activo = () => economia.on && economia.pick;
  const tipo = t => { if (t !== tactil) { tactil = t; pintar(); } };
  cont.addEventListener("pointerdown", e => tipo(e.pointerType === "touch" || e.pointerType === "pen"), true);
  cont.addEventListener("touchstart", () => tipo(true), { capture: true, passive: true });
  const mover = (e, umbral) => { drag.movido = drag.movido || Math.hypot(e.point.x - drag.x, e.point.y - drag.y) > umbral; if (drag.movido) { const p = economia.pick(e.point.x, e.point.y); if (p) moverPunto(drag.id, p); dibujar(); } };
  const soltar = ms => { if (!drag.movido) quitarPunto(drag.id); drag = null; suprimirClic = true; setTimeout(() => { suprimirClic = false; }, ms); };
  const agarrar = (e, touch) => { const id = posteEn(e.point); if (!id) return false; e.preventDefault(); setCursor(null); drag = { id, x: e.point.x, y: e.point.y, movido: false, touch }; return true; };

  map.on("mousemove", e => {
    if (!activo() || tactil) return;
    if (drag) { mover(e, 4); return; }
    if (e.originalEvent.buttons) return;   // girando o arrastrando el mapa
    const id = posteEn(e.point);
    setCursor(id ? null : economia.pick(e.point.x, e.point.y));
    cv.style.cursor = id ? "grab" : economia.cursor ? "crosshair" : "";
    dibujar();
  });
  cv.addEventListener("mouseleave", () => { if (activo() && !drag && !tactil) { setCursor(null); dibujar(); } });
  map.on("mousedown", e => {
    if (!activo() || e.originalEvent.button !== 0 || !agarrar(e, false)) return;
    cv.style.cursor = "grabbing";
    window.addEventListener("mouseup", () => { if (drag) soltar(0); cv.style.cursor = ""; dibujar(); }, { once: true });
  });
  map.on("touchstart", e => { if (activo() && !(e.points && e.points.length !== 1)) agarrar(e, true); });
  map.on("touchmove", e => { if (drag && drag.touch) mover(e, 8); });
  map.on("touchend", () => { if (drag && drag.touch) { soltar(350); dibujar(); } });
  map.on("click", e => {
    if (!activo()) return;
    if (suprimirClic) { suprimirClic = false; return; }
    if (posteEn(e.point)) return;
    const p = economia.pick(e.point.x, e.point.y);
    if (!p) { if (tactil) { setCursor(null); dibujar(); } return; }
    if (tactil) {
      const c = economia.cursor, g = economia.geo, r = c && leer(c, appState.scenario), u = c && g.pantalla(c.x, g.alto(r.agri ? r.rinde : Math.max(c.y, economia.L)), c.z);
      if (u && Math.hypot(e.point.x - u[0], e.point.y - u[1]) < 26) { setCursor(null); addPunto(c); } else { setCursor(p); dibujar(); }
    } else { setCursor(null); addPunto(p); }
  });
  map.on("render", dibujar);
}

armar();
armarEventos();
on("economia", pintar);
on("scenario", pintar);
for (const n of ["poliniz", "carbono"]) on(n, p => { if (p.on && economia.on) setEconomia(false); });   // excluyentes
on("token", t => { if (t.active && economia.on) setEconomia(false); });
