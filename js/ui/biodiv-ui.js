/* ============ Panel "Impacto en la Producción" (programa Biodiversidad, fase A) ============
   Panel propio (#biodiv-panel, botón #btn-biodiv de la barra), exclusivo con la tabla, el simulador y los ajustes (paneles-ui.js),
   igual que el del simulador de escorrentía. Solo DOM y eventos: el estado vive en biodiv/state.js y el cálculo y el dibujo en
   render/systems/biodiv.js.
     - "Opacidad de la capa": opacidad propia, independiente de la "Opacidad del diseño" de la tabla (deshabilitada con la capa apagada).
     - "Bandas | Continuo": cómo se pinta la distancia (bandas de color pleno o degradado verde → amarillo → rojo).
     - "Rótulos de bandas": rango de cada banda sobre el mapa (ui/rotulos-mapa.js), apagado al arrancar.
     - "Mostrar capa": interruptor (patrón de ui/relief-ui.js: button[role=switch][aria-checked]).
     - Leyenda por banda con las hectáreas del escenario visible e indicador que compara SIEMPRE los dos escenarios (hoy → con diseño).
   Se puede prender junto con el simulador: las capas se apilan (decisión del dueño). */
import { BIODIV } from "../core/config.js?v=20261223";
import { on } from "../core/events.js?v=20261223";
import { state } from "../core/state.js?v=20261223";
import { biodiv, setBiodiv, setBiodivOpacity, setBiodivModo, setBiodivRotulos } from "../biodiv/state.js?v=20261223";
import { map } from "../map/style.js?v=20261223";
import { capaRotulos } from "./rotulos-mapa.js?v=20261223";
import { registrarPanel } from "./paneles-ui.js?v=20261223";

const TXT_CALC = "Calculando distancias…";
const NOTA = "Ilustrativo · no es un estudio de biodiversidad. Muestra qué tan lejos queda cada parte del lote de corredores y " +
  "parches. Los polinizadores y los enemigos naturales de las plagas suelen ser más abundantes cerca de esa vegetación y " +
  "disminuir hacia el centro del lote.";

const fmtPct = f => (f * 100).toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + " %";   // una cifra decimal (pedido del dueño)
const fmtHa = v => v.toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + " ha";
const rango = (a, b) => (b === Infinity ? `Más de ${a} m` : `${a} a ${b} m`);
let rotSw, capa, seg, degr, btn, sw, cuerpo, estado, lista, vAntes, vDespues, opSec, opIn, opVal;

function armar() {
  const panel = document.getElementById("biodiv-panel");
  if (!panel || document.getElementById("biodiv-section")) return;
  const o = BIODIV.opacidad, pc = x => Math.round(x * 100);

  opSec = document.createElement("div");
  opSec.className = "panel-section"; opSec.id = "biodiv-opacity-section";
  opSec.innerHTML = '<h3>Opacidad de la capa</h3><div class="opacity-row"><input type="range" id="biodiv-opacity-slider" min="' + pc(o.min) +
    '" max="' + pc(o.max) + '" step="' + pc(o.step) + '" value="' + pc(biodiv.opacity) + '" aria-label="Opacidad de la capa"><span id="biodiv-opacity-val"></span></div>';
  opIn = opSec.querySelector("input"); opVal = opSec.querySelector("#biodiv-opacity-val");
  opIn.addEventListener("input", () => { if (opIn.getAttribute("aria-disabled") === "true") return; setBiodivOpacity(Number(opIn.value) / 100); });

  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "biodiv-section";
  sec.innerHTML =
    '<div id="biodiv-fila"><span id="biodiv-label">Distancia al borde de naturaleza</span>' +
    '<button type="button" id="biodiv-sw" role="switch" aria-checked="false" aria-labelledby="biodiv-label"><span class="biodiv-knob"></span></button></div>' +
    '<div id="biodiv-cuerpo" hidden>' +
    '  <p id="biodiv-estado" role="status" hidden></p>' +
    '  <div id="biodiv-seg" role="group" aria-label="Forma de la escala">' +
    '    <button type="button" class="biodiv-btn" data-modo="bandas">Bandas</button>' +
    '    <button type="button" class="biodiv-btn" data-modo="continuo">Continuo</button>' +
    '  </div>' +
    '  <div id="biodiv-degradado" hidden><div class="biodiv-barra"></div><div class="biodiv-marcas"></div></div>' +
    '  <ul id="biodiv-leyenda"></ul>' +
    '  <div class="poliniz-fila" id="biodiv-rot-fila"><span id="biodiv-rot-label">Rótulos de bandas</span>' +
    '  <button type="button" id="biodiv-rot" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="biodiv-rot-label"><span class="poliniz-knob"></span></button></div>' +
    '  <p class="biodiv-ind-titulo"></p>' +
    '  <div class="impact-row">' +
    '    <div class="impact-box"><span class="impact-label">Hoy</span><span class="impact-value" id="biodiv-antes">–</span></div>' +
    '    <div class="impact-arrow">→</div>' +
    '    <div class="impact-box highlight"><span class="impact-label">Con diseño</span><span class="impact-value" id="biodiv-despues">–</span></div>' +
    '  </div>' +
    '</div>' +
    '<p class="biodiv-nota"></p>';
  sw = sec.querySelector("#biodiv-sw");
  cuerpo = sec.querySelector("#biodiv-cuerpo");
  estado = sec.querySelector("#biodiv-estado");
  lista = sec.querySelector("#biodiv-leyenda");
  vAntes = sec.querySelector("#biodiv-antes");
  vDespues = sec.querySelector("#biodiv-despues");
  sec.querySelector(".biodiv-ind-titulo").textContent = `Superficie agrícola a menos de ${BIODIV.refM} m de vegetación`;
  sec.querySelector(".biodiv-nota").textContent = NOTA;
  sw.addEventListener("click", () => setBiodiv(!biodiv.on));
  rotSw = sec.querySelector("#biodiv-rot");
  rotSw.addEventListener("click", () => setBiodivRotulos(!biodiv.rotulos));
  capa = capaRotulos("biodiv-rotulos", { base: 0, panel: "biodiv-panel" });
  if (map) map.on("render", rotulos);
  seg = sec.querySelector("#biodiv-seg");
  for (const b of seg.querySelectorAll(".biodiv-btn")) b.addEventListener("click", () => setBiodivModo(b.dataset.modo));
  // barra del modo continuo: mismos colores y cortes que el shader (verde en c0, amarillo en c1, rojo desde c2); marcas cada 100 m
  degr = sec.querySelector("#biodiv-degradado");
  const [c0, c1, c2] = BIODIV.continuo, C = BIODIV.colors, pos = m => ((m - c0) / (c2 - c0) * 100).toFixed(2) + "%";
  degr.querySelector(".biodiv-barra").style.background = `linear-gradient(90deg, ${C[0]} 0%, ${C[2]} ${pos(c1)}, ${C[4]} 100%)`;
  const marcas = degr.querySelector(".biodiv-marcas");
  for (let m = c0; m <= c2; m += 100) {
    const s = document.createElement("span");
    s.style.left = pos(m); s.textContent = m === c2 ? `${m}+ m` : m === c0 ? `${m} m` : String(m);
    marcas.appendChild(s);
  }

  panel.append(opSec, sec);
  btn = document.getElementById("btn-biodiv");
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("biodiv-panel-close") });
  pintar();
}

/* Rango de cada banda sobre el mapa, del escenario visible. Prioridad: primero un rótulo de cada banda, después los demás. */
function rotulos() {
  if (!capa) return;
  const items = [], r = biodiv.result && biodiv.result[state.scenario];
  if (biodiv.on && biodiv.rotulos && r && r.etiquetas) {
    const vistos = new Set(), prim = [], resto = [];
    r.etiquetas.forEach((et, i) => (vistos.has(et.band) ? resto : (vistos.add(et.band), prim)).push({ et, i }));
    for (const { et, i } of [...prim, ...resto]) {
      const b = r.bands[et.band]; if (!b) continue;
      items.push({ id: state.scenario + "-" + i, lngLat: et.lngLat, clase: "bd-rotulo",
                   html: `<i style="background:${BIODIV.colors[et.band]}"></i>${rango(b.from, b.to)}` });
    }
  }
  capa.poner(items);
}

function pintar() {
  if (!sw) return;
  sw.setAttribute("aria-checked", String(biodiv.on));
  rotSw.setAttribute("aria-checked", String(biodiv.rotulos));
  if (map) map.triggerRepaint();   // los rótulos se reubican en el próximo "render"
  if (btn) btn.classList.toggle("biodiv-prendido", biodiv.on);   // puntito dorado: prendida con el panel cerrado
  // opacidad: sin capa no hay sobre qué actuar
  const v = String(Math.round(biodiv.opacity * 100));
  if (opIn.value !== v) opIn.value = v;
  opVal.textContent = v + "%";
  opIn.setAttribute("aria-valuetext", v + " por ciento");
  opSec.classList.toggle("biodiv-off", !biodiv.on);
  if (!biodiv.on) { opIn.setAttribute("aria-disabled", "true"); opIn.tabIndex = -1; } else { opIn.removeAttribute("aria-disabled"); opIn.removeAttribute("tabindex"); }

  cuerpo.hidden = !biodiv.on;
  if (!biodiv.on) return;
  const calc = biodiv.status === "calculando" || !biodiv.result;
  estado.hidden = !calc; estado.textContent = calc ? TXT_CALC : "";
  lista.hidden = calc;
  for (const b of seg.querySelectorAll(".biodiv-btn")) b.setAttribute("aria-pressed", String(b.dataset.modo === biodiv.modo));
  degr.hidden = calc || biodiv.modo !== "continuo";
  if (calc) { vAntes.textContent = vDespues.textContent = "–"; return; }
  const r = biodiv.result, act = r[state.scenario] || r.inicial;
  lista.innerHTML = "";
  act.bands.forEach((b, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="chip" style="background:${BIODIV.colors[i]}"></span>${rango(b.from, b.to)}<span class="ha">${fmtHa(b.ha)}</span>`;
    lista.appendChild(li);
  });
  vAntes.textContent = fmtPct(r.inicial.pctRef);
  vDespues.textContent = fmtPct(r.multi.pctRef);
}

armar();
on("biodiv", pintar);
on("scenario", pintar);
