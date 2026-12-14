/* ============ UI de la tokenización de naturaleza ============
   Botón Ⓣ (controles de vuelo), sección "Custodia de naturaleza" del panel y ficha (popup) de cada cuadrícula.
   La grilla la dibuja render/systems/token.js; claves, conteos y datos de demostración: token/grid.js.
   Con la tokenización prendida (state.tokenMode) el clic sobre un parche o corredor abre la ficha de la cuadrícula en vez de
   la de la unidad (marca e.tkCell, que map/interact.js respeta); fuera de ellos sigue la ficha de siempre. Apagada no hay oyentes de mousemove ni costo de render. */
import { CLASS_META, TOKEN } from "../core/config.js?v=20261120";
import { emit, on } from "../core/events.js?v=20261120";
import { pointInPolygon, ringBBox } from "../core/geo.js?v=20261120";
import { state } from "../core/state.js?v=20261120";
import { map } from "../map/style.js?v=20261120";
import { host } from "../render/host.js?v=20261120";
import token from "../render/systems/token.js?v=20261120";
import { countCells, demoCell } from "../token/grid.js?v=20261120";

const nf = (v, d = 0) => v.toLocaleString("es-AR", { maximumFractionDigits: d, minimumFractionDigits: d });
const btn = document.getElementById("btn-token");
let section = null, popup = null, hoverKey = "", counts = null, polys = null;

/* ---------- polígonos tokenizables por escenario (con caja para filtrar rápido en el hover) ---------- */
function natPolys(key) {
  polys = polys || {};
  if (polys[key]) return polys[key];
  const out = [];
  for (const f of state.data[key].features) {
    if (!TOKEN.classes.includes(f.properties._cls)) continue;
    for (const poly of f.geometry.coordinates) out.push({ f, poly, bb: ringBBox(poly[0]) });
  }
  return (polys[key] = out);
}
function hitAt(lon, lat, key = state.scenario) {
  for (const it of natPolys(key)) {
    const [x0, y0, x1, y1] = it.bb;
    if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
    if (pointInPolygon([lon, lat], it.poly)) return it;
  }
  return null;
}

/* Fracción de la cuadrícula que cae dentro de la unidad (6×6 muestras): en los bordes la cuadrícula queda recortada. */
function cellShare(i, j, it) {
  const fr = token.frame, n = 6, ctx = host.ctx;
  let inside = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    const e = (i - fr.base[0] + (a + 0.5) / n) * fr.cellM, nn = (j - fr.base[1] + (b + 0.5) / n) * fr.cellM;
    const [lo, la] = ctx.toLngLat(...fr.toSceneLocal(e, nn));
    if (pointInPolygon([lo, la], it.poly)) inside++;
  }
  return inside / (n * n);
}

/* ---------- conteos para el panel (una vez por escenario) ---------- */
function getCounts() {
  if (counts) return counts;
  const t = performance.now();
  counts = {};
  for (const k of ["inicial", "multi"]) counts[k] = countCells(token.frame, state.data[k], TOKEN.classes, host.ctx.toScene);
  counts.ms = Math.round(performance.now() - t);
  return counts;
}

/* ---------- sección del panel ---------- */
function armarSeccion() {
  if (section) return;
  section = document.createElement("div");
  section.className = "panel-section";
  section.id = "token-section";
  section.hidden = true;
  document.getElementById("scenario-desc").after(section);
}

function pintarSeccion() {
  if (!section) return;
  section.hidden = !state.tokenMode;
  if (!state.tokenMode) return;
  const c = getCounts(), cur = c[state.scenario], ha = n => n * TOKEN.cellM * TOKEN.cellM / 10000;
  const filas = TOKEN.states.map((s, k) => {
    const n = cur.byState[k], pct = cur.total ? Math.round(n / cur.total * 100) : 0;
    return `<li><span class="chip" style="background:${s.color}"></span>${s.label}<span class="tk-n">${nf(n)}<small>${pct}%</small></span></li>`;
  }).join("");
  const custodiaHa = ha(cur.byState[TOKEN.states.findIndex(s => s.id === "custodia")]);
  section.innerHTML = `
    <h3><span class="tk-ico" aria-hidden="true">T</span>Custodia de naturaleza</h3>
    <p class="tk-intro">Los parches y corredores se dividen en cuadrículas de ${TOKEN.cellM} × ${TOKEN.cellM} m, cada una con una clave única
      de la grilla mundial MGRS. Cada cuadrícula es un activo de naturaleza que se puede tokenizar y dar en custodia.</p>
    <div class="impact-row tk-row">
      <div class="impact-box"><span class="impact-label">Cuadrículas hoy</span><span class="impact-value">${nf(c.inicial.total)}</span></div>
      <div class="impact-arrow">→</div>
      <div class="impact-box highlight"><span class="impact-label">Con diseño</span><span class="impact-value">${nf(c.multi.total)}</span></div>
    </div>
    <p class="tk-sub">${state.scenario === "inicial" ? "Paisaje actual" : "Paisaje multifuncional"} · ${nf(ha(cur.total), 1)} ha tokenizables</p>
    <ul class="tk-estados">${filas}</ul>
    <p class="tk-sub">${nf(custodiaHa, 1)} ha ya en custodia. Tocá una cuadrícula para ver su ficha.</p>
    <p class="tk-demo">Datos de demostración: ilustran la plataforma, no son un registro ni una oferta.</p>`;
}

/* ---------- ficha de la cuadrícula ---------- */
function fichaHTML(d, it, share) {
  const cls = it.f.properties._cls, meta = CLASS_META[cls] || CLASS_META.otros;
  const elemento = it.f.properties.elemento || it.f.properties.Elemento || it.f.properties.ELEMENTO || "";
  const m2 = Math.round(share * TOKEN.cellM * TOKEN.cellM);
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
        <dt>Superficie</dt><dd>${m2} m²${share < 0.98 ? " (borde de la unidad)" : ""}</dd>
        <dt>Lote</dt><dd>${d.lote} · ${TOKEN.lotCells}×${TOKEN.lotCells} cuadrículas</dd>
        <dt>Custodio</dt><dd>${d.custodio}</dd>
      </dl>
      <div class="tk-kpis">
        <div><b>${nf(d.carbono * share, 2)}</b><span>t CO₂e<br>almacenadas</span></div>
        <div><b>${d.biodiv}</b><span>índice de<br>biodiversidad</span></div>
        <div><b>${d.cobertura}%</b><span>cobertura<br>vegetal</span></div>
      </div>
      <dl class="tk-dl">
        <dt>Captura anual</dt><dd>${nf(d.captura * share, 3)} t CO₂e</dd>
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
  const [i, j] = token.frame.cellAt(lng, lat);
  const d = demoCell(token.frame, i, j, it.f.properties._cls);
  token.setSelected([i, j]);
  // el popup se ancla en el centro de la cuadrícula (no en el punto del clic): se lee como la ficha de esa cuadrícula
  const fr = token.frame;
  const [clo, cla] = host.ctx.toLngLat(...fr.toSceneLocal((i - fr.base[0] + 0.5) * fr.cellM, (j - fr.base[1] + 0.5) * fr.cellM));
  popup = new maplibregl.Popup({ closeButton: true, maxWidth: "300px", className: "tk-popup" })
    .setLngLat([clo, cla])
    .setHTML(fichaHTML(d, it, cellShare(i, j, it)))
    .addTo(map);
  const p = popup;
  p.on("close", () => { if (popup === p) { popup = null; token.setSelected(null); map.triggerRepaint(); } });
  map.triggerRepaint();
}

function onMove(e) {
  const { lng, lat } = e.lngLat, it = hitAt(lng, lat);
  const c = it ? token.frame.cellAt(lng, lat) : null, k = c ? c.join(",") : "";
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
  btn.classList.toggle("active", on_);
  btn.setAttribute("aria-pressed", String(on_));
  if (on_) {
    token.setActive(true);
    map.on("mousemove", onMove);
    map.getCanvas().addEventListener("mouseleave", onLeave);
    if (!window.matchMedia("(max-width: 830px)").matches) document.getElementById("panel").classList.remove("collapsed");   // en el celular el panel tapa medio mapa: se abre con ☰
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
btn.addEventListener("click", () => setTokenMode(!state.tokenMode));
map.on("click", onClick);
on("scenario", () => {
  if (!state.tokenMode) return;
  if (popup) { popup.remove(); popup = null; }
  token.setSelected(null); hoverKey = ""; token.setHover(null);
  pintarSeccion();
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && popup) popup.remove(); });
