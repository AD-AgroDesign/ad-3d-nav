/* ============ Sistema de render: simulador de cultivos por macroambiente ============
   Contrato del host: ARQUITECTURA.md §2 (docs/hidro). Diales: CULTIVOS en core/config.js. Plan: docs/cultivos/PLAN.md.

   Qué dibuja: sobre cada macroambiente del paisaje multifuncional al que se le asignó un cultivo, una textura de dosel del cultivo
   (soja, maíz, trigo o girasol en su etapa más reconocible), vista desde arriba, con las hileras orientadas según el eje principal del
   lote (la misma PCA que los surcos de ground.js: es textura de render, no dato GIS). Es una ILUSTRACIÓN.

   Por qué textura y no plantas: un lote de 100 ha de maíz son ~7 millones de plantas. La textura cuesta lo mismo que cualquier capa
   de suelo (1 draw, sin instancias) y, pintada a escala real (hojas, panojas, capítulos, espigas), de cerca se lee como cultivo y de
   lejos se promedia (mipmaps) al color del lote. Variante elegida por el dueño en los bocetos (V2): dosel con relieve falso y
   brillo de viento (docs/cultivos/bocetos/); las plantas 3D cercanas (V3) se descartaron. Etapa 3 (2026-12-09): sorgo, camelina y
   alturas a escala real (dosel elevado + pared de borde con el cultivo de costado; ver "alturas" más abajo).

   Costo cero sin cultivos: build() devuelve un grupo vacío; la malla y los tiles pintados se arman la primera vez que se
   asigna un cultivo. Cambiar el cultivo de un macroambiente solo cambia un uniform (uZoneCrop): no reconstruye nada.

   Malla: los polígonos de los macroambientes triangulados como el suelo (triangulatePoly/refine de ground.js; la geometría GIS no se
   toca), un atributo por vértice con el índice de macroambiente (aZone) y otro con la coordenada del lote en hileras (aRow: m a través
   y a lo largo de la hilera). Relieve vivo con a6Low y normales del relieve atenuadas por uA6K (como el suelo).
   Luz: MeshLambert + chainShader (misma luz, niebla y fundido de escenario que el suelo: patch fog/fade de shaderlib). */
import * as THREE from "three";
import { A4_GROUND, CULTIVOS as CFG } from "../../core/config.js?v=20261255";
import { on } from "../../core/events.js?v=20261255";
import { mulberry32 } from "../../core/geo.js?v=20261255";
import { quality } from "../../core/quality.js?v=20261255";
import { HOME_VIEW, params } from "../../core/state.js?v=20261255";
import { map } from "../../map/style.js?v=20261255";
import { uniforms } from "../lighting.js?v=20261255";
import { idleDriver } from "../idle.js?v=20261255";
import { chainShader } from "./chunks.js?v=20261255";
import { dedupRing, getNoiseTex, refine, triangulatePoly } from "./ground.js?v=20261255";
import { GLSL_DECL, withReliefU } from "../../terrain/terrain.js?v=20261255";
import { cultivos, hayCultivos, setZonas } from "../../cultivos/state.js?v=20261255";
import { getState as runoffState } from "../../hydro/state.js?v=20261255";
import { areaAnillo, puntosInteriores } from "../../carbono/model.js?v=20261255";

const DBG = params.has("qa") || params.has("debug");
const MAXZ = 8;                                  // macroambientes máximos en los uniform arrays
const ORD = CFG.orden;                           // índice de cultivo en el shader = posición en CFG.orden
const NT = ORD.length;                           // largo de los arreglos uniform del shader (uno por cultivo de CFG.orden)
/* Elección por cultivo en GLSL: "ci == 0 ? A[0] : ci == 1 ? A[1] : … : A[NT-1]". Los samplers no se pueden indexar con una variable, y
   así los arreglos uniform quedan con el mismo patrón que los samplers (el largo sale de CFG.orden: sumar un cultivo no toca el shader). */
const sel = f => ORD.map((k, i) => (i < NT - 1 ? "ci == " + i + " ? " : "") + f(k, i)).join(" : ");
const selU = name => sel((k, i) => name + "[" + i + "]");
/* Alturas (opción 1 de los bocetos, elegida por el dueño el 2026-12-09, a escala real): el dosel sube a h·dosel y el contorno de cada lote
   lleva una pared con el cultivo de costado. uAltK (0..1) multiplica las dos alturas: 0 = dosel al ras del suelo, como antes. Se baja a 0
   mientras el simulador de escorrentía está prendido (el agua corre por el suelo del lote y el dosel la taparía; pedido del dueño). Con
   polinizadores y carbono las alturas quedan. ?cultivoalt=0 (solo QA) arranca sin alturas, para comparar. */
const ALT_OFF = DBG && params.get("cultivoalt") === "0";
const uAltK = { value: ALT_OFF ? 0 : 1 };

/* ======================= tiles de cultivo pintados en canvas =======================
   Vista cenital del dosel, a escala real: el tile cubre CFG.tipos[t].period m (múltiplo del espaciado entre hileras, así las hileras
   empalman en la costura). Eje x del tile = a través de las hileras; eje y = a lo largo. Sin costura: cada trazo cerca de un borde se
   dibuja también desplazado ±S. sRGB; mipmaps = promedio correcto de lejos. Se pinta a 512 px (256 en Baja). */
function painter(c, S) {
  const near = (x, y, e) => { const out = []; for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { const px = x + dx, py = y + dy; if (px + e >= 0 && px - e <= S && py + e >= 0 && py - e <= S) out.push([px, py]); } return out; };
  return {
    ell(x, y, rx, ry, a, col) { c.fillStyle = col; for (const [px, py] of near(x, y, Math.max(rx, ry) + 1)) { c.beginPath(); c.ellipse(px, py, Math.max(rx, 0.5), Math.max(ry, 0.5), a, 0, 6.2832); c.fill(); } },
    /* hoja lanceolada: de (x,y) en dirección a, largo L, ancho w (máx a 1/3), curvada `cv` */
    leaf(x, y, a, L, w, col, cv = 0, rib = null) {
      for (const [px, py] of near(x, y, L + w + 2)) {
        c.save(); c.translate(px, py); c.rotate(a);
        c.fillStyle = col; c.beginPath(); c.moveTo(0, 0);
        c.quadraticCurveTo(L * 0.35, -w + cv * L * 0.3, L, cv * L * 0.5);
        c.quadraticCurveTo(L * 0.35, w + cv * L * 0.3, 0, 0); c.fill();
        if (rib) { c.strokeStyle = rib; c.lineWidth = Math.max(w * 0.18, 0.6); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(L * 0.4, cv * L * 0.3, L * 0.95, cv * L * 0.5); c.stroke(); }
        c.restore();
      }
    },
    line(x, y, a, L, wd, col) { c.strokeStyle = col; c.lineWidth = wd; c.lineCap = "round"; for (const [px, py] of near(x, y, L + 1)) { c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L); c.stroke(); } }
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const gauss = r => (r() + r() + r() - 1.5) / 1.5;   // ~normal en [-1, 1]

const PAINT = {
  /* Soja en R3–R5: dosel casi cerrado de hojas trifoliadas redondeadas, verde oscuro; entresurco apenas visible. */
  soja(c, S, r) {
    const T = CFG.tipos.soja, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#3b3324"; c.fillRect(0, 0, S, S);   // suelo con rastrojo (casi no se ve)
    for (let i = 0; i < rows; i++) { c.fillStyle = "#1f3517"; c.fillRect((i + 0.5) * dx - dx * 0.47, 0, dx * 0.94, S); }   // sombra bajo el dosel
    const leaf = 0.075 * ppm;   // folíolo ~7,5 cm
    const n = Math.round(rows * S / (leaf * 0.55));
    for (const [cols, k, sc] of [[["#24421b", "#2a4a1e"], 1.0, 1.0], [["#355f25", "#3c6a28", "#43712c", "#2f5822"], 1.4, 1.0], [["#4f7f33", "#5a8a3a", "#4a7a30"], 0.5, 0.9], [["#6c9a48", "#7aa553"], 0.12, 0.8]]) {
      for (let j = 0; j < n * k; j++) {
        const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.52, y = r() * S, a = r() * 6.28, L = leaf * (0.7 + r() * 0.6) * sc;
        for (let f = 0; f < 3; f++) { const b = a + (f - 1) * 1.1; P.ell(x + Math.cos(b) * L * 0.45, y + Math.sin(b) * L * 0.45, L * 0.5, L * 0.33, b, pick(r, cols)); }   // trifoliada
      }
    }
  },
  /* Maíz en panojamiento: hojas largas y angostas que cierran el entresurco, verde medio; panojas pajizas sobre cada planta. */
  maiz(c, S, r) {
    const T = CFG.tipos.maiz, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#33291c"; c.fillRect(0, 0, S, S);
    for (let k = 0; k < S; k++) P.ell(r() * S, r() * S, 1 + r() * 2, 0.6 + r(), r() * 3, pick(r, ["#5a4e36", "#4d4230"]));   // rastrojo
    for (let i = 0; i < rows; i++) { c.fillStyle = "rgba(24,40,16,0.55)"; c.fillRect((i + 0.5) * dx - dx * 0.4, 0, dx * 0.8, S); }
    const step = 0.18 * ppm, plants = [];
    for (let i = 0; i < rows; i++) for (let y = r() * step; y < S; y += step * (0.8 + r() * 0.4)) plants.push([(i + 0.5) * dx + gauss(r) * 2, y]);
    for (const pass of [0, 1]) for (const [x, y] of plants) {
      const nl = pass ? 5 : 8;
      for (let l = 0; l < nl; l++) {
        const side = r() < 0.5 ? 0 : Math.PI, a = side + (r() - 0.5) * 1.3, L = (0.45 + r() * 0.4) * ppm, w = 0.045 * ppm * (0.8 + r() * 0.4);
        P.leaf(x, y, a, L, w, pass ? pick(r, ["#4c7a2c", "#538232", "#467228", "#5a8a36"]) : pick(r, ["#2e5420", "#355d24", "#2b4e1c"]), (r() - 0.5) * 0.5, pass ? "rgba(180,205,130,0.3)" : null);
      }
    }
    for (const [x, y] of plants) {   // panoja: estrella de ramas pajizas
      if (r() < 0.35) continue;      // no todas a la vista desde arriba
      const nb = 4 + Math.floor(r() * 3), a0 = r() * 6.28;
      for (let b = 0; b < nb; b++) P.line(x, y, a0 + b * 6.28 / nb + (r() - 0.5) * 0.5, (0.07 + r() * 0.06) * ppm, Math.max(0.8, 0.009 * ppm), pick(r, ["#bfa865", "#cdb672", "#a8904e"]));
      P.ell(x, y, 0.02 * ppm, 0.02 * ppm, 0, "#a88d4a");
    }
  },
  /* Trigo espigado, madurando: alfombra fina dorada con vetas verdes, hileras a 17,5 cm (de lejos se funden). */
  trigo(c, S, r) {
    const T = CFG.tipos.trigo, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#6e5526"; c.fillRect(0, 0, S, S);
    for (let i = 0; i < rows; i++) { c.fillStyle = "#94742f"; c.fillRect((i + 0.5) * dx - dx * 0.38, 0, dx * 0.76, S); }
    const lean = 0.35;   // las espigas se inclinan hacia el mismo lado (viento dominante)
    const spike = 0.085 * ppm;
    for (const [cols, k] of [[["#7f6428", "#735a24"], 0.5], [["#c99c3e", "#d4aa4a", "#bb8f36", "#ddb75a", "#b08530"], 1.8], [["#9ea24e", "#8f9645"], 0.25], [["#e8c873", "#efd384"], 0.3]]) {
      const n = Math.round(rows * S / (spike * 0.3) * k * 0.4);
      for (let j = 0; j < n; j++) {
        const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.45, y = r() * S, a = Math.PI / 2 + lean + (r() - 0.5) * 0.9;
        P.ell(x, y, spike * (0.4 + r() * 0.25), spike * 0.13, a, pick(r, cols));
      }
    }
    for (let j = 0; j < rows * S / 6; j++) {   // aristas
      const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.5, y = r() * S;
      P.line(x, y, Math.PI / 2 + lean + (r() - 0.5) * 0.8, spike * (0.5 + r() * 0.4), 0.7, pick(r, ["rgba(236,214,150,0.55)", "rgba(200,170,90,0.5)"]));
    }
  },
  /* Girasol en plena floración: hojas anchas verdes y capítulos amarillos con centro pardo (~5 plantas/m²). */
  girasol(c, S, r) {
    const T = CFG.tipos.girasol, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#4b3d2a"; c.fillRect(0, 0, S, S);
    for (let i = 0; i < rows; i++) { c.fillStyle = "#24391a"; c.fillRect((i + 0.5) * dx - dx * 0.42, 0, dx * 0.84, S); }
    const step = 0.28 * ppm, plants = [];
    for (let i = 0; i < rows; i++) for (let y = r() * step; y < S; y += step * (0.85 + r() * 0.3)) plants.push([(i + 0.5) * dx + gauss(r) * 3, y]);
    for (const [cols, k] of [[["#36602a", "#3d6a2c"], 1], [["#4c7e30", "#568a36", "#4a7a2e", "#62933c"], 1.4]]) for (const [x, y] of plants) {
      for (let l = 0; l < 6 * k; l++) { const a = r() * 6.28, L = (0.16 + r() * 0.12) * ppm; P.ell(x + Math.cos(a) * L * 0.6, y + Math.sin(a) * L * 0.6, L * 0.55, L * 0.45, a, pick(r, cols)); }
    }
    for (const [x0, y0] of plants) {
      if (r() < 0.25) continue;   // no todos los capítulos se ven desde arriba: más verde, para no confundirse con el trigo de lejos
      const x = x0 + (r() - 0.3) * 0.06 * ppm, y = y0 + (r() - 0.5) * 0.04 * ppm, R = (0.085 + r() * 0.04) * ppm;   // capítulo ~17–25 cm, algo volcado al este
      P.ell(x + R * 0.15, y + R * 0.15, R * 1.25, R * 1.2, 0, "rgba(20,30,12,0.45)");   // sombra propia
      const np = 16 + Math.floor(r() * 6);
      for (let p = 0; p < np; p++) { const a = p * 6.28 / np + r() * 0.2; P.ell(x + Math.cos(a) * R * 0.78, y + Math.sin(a) * R * 0.78, R * 0.36, R * 0.13, a, pick(r, ["#f2c12e", "#f5b81f", "#e8a915", "#f7cd45"])); }
      P.ell(x, y, R * 0.56, R * 0.56, 0, "#3e2810");
      P.ell(x - R * 0.08, y - R * 0.08, R * 0.42, R * 0.42, 0, "#5a3a1a");
    }
  },
  /* Sorgo granífero en grano pastoso: hojas como las del maíz pero más cortas y plantas más juntas; panojas compactas rojizo-bronce
     arriba de casi todas las plantas (lo que de lejos le da el tono cobrizo que lo distingue del maíz). */
  sorgo(c, S, r) {
    const T = CFG.tipos.sorgo, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#33291c"; c.fillRect(0, 0, S, S);
    for (let k = 0; k < S; k++) P.ell(r() * S, r() * S, 1 + r() * 2, 0.6 + r(), r() * 3, pick(r, ["#5a4e36", "#4d4230"]));
    for (let i = 0; i < rows; i++) { c.fillStyle = "rgba(26,38,16,0.6)"; c.fillRect((i + 0.5) * dx - dx * 0.42, 0, dx * 0.84, S); }
    const step = 0.11 * ppm, plants = [];
    for (let i = 0; i < rows; i++) for (let y = r() * step; y < S; y += step * (0.8 + r() * 0.4)) plants.push([(i + 0.5) * dx + gauss(r) * 2, y]);
    for (const pass of [0, 1]) for (const [x, y] of plants) {
      for (let l = 0; l < (pass ? 3 : 5); l++) {
        const a = (r() < 0.5 ? 0 : Math.PI) + (r() - 0.5) * 1.4, L = (0.28 + r() * 0.25) * ppm, w = 0.04 * ppm * (0.8 + r() * 0.4);
        P.leaf(x, y, a, L, w, pass ? pick(r, ["#4d7a2e", "#55823a", "#5f8a3c", "#4a742b"]) : pick(r, ["#2f5221", "#365a25", "#2b4a1d"]), (r() - 0.5) * 0.5, pass ? "rgba(185,205,135,0.28)" : null);
      }
    }
    for (const [x0, y0] of plants) {   // panoja: racimo ovalado de granos (se ve casi entera desde arriba)
      if (r() < 0.08) continue;
      const x = x0 + gauss(r) * 0.02 * ppm, y = y0 + gauss(r) * 0.02 * ppm, R = (0.05 + r() * 0.02) * ppm, a = Math.PI / 2 + (r() - 0.5) * 0.8;
      P.ell(x + R * 0.25, y + R * 0.25, R * 1.1, R * 1.5, a, "rgba(20,24,10,0.45)");
      P.ell(x, y, R * 0.85, R * 1.25, a, pick(r, ["#6e2c14", "#7a3418"]));
      for (let g = 0; g < 20; g++) P.ell(x + gauss(r) * R * 0.6, y + gauss(r) * R * 0.9, R * 0.26, R * 0.26, 0, pick(r, ["#9a3c1a", "#ab4820", "#c05a28", "#b44e22", "#cf6c32"]));
    }
  },
  /* Camelina en floración: planta fina y ramificada, hojas chicas verde grisáceo (glauco) y racimos de florcitas amarillo pálido;
     hileras a 17,5 cm como el trigo. De lejos: amarillo verdoso pálido, más frío y apagado que el girasol. */
  camelina(c, S, r) {
    const T = CFG.tipos.camelina, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#4c4030"; c.fillRect(0, 0, S, S);
    for (let i = 0; i < rows; i++) { c.fillStyle = "#4f6238"; c.fillRect((i + 0.5) * dx - dx * 0.42, 0, dx * 0.84, S); }
    const lf = 0.025 * ppm;
    for (const [cols, k] of [[["#5c7244", "#647a4a"], 1.0], [["#80985a", "#8aa060", "#73894e", "#98ac6a"], 1.6]]) {
      for (let j = 0; j < rows * S / (lf * 0.35) * k; j++) {
        const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.6, y = r() * S, a = r() * 6.28;
        P.ell(x, y, lf * (0.6 + r() * 0.5), lf * 0.32, a, pick(r, cols));
      }
    }
    for (let j = 0; j < rows * S / 3.5; j++) {   // ramitas con silicuas (vainitas) verde claro
      const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.55, y = r() * S;
      P.line(x, y, r() * 6.28, (0.02 + r() * 0.03) * ppm, 0.8, pick(r, ["rgba(170,185,120,0.7)", "rgba(150,170,100,0.7)"]));
    }
    for (let j = 0; j < rows * S / 2.2; j++) {   // racimos de flores: grupitos de 3–6 puntos amarillo pálido
      const row = Math.floor(r() * rows), x = (row + 0.5) * dx + gauss(r) * dx * 0.55, y = r() * S, col = pick(r, ["#e8dc5e", "#efe370", "#dccf48", "#f3ea86", "#e2d656"]);
      for (let f = 0; f < 3 + Math.floor(r() * 4); f++) P.ell(x + gauss(r) * 0.014 * ppm, y + gauss(r) * 0.014 * ppm, 0.008 * ppm, 0.008 * ppm, 0, col);
    }
  },
  /* Barbecho: suelo pardo sin cultivo, con el rastrojo de la cosecha anterior: tallos cortados en las hileras y pajas sueltas
     mayormente a lo largo de ellas (la cosechadora las tira así), algún manchón de maleza. Claro de lejos, para no confundirse con un cultivo. */
  barbecho(c, S, r) {
    const T = CFG.tipos.barbecho, ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    c.fillStyle = "#4e3f2c"; c.fillRect(0, 0, S, S);
    for (let k = 0; k < S * 2; k++) P.ell(r() * S, r() * S, 1 + r() * 2.5, 0.8 + r() * 1.5, r() * 3, pick(r, ["#5a4934", "#463826", "#615039"]));   // terrones
    for (let i = 0; i < rows; i++) { c.fillStyle = "rgba(120,100,68,0.35)"; c.fillRect((i + 0.5) * dx - dx * 0.18, 0, dx * 0.36, S); }   // línea de rastrojo
    const paja = ["#b39c6c", "#a48d5e", "#c6b083", "#8f7b52", "#d2bf92"];
    for (let j = 0; j < rows * S / 3.2; j++) {   // pajas y hojas secas: casi todas a lo largo de la hilera, algunas cruzadas
      const x = r() * S, y = r() * S, a = Math.PI / 2 + (r() < 0.75 ? (r() - 0.5) * 0.7 : (r() - 0.5) * 3.0);
      P.line(x, y, a, (0.04 + r() * 0.12) * ppm, Math.max(0.8, (0.006 + r() * 0.006) * ppm), pick(r, paja));
    }
    for (let i = 0; i < rows; i++) for (let y = r() * 0.2 * ppm; y < S; y += (0.16 + r() * 0.1) * ppm) {   // tallos cortados (vistos desde arriba)
      const x = (i + 0.5) * dx + gauss(r) * 2;
      P.ell(x + 1, y + 1, 0.014 * ppm, 0.014 * ppm, 0, "rgba(40,30,18,0.5)");
      P.ell(x, y, 0.012 * ppm, 0.012 * ppm, 0, pick(r, ["#cdb889", "#bba574"]));
    }
    for (let k = 0; k < 10; k++) {   // manchones de maleza
      const x = r() * S, y = r() * S;
      for (let l = 0; l < 14; l++) P.ell(x + gauss(r) * 0.05 * ppm, y + gauss(r) * 0.05 * ppm, 0.015 * ppm, 0.009 * ppm, r() * 3, pick(r, ["#5d6f34", "#6d7f3c"]));
    }
  }
};

/* Cultivo de servicio (CS) + cultivo principal: el tile del cultivo principal y, en el entresurco, el CS terminado: paja rolada casi toda
   a lo largo de la hilera y matitas de rebrote. El entresurco cae en x = i·dx (las hileras, en (i + 0,5)·dx). */
for (const k of ORD) {
  const T = CFG.tipos[k];
  if (T.base) PAINT[k] = (c, S, r) => {
    PAINT[T.base](c, S, r);
    const ppm = S / T.period, rows = Math.round(T.period / T.spacing), dx = S / rows, P = painter(c, S);
    const paja = ["#c9b77f", "#b7a46c", "#d8c995", "#a5925c"], verde = ["#7fa648", "#8fb558", "#6f963e"];
    for (let i = 0; i < rows; i++) for (let y = 0; y < S; y += 0.012 * ppm) {
      const x = i * dx + gauss(r) * dx * 0.24;
      P.line(x, y, Math.PI / 2 + (r() - 0.5) * 0.6, (0.08 + r() * 0.12) * ppm, Math.max(0.7, 0.008 * ppm), pick(r, paja));
      if (r() < 0.22) for (let l = 0; l < 4; l++) P.ell(x + gauss(r) * 0.03 * ppm, y + gauss(r) * 0.03 * ppm, 0.018 * ppm, 0.009 * ppm, r() * 3, pick(r, verde));
    }
  };
}

/* ======================= alturas: el cultivo visto de costado =======================
   Tile de canvas con fondo transparente: x = m a lo largo del borde del lote (se repite), y = altura desde el suelo (0 abajo, h·techo
   arriba). Abajo es una masa cerrada y oscura (el interior del cultivo); arriba, la silueta irregular de hojas, panojas y capítulos
   (alfa recortado en el shader). Escala real e isótropa (mismos px por m en x e y). */
function sideCanvas(tipo) {
  const A = CFG.alturas, h = CFG.tipos[tipo].h, Hm = h * A.techo, ppm = Math.min(A.lado.ppm, 512 / Hm);
  const W = A.lado.w, H = Math.max(16, Math.round(Hm * ppm)), Wm = W / ppm;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d"), r = mulberry32(SEED[tipo] + 101);
  const X = m => m * ppm, Y = z => H - z * ppm;
  const wrap = (x, e, f) => { for (const d of [-W, 0, W]) { const xx = x + d; if (xx + e >= 0 && xx - e <= W) f(xx); } };
  const D = {
    fill(top, c0, c1) { const g = c.createLinearGradient(0, H, 0, Y(top)); g.addColorStop(0, c0); g.addColorStop(1, c1); c.fillStyle = g; c.fillRect(0, Y(top), W, H - Y(top)); },
    stem(x, z0, z1, lean, wd, col) { wrap(X(x), Math.abs(lean) * ppm + wd * ppm + 2, xx => { c.strokeStyle = col; c.lineWidth = Math.max(0.8, wd * ppm); c.lineCap = "round"; c.beginPath(); c.moveTo(xx, Y(z0)); c.quadraticCurveTo(xx, Y((z0 + z1) / 2), xx + lean * ppm, Y(z1)); c.stroke(); }); },
    leaf(x, z, a, L, w, col) { wrap(X(x), L * ppm + 2, xx => { c.save(); c.translate(xx, Y(z)); c.rotate(a); c.fillStyle = col; c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(L * ppm * 0.4, -w * ppm, L * ppm, w * ppm * 0.5); c.quadraticCurveTo(L * ppm * 0.4, w * ppm, 0, 0); c.fill(); c.restore(); }); },
    ell(x, z, rx, ry, a, col) { wrap(X(x), Math.max(rx, ry) * ppm + 1, xx => { c.fillStyle = col; c.beginPath(); c.ellipse(xx, Y(z), Math.max(rx * ppm, 0.6), Math.max(ry * ppm, 0.6), a, 0, 6.2832); c.fill(); }); },
    line(x, z, a, L, wd, col) { wrap(X(x), L * ppm + 1, xx => { c.strokeStyle = col; c.lineWidth = Math.max(0.6, wd * ppm); c.lineCap = "round"; c.beginPath(); c.moveTo(xx, Y(z)); c.lineTo(xx + Math.cos(a) * L * ppm, Y(z) - Math.sin(a) * L * ppm); c.stroke(); }); },
    /* Hoja en cinta (maíz, sorgo): sale con ángulo a (rad, 0 = horizontal hacia +x) y se arquea hacia abajo por su peso (droop, fracción
       de L), angostándose hacia la punta; nervadura central más clara. Todo en m. */
    ribbon(x, z, a, L, w, droop, col, rib) {
      const P0 = [x, z], P1 = [x + Math.cos(a) * L * 0.55, z + Math.sin(a) * L * 0.55], P2 = [x + Math.cos(a) * L * 0.95, z + Math.sin(a) * L * 0.6 - droop * L];
      const pts = [], N = 14;
      for (let i = 0; i <= N; i++) {
        const t = i / N, u = 1 - t;
        const px = u * u * P0[0] + 2 * u * t * P1[0] + t * t * P2[0], pz = u * u * P0[1] + 2 * u * t * P1[1] + t * t * P2[1];
        const tx = 2 * u * (P1[0] - P0[0]) + 2 * t * (P2[0] - P1[0]), tz = 2 * u * (P1[1] - P0[1]) + 2 * t * (P2[1] - P1[1]), tl = Math.hypot(tx, tz) || 1;
        const hw = w * 0.5 * Math.min(1, t / 0.12 + 0.25) * Math.pow(1 - t, 0.6);
        pts.push([px, pz, -tz / tl * hw, tx / tl * hw]);
      }
      const e = (Math.abs(Math.cos(a)) * L + w) * ppm + 2;
      wrap(X(x), e, xx => {
        const o = xx - X(x);
        c.fillStyle = col; c.beginPath();
        pts.forEach(([px, pz, nx, nz], i) => (i ? c.lineTo : c.moveTo).call(c, X(px + nx) + o, Y(pz + nz)));
        for (let i = pts.length - 1; i >= 0; i--) { const [px, pz, nx, nz] = pts[i]; c.lineTo(X(px - nx) + o, Y(pz - nz)); }
        c.fill();
        if (rib) { c.strokeStyle = rib; c.lineWidth = Math.max(0.6, w * 0.12 * ppm); c.beginPath(); pts.slice(0, N - 2).forEach(([px, pz], i) => (i ? c.lineTo : c.moveTo).call(c, X(px) + o, Y(pz))); c.stroke(); }
      });
    },
    /* Hoja acorazonada (girasol) colgando de un pecíolo: base en (x, z), punta hacia el lado s, caída por el peso. */
    heart(x, z, s, L, col, rib) {
      const W2 = L * 0.42, ang = -0.35 - r() * 0.5, pe = 0.05 + r() * 0.04;   // cuelga; azar fuera de wrap (las copias de la costura tienen que ser iguales)
      wrap(X(x), (L + 0.1) * ppm + 2, xx => {
        c.save(); c.translate(xx, Y(z)); c.scale(s, 1); c.rotate(-ang);
        const q = ppm;
        c.strokeStyle = rib; c.lineWidth = Math.max(0.8, 0.008 * q); c.beginPath(); c.moveTo(0, 0); c.lineTo(pe * q, 0); c.stroke();   // pecíolo
        c.translate(pe * q, 0);
        c.fillStyle = col; c.beginPath(); c.moveTo(0, 0);
        c.bezierCurveTo(L * 0.05 * q, -W2 * 1.2 * q, L * 0.75 * q, -W2 * 0.8 * q, L * q, W2 * 0.1 * q);
        c.bezierCurveTo(L * 0.75 * q, W2 * 0.9 * q, L * 0.1 * q, W2 * 1.1 * q, 0, 0); c.fill();
        c.strokeStyle = rib; c.lineWidth = Math.max(0.6, 0.004 * q); c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(L * 0.5 * q, -W2 * 0.05 * q, L * 0.92 * q, W2 * 0.08 * q); c.stroke();
        c.restore();
      });
    }
  };
  const up = (side, k) => side > 0 ? -(0.35 + r() * k) : Math.PI + 0.35 + r() * k;   // hoja que sale hacia arriba a un costado (ángulo de canvas)
  const SIDE = {
    /* Soja en R5, de costado: mata cerrada; hojas trifoliadas (tres folíolos ovales con pecíolo) que se superponen, algunas mostrando el
       envés más claro; vainas pilosas sobre los tallos; dos planos (atrás más oscuro); la cima es irregular y redondeada. */
    soja() {
      D.fill(h * 0.7, "#1a2b13", "#2a451f");
      const verdes = ["#3f6a28", "#4a7930", "#56863a", "#36602a", "#5e8d40"], atras = ["#253f19", "#2d4a1f", "#223a17"], enves = ["#7f9c62", "#8aa66c"];
      for (const [paso, k, cols] of [[0.09, 0.9, atras], [0.13, 1, verdes]]) {
        const frente = k === 1;
        for (let x = r() * 0.05; x < Wm; x += paso * (0.8 + r() * 0.4)) {
          const top = h * (0.78 + r() * 0.14) * k;
          D.stem(x, 0, top * 0.75, (r() - 0.5) * 0.06, 0.006, frente ? "#4a6630" : "#33502a");
          for (let l = 0; l < 14; l++) {   // trifoliadas: pecíolo y tres folíolos
            const z = top * (0.3 + l * 0.05 + r() * 0.05), s_ = r() < 0.5 ? 1 : -1, pe = 0.05 + r() * 0.05;
            const bx = x + s_ * pe * 0.8, bz = z + pe * 0.4, Lf = 0.06 + r() * 0.025, col = frente && r() < 0.12 ? pick(r, enves) : pick(r, cols);
            D.line(x, z, s_ > 0 ? 0.45 : Math.PI - 0.45, pe, 0.0025, frente ? "#5d7a3a" : "#33502a");
            for (let f = 0; f < 3; f++) { const a = (s_ > 0 ? 0.2 : Math.PI - 0.2) + (f - 1) * 0.8 + (r() - 0.5) * 0.3; D.ell(bx + Math.cos(a) * Lf * 0.55, bz + Math.sin(a) * Lf * 0.45 - 0.01, Lf * 0.55, Lf * 0.34, -a, col); }
          }
          if (frente) for (let v = 0; v < 5; v++) {   // vainas en racimitos sobre el tallo
            const vz = top * (0.25 + r() * 0.45), s_ = r() < 0.5 ? 1 : -1;
            D.ell(x + s_ * 0.012, vz, 0.006, 0.022, s_ * 0.4, pick(r, ["#8a9550", "#96a05a", "#7d8a48"]));
          }
        }
      }
    },
    /* Maíz en panojamiento, de costado: dos planos de plantas (el de atrás más oscuro, para dar profundidad); hojas en cinta que se
       arquean por su peso, las de abajo amarillentas o secas; espiga con chala y barba a media altura; panoja fina y ramificada arriba. */
    maiz() {
      D.fill(h * 0.42, "#1b2c14", "#2b4721");
      const verdes = ["#4a7a2c", "#56873a", "#3f6c27", "#62903f", "#4f7e33"], oscuros = ["#2c4b1e", "#335623", "#29451b"];
      for (const [paso, k, cols, x0] of [[0.22, 0.85, oscuros, 0.05], [0.3, 1, verdes, 0.16]]) {
        for (let x = x0; x < Wm; x += paso * (0.85 + r() * 0.3)) {
          const top = h * (0.8 + r() * 0.08) * k, ln = (r() - 0.5) * 0.05, frente = k === 1;
          D.stem(x, 0, top, ln, 0.022, frente ? "#7a944a" : "#4b6a2f");
          for (let l = 0; l < 12; l++) {
            const z = top * (0.06 + l * 0.068), s_ = (l + (r() < 0.2 ? 1 : 0)) % 2 ? 1 : -1, seca = frente && l < 2 && r() < 0.7;
            const a = 0.35 + r() * 0.55 + l * 0.03, L = (0.55 + r() * 0.4) * (l > 9 ? 0.7 : 1), droop = 0.18 + r() * 0.35 - l * 0.015;
            D.ribbon(x + ln * l / 12, z, s_ > 0 ? a : Math.PI - a, L, 0.075, droop, seca ? pick(r, ["#8d8a4c", "#7d7140", "#9a9258"]) : pick(r, cols), frente ? "rgba(205,220,160,0.35)" : null);
          }
          if (frente) {
            const ez = top * (0.46 + r() * 0.06), es = r() < 0.5 ? 1 : -1;   // espiga con chala y barba
            D.ell(x + es * 0.045, ez, 0.028, 0.1, es * -0.35, "#93a45c"); D.ell(x + es * 0.05, ez + 0.02, 0.018, 0.07, es * -0.35, "#a6b46c");
            for (let b = 0; b < 6; b++) D.line(x + es * 0.07, ez + 0.09, Math.PI / 2 + es * (0.3 + r() * 0.6), 0.04 + r() * 0.04, 0.0025, pick(r, ["#9b6b3a", "#b8864a"]));
          }
          const tx = x + ln;   // panoja: eje central y ramas finas que caen
          D.line(tx, top, Math.PI / 2 + (r() - 0.5) * 0.15, 0.18 + r() * 0.06, 0.005, frente ? "#c4ae6a" : "#8f8350");
          for (let b = 0; b < 7; b++) {
            const bz = top + 0.04 + r() * 0.1, s_ = r() < 0.5 ? 1 : -1;
            D.ribbon(tx, bz, s_ > 0 ? 0.6 + r() * 0.5 : Math.PI - 0.6 - r() * 0.5, 0.12 + r() * 0.1, 0.01, 0.35 + r() * 0.3, frente ? pick(r, ["#c9b06c", "#bda25e", "#d4bf80"]) : "#8f8350", null);
          }
        }
      }
    },
    /* Trigo espigado madurando, de costado: cañas finas algo curvas, hojas angostas en cinta abajo (secas), espigas con espiguillas
       alternadas y aristas largas, unas erguidas y otras que empiezan a cabecear; dos planos (atrás más oscuro y pardo). */
    trigo() {
      D.fill(h * 0.5, "#3e3018", "#6e5526");
      for (const [dens, k, cana, esp] of [[0.016, 0.92, ["#8a7038", "#7a6230"], ["#a88634", "#9a7a2e"]], [0.022, 1, ["#b89a50", "#a88c46", "#c4a85c"], ["#d4b25a", "#c9a24a", "#ddbb66", "#bf9a42"]]]) {
        const frente = k === 1;
        for (let i = 0; i < Wm / dens; i++) {
          const x = r() * Wm, top = h * (0.76 + r() * 0.16) * k, ln = (r() - 0.35) * 0.1, cab = r() < 0.3 ? 0.25 + r() * 0.35 : r() * 0.12;
          D.stem(x, 0, top, ln, 0.0045, pick(r, cana));
          if (frente && r() < 0.25) D.ribbon(x + ln * 0.3, top * (0.25 + r() * 0.3), r() < 0.5 ? 1.0 + r() * 0.3 : Math.PI - 1.0 - r() * 0.3, 0.16 + r() * 0.08, 0.01, 0.08 + r() * 0.08, pick(r, ["#a08a4a", "#8f7a3e", "#b09a58"]), null);
          const a = Math.PI / 2 - (ln > 0 ? 1 : -1) * cab, ex = x + ln, ez = top;   // espiga: 8 espiguillas alternadas a lo largo
          for (let e = 0; e < 8; e++) {
            const t = e / 8 * 0.085, sx = ex + Math.cos(a) * t, sz = ez + Math.sin(a) * t, sd = e % 2 ? 1 : -1;
            D.ell(sx + Math.cos(a + sd * 1.2) * 0.004, sz + Math.sin(a + sd * 1.2) * 0.004, 0.0065, 0.0045, a, pick(r, esp));
            if (frente && e > 2) D.line(sx, sz, a + sd * 0.25 + (r() - 0.5) * 0.15, 0.04 + r() * 0.03, 0.0012, "rgba(225,200,135,0.75)");   // aristas
          }
        }
      }
    },
    /* Girasol en plena floración, de costado: tallo grueso que se curva arriba (el capítulo pesa y cuelga hacia un lado), hojas
       acorazonadas con pecíolo que caen (las de abajo amarillentas), capítulos de frente, de tres cuartos, de perfil o de espaldas (verdes,
       con brácteas), con lígulas irregulares. Plano de atrás más oscuro. */
    girasol() {
      D.fill(h * 0.55, "#1b2c14", "#2c4922");
      const hojas = ["#3d6a29", "#4a7832", "#56853a", "#355f25", "#5f8c40"], atras = ["#2a4a1d", "#30532a", "#26421a"];
      const lig = ["#e7b42a", "#dba223", "#efc040", "#d0951b", "#e9ac25"];
      for (const [paso, k, cols, x0] of [[0.24, 0.9, atras, 0.06], [0.32, 1, hojas, 0.2]]) {
        const frente = k === 1;
        for (let x = x0; x < Wm; x += paso * (0.85 + r() * 0.3)) {
          const top = h * (0.8 + r() * 0.1) * k, cuelga = (r() < 0.5 ? 1 : -1) * (0.06 + r() * 0.06);
          D.stem(x, 0, top, cuelga, 0.028, frente ? "#6a8a3c" : "#45632b");
          for (let l = 0; l < 12; l++) {
            const z = top * (0.08 + l * 0.068), s_ = (l + (r() < 0.25 ? 1 : 0)) % 2 ? 1 : -1, L = (0.3 - l * 0.012) * (0.8 + r() * 0.4), seca = frente && l < 2 && r() < 0.6;
            D.heart(x + cuelga * l / 9, z, s_, L, seca ? pick(r, ["#8b8a45", "#75683a"]) : pick(r, cols), frente ? "rgba(190,210,140,0.45)" : "rgba(60,90,40,0.6)");
          }
          const hx = x + cuelga * 1.4, hz = top - 0.04, R = (0.12 + r() * 0.04) * (frente ? 1 : 0.85), o = r();
          if (!frente) { for (let q = 0; q < 16; q++) { const a = q * 6.28 / 16 + r() * 0.3; D.ell(hx + Math.cos(a) * R * 0.5, hz + Math.sin(a) * R * 0.85, R * 0.28, R * 0.09, a, pick(r, ["#b48a24", "#a57d1f", "#c09530"])); } D.ell(hx, hz, R * 0.32, R * 0.55, 0, "#3a2810"); continue; }   // atrás: en sombra, de tres cuartos
          if (o < 0.2) {   // de espaldas: dorso verde con brácteas y puntas de lígulas asomando
            for (let q = 0; q < 14; q++) { const a = q * 6.28 / 14 + r() * 0.3; D.ell(hx + Math.cos(a) * R * 0.95, hz + Math.sin(a) * R * 0.95, R * 0.3, R * 0.11, a, pick(r, lig)); }
            D.ell(hx, hz, R * 0.85, R * 0.85, 0, "#4d6b2c");
            for (let q = 0; q < 16; q++) { const a = q * 6.28 / 16; D.ell(hx + Math.cos(a) * R * 0.6, hz + Math.sin(a) * R * 0.6, R * 0.2, R * 0.08, a, "#3c5a24"); }
            continue;
          }
          const sx = o < 0.4 ? 0.45 + r() * 0.15 : 0.7 + r() * 0.3;   // de perfil (angosto) o de tres cuartos / frente
          const tilt = (r() - 0.5) * 0.5 - 0.25;                          // cabeza algo gacha
          const nP = 22 + Math.floor(r() * 6), pet = [];   // lígulas irregulares (azar fuera de wrap)
          for (let p = 0; p < nP; p++) pet.push([p * 6.28 / nP + (r() - 0.5) * 0.2, R * (0.5 + r() * 0.3), pick(r, lig), R * (0.09 + r() * 0.05), (r() - 0.5) * 0.3]);
          wrap(X(hx), R * 1.6 * ppm + 2, xx => {
            c.save(); c.translate(xx, Y(hz)); c.rotate(tilt); c.scale(sx, 1);
            const q = ppm;
            for (const [a, Lp, col, wp, rot] of pet) {
              c.save(); c.rotate(a); c.fillStyle = col; c.beginPath(); c.ellipse(R * 0.62 * q + Lp * q * 0.5, 0, Lp * q * 0.5, wp * q, rot, 0, 6.2832); c.fill(); c.restore();
            }
            const g = c.createRadialGradient(-R * 0.15 * q, -R * 0.15 * q, R * 0.05 * q, 0, 0, R * 0.66 * q);
            g.addColorStop(0, "#6b4a1e"); g.addColorStop(0.6, "#4a3114"); g.addColorStop(1, "#33220e");
            c.fillStyle = g; c.beginPath(); c.arc(0, 0, R * 0.66 * q, 0, 6.2832); c.fill();
            c.restore();
          });
        }
      }
    },
    /* Sorgo granífero en grano pastoso, de costado: como el maíz pero más bajo y con plantas más juntas; hojas en cinta más cortas
       que se arquean, las de abajo secas; panoja compacta de granos rojizo-bronce en la punta, algunas que cabecean; dos planos. */
    sorgo() {
      D.fill(h * 0.45, "#1b2c14", "#2b4721");
      const verdes = ["#45742a", "#517f34", "#3d6826", "#5a8a3c"], oscuros = ["#2a481d", "#305222", "#27431a"];
      const granos = ["#8f3a1a", "#a3461f", "#b85626", "#9c4220", "#c4672f", "#7d3218"];
      for (const [paso, k, cols, x0] of [[0.13, 0.88, oscuros, 0.03], [0.18, 1, verdes, 0.1]]) {
        const frente = k === 1;
        for (let x = x0; x < Wm; x += paso * (0.85 + r() * 0.3)) {
          const top = h * (0.74 + r() * 0.08) * k, ln = (r() - 0.5) * 0.05;
          D.stem(x, 0, top, ln, 0.018, frente ? "#728f44" : "#46632c");
          for (let l = 0; l < 8; l++) {
            const z = top * (0.08 + l * 0.1), s_ = (l + (r() < 0.2 ? 1 : 0)) % 2 ? 1 : -1, seca = frente && l < 2 && r() < 0.7;
            D.ribbon(x + ln * l / 8, z, s_ > 0 ? 0.4 + r() * 0.5 : Math.PI - 0.4 - r() * 0.5, 0.4 + r() * 0.3, 0.07, 0.2 + r() * 0.3, seca ? pick(r, ["#8d8a4c", "#7d7140", "#9a9258"]) : pick(r, cols), frente ? "rgba(205,220,160,0.32)" : null);
          }
          const cab = r() < 0.25 ? (r() < 0.5 ? 1 : -1) * (0.15 + r() * 0.2) : (r() - 0.5) * 0.15;   // panoja: cuello y racimo de granos
          const pa = Math.PI / 2 - cab, px = x + ln + Math.cos(pa) * 0.06, pz = top + Math.sin(pa) * 0.06, PL = 0.22 + r() * 0.05, pr = 0.032 + r() * 0.01;
          D.line(x + ln, top, pa, 0.07, 0.008, frente ? "#7a8a44" : "#4a5a2c");
          D.ell(px + Math.cos(pa) * PL * 0.5, pz + Math.sin(pa) * PL * 0.5, pr * 0.75, PL * 0.48, pa - Math.PI / 2, frente ? "#6e2a12" : "#4e2210");   // masa del racimo
          for (let g = 0; g < (frente ? 120 : 50); g++) {
            const t = r(), w_ = pr * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (0.4 + r() * 0.5), sd = (r() - 0.5) * 2;
            const gx = px + Math.cos(pa) * t * PL - Math.sin(pa) * sd * w_, gz = pz + Math.sin(pa) * t * PL + Math.cos(pa) * sd * w_;
            D.ell(gx, gz, 0.009, 0.009, 0, frente ? pick(r, granos) : pick(r, ["#6a2c14", "#5e2812"]));
          }
        }
      }
    },
    /* Camelina en floración, de costado: tallos finos y ramificados, hojas lanceoladas glaucas que abrazan el tallo, racimos de
       florcitas amarillo pálido en las puntas y silicuas (vainitas en forma de pera) más abajo; dos planos (atrás más oscuro). */
    camelina() {
      D.fill(h * 0.45, "#26321c", "#3f5230");
      const flores = ["#e3d65a", "#ebdf6c", "#d6c84a", "#efe68a"];
      for (const [dens, k] of [[0.04, 0.9], [0.055, 1]]) {
        const frente = k === 1, tallo = frente ? "#7f9660" : "#536845", hoja = frente ? ["#7a9160", "#84996a", "#6c8455", "#8fa474"] : ["#4b6040", "#53683f"];
        for (let i = 0; i < Wm / dens; i++) {
          const x = r() * Wm, top = h * (0.72 + r() * 0.22) * k, ln = (r() - 0.5) * 0.06;
          D.stem(x, 0, top, ln, 0.004, tallo);
          for (let l = 0; l < 5; l++) { const z = top * (0.12 + l * 0.11), s_ = l % 2 ? 1 : -1; D.ribbon(x + ln * z / top, z, s_ > 0 ? 0.9 + r() * 0.4 : Math.PI - 0.9 - r() * 0.4, 0.05 + r() * 0.03, 0.014, 0.1, pick(r, hoja), null); }
          const nr = 2 + Math.floor(r() * 3);
          for (let b = 0; b < nr; b++) {   // ramas con silicuas y racimo florido en la punta
            const bz = top * (0.5 + r() * 0.35), s_ = r() < 0.5 ? 1 : -1, a = Math.PI / 2 - s_ * (0.35 + r() * 0.4), L = 0.08 + r() * 0.1;
            const bx = x + ln * bz / top; D.line(bx, bz, a, L, 0.0025, tallo);
            for (let v = 0; v < 4; v++) { const t = 0.25 + v * 0.17; D.ell(bx + Math.cos(a) * L * t + s_ * 0.007, bz + Math.sin(a) * L * t, 0.0035, 0.0055, 0, frente ? pick(r, ["#a8bc78", "#9cb06c"]) : "#6a7e50"); }
            const fx = bx + Math.cos(a) * L, fz = bz + Math.sin(a) * L;
            for (let f = 0; f < 6; f++) D.ell(fx + (r() - 0.5) * 0.025, fz + r() * 0.025, 0.0045, 0.0045, 0, frente ? pick(r, flores) : "#a39a4a");
          }
          for (let f = 0; f < 8; f++) D.ell(x + ln + (r() - 0.5) * 0.03, top + r() * 0.035, 0.0045, 0.0045, 0, frente ? pick(r, flores) : "#a39a4a");
        }
      }
    },
    /* Barbecho, de costado: rastrojo en pie (tallos cortados por la cosechadora, con el corte en bisel más claro), pajas caídas y
       alguna maleza baja. */
    barbecho() {
      for (let i = 0; i < Wm / 0.05; i++) D.ribbon(r() * Wm, r() * h * 0.15, r() < 0.5 ? r() * 0.25 : Math.PI - r() * 0.25, 0.06 + r() * 0.1, 0.006, 0.02, pick(r, ["#b39c6c", "#a48d5e", "#c6b083", "#8f7b52"]), null);   // pajas caídas
      for (let i = 0; i < Wm / 0.025; i++) {
        const x = r() * Wm, top = h * (0.45 + r() * 0.5), ln = (r() - 0.5) * 0.05;
        D.stem(x, 0, top, ln, 0.007, pick(r, ["#a48d5e", "#b39c6c", "#957f52", "#c2ab7c"]));
        D.ell(x + ln, top, 0.0045, 0.0022, 0.3, "#e0cfa2");   // corte en bisel
      }
      for (let k = 0; k < 4; k++) {   // matitas de maleza
        const x = r() * Wm;
        for (let l = 0; l < 6; l++) D.ribbon(x, 0, 0.8 + r() * 1.5, 0.04 + r() * 0.04, 0.01, 0.1, pick(r, ["#5d6f34", "#6d7f3c", "#4f612c"]), null);
      }
    }
  };
  const base = CFG.tipos[tipo].base;
  SIDE[base || tipo]();
  if (base) {   // CS terminado, de costado: manto de paja al pie del cultivo principal y matitas de rebrote
    for (let i = 0; i < Wm / 0.006; i++) D.ribbon(r() * Wm, r() * 0.13, r() < 0.5 ? r() * 0.35 : Math.PI - r() * 0.35, 0.08 + r() * 0.12, 0.007, 0.03, pick(r, ["#c9b77f", "#b7a46c", "#d8c995", "#a5925c"]), null);
    for (let i = 0; i < Wm / 0.05; i++) { const x = r() * Wm; for (let l = 0; l < 4; l++) D.ribbon(x, 0.05, 0.7 + r() * 1.7, 0.08 + r() * 0.1, 0.012, 0.1, pick(r, ["#7fa648", "#8fb558", "#6f963e"]), null); }
  }
  return { cv, Wm, Hm };
}
const SIDETEX = {};
if (DBG) window.__cuTiles = (S = 512) => Object.fromEntries(ORD.map(k => { const c = document.createElement("canvas"); c.width = c.height = S; PAINT[k](c.getContext("2d"), S, mulberry32(SEED[k])); return [k, { top: c.toDataURL(), side: sideCanvas(k).cv.toDataURL() }]; }));   // QA: hojas de tiles
function sideTex(tipo) {
  if (SIDETEX[tipo]) return SIDETEX[tipo];
  const { cv, Wm, Hm } = sideCanvas(tipo);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 4;
  return (SIDETEX[tipo] = { tex, Wm, Hm });
}

const SEED = { soja: 11, maiz: 23, trigo: 37, girasol: 41, barbecho: 53, sorgo: 61, camelina: 67, csSoja: 11, csMaiz: 23 };
const TEX = { size: 0, t: {}, ms: 0, mean: {} };
function paintCrop(tipo, S) {
  const cv = document.createElement("canvas"); cv.width = cv.height = S;
  const c = cv.getContext("2d");
  PAINT[tipo](c, S, mulberry32(SEED[tipo]));
  if (DBG) {   // QA: color medio sRGB (lo que se ve de lejos)
    const t = document.createElement("canvas"); t.width = t.height = 8; const tc = t.getContext("2d"); tc.drawImage(cv, 0, 0, 8, 8);
    const d = tc.getImageData(0, 0, 8, 8).data, m = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
    TEX.mean[tipo] = m.map(v => Math.round(v / 64));
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = S >= 512 ? 8 : 2; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  return tex;
}
const lite = () => quality.name === "baja";
function ensureTex() {
  const S = lite() ? CFG.texSize.lite : CFG.texSize.full;
  if (TEX.size === S) return TEX.t;
  const t0 = performance.now();
  for (const k of ORD) { if (TEX.t[k]) TEX.t[k].dispose(); TEX.t[k] = paintCrop(k, S); }
  TEX.size = S; TEX.ms = Math.round(performance.now() - t0);
  if (M.mat) for (const k of ORD) M.mat.userData.cu["t_" + k].value = TEX.t[k];
  return TEX.t;
}

/* ======================= malla de los macroambientes ======================= */
const M = { data: null, ctx: null, built: false, group: null, mesh: null, mat: null, zones: [], lots: [], info: null };
const uZoneCrop = { value: new Array(MAXZ).fill(-1) };

/* Eje principal del lote (momento de segundo orden área-ponderado de la triangulación): idéntico a buildFurrowGeometry de ground.js. */
function lotFrame(P, T, rnd, spacing) {
  const ox = P[0][0], oz = P[0][1];
  let A = 0, sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0;
  for (const [a, b, c] of T) {
    const x = [P[a][0] - ox, P[b][0] - ox, P[c][0] - ox], z = [P[a][1] - oz, P[b][1] - oz, P[c][1] - oz];
    const ar = Math.abs((x[1] - x[0]) * (z[2] - z[0]) - (x[2] - x[0]) * (z[1] - z[0])) / 2;
    const Sx = x[0] + x[1] + x[2], Sz = z[0] + z[1] + z[2];
    A += ar; sx += ar * Sx / 3; sz += ar * Sz / 3;
    sxx += ar / 12 * (x[0] * x[0] + x[1] * x[1] + x[2] * x[2] + Sx * Sx);
    szz += ar / 12 * (z[0] * z[0] + z[1] * z[1] + z[2] * z[2] + Sz * Sz);
    sxz += ar / 12 * (x[0] * z[0] + x[1] * z[1] + x[2] * z[2] + Sx * Sz);
  }
  if (A < 4) return null;
  const mx = sx / A, mz = sz / A, cxx = sxx / A - mx * mx, czz = szz / A - mz * mz, cxz = sxz / A - mx * mz;
  const th = 0.5 * Math.atan2(2 * cxz, cxx - czz);
  const ax = Math.cos(th), az = Math.sin(th);
  return { cx: ox + mx, cz: oz + mz, ax, az, nx: -az, nz: ax, phase: rnd() * 8, A };
}

function hasRelief(ctx) {
  const c = HOME_VIEW.center;
  return [[0, 0], [0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]].some(([a, b]) => ctx.heightAt(c[0] + a, c[1] + b) !== 0);
}

function buildMesh(ctx) {
  const t0 = performance.now(), hasH = hasRelief(ctx);
  const pos = [], nrm = [], row = [], zone = [], idx = [];
  let nv = 0, seed = 777;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const adapt = hasH && A4_GROUND.sag && A4_GROUND.sag.tol > 0 ? { h: (x, z) => ctx.heightAt(...ctx.toLngLat(x, z)), tol: A4_GROUND.sag.tol, minL: A4_GROUND.sag.minL } : null;
  const NRM_D = 12;
  const nrmAt = (x, z) => {   // normal del relieve (diferencias centrales de heightAt), como el suelo
    const [lo, la] = ctx.toLngLat(x, z);
    const dLon = NRM_D / (111320 * Math.cos(la * Math.PI / 180)), dLat = NRM_D / 110574;
    const hx = ctx.heightAt(lo + dLon, la) - ctx.heightAt(lo - dLon, la), hz = ctx.heightAt(lo, la - dLat) - ctx.heightAt(lo, la + dLat);
    const nx = -hx / (2 * NRM_D), nz = hz / (2 * NRM_D), l = Math.hypot(nx, 1, nz);
    return [nx / l, 1 / l, nz / l];
  };
  const present = CFG.zonas.filter(z => M.data.features.some(f => f.properties._cls === z));
  if (!M.zones || M.zones.length !== present.length) M.zones = zonasDe(ctx, M.data, present);   // ya las armó build()
  M.lots = [];
  for (const f of M.data.features) {
    const zi = present.indexOf(f.properties._cls);
    if (zi < 0) continue;
    for (const poly of f.geometry.coordinates) {
      const rings = poly.map(r => dedupRing(r, ctx.toScene)).filter(r => r.length >= 3);
      if (!rings.length) continue;
      const tri = triangulatePoly(rings);
      if (!tri || tri.tiny) continue;
      const fr = lotFrame(tri.P, tri.T, rnd);
      if (!fr) continue;
      fr.zi = zi; fr.rings = rings; fr.id = M.lots.length + 1;
      M.lots.push(fr);
      const P = tri.P, T = hasH ? refine(P, tri.T, A4_GROUND.maxEdge, adapt) : tri.T, base = nv;
      for (const p of P) {
        pos.push(p[0], (hasH ? ctx.heightAt(...ctx.toLngLat(p[0], p[1])) + CFG.yOffRelief : A4_GROUND.yOff), p[1]);
        nrm.push(...(hasH ? nrmAt(p[0], p[1]) : [0, 1, 0]));
        const dx = p[0] - fr.cx, dz = p[1] - fr.cz;
        row.push(dx * fr.nx + dz * fr.nz + fr.phase, dx * fr.ax + dz * fr.az);
        zone.push(zi);
        nv++;
      }
      for (const [a, b, c] of T) {   // caras hacia arriba
        const cr = (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]) - (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]);
        idx.push(base + a, cr > 0 ? base + b : base + c, cr > 0 ? base + c : base + b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aNrm", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("aRow", new THREE.Float32BufferAttribute(row, 2));
  g.setAttribute("aZone", new THREE.Float32BufferAttribute(zone, 1));
  g.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return { geometry: g, hasH, verts: nv, tris: idx.length / 3, ms: Math.round(performance.now() - t0) };
}

const NC = 32;   // = NOISE_C de ground.js (celdas de la textura de ruido)
const nu = cell => (1 / (cell * NC)).toFixed(7);

function makeMaterial(ctx, hasH) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.foliage = false;
  m.side = THREE.FrontSide;
  m.depthTest = false; m.depthWrite = false; m.transparent = false;
  m.depthTest = true; m.polygonOffset = true; m.polygonOffsetFactor = CFG.polygonOffset[0]; m.polygonOffsetUnits = CFG.polygonOffset[1];
  /* El dosel NO escribe profundidad (como siempre): los aros, bichos y bolitas de polinizadores y carbono van al ras del suelo y quedarían
     tapados por un dosel de 2 m. Para que el dosel vecino tape el pie de las paredes, las paredes se dibujan ANTES (renderOrder menor) y
     escriben profundidad: el dosel pasa la prueba solo donde está delante. */
  m.blending = THREE.CustomBlending;   // mezcla en la lista opaca sin tocar el alfa del framebuffer (como el suelo)
  m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  ctx.shaderlib.patch(m, { fog: true, fade: "multi" });
  const t = ensureTex();
  const per = ORD.map(k => 1 / CFG.tipos[k].period), wind = ORD.map(k => CFG.tipos[k].wind);
  const vig = [], yel = [];
  for (let i = 0; i < MAXZ; i++) { const z = M.zones[i], v = z && CFG.vigor[z.cls] ? CFG.vigor[z.cls] : [1, 0]; vig.push(v[0]); yel.push(v[1]); }
  const U = {
    ...Object.fromEntries(ORD.map(k => ["t_" + k, { value: t[k] }])),
    tNoise: { value: getNoiseTex() }, uZoneCrop, uTime: uniforms.uTime,
    uPer: { value: per }, uWind: { value: wind }, uVig: { value: vig }, uYel: { value: yel },
    uMacro: { value: CFG.macroNoise }, uGainC: { value: CFG.gain }, uGainT: { value: ORD.map(k => CFG.tipos[k].gain) },
    uSp: { value: ORD.map(k => CFG.tipos[k].spacing) }, uRowA: { value: ORD.map(k => CFG.tipos[k].rowA) },
    uTop: { value: ORD.map(k => new THREE.Color(CFG.tipos[k].top[0])) }, uTopK: { value: ORD.map(k => CFG.tipos[k].top[1]) }, uStreak: { value: CFG.streak },
    uHc: { value: ORD.map(k => CFG.tipos[k].h * CFG.alturas.dosel) }, uAltK,
    uTram: { value: new THREE.Vector4(...CFG.tram) }, uSoil: { value: new THREE.Color(CFG.soil) }, uBump: { value: CFG.bumpM }, uWindV: { value: new THREE.Vector2(...CFG.windSpeed) }
  };
  m.userData.cu = U;
  chainShader(m, hasH ? "cultivos-n" : "cultivos", sh => {
    Object.assign(sh.uniforms, U);
    if (hasH) withReliefU(sh.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\n" + (hasH ? GLSL_DECL : "") +
        "attribute vec3 aNrm;\nattribute vec2 aRow;\nattribute float aZone;\nuniform float uHc[" + NT + "];\nuniform float uAltK;\nuniform float uZoneCrop[" + MAXZ + "];\nuniform float uVig[" + MAXZ + "];\nuniform float uYel[" + MAXZ + "];\n" +
        "varying vec3 vWp;\nvarying vec2 vRow;\nflat varying float vCrop;\nflat varying vec2 vVig;")
      .replace("#include <beginnormal_vertex>", hasH ? "vec3 objectNormal = normalize(vec3(aNrm.x * uA6K, aNrm.y, aNrm.z * uA6K));" : "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
      .replace("#include <begin_vertex>",
        "vec3 transformed = vec3(position);\n" + (hasH ? "transformed.y -= a6Low(transformed.xz);\n" : "") +
        "int zi = int(aZone + 0.5);\nvCrop = uZoneCrop[zi]; vVig = vec2(uVig[zi], uYel[zi]); vRow = aRow;\n" +
        "if (vCrop > -0.5) transformed.y += uHc[int(vCrop + 0.5)] * uAltK;\n" +
        "vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWp;\nvarying vec2 vRow;\nflat varying float vCrop;\nflat varying vec2 vVig;\n" +
        ORD.map(k => "uniform sampler2D t_" + k + ";\n").join("") + "uniform sampler2D tNoise;\n" +
        "uniform float uPer[" + NT + "];\nuniform float uSp[" + NT + "];\nuniform float uRowA[" + NT + "];\nuniform vec3 uTop[" + NT + "];\nuniform float uTopK[" + NT + "];\nuniform float uGainC;\nuniform float uGainT[" + NT + "];\nuniform float uWind[" + NT + "];\nuniform float uStreak;\nuniform vec4 uTram;\nuniform vec3 uSoil;\nuniform float uTime;\nuniform float uMacro;\nuniform float uBump;\nuniform vec2 uWindV;\n" +
        "float cuH;\n")
      .replace("void main() {", "void main() {\n  if (vCrop < -0.5) discard;")
      .replace("vec4 diffuseColor = vec4( diffuse, opacity );",
        "int ci = int(vCrop + 0.5);\n" +
        "float per = " + selU("uPer") + ";\n" +
        "float wk = " + selU("uWind") + ";\n" +
        "vec2 uv = vRow * per, ux = dFdx(uv), uy = dFdy(uv);\n" +
        "vec3 tx = " + sel(k => "textureGrad(t_" + k + ", uv, ux, uy).rgb") + ";\n" +
        // manchones de vigor dentro del lote (3 escalas de la textura de ruido del suelo): rompen la repetición del tile
        "vec2 p = vWp.xz;\n" +
        "float n1 = texture2D(tNoise, mat2(0.80, -0.60, 0.60, 0.80) * p * " + nu(1.5) + ").r;\n" +
        "float n2 = texture2D(tNoise, mat2(0.28, -0.96, 0.96, 0.28) * p * " + nu(6) + " + vec2(0.37, 0.11)).g;\n" +
        "float n3 = texture2D(tNoise, mat2(-0.352, -0.936, 0.936, -0.352) * p * " + nu(30) + " + vec2(0.71, 0.53)).b;\n" +
        "float mac = (0.25 * (n1 - 0.5) + 0.35 * (n2 - 0.5) + 0.6 * (n3 - 0.5)) * 2.0;\n" +
        // vetas a lo largo de las hileras (siembra y fertilización desparejas): ruido estirado ×15 en la dirección de la hilera
        "float st = texture2D(tNoise, vec2(vRow.x * " + nu(3) + ", vRow.y * " + nu(45) + ") + vec2(0.17, 0.83)).r;\n" +
        "vec3 col = tx * (1.0 + uMacro * mac + uStreak * (st - 0.5) * 2.0) * vVig.x;\n" +
        "float yel = clamp(vVig.y + 0.08 * (n3 - 0.5), 0.0, 1.0);\n" +
        "col = mix(col, col * vec3(1.18, 1.06, 0.62), yel);\n" +   // menor PP: dosel algo más claro y amarillento
        // hileras analíticas (antialias por derivadas, como los surcos de ground.js): de cerca y en el rasante el tile ya se promedió por
        // mipmap y las hileras se perdían; esta modulación las dibuja nítidas en perspectiva hasta que el período baja de ~3 px
        "float sp = " + selU("uSp") + ";\n" +
        "float ra = " + selU("uRowA") + ";\n" +
        "float wR = max(fwidth(vRow.x), 1e-4) / sp;\n" +
        "col *= 1.0 - ra * (1.0 - smoothstep(0.10, 0.33, wR)) * (0.5 + 0.5 * cos(6.2831853 * (vRow.x / sp - 0.5)));\n" +
        // de costado se ve la capa de arriba del cultivo (panojas, capítulos, espigas): el color tira hacia ella en el rasante
        "vec3 vd = normalize(uCamPos - vWp);\n" +
        "float graz = pow(1.0 - clamp(vd.y, 0.0, 1.0), 2.0);\n" +
        "vec3 top = " + selU("uTop") + ";\n" +
        "float tk = " + selU("uTopK") + ";\n" +
        "col = mix(col, top * (1.0 + uMacro * mac), graz * tk);\n" +
        "col *= uGainC * (" + selU("uGainT") + ");\n" +
        // huellas de la pulverizadora: dos líneas de suelo cada uTram.x m (lo que más delata un lote cultivado visto de lejos)
        "float fu = max(fwidth(vRow.x), 1e-4);\n" +
        "float q = mod(vRow.x + 0.37 * uTram.x, uTram.x) - uTram.x * 0.5;\n" +
        "float dd = abs(abs(q) - uTram.y * 0.5), hw = uTram.z * 0.5;\n" +
        "float ln = (1.0 - smoothstep(hw - fu * 0.75, hw + fu * 0.75, dd)) * min(1.0, pow(hw / (fu * 1.5), 0.35));\n" +
        "col = mix(col, uSoil, ln * uTram.w);\n" +
        "cuH = dot(tx, vec3(0.2126, 0.7152, 0.0722)) * (1.0 - ln);\n" +
        "{\n" +   // brillo de viento: ondas de ruido que recorren el lote (las hojas que se doblan muestran el envés, más claro)
        "  float g = texture2D(tNoise, (p - uWindV * uTime) * " + nu(3) + ").g * 0.6 + texture2D(tNoise, (p - uWindV * uTime * 1.7) * " + nu(1.2) + " + vec2(0.4, 0.2)).r * 0.4;\n" +
        "  float sh = smoothstep(0.45, 0.85, g);\n" +
        "  col *= 1.0 + wk * (sh * 2.0 - 0.5);\n" +
        "  col = mix(col, col * vec3(1.05, 1.05, 0.9), sh * wk * 2.0);\n" +
        "}\n" +
        "vec4 diffuseColor = vec4(col, 1.0);")
      // relieve falso desde el brillo del tile (bump por derivadas, como el bumpMap de Three). Vista = mundo en esta capa (viewMatrix identidad).
      .replace("#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>\n" +
        "{\n" +
        "  vec3 dpx = dFdx(vWp), dpy = dFdy(vWp);\n" +
        "  float hh = cuH * uBump;\n" +
        "  float dhx = dFdx(hh), dhy = dFdy(hh);\n" +
        "  float fade = 1.0 - smoothstep(0.5, 2.0, length(fwidth(vRow * per)) * " + (CFG.texSize.full).toFixed(1) + ");\n" +   // > 1 texel por píxel: sin relieve (sería ruido)
        "  vec3 R1 = cross(dpy, normal), R2 = cross(normal, dpx);\n" +
        "  float det = dot(dpx, R1);\n" +
        "  vec3 grad = sign(det) * (dhx * R1 + dhy * R2) * fade;\n" +
        "  normal = normalize(abs(det) * normal - grad);\n" +
        "}");
  });
  return m;
}

/* ======================= alturas: paredes de borde =======================
   Pared: por cada arista de los anillos de cada lote (subdividida cada CFG.alturas.paso m con relieve, para que siga el terreno), un
   quad vertical hacia afuera del lote. La base va sobre el suelo y la cima sube en el shader a h·techo del cultivo del macroambiente
   (uniform: cambiar de cultivo no reconstruye). Donde dos lotes con cultivo se tocan, el más alto muestra su costado sobre el dosel del
   más bajo; contra corredores y caminos se ve el costado entero. Costo: unas tiras de triángulos, 1 draw. */
function buildWalls(ctx, hasH) {
  const pos = [], zone = [], wall = [], out = [], idx = [];
  const yAt = (x, z) => hasH ? ctx.heightAt(...ctx.toLngLat(x, z)) + CFG.yOffRelief : A4_GROUND.yOff;
  const step = hasH ? CFG.alturas.paso : 1e9;
  let nv = 0;
  for (const L of M.lots) {
    L.rings.forEach((ring, ri) => {
      let A = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; A += p[0] * q[1] - q[0] * p[1]; }
      const sg = (A > 0 ? 1 : -1) * (ri === 0 ? 1 : -1);   // afuera del lote: a la derecha de un anillo exterior antihorario; al revés en los agujeros
      let s = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length], dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        const ox = sg * dz / len, oz = -sg * dx / len, n = Math.max(1, Math.ceil(len / step));
        for (let k = 0; k < n; k++) {
          const a = k / n, b = (k + 1) / n, x0 = p[0] + dx * a, z0 = p[1] + dz * a, x1 = p[0] + dx * b, z1 = p[1] + dz * b, y0 = yAt(x0, z0), y1 = yAt(x1, z1);
          const s0 = s + len * a, s1 = s + len * b, base = nv;
          for (const [x, y, z, ss, t] of [[x0, y0, z0, s0, 0], [x1, y1, z1, s1, 0], [x1, y1, z1, s1, 1], [x0, y0, z0, s0, 1]]) {
            pos.push(x, y, z); zone.push(L.zi); wall.push(ss, t); out.push(ox, oz); nv++;
          }
          // cara de frente hacia afuera: (b1−b0) × (arriba) apunta a (dz, −dx)·… → elegir el orden según sg
          if (sg > 0) idx.push(base, base + 2, base + 1, base, base + 3, base + 2); else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
        s += len;
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aZone", new THREE.Float32BufferAttribute(zone, 1));
  g.setAttribute("aWall", new THREE.Float32BufferAttribute(wall, 2));
  g.setAttribute("aOut", new THREE.Float32BufferAttribute(out, 2));
  g.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return { geometry: g, tris: idx.length / 3 };
}
function wallMaterial(ctx, hasH) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.foliage = false; m.side = THREE.FrontSide;
  m.depthTest = true; m.depthWrite = true;
  ctx.shaderlib.patch(m, { fog: true, fade: "multi" });
  const sd = Object.fromEntries(ORD.map(k => [k, sideTex(k)]));
  const U = {
    ...Object.fromEntries(ORD.map(k => ["s_" + k, { value: sd[k].tex }])),
    uZoneCrop, uAltK, uHw: { value: ORD.map(k => sd[k].Hm) }, uSideW: { value: ORD.map(k => sd[k].Wm) }, uGainC: { value: CFG.gain }
  };
  m.userData.cu = U;
  chainShader(m, hasH ? "cultivos-pared-n" : "cultivos-pared", sh => {
    Object.assign(sh.uniforms, U);
    if (hasH) withReliefU(sh.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\n" + (hasH ? GLSL_DECL : "") +
        "attribute float aZone;\nattribute vec2 aWall;\nattribute vec2 aOut;\nuniform float uZoneCrop[" + MAXZ + "];\nuniform float uHw[" + NT + "];\nuniform float uAltK;\nuniform float uSideW[" + NT + "];\n" +
        "flat varying float vCrop;\nvarying vec2 vSide;")
      // normal inclinada hacia arriba: una pared de follaje recibe cielo y sol aunque mire al horizonte (vertical pura quedaba casi negra)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normalize(vec3(aOut.x, 0.8, aOut.y));")
      .replace("#include <begin_vertex>",
        "vec3 transformed = vec3(position);\n" + (hasH ? "transformed.y -= a6Low(transformed.xz);\n" : "") +
        "vCrop = uZoneCrop[int(aZone + 0.5)];\nint ci = int(max(vCrop, 0.0) + 0.5);\n" +
        "transformed.y += vCrop > -0.5 ? aWall.y * uHw[ci] * uAltK : 0.0;\n" +
        "vSide = vec2(aWall.x / uSideW[ci], aWall.y);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nflat varying float vCrop;\nvarying vec2 vSide;\nuniform float uGainC;\n" + ORD.map(k => "uniform sampler2D s_" + k + ";\n").join(""))
      .replace("void main() {", "void main() {\n  if (vCrop < -0.5) discard;")
      .replace("vec4 diffuseColor = vec4( diffuse, opacity );",
        "int ci = int(vCrop + 0.5);\n" +
        "vec2 su = vSide;\n" +   // la CanvasTexture ya viene con flipY: v = 0 es el pie del dibujo (antes se daba vuelta dos veces y los capítulos quedaban abajo)
        "vec4 sx = " + sel(k => "texture2D(s_" + k + ", su)") + ";\n" +
        "if (sx.a < 0.5) discard;\n" +
        "vec4 diffuseColor = vec4(sx.rgb * uGainC * mix(0.7, 1.05, smoothstep(0.0, 0.8, vSide.y)), 1.0);");   // más oscuro abajo (sombra adentro del cultivo)
  });
  return m;
}

/* ======================= ciclo de vida ======================= */
/* Macroambientes presentes, con su superficie y dónde va el rótulo del cultivo en cada fragmento (punto más adentro del polígono, el
   mismo criterio que los rótulos de ambientes del simulador de carbono; ver CULTIVOS.rotulos). Barato: no triangula. */
function zonasDe(ctx, data, present) {
  const R = CFG.rotulos;
  return present.map(cls => {
    const lotes = [];
    for (const f of data.features) {
      if (f.properties._cls !== cls) continue;
      for (const poly of f.geometry.coordinates) {
        const rings = poly.map(r => dedupRing(r, ctx.toScene)).filter(r => r.length >= 3);
        if (rings.length) lotes.push({ rings, a: Math.abs(areaAnillo(rings[0])) });
      }
    }
    lotes.sort((p, q) => q.a - p.a);
    // primero uno por fragmento (del más grande al más chico) y después los lugares alternativos: es el orden de prioridad al dibujar
    const prin = [], extra = [];
    lotes.forEach((l, i) => {
      if (i > 0 && l.a < R.minHa * 10000) return;
      puntosInteriores(l.rings, R).forEach(([x, z], j) =>
        (j ? extra : prin).push({ lngLat: ctx.toLngLat(x, z), ha: +(l.a / 10000).toFixed(1), principal: !j, frag: i }));
    });
    const etiquetas = prin.concat(extra);
    return { cls, ha: data.features.filter(f => f.properties._cls === cls).reduce((s, f) => s + (f.properties._sup || 0), 0), etiquetas };
  });
}

function buildAll() {
  if (M.built || !M.ctx || !M.data) return;
  M.built = true;
  if (!ALT_OFF) uAltK.value = runoffState().mode !== "off" ? 0 : 1;   // el simulador de escorrentía pudo prenderse antes del primer cultivo
  const t0 = performance.now();
  const g = buildMesh(M.ctx);
  M.mat = makeMaterial(M.ctx, g.hasH);
  M.mesh = new THREE.Mesh(g.geometry, M.mat);
  M.mesh.frustumCulled = false; M.mesh.renderOrder = CFG.renderOrder; M.mesh.name = "cultivos-dosel";
  M.group.add(M.mesh);
  let wallTris = 0;
  {
    const w = buildWalls(M.ctx, g.hasH);
    M.walls = new THREE.Mesh(w.geometry, wallMaterial(M.ctx, g.hasH));
    M.walls.frustumCulled = false; M.walls.renderOrder = CFG.renderOrder - 0.05; M.walls.name = "cultivos-paredes";
    M.group.add(M.walls); wallTris = w.tris;
  }
  M.info = { wallTris, hasRelief: g.hasH, verts: g.verts, tris: g.tris, lotes: M.lots.length, meshMs: g.ms, texMs: TEX.ms, texSize: TEX.size,
             texMB: +(ORD.length * TEX.size * TEX.size * 4 * 1.33 / 1048576).toFixed(1), buildMs: Math.round(performance.now() - t0) };
  setZonas(M.zones.map(z => ({ ...z })));
}
function applyCrops() {
  const a = cultivos.asignado;
  for (let i = 0; i < MAXZ; i++) { const z = M.zones[i]; uZoneCrop.value[i] = z && a[z.cls] ? ORD.indexOf(a[z.cls]) : -1; }
  if (M.mesh) M.mesh.visible = hayCultivos();
  if (M.walls) M.walls.visible = hayCultivos() && uAltK.value > 0;
  if (map) map.triggerRepaint();
}
function setAltK(k) {
  if (uAltK.value === k) return;
  uAltK.value = k;
  if (M.walls) M.walls.visible = hayCultivos() && k > 0;
  if (map) map.triggerRepaint();
}
on("runoff", p => { if (!ALT_OFF) setAltK(p.mode !== "off" ? 0 : 1); });
on("cultivos", () => {
  if (hayCultivos() && !M.built) buildAll();
  applyCrops();
});

export default {
  id: "cultivos",

  build(ctx, key, data) {
    const group = new THREE.Group(); group.name = "cultivos";
    if (key !== "multi") return { object3d: group, materials: [] };   // los macroambientes solo existen en el paisaje multifuncional
    M.ctx = ctx; M.data = data; M.group = group;
    // la lista de macroambientes la necesita el panel aunque no haya nada construido: es barata (no triangula)
    const present = CFG.zonas.filter(z => data.features.some(f => f.properties._cls === z));
    M.zones = zonasDe(ctx, data, present);
    setTimeout(() => setZonas(M.zones.map(z => ({ ...z }))), 0);
    return { object3d: group, materials: [] };   // material propio: maneja su niebla y su fundido
  },

  update(frame) {
    if (!M.built) return;
    const on_ = hayCultivos();
    idleDriver.request("cultivos", on_ && frame.camera && frame.camera.altitudeM < 3000);   // brillo de viento (solo con idleFps > 0)
  },

  onQuality() {
    if (!M.built) return;
    ensureTex();
    if (M.info) Object.assign(M.info, { texMs: TEX.ms, texSize: TEX.size, texMB: +(ORD.length * TEX.size * TEX.size * 4 * 1.33 / 1048576).toFixed(1) });
  },

  dispose() {
    if (M.mesh) { M.mesh.geometry.dispose(); M.mat.dispose(); }
    if (M.walls) { M.walls.geometry.dispose(); M.walls.material.dispose(); }
    for (const k in SIDETEX) SIDETEX[k].tex.dispose();
    for (const k in TEX.t) TEX.t[k].dispose();
  },

  stats(key) {
    if (key !== "multi" || !M.info) return {};
    return { cultivos: { ...M.info, altK: uAltK.value, texMean: DBG ? TEX.mean : undefined } };
  }
};
