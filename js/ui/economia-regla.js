/* ============ Simulador económico · bastón, regla ampliada y postes ============
   Todo lo que se dibuja encima del mapa (DOM y SVG, sin tocar WebGL), a partir de economia.geo (proyección del sistema de render):
     - bastón: la regla en qq/ha a escala real, parada en una esquina del campo; el blanco marca el rinde de indiferencia. De arranque es
       solo el bastón: la regla ampliada aparece al tocarlo y se cierra con otro toque, con la × o con Escape (dueño, 2026-12-28).
     - postes: uno sigue al mouse y hasta ECONOMIA.maxPuntos quedan fijos; cada uno dice cuánto rinde, cuánto necesita y cuánto gana o pierde.
   Se redibuja en cada cuadro del mapa y al mover el mouse (que no necesita repintar el mapa). */
import { ECONOMIA } from "../core/config.js?v=20261256";
import { state as appState } from "../core/state.js?v=20261256";
import { economia, leer } from "../economia/state.js?v=20261256";

const [Q0, Q1] = ECONOMIA.regla, C = ECONOMIA.colores, ORO = "#ffd873", LILA = "#d9b8f5", NAT = "#a9e07c", CREMA = "#fffaf0", FONDO = "#122018";
export const num = v => (Math.round(v * 10) / 10).toLocaleString("es-AR");
let capa, svg, baston, tarjeta, tarjetaSvg, abierta = false, esquina = 0;
const carteles = new Map();

export function armarRegla() {
  capa = document.createElement("div"); capa.id = "eco-capa"; capa.hidden = true;
  svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("aria-hidden", "true");
  baston = document.createElement("button"); baston.type = "button"; baston.id = "eco-baston"; baston.setAttribute("aria-expanded", "false");
  baston.addEventListener("click", () => abrir(!abierta));
  tarjeta = document.createElement("div"); tarjeta.id = "eco-regla"; tarjeta.hidden = true;
  tarjeta.setAttribute("role", "group"); tarjeta.setAttribute("aria-label", "Regla en quintales por hectárea");
  tarjeta.innerHTML = '<button type="button" id="eco-regla-x" aria-label="Cerrar la regla" title="Cerrar">×</button><div></div>';
  tarjetaSvg = tarjeta.lastChild;
  tarjeta.firstChild.addEventListener("click", () => abrir(false));
  document.addEventListener("keydown", e => { if (e.key === "Escape" && abierta) abrir(false); });
  capa.append(svg, baston, tarjeta);
  (document.getElementById("map") || document.body).appendChild(capa);
}
export function abrir(v) { abierta = !!v; baston.setAttribute("aria-expanded", String(abierta)); dibujar(); }
export const reglaAbierta = () => abierta;

const signo = d => d > 0 ? "Gana" : "Pierde";
const colorDe = r => !r.agri ? (r.natura ? NAT : "#d8d4c8") : r.dif >= 0 ? ORO : LILA;
const linea = (a, b, col, w) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;

/* Lo que tapa el panel abierto, en coordenadas del mapa (null si no hay ninguno). */
function panelAbierto() {
  const p = document.querySelector(".panel-extra:not(.collapsed), #panel:not(.collapsed)"); if (!p) return null;
  const r = p.getBoundingClientRect(), m = document.getElementById("map").getBoundingClientRect();
  return { x0: r.left - m.left, x1: r.right - m.left, y0: r.top - m.top, y1: r.bottom - m.top, w: r.width, h: r.height };
}
/* La esquina del campo más cerca de abajo a la izquierda, a la vista (ni fuera de la pantalla ni debajo del panel); con histéresis para
   que el bastón no salte al girar un poco la vista. */
function elegirEsquina(g, W, H, pan) {
  const libre = p => p[0] > 16 && p[0] < W - 16 && p[1] > 70 && p[1] < H - 40 && !(pan && p[0] > pan.x0 - 16 && p[0] < pan.x1 + 16 && p[1] > pan.y0 - 16 && p[1] < pan.y1 + 16);
  let mejor = esquina, val = -Infinity;
  g.esquinas.forEach((e, i) => { const p = g.pantalla(e[0], g.alto(Q0), e[1]); if (!p) return; const v = p[1] - 0.7 * p[0] + (i === esquina ? 90 : 0) + (libre(p) ? 1e5 : 0); if (v > val) { val = v; mejor = i; } });
  return mejor;
}

export function dibujar() {
  if (!capa) return;
  const g = economia.geo, ver = economia.on && g && g.listo();
  capa.hidden = !ver;
  if (!ver) { if (!economia.on) abierta = false; for (const [id, el] of carteles) { el.remove(); carteles.delete(id); } return; }
  const W = capa.clientWidth, H = capa.clientHeight, L = economia.Lviva, key = appState.scenario;
  let s = "";
  // ---- bastón ----
  const pan = panelAbierto();
  esquina = elegirEsquina(g, W, H, pan);
  const e = g.esquinas[esquina], P = q => g.pantalla(e[0], g.alto(q), e[1]), a = P(Q0), z = P(Q1), m = P(Math.min(Q1, Math.max(Q0, L)));
  baston.hidden = !(a && z && m);
  if (!baston.hidden) {
    const w = abierta ? 8 : 7;
    s += linea(a, z, FONDO, w + 4) + linea(a, m, C.bajo, w) + linea(m, z, C.gana, w) + linea([m[0] - 8, m[1]], [m[0] + 8, m[1]], CREMA, 2.4);
    const x0 = Math.min(a[0], z[0]), x1 = Math.max(a[0], z[0]), alto = Math.max(44, a[1] - z[1] + 16), cx = (x0 + x1) / 2, cy = (a[1] + z[1]) / 2, an = Math.max(34, x1 - x0 + 18);
    Object.assign(baston.style, { left: `${Math.round(cx - an / 2)}px`, top: `${Math.round(cy - alto / 2)}px`, width: `${Math.round(an)}px`, height: `${Math.round(alto)}px` });
    const t = `Rinde de indiferencia: ${num(L)} qq/ha. ${abierta ? "Cerrar" : "Ampliar"} la regla`;
    if (baston.title !== t) { baston.title = t; baston.setAttribute("aria-label", t); }
  }
  // ---- postes ----
  const vivos = new Set(), puestos = [], lecturas = [];
  const lista = economia.anchors.map((p, i) => ({ p, id: p.id, n: i + 1 }));
  if (economia.cursor) lista.push({ p: economia.cursor, id: "cursor", n: 0 });
  for (const { p, id, n } of lista) {
    const r = leer(p, key, L), alto = r.agri ? r.rinde : Math.max(p.y, L);
    const u = g.pantalla(p.x, g.alto(alto), p.z), v = g.pantalla(p.x, g.alto(L), p.z);
    if (!u || !v || u[0] < -40 || u[1] < -40 || u[0] > W + 40 || u[1] > H + 40) continue;
    const col = colorDe(r);
    vivos.add(id);
    if (r.agri) lecturas.push({ r, n, col });
    let el = carteles.get(id);
    if (!el) { el = document.createElement("div"); el.className = "eco-cartel"; capa.insertBefore(el, tarjeta); carteles.set(id, el); }
    el.classList.toggle("fijo", !!n);
    const html = r.agri
      ? `<span>Rinde ${num(r.rinde)} · necesita ${num(r.necesita)}</span><b>${r.dif === 0 ? "En la indiferencia" : `${signo(r.dif)} ${num(Math.abs(r.dif))} qq/ha`}</b>` + (r.extra >= 0.1 ? `<i>+${num(r.extra)} por la naturaleza cercana</i>` : "")
      : `<b>${r.natura ? "Naturaleza" : "Otros usos"}</b><span>fuera de la cuenta</span>`;
    if (el._t !== html) { el.innerHTML = html; el._t = html; }
    el.style.setProperty("--eco", col);
    const w = el.offsetWidth, h = el.offsetHeight, x = Math.min(W - w - 6, Math.max(6, u[0] - w / 2));
    let y = Math.min(u[1], v[1]) - 34 - h;
    for (let k = 0; k < 4; k++) { const q = puestos.find(q => x < q.x + q.w && q.x < x + w && y < q.y + q.h + 4 && q.y < y + h + 4); if (!q) break; y = q.y - h - 6; }
    y = Math.max(6, y);
    puestos.push({ x, y, w, h });
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    s += linea(u, [u[0], y + h], FONDO, 4) + linea(u, [u[0], y + h], CREMA, 1.6);
    if (r.agri) s += linea(u, v, FONDO, 7) + linea(u, v, col, 4.5);   // la distancia a la marea = lo que gana o pierde
    s += `<circle cx="${u[0].toFixed(1)}" cy="${u[1].toFixed(1)}" r="${n ? 9 : 5}" fill="${col}" stroke="${FONDO}" stroke-width="2"/>`;
    if (n) s += `<text x="${u[0].toFixed(1)}" y="${(u[1] + 4.2).toFixed(1)}" text-anchor="middle">${n}</text>`;
  }
  for (const [id, el] of carteles) if (!vivos.has(id)) { el.remove(); carteles.delete(id); }
  svg.innerHTML = s;
  // ---- regla ampliada (a demanda) ----
  tarjeta.hidden = !abierta || baston.hidden || !!(pan && pan.w >= W * 0.6);   // en el celular el panel ocupa media pantalla: la regla espera a que se cierre
  if (!tarjeta.hidden) dibujarTarjeta(L, lecturas, a, z, W, H, pan);
}

function dibujarTarjeta(L, lecturas, a, z, W, H, pan) {
  const AN = 216, y0 = 222, y1 = 24, x = 104, w = 16, Y = q => y0 + (y1 - y0) * (q - Q0) / (Q1 - Q0), yl = Y(Math.min(Q1, Math.max(Q0, L)));
  let t = `<text x="${x + w / 2}" y="13" text-anchor="middle">qq/ha</text><rect x="${x}" y="${y1}" width="${w}" height="${yl - y1}" fill="${C.gana}"/><rect x="${x}" y="${yl}" width="${w}" height="${y0 - yl}" fill="${C.bajo}"/>`;
  for (let q = Q0; q <= Q1; q += 2) {
    const M = (q - Q0) % 8 === 0;
    t += `<path d="M${x - (M ? 8 : 4)} ${Y(q)}h${M ? 8 : 4}" stroke="${CREMA}" stroke-width="${M ? 1.5 : 1}"/>`;
    if (M && Math.abs(Y(q) - yl) > 22) t += `<text x="${x - 12}" y="${Y(q) + 4}" text-anchor="end">${q}</text>`;
  }
  t += `<path d="M${x - 2} ${yl}l-8 -16h-80v32h80z" fill="${CREMA}"/><text class="eco-et" x="50" y="${yl - 2}" text-anchor="middle">Indiferencia</text><text class="eco-et eco-et2" x="50" y="${yl + 12}" text-anchor="middle">${num(L)}</text>`;
  t += `<path d="M${x} ${yl}h${w + 5}" stroke="${CREMA}" stroke-width="2.4"/>`;
  // puntos: los textos se separan si dos rindes son parecidos
  const pts = lecturas.map(l => ({ ...l, y: Y(l.r.rinde) })).sort((p, q) => p.y - q.y);
  let ant = -99; for (const p of pts) { p.yt = Math.max(p.y, ant + 17); ant = p.yt; }
  const pasa = ant - (y0 + 4); if (pasa > 0) for (const p of pts) p.yt -= pasa;
  for (const p of pts) t += `<path d="M${x + w + 2} ${p.y}h4L${x + w + 14} ${p.yt}" stroke="${p.col}" stroke-width="1.6" fill="none"/><circle cx="${x + w + 21}" cy="${p.yt}" r="7.5" fill="${p.col}"/>` +
    (p.n ? `<text class="eco-n" x="${x + w + 21}" y="${p.yt + 4}" text-anchor="middle">${p.n}</text>` : "") + `<text x="${x + w + 33}" y="${p.yt + 4}" style="fill:${p.col};font-weight:700">${p.r.dif === 0 ? "0" : (p.r.dif > 0 ? "+" : "−") + num(Math.abs(p.r.dif))}</text>`;
  tarjetaSvg.innerHTML = `<svg width="${AN}" height="${y0 + 8}" viewBox="0 0 ${AN} ${y0 + 8}" role="img" aria-label="Rinde de indiferencia ${num(L)} qq/ha">${t}</svg><p>La regla arranca en ${Q0}, no en 0.</p>`;
  const tw = tarjeta.offsetWidth, th = tarjeta.offsetHeight, lado = Math.min(a[0], z[0]);
  const izq = pan && pan.w < W * 0.6 ? pan.x1 + 8 : 8;   // no se mete abajo del panel de escritorio
  let tx = lado - tw - 22; if (tx < izq) tx = Math.max(a[0], z[0]) + 22;
  Object.assign(tarjeta.style, { left: `${Math.round(Math.max(8, Math.min(W - tw - 8, tx)))}px`, top: `${Math.round(Math.max(64, Math.min(H - 34 - th, (a[1] + z[1]) / 2 - th / 2)))}px` });
}

/* Poste fijo bajo un punto de la pantalla (para moverlo o quitarlo). */
export function posteEn(pt) {
  const g = economia.geo; if (!g || !g.listo()) return null;
  let mejor = null, dm = 18;
  for (const p of economia.anchors) {
    const r = leer(p, appState.scenario, economia.Lviva), u = g.pantalla(p.x, g.alto(r.agri ? r.rinde : Math.max(p.y, economia.Lviva)), p.z);
    if (!u) continue;
    const d = Math.hypot(pt.x - u[0], pt.y - u[1]);
    if (d < dm) { dm = d; mejor = p.id; }
  }
  return mejor;
}
