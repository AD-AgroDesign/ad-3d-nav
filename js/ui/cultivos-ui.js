/* ============ Panel "Simulador de cultivos" ============
   Panel propio (#cultivos-panel, botón #btn-cultivos de la barra), exclusivo con la tabla, el simulador, Impacto y los ajustes
   (paneles-ui.js). Solo DOM y eventos: el estado vive en cultivos/state.js y el dibujo en render/systems/cultivos.js.
     - Una fila por macroambiente presente en el paisaje multifuncional (cultivos.zonas: no son tres fijos), con el chip y el nombre
       de la leyenda (CLASS_META), la superficie y un desplegable con la estética del de Calidad (ui/quality-dd.js).
     - Los macroambientes solo existen en el Paisaje Multifuncional (decisión del dueño): si el panel se abre o se elige un cultivo
       estando en el Paisaje Actual, se cambia de escenario y se avisa.
     - "Rótulos de cultivos": nombre del cultivo sobre cada lote (ui/rotulos-mapa.js), apagado al arrancar.
     - "Quitar cultivos" vuelve a la vista de siempre. Puntito dorado en el botón si hay cultivos con el panel cerrado. */
import { CLASS_META, CULTIVOS } from "../core/config.js?v=20261255";
import { on } from "../core/events.js?v=20261255";
import { state } from "../core/state.js?v=20261255";
import { setScenario } from "../map/scenario.js?v=20261255";
import { cultivos, hayCultivos, setCultivo, setCultivoRotulos, setCultivos } from "../cultivos/state.js?v=20261255";
import { map } from "../map/style.js?v=20261255";
import { capaRotulos } from "./rotulos-mapa.js?v=20261255";
import { registrarPanel } from "./paneles-ui.js?v=20261255";

const NOTA = "Ilustrativo · no es una simulación agronómica. Cultivos en su etapa más reconocible y a su altura real; " +
  "con la escorrentía prendida bajan al suelo. CS = cultivo de servicio: se siembra en el invierno, en lugar del barbecho, y su rastrojo " +
  "cubre el suelo del cultivo que sigue. Mirá el efecto en el simulador de carbono.";
const AVISO = "Se cambió al Paisaje Multifuncional.";   // corto: una línea, para no estirar el panel
const SIN = { v: "", label: "Sin cultivo", color: null };
const OPCIONES = [SIN, ...CULTIVOS.orden.map(k => ({ v: k, label: CULTIVOS.tipos[k].label, color: CULTIVOS.tipos[k].legend, sub: !!CULTIVOS.tipos[k].base }))];
const fmtHa = v => v.toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + " ha";

let panel, btn, lista, vacio, quitar, aviso, rotSw, capa, armadas = "";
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
    if (o.sub) li.className = "cu-sub";   // CS + cultivo: variante del cultivo de arriba, con sangría
    const dot = document.createElement("span"); dot.className = "dot"; if (o.color) dot.style.background = o.color;
    const nm = document.createElement("span"); nm.className = "dd-name"; nm.textContent = o.label;
    const ck = document.createElement("span"); ck.className = "check"; ck.textContent = "✓";
    li.append(dot, nm, ck);
    li.addEventListener("click", e => { e.stopPropagation(); cerrar(); irAMulti(); setCultivo(zona, o.v || null); });
    menu.appendChild(li);
  }
  dd.append(b);
  menu.classList.add("cu-flota");
  document.body.appendChild(menu);   // flotante sobre la página (position: fixed): no vive dentro del panel desplazable, así no lo estira ni lo hace saltar
  const sync = () => {
    const v = cultivos.asignado[zona] || "";
    cur.textContent = (OPCIONES.find(o => o.v === v) || SIN).label;
    dd.classList.toggle("con-cultivo", !!v);
    for (const li of menu.children) { const s = li.dataset.v === v; li.classList.toggle("selected", s); li.setAttribute("aria-selected", String(s)); }
  };
  const cerrar = () => { dd.classList.remove("open"); menu.classList.remove("open"); b.setAttribute("aria-expanded", "false"); };
  b.addEventListener("click", e => {
    e.stopPropagation();
    const abrir = !dd.classList.contains("open");
    for (const m of menus) if (m.dd !== dd) m.cerrar();
    dd.classList.toggle("open", abrir); menu.classList.toggle("open", abrir); b.setAttribute("aria-expanded", String(abrir));
    if (abrir) {   // debajo del botón si entra en la ventana; si no, arriba; si no entra en ninguno, del lado con más lugar y con scroll propio
      menu.style.maxHeight = ""; menu.style.top = menu.style.bottom = "";
      const br = b.getBoundingClientRect(), vh = window.innerHeight, h = menu.offsetHeight, m = 8;
      const abajo = vh - br.bottom - 6 - m, arriba = br.top - 6 - m, up = h > abajo && arriba > abajo;
      menu.style.right = Math.max(m, window.innerWidth - br.right) + "px";
      if (up) menu.style.bottom = (vh - br.top + 6) + "px"; else menu.style.top = (br.bottom + 6) + "px";
      if (h > (up ? arriba : abajo)) menu.style.maxHeight = Math.max(120, up ? arriba : abajo) + "px";
    }
  });
  menus.push({ dd, menu, zona, sync, cerrar });
  sync();
  return dd;
}

function armarFilas() {
  const firma = cultivos.zonas.map(z => z.cls).join(",");
  if (firma === armadas) return;
  armadas = firma;
  for (const m of menus) m.menu.remove();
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
  rotSw.parentElement.hidden = !cultivos.zonas.length;
  rotSw.setAttribute("aria-checked", String(cultivos.rotulos));
  if (map) map.triggerRepaint();   // los rótulos se reubican en el próximo "render"
  if (btn) btn.classList.toggle("cultivos-prendido", hayCultivos());
}

/* Nombre del cultivo sobre cada lote con cultivo (solo en el Paisaje Multifuncional: ahí están los macroambientes). Prioridad: uno
   por fragmento, de mayor a menor, y después los lugares alternativos, que se usan solo si el principal de ese fragmento no se ve. */
function rotulos() {
  if (!capa) return;
  const items = [];
  if (cultivos.rotulos && state.scenario === "multi") {
    const zs = cultivos.zonas.filter(z => cultivos.asignado[z.cls] && z.etiquetas);
    const n = Math.max(0, ...zs.map(z => z.etiquetas.length));
    for (const principal of [true, false]) for (let i = 0; i < n; i++) for (const z of zs) {
      const et = z.etiquetas[i]; if (!et || et.principal !== principal) continue;
      const t = CULTIVOS.tipos[cultivos.asignado[z.cls]];
      // el fragmento mayor de cada macroambiente (frag 0) no tiene mínimo: de lejos, y en el celular, cada cultivo conserva un rótulo
      items.push({ id: z.cls + "-" + i, lngLat: et.lngLat, grupo: z.cls + "-" + et.frag, ladoM: Math.sqrt(et.ha * 10000), minPx: et.frag ? CULTIVOS.rotulos.minPx : 0, clase: "cu-rotulo", html: `<i style="background:${t.legend}"></i>${t.label}` });
    }
  }
  capa.poner(items);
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
    '<div class="poliniz-fila" id="cultivos-rot-fila"><span id="cultivos-rot-label">Rótulos de cultivos</span>' +
    '<button type="button" id="cultivos-rot" class="poliniz-sw" role="switch" aria-checked="false" aria-labelledby="cultivos-rot-label"><span class="poliniz-knob"></span></button></div>' +
    '<button type="button" id="cultivos-quitar" disabled>Quitar cultivos</button>' +
    '<p class="cultivos-nota"></p>';
  lista = sec.querySelector("#cultivos-lista");
  vacio = sec.querySelector("#cultivos-vacio");
  quitar = sec.querySelector("#cultivos-quitar");
  aviso = sec.querySelector("#cultivos-aviso"); aviso.textContent = AVISO;
  sec.querySelector(".cultivos-nota").textContent = NOTA;
  quitar.addEventListener("click", () => setCultivos({}, { reemplazar: true }));
  rotSw = sec.querySelector("#cultivos-rot");
  rotSw.addEventListener("click", () => setCultivoRotulos(!cultivos.rotulos));
  capa = capaRotulos("cultivos-rotulos", { base: 1, panel: "cultivos-panel" });
  if (map) map.on("render", rotulos);
  panel.appendChild(sec);
  btn = document.getElementById("btn-cultivos");
  registrarPanel(panel, { boton: btn, cerrar: document.getElementById("cultivos-panel-close") });
  // al abrirse el panel: a Paisaje Multifuncional (ahí están los macroambientes)
  new MutationObserver(() => { if (!panel.classList.contains("collapsed") && cultivos.zonas.length) irAMulti(); })
    .observe(panel, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("click", e => { for (const m of menus) if (!m.dd.contains(e.target) && !m.menu.contains(e.target)) m.cerrar(); });
  // el menú flota en posición fija: si el panel se desplaza o cambia la ventana, quedaría despegado del botón → se cierra
  const cerrarTodos = () => { for (const m of menus) m.cerrar(); };
  panel.addEventListener("scroll", cerrarTodos, { passive: true });
  window.addEventListener("resize", cerrarTodos);
  document.addEventListener("keydown", e => { if (e.key === "Escape") for (const m of menus) m.cerrar(); });
  pintar();
}

armar();
on("cultivos", pintar);
on("scenario", ({ key }) => { if (key === "inicial" && aviso) aviso.hidden = true; });
