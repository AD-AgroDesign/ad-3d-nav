/* ============ Panel "Simulador de cultivos" ============
   Panel propio (#cultivos-panel, botón #btn-cultivos de la barra), exclusivo con la tabla, el simulador, Impacto y los ajustes
   (paneles-ui.js). Solo DOM y eventos: el estado vive en cultivos/state.js y el dibujo en render/systems/cultivos.js.
     - Una fila por macroambiente presente en el paisaje multifuncional (cultivos.zonas: no son tres fijos), con el chip y el nombre
       de la leyenda (CLASS_META), la superficie y un desplegable con la estética del de Calidad (ui/quality-dd.js).
     - Los macroambientes solo existen en el Paisaje Multifuncional (decisión del dueño): si el panel se abre o se elige un cultivo
       estando en el Paisaje Actual, se cambia de escenario y se avisa.
     - "Quitar cultivos" vuelve a la vista de siempre. Puntito dorado en el botón si hay cultivos con el panel cerrado. */
import { CLASS_META, CULTIVOS } from "../core/config.js?v=20261218";
import { on } from "../core/events.js?v=20261218";
import { state } from "../core/state.js?v=20261218";
import { setScenario } from "../map/scenario.js?v=20261218";
import { cultivos, hayCultivos, setCultivo, setCultivos } from "../cultivos/state.js?v=20261218";
import { registrarPanel } from "./paneles-ui.js?v=20261218";

const NOTA = "Ilustrativo · no es una simulación agronómica. Cada cultivo se ve en su etapa más reconocible y a su altura real; " +
  "el barbecho, con el rastrojo de la cosecha anterior. Con el simulador de escorrentía prendido, los cultivos bajan al suelo.";
const AVISO = "Los macroambientes existen en el Paisaje Multifuncional: se cambió de escenario.";
const SIN = { v: "", label: "Sin cultivo", color: null };
const OPCIONES = [SIN, ...CULTIVOS.orden.map(k => ({ v: k, label: CULTIVOS.tipos[k].label, color: CULTIVOS.tipos[k].legend }))];
const fmtHa = v => v.toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + " ha";

let panel, btn, lista, vacio, quitar, aviso, armadas = "";
const menus = [];   // { dd, zona, sync, cerrar }

let avisoT = 0;
function irAMulti() {
  if (state.scenario === "multi") return;
  setScenario("multi");
  aviso.hidden = false;
  clearTimeout(avisoT); avisoT = setTimeout(() => { aviso.hidden = true; }, 8000);   // aviso de paso: no ocupa lugar para siempre
}

/* Desplegable de un macroambiente: botón + ul[role=listbox], mismas piezas que el de Calidad (punto, nombre, ✓). */
function desplegable(zona, nombre) {
  const dd = document.createElement("div"); dd.className = "cu-dd";
  const b = document.createElement("button"); b.type = "button"; b.className = "cu-btn";
  b.setAttribute("aria-haspopup", "listbox"); b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-label", "Cultivo de " + nombre);
  const cur = document.createElement("span"); cur.className = "cu-current";
  const caret = document.createElement("span"); caret.className = "dd-caret"; caret.textContent = "▾";
  b.append(cur, caret);
  const menu = document.createElement("ul"); menu.className = "cu-menu"; menu.setAttribute("role", "listbox");
  for (const o of OPCIONES) {
    const li = document.createElement("li"); li.dataset.v = o.v; li.setAttribute("role", "option");
    const dot = document.createElement("span"); dot.className = "dot"; if (o.color) dot.style.background = o.color;
    const nm = document.createElement("span"); nm.className = "dd-name"; nm.textContent = o.label;
    const ck = document.createElement("span"); ck.className = "check"; ck.textContent = "✓";
    li.append(dot, nm, ck);
    li.addEventListener("click", e => { e.stopPropagation(); cerrar(); irAMulti(); setCultivo(zona, o.v || null); });
    menu.appendChild(li);
  }
  dd.append(b, menu);
  const sync = () => {
    const v = cultivos.asignado[zona] || "";
    cur.textContent = (OPCIONES.find(o => o.v === v) || SIN).label;
    dd.classList.toggle("con-cultivo", !!v);
    for (const li of menu.children) { const s = li.dataset.v === v; li.classList.toggle("selected", s); li.setAttribute("aria-selected", String(s)); }
  };
  const cerrar = () => { dd.classList.remove("open"); b.setAttribute("aria-expanded", "false"); };
  b.addEventListener("click", e => {
    e.stopPropagation();
    const abrir = !dd.classList.contains("open");
    for (const m of menus) if (m.dd !== dd) m.cerrar();
    dd.classList.toggle("open", abrir); b.setAttribute("aria-expanded", String(abrir));
    if (abrir) {   // el panel recorta (overflow-y): si el menú no entra debajo del botón y sí arriba, se abre hacia arriba
      // (se mide ya abierto: cerrado es display:none, así no estira el área desplazable del panel y no aparece la barra de scroll)
      // Con 8 opciones el menú puede no entrar ni arriba ni abajo: se abre hacia el lado con más lugar y, si igual no entra, se desplaza
      // por dentro (max-height). Así nunca estira el área desplazable del panel (aparecía la barra de scroll al abrir el de la última fila).
      menu.style.maxHeight = "";
      const pr = panel.getBoundingClientRect(), br = b.getBoundingClientRect(), h = menu.offsetHeight + 10;
      const abajo = pr.bottom - br.bottom, arriba = br.top - pr.top, up = h > abajo && arriba > abajo;
      dd.classList.toggle("arriba", up);
      if (h > (up ? arriba : abajo)) menu.style.maxHeight = Math.max(90, (up ? arriba : abajo) - 12) + "px";
    }
  });
  menus.push({ dd, zona, sync, cerrar });
  sync();
  return dd;
}

function armarFilas() {
  const firma = cultivos.zonas.map(z => z.cls).join(",");
  if (firma === armadas) return;
  armadas = firma;
  lista.innerHTML = ""; menus.length = 0;
  for (const z of cultivos.zonas) {
    const meta = CLASS_META[z.cls] || { label: z.cls, legend: "#9e9e9e" };
    const li = document.createElement("li");
    const chip = document.createElement("span"); chip.className = "chip"; chip.style.background = meta.legend;
    const tx = document.createElement("span"); tx.className = "cu-zona";
    const nm = document.createElement("span"); nm.className = "cu-nombre"; nm.textContent = meta.label;
    const ha = document.createElement("span"); ha.className = "cu-ha"; ha.textContent = fmtHa(z.ha);
    tx.append(nm, ha);
    li.append(chip, tx, desplegable(z.cls, meta.label));
    lista.appendChild(li);
  }
}

function pintar() {
  if (!panel) return;
  armarFilas();
  for (const m of menus) m.sync();
  vacio.hidden = cultivos.zonas.length > 0;
  quitar.hidden = !cultivos.zonas.length;
  quitar.disabled = !hayCultivos();
  if (btn) btn.classList.toggle("cultivos-prendido", hayCultivos());
}

function armar() {
  panel = document.getElementById("cultivos-panel");
  if (!panel || document.getElementById("cultivos-section")) return;
  const sec = document.createElement("div");
  sec.className = "panel-section"; sec.id = "cultivos-section";
  sec.innerHTML =
    '<h3>Cultivo por macroambiente</h3>' +
    '<p id="cultivos-aviso" role="status" hidden></p>' +
    '<p id="cultivos-vacio" hidden>Este campo no tiene macroambientes en el diseño.</p>' +
    '<ul id="cultivos-lista"></ul>' +
    '<button type="button" id="cultivos-quitar" disabled>Quitar cultivos</button>' +
    '<p class="cultivos-nota"></p>';
  lista = sec.querySelector("#cultivos-lista");
  vacio = sec.querySelector("#cultivos-vacio");
  quitar = sec.querySelector("#cultivos-quitar");
  aviso = sec.querySelector("#cultivos-aviso"); aviso.textContent = AVISO;
  sec.querySelector(".cultivos-nota").textContent = NOTA;
  quitar.addEventListener("click", () => setCultivos({}, { reemplazar: true }));
  panel.appendChild(sec);
  btn = document.getElementById("btn-cultivos");
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("cultivos-panel-close") });
  // al abrirse el panel: a Paisaje Multifuncional (ahí están los macroambientes)
  new MutationObserver(() => { if (!panel.classList.contains("collapsed") && cultivos.zonas.length) irAMulti(); })
    .observe(panel, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("click", e => { for (const m of menus) if (!m.dd.contains(e.target)) m.cerrar(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") for (const m of menus) m.cerrar(); });
  pintar();
}

armar();
on("cultivos", pintar);
on("scenario", ({ key }) => { if (key === "inicial" && aviso) aviso.hidden = true; });
