/* ============ Panel: bloque "Biodiversidad" (fase A: distancia al borde vegetado) ============
   Sección propia del panel, debajo de "Impacto del diseño". Solo DOM y eventos: el estado vive en biodiv/state.js y el cálculo
   y el dibujo en render/systems/biodiv.js. Patrón del conmutador: ui/relief-ui.js (button[role=switch][aria-checked]).
   El indicador compara SIEMPRE los dos escenarios (hoy → con diseño); la leyenda muestra las hectáreas del escenario visible. */
import { BIODIV } from "../core/config.js?v=20261201";
import { on } from "../core/events.js?v=20261201";
import { state } from "../core/state.js?v=20261201";
import { biodiv, setBiodiv } from "../biodiv/state.js?v=20261201";

const TXT_CALC = "Calculando distancias…";
const NOTA = "Ilustrativo · no es un estudio de biodiversidad. Muestra qué tan lejos queda cada parte del lote de corredores y " +
  "parches. Los polinizadores y los enemigos naturales de las plagas suelen ser más abundantes cerca de esa vegetación y " +
  "disminuir hacia el centro del lote.";

const fmtPct = f => Math.round(f * 100) + " %";
const fmtHa = v => v.toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + " ha";
const rango = (a, b) => (b === Infinity ? `Más de ${a} m` : `${a} a ${b} m`);
let sw, cuerpo, estado, lista, vAntes, vDespues, etiqueta;

function armar() {
  const impacto = document.getElementById("impact");
  if (!impacto || document.getElementById("biodiv-section")) return;
  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "biodiv-section";
  sec.innerHTML =
    '<h3>Biodiversidad</h3>' +
    '<div id="biodiv-fila"><span id="biodiv-label">Distancia al borde vegetado</span>' +
    '<button type="button" id="biodiv-sw" role="switch" aria-checked="false" aria-labelledby="biodiv-label"><span class="biodiv-knob"></span></button></div>' +
    '<div id="biodiv-cuerpo" hidden>' +
    '  <p id="biodiv-estado" role="status" hidden></p>' +
    '  <ul id="biodiv-leyenda"></ul>' +
    '  <p class="biodiv-ind-titulo" id="biodiv-ind-titulo"></p>' +
    '  <div class="impact-row">' +
    '    <div class="impact-box"><span class="impact-label">Hoy</span><span class="impact-value" id="biodiv-antes">–</span></div>' +
    '    <div class="impact-arrow">→</div>' +
    '    <div class="impact-box highlight"><span class="impact-label">Con diseño</span><span class="impact-value" id="biodiv-despues">–</span></div>' +
    '  </div>' +
    '  <p class="biodiv-nota"></p>' +
    '</div>';
  impacto.after(sec);
  sw = sec.querySelector("#biodiv-sw");
  cuerpo = sec.querySelector("#biodiv-cuerpo");
  estado = sec.querySelector("#biodiv-estado");
  lista = sec.querySelector("#biodiv-leyenda");
  vAntes = sec.querySelector("#biodiv-antes");
  vDespues = sec.querySelector("#biodiv-despues");
  etiqueta = sec.querySelector("#biodiv-ind-titulo");
  etiqueta.textContent = `Superficie agrícola a menos de ${BIODIV.refM} m de vegetación`;
  sec.querySelector(".biodiv-nota").textContent = NOTA;
  sw.addEventListener("click", () => setBiodiv(!biodiv.on));
  pintar();
}

function pintar() {
  if (!sw) return;
  sw.setAttribute("aria-checked", String(biodiv.on));
  cuerpo.hidden = !biodiv.on;
  if (!biodiv.on) return;
  const calc = biodiv.status === "calculando" || !biodiv.result;
  estado.hidden = !calc; estado.textContent = calc ? TXT_CALC : "";
  lista.hidden = calc;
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
