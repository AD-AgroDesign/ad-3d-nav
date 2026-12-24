/* ============ UI de la tokenización de naturaleza ============
   Botón Ⓣ en la barra (par de la Ⓒ de carbono) con su panel propio #token-panel, exclusivo con los demás (paneles-ui.js), y
   ficha (popup) de cada cuadrícula. La primera vez que se abre el panel la cuadrícula se prende sola; después manda el interruptor
   "Mostrar cuadrícula" (prendida con el panel cerrado: puntito dorado en el botón, como carbono y polinizadores).
   Excluyente con las nubes de carbono y polinizadores (las tres usan el clic sobre el mapa): prender una apaga la otra.
   Solo sobre el Paisaje Multifuncional (dueño, 2026-12-14): prenderla conmuta a ese paisaje; volver al Actual la apaga.
   El carbono de la ficha y del panel sale de las tasas del simulador de carbono (grid.capturaCelda).
   La grilla la dibuja render/systems/token.js; claves, conteos y datos de demostración: token/grid.js.
   Con la tokenización prendida (state.tokenMode) el clic sobre un parche o corredor abre la ficha de la cuadrícula en vez de
   la de la unidad (marca e.tkCell, que map/interact.js respeta); fuera de ellos sigue la ficha de siempre. Apagada no hay oyentes de mousemove ni costo de render. */
import { CLASS_META, TOKEN } from "../core/config.js?v=20261254";
import { emit, on } from "../core/events.js?v=20261254";
import { state } from "../core/state.js?v=20261254";
import { map } from "../map/style.js?v=20261254";
import { host } from "../render/host.js?v=20261254";
import token from "../render/systems/token.js?v=20261254";
import { capturaCelda, demoCell } from "../token/grid.js?v=20261254";
import { setScenario } from "../map/scenario.js?v=20261254";
import { carbono, setCarbono } from "../carbono/state.js?v=20261254";
import { poliniz, setPoliniz } from "../poliniz/state.js?v=20261254";
import { registrarPanel } from "./paneles-ui.js?v=20261254";

const nf = (v, d = 0) => v.toLocaleString("es-AR", { maximumFractionDigits: d, minimumFractionDigits: d });
const btn = document.getElementById("btn-token");
const panel = document.getElementById("token-panel");
let section = null, cuerpo = null, sw = null, popup = null, hoverKey = "", autoHecho = false;

/* ---------- cuadrícula bajo un punto ----------
   Cuenta toda cuadrícula que toca un parche o corredor, aunque el punto caiga sobre el cultivo (se dibujan completas):
   se busca en el conjunto de render/systems/token.js. Devuelve { i, j, f, share } o null. */
function hitAt(lon, lat, key = "multi") {
  const [i, j] = token.frame.cellAt(lon, lat), c = token.cells(key).cells.get(i + "," + j);
  return c ? { i, j, f: state.data[key].features[c.fi], share: c.share } : null;
}

/* ---------- resumen para el panel (una vez: solo el Paisaje Multifuncional) ---------- */
let resumen = null;
function getResumen() {
  if (resumen) return resumen;
  const c = token.cells("multi"), feats = state.data.multi.features;
  let capt = 0;
  for (const x of c.cells.values()) capt += capturaCelda(feats[x.fi].properties._cls, x.share);
  return (resumen = { ...c, capt });
}

/* ---------- sección del panel ---------- */
function armarSeccion() {
  if (section) return;
  section = document.createElement("div");
  section.className = "panel-section";
  section.id = "token-section";
  section.innerHTML =
    '<div class="tk-fila"><span id="token-label">Mostrar cuadrícula</span>' +
    '<button type="button" id="token-sw" class="tk-sw" role="switch" aria-checked="false" aria-labelledby="token-label"><span class="tk-knob"></span></button></div>' +
    '<div id="token-cuerpo"></div>';
  sw = section.querySelector("#token-sw");
  cuerpo = section.querySelector("#token-cuerpo");
  sw.addEventListener("click", () => setTokenMode(!state.tokenMode));
  panel.append(section);
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("token-panel-close") });
  // registrarPanel ya abrió/cerró el panel (su oyente va primero): la primera apertura prende la cuadrícula
  btn.addEventListener("click", () => {
    if (!panel.classList.contains("collapsed") && !autoHecho) { autoHecho = true; if (!state.tokenMode) setTokenMode(true); }
  });
}

function pintarSeccion() {
  if (!section) return;
  sw.setAttribute("aria-checked", String(state.tokenMode));
  btn.classList.toggle("token-prendido", state.tokenMode);   // puntito dorado: prendida con el panel cerrado
  if (!state.tokenMode) {
    cuerpo.innerHTML = `<p class="tk-intro">Los parches y corredores del diseño multifuncional se dividen en cuadrículas de
      ${TOKEN.cellM} × ${TOKEN.cellM} m con una clave única cada una. Prendé la cuadrícula para verlas sobre el mapa${state.scenario === "multi" ? "" :
      ": el visor pasa al Paisaje Multifuncional, el único donde existe"}.</p><p class="tk-demo">Datos de demostración</p>`;
    return;
  }
  const cur = getResumen(), ha = n => n * TOKEN.cellM * TOKEN.cellM / 10000;
  const filas = TOKEN.states.map((s, k) => {
    const n = cur.byState[k], pct = cur.total ? Math.round(n / cur.total * 100) : 0;
    return `<li><span class="chip" style="background:${s.color}"></span>${s.label}<span class="tk-n">${nf(n)}<small>${pct}%</small></span></li>`;
  }).join("");
  const custodiaHa = ha(cur.byState[TOKEN.states.findIndex(s => s.id === "custodia")]);
  cuerpo.innerHTML = `
    <p class="tk-intro">Los parches y corredores del diseño multifuncional se dividen en cuadrículas de ${TOKEN.cellM} × ${TOKEN.cellM} m,
      cada una con una clave única de la grilla mundial MGRS. Cada cuadrícula es un activo de naturaleza que se puede tokenizar y dar en custodia.</p>
    <div class="impact-row tk-row">
      <div class="impact-box"><span class="impact-label">Cuadrículas</span><span class="impact-value">${nf(cur.total)}</span></div>
      <div class="impact-box"><span class="impact-label">Superficie</span><span class="impact-value">${nf(ha(cur.total), 1)}<small> ha</small></span></div>
    </div>
    <div class="impact-box highlight tk-capt"><span class="impact-label">Captura de carbono</span>
      <span class="impact-value">${nf(cur.capt, 1)}<small> t CO₂e/año</small></span>
      <span class="tk-capt-nota">con las tasas del simulador de carbono</span></div>
    <ul class="tk-estados">${filas}</ul>
    <p class="tk-sub">${nf(custodiaHa, 1)} ha ya en custodia. Tocá una cuadrícula para ver su ficha.</p>
    <p class="tk-demo">Datos de demostración: ilustran la plataforma, no son un registro ni una oferta.</p>`;
}

/* ---------- ficha de la cuadrícula ---------- */
function fichaHTML(d, it) {
  const share = it.share;
  const cls = it.f.properties._cls, meta = CLASS_META[cls] || CLASS_META.otros;
  const elemento = it.f.properties.elemento || it.f.properties.Elemento || it.f.properties.ELEMENTO || "";
  const m2 = TOKEN.cellM * TOKEN.cellM, cellHa = m2 / 10000;
  return `
    <div class="tk-pop">
      <div class="tk-pop-head">
        <span class="tk-ico" aria-hidden="true">T</span>
        <div><div class="popup-sub">Cuadrícula de naturaleza</div><div class="tk-key">${d.key}</div></div>
      </div>
      <div class="tk-estado" style="--tk:${d.estado.color}"><span></span>${d.estado.label}${d.desde ? ` · desde ${d.desde}` : ""}</div>
      <dl class="tk-dl">
        <dt>Token</dt><dd class="tk-mono">${d.token}</dd>
        <dt>Unidad</dt><dd>${meta.label}${elemento ? ` · ${elemento}` : ""}</dd>
        <dt>Superficie</dt><dd>${m2} m²</dd>
        ${share < 0.98 ? `<dt>Naturaleza</dt><dd>${Math.max(1, Math.round(share * 100))} % (borde de la unidad)</dd>` : ""}
        <dt>Lote</dt><dd>${d.lote} · ${TOKEN.lotCells}×${TOKEN.lotCells} cuadrículas</dd>
        <dt>Custodio</dt><dd>${d.custodio}</dd>
      </dl>
      <div class="tk-kpis">
        <div><b>${nf(d.tasa * cellHa * share, 3)}</b><span>t CO₂e<br>por año</span></div>
        <div><b>${d.biodiv}</b><span>índice de<br>biodiversidad</span></div>
        <div><b>${d.cobertura}%</b><span>cobertura<br>vegetal</span></div>
      </div>
      <dl class="tk-dl">
        <dt>Tasa del ambiente</dt><dd>${nf(d.tasa, 2)} t CO₂e/ha·año</dd>
        <dt>Especies registradas</dt><dd>${d.especies}</dd>
        <dt>Último monitoreo</dt><dd>${d.monitoreo.split("-").reverse().join("/")}</dd>
        <dt>Custodia anual</dt><dd class="tk-gold">USD ${nf(d.valor * share, 2)}</dd>
      </dl>
      <div class="tk-demo">Datos de demostración</div>
    </div>`;
}

function onClick(e) {
  if (!state.tokenMode) return;
  const { lng, lat } = e.lngLat, it = hitAt(lng, lat);
  if (popup) { popup.remove(); popup = null; }
  if (!it) { token.setSelected(null); map.triggerRepaint(); return; }   // fuera de parches y corredores: sigue la ficha de la unidad (interact.js)
  /* MapLibre pasa el MISMO evento a todos los oyentes y éste se registra antes que el de interact.js (al importar el módulo,
     antes de armar las capas): la marca le avisa que este clic ya tiene ficha. */
  e.tkCell = true;
  const { i, j } = it;
  const d = demoCell(token.frame, i, j, it.f.properties._cls);
  token.setSelected([i, j]);
  // el popup se ancla en el centro de la cuadrícula (no en el punto del clic): se lee como la ficha de esa cuadrícula
  const fr = token.frame;
  const [clo, cla] = host.ctx.toLngLat(...fr.toSceneLocal((i - fr.base[0] + 0.5) * fr.cellM, (j - fr.base[1] + 0.5) * fr.cellM));
  popup = new maplibregl.Popup({ closeButton: true, maxWidth: "300px", className: "tk-popup" })
    .setLngLat([clo, cla])
    .setHTML(fichaHTML(d, it))
    .addTo(map);
  const p = popup;
  /* La ficha es alta: si no entra en pantalla (bajo el header, sobre el borde inferior) el mapa se corre lo justo, con animación */
  const r = p.getElement().getBoundingClientRect(), top = document.getElementById("topbar").offsetHeight + 8;
  const W = window.innerWidth - 8, H = window.innerHeight - 40;   // abajo queda la atribución del mapa
  const dy = r.bottom > H ? Math.min(r.bottom - H, r.top - top) : r.top < top ? r.top - top : 0;
  const dx = r.right > W ? r.right - W : r.left < 8 ? r.left - 8 : 0;
  if (dx || dy) map.panBy([dx, dy], { duration: 350 });
  p.on("close", () => { if (popup === p) { popup = null; token.setSelected(null); map.triggerRepaint(); } });
  map.triggerRepaint();
}

function onMove(e) {
  const { lng, lat } = e.lngLat, it = hitAt(lng, lat);
  const c = it ? [it.i, it.j] : null, k = c ? c.join(",") : "";
  map.getCanvas().style.cursor = it ? "pointer" : "";
  if (k === hoverKey) return;
  hoverKey = k;
  token.setHover(c);
  map.triggerRepaint();
}
function onLeave() { if (hoverKey) { hoverKey = ""; token.setHover(null); map.getCanvas().style.cursor = ""; map.triggerRepaint(); } }

/* ---------- prender / apagar ---------- */
export function setTokenMode(on_) {
  on_ = !!on_;
  if (on_ === state.tokenMode || !token.frame) return;
  state.tokenMode = on_;
  if (on_) {
    if (poliniz.on) setPoliniz(false);   // excluyentes: las nubes también usan el clic sobre el mapa
    if (carbono.on) setCarbono(false);
    if (state.scenario !== "multi") setScenario("multi");   // solo existe sobre el Paisaje Multifuncional
    token.setActive(true);
    map.on("mousemove", onMove);
    map.getCanvas().addEventListener("mouseleave", onLeave);
  } else {
    token.setActive(false);
    map.off("mousemove", onMove);
    map.getCanvas().removeEventListener("mouseleave", onLeave);
    onLeave(); map.getCanvas().style.cursor = "";
    if (popup) { popup.remove(); popup = null; }
    token.setSelected(null);
  }
  pintarSeccion();
  map.triggerRepaint();
  emit("token", { active: on_ });
}

armarSeccion();
pintarSeccion();
on("poliniz", p => { if (p.on && state.tokenMode) setTokenMode(false); });
on("carbono", c => { if (c.on && state.tokenMode) setTokenMode(false); });
map.on("click", onClick);
on("scenario", ({ key }) => {
  if (key !== "multi") { if (state.tokenMode) setTokenMode(false); else pintarSeccion(); return; }   // al Paisaje Actual: se apaga
  if (!state.tokenMode) { pintarSeccion(); return; }
  if (popup) { popup.remove(); popup = null; }
  token.setSelected(null); hoverKey = ""; token.setHover(null);
  pintarSeccion();
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && popup) popup.remove(); });
