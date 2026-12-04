/* ============ Sistema de render: simulador de cultivos por macroambiente ============
   Contrato del host: ARQUITECTURA.md §2 (docs/hidro). Diales: CULTIVOS en core/config.js. Plan: docs/cultivos/PLAN.md.

   Qué dibuja: sobre cada macroambiente del paisaje multifuncional al que se le asignó un cultivo, una textura de dosel del cultivo
   (soja, maíz, trigo o girasol en su etapa más reconocible), vista desde arriba, con las hileras orientadas según el eje principal del
   lote (la misma PCA que los surcos de ground.js: es textura de render, no dato GIS). Es una ILUSTRACIÓN.

   Por qué textura y no plantas: un lote de 100 ha de maíz son ~7 millones de plantas. La textura cuesta lo mismo que cualquier capa
   de suelo (1 draw, sin instancias) y, pintada a escala real (hojas, panojas, capítulos, espigas), de cerca se lee como cultivo y de
   lejos se promedia (mipmaps) al color del lote. Variante elegida por el dueño en los bocetos (V2): dosel con relieve falso y
   brillo de viento (docs/cultivos/bocetos/); las plantas 3D cercanas (V3) se descartaron.

   Costo cero sin cultivos: build() devuelve un grupo vacío; la malla y los tiles pintados se arman la primera vez que se
   asigna un cultivo. Cambiar el cultivo de un macroambiente solo cambia un uniform (uZoneCrop): no reconstruye nada.

   Malla: los polígonos de los macroambientes triangulados como el suelo (triangulatePoly/refine de ground.js; la geometría GIS no se
   toca), un atributo por vértice con el índice de macroambiente (aZone) y otro con la coordenada del lote en hileras (aRow: m a través
   y a lo largo de la hilera). Relieve vivo con a6Low y normales del relieve atenuadas por uA6K (como el suelo).
   Luz: MeshLambert + chainShader (misma luz, niebla y fundido de escenario que el suelo: patch fog/fade de shaderlib). */
import * as THREE from "three";
import { A4_GROUND, CULTIVOS as CFG } from "../../core/config.js?v=20261217";
import { on } from "../../core/events.js?v=20261217";
import { mulberry32 } from "../../core/geo.js?v=20261217";
import { quality } from "../../core/quality.js?v=20261217";
import { HOME_VIEW, params } from "../../core/state.js?v=20261217";
import { map } from "../../map/style.js?v=20261217";
import { uniforms } from "../lighting.js?v=20261217";
import { idleDriver } from "../idle.js?v=20261217";
import { chainShader } from "./chunks.js?v=20261217";
import { dedupRing, getNoiseTex, refine, triangulatePoly } from "./ground.js?v=20261217";
import { GLSL_DECL, withReliefU } from "../../terrain/terrain.js?v=20261217";
import { cultivos, hayCultivos, setZonas } from "../../cultivos/state.js?v=20261217";

const DBG = params.has("qa") || params.has("debug");
const MAXZ = 8;                                  // macroambientes máximos en los uniform arrays
const ORD = CFG.orden;                           // índice de cultivo en el shader = posición en CFG.orden
const NT = ORD.length;                           // largo de los arreglos uniform del shader (5: soja, maíz, trigo, girasol, barbecho)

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

const SEED = { soja: 11, maiz: 23, trigo: 37, girasol: 41, barbecho: 53 };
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
  M.zones = present.map(cls => ({ cls, ha: M.data.features.filter(f => f.properties._cls === cls).reduce((s, f) => s + (f.properties._sup || 0), 0) }));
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
  if (hasH) { m.depthTest = true; m.polygonOffset = true; m.polygonOffsetFactor = CFG.polygonOffset[0]; m.polygonOffsetUnits = CFG.polygonOffset[1]; }
  m.blending = THREE.CustomBlending;   // mezcla en la lista opaca sin tocar el alfa del framebuffer (como el suelo)
  m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  ctx.shaderlib.patch(m, { fog: true, fade: "multi" });
  const t = ensureTex();
  const per = ORD.map(k => 1 / CFG.tipos[k].period), wind = ORD.map(k => CFG.tipos[k].wind);
  const vig = [], yel = [];
  for (let i = 0; i < MAXZ; i++) { const z = M.zones[i], v = z && CFG.vigor[z.cls] ? CFG.vigor[z.cls] : [1, 0]; vig.push(v[0]); yel.push(v[1]); }
  const U = {
    t_soja: { value: t.soja }, t_maiz: { value: t.maiz }, t_trigo: { value: t.trigo }, t_girasol: { value: t.girasol }, t_barbecho: { value: t.barbecho },
    tNoise: { value: getNoiseTex() }, uZoneCrop, uTime: uniforms.uTime,
    uPer: { value: per }, uWind: { value: wind }, uVig: { value: vig }, uYel: { value: yel },
    uMacro: { value: CFG.macroNoise }, uGainC: { value: CFG.gain }, uGainT: { value: ORD.map(k => CFG.tipos[k].gain) },
    uSp: { value: ORD.map(k => CFG.tipos[k].spacing) }, uRowA: { value: ORD.map(k => CFG.tipos[k].rowA) },
    uTop: { value: ORD.map(k => new THREE.Color(CFG.tipos[k].top[0])) }, uTopK: { value: ORD.map(k => CFG.tipos[k].top[1]) }, uStreak: { value: CFG.streak },
    uTram: { value: new THREE.Vector4(...CFG.tram) }, uSoil: { value: new THREE.Color(CFG.soil) }, uBump: { value: CFG.bumpM }, uWindV: { value: new THREE.Vector2(...CFG.windSpeed) }
  };
  m.userData.cu = U;
  chainShader(m, hasH ? "cultivos-n" : "cultivos", sh => {
    Object.assign(sh.uniforms, U);
    if (hasH) withReliefU(sh.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\n" + (hasH ? GLSL_DECL : "") +
        "attribute vec3 aNrm;\nattribute vec2 aRow;\nattribute float aZone;\nuniform float uZoneCrop[" + MAXZ + "];\nuniform float uVig[" + MAXZ + "];\nuniform float uYel[" + MAXZ + "];\n" +
        "varying vec3 vWp;\nvarying vec2 vRow;\nflat varying float vCrop;\nflat varying vec2 vVig;")
      .replace("#include <beginnormal_vertex>", hasH ? "vec3 objectNormal = normalize(vec3(aNrm.x * uA6K, aNrm.y, aNrm.z * uA6K));" : "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
      .replace("#include <begin_vertex>",
        "vec3 transformed = vec3(position);\n" + (hasH ? "transformed.y -= a6Low(transformed.xz);\n" : "") +
        "int zi = int(aZone + 0.5);\nvCrop = uZoneCrop[zi]; vVig = vec2(uVig[zi], uYel[zi]); vRow = aRow;\n" +
        "vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWp;\nvarying vec2 vRow;\nflat varying float vCrop;\nflat varying vec2 vVig;\n" +
        "uniform sampler2D t_soja;\nuniform sampler2D t_maiz;\nuniform sampler2D t_trigo;\nuniform sampler2D t_girasol;\nuniform sampler2D t_barbecho;\nuniform sampler2D tNoise;\n" +
        "uniform float uPer[" + NT + "];\nuniform float uSp[" + NT + "];\nuniform float uRowA[" + NT + "];\nuniform vec3 uTop[" + NT + "];\nuniform float uTopK[" + NT + "];\nuniform float uGainC;\nuniform float uGainT[" + NT + "];\nuniform float uWind[" + NT + "];\nuniform float uStreak;\nuniform vec4 uTram;\nuniform vec3 uSoil;\nuniform float uTime;\nuniform float uMacro;\nuniform float uBump;\nuniform vec2 uWindV;\n" +
        "float cuH;\n")
      .replace("void main() {", "void main() {\n  if (vCrop < -0.5) discard;")
      .replace("vec4 diffuseColor = vec4( diffuse, opacity );",
        "int ci = int(vCrop + 0.5);\n" +
        "float per = ci == 0 ? uPer[0] : ci == 1 ? uPer[1] : ci == 2 ? uPer[2] : ci == 3 ? uPer[3] : uPer[4];\n" +
        "float wk = ci == 0 ? uWind[0] : ci == 1 ? uWind[1] : ci == 2 ? uWind[2] : ci == 3 ? uWind[3] : uWind[4];\n" +
        "vec2 uv = vRow * per, ux = dFdx(uv), uy = dFdy(uv);\n" +
        "vec3 tx = ci == 0 ? textureGrad(t_soja, uv, ux, uy).rgb : ci == 1 ? textureGrad(t_maiz, uv, ux, uy).rgb : ci == 2 ? textureGrad(t_trigo, uv, ux, uy).rgb : ci == 3 ? textureGrad(t_girasol, uv, ux, uy).rgb : textureGrad(t_barbecho, uv, ux, uy).rgb;\n" +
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
        "float sp = ci == 0 ? uSp[0] : ci == 1 ? uSp[1] : ci == 2 ? uSp[2] : ci == 3 ? uSp[3] : uSp[4];\n" +
        "float ra = ci == 0 ? uRowA[0] : ci == 1 ? uRowA[1] : ci == 2 ? uRowA[2] : ci == 3 ? uRowA[3] : uRowA[4];\n" +
        "float wR = max(fwidth(vRow.x), 1e-4) / sp;\n" +
        "col *= 1.0 - ra * (1.0 - smoothstep(0.10, 0.33, wR)) * (0.5 + 0.5 * cos(6.2831853 * (vRow.x / sp - 0.5)));\n" +
        // de costado se ve la capa de arriba del cultivo (panojas, capítulos, espigas): el color tira hacia ella en el rasante
        "vec3 vd = normalize(uCamPos - vWp);\n" +
        "float graz = pow(1.0 - clamp(vd.y, 0.0, 1.0), 2.0);\n" +
        "vec3 top = ci == 0 ? uTop[0] : ci == 1 ? uTop[1] : ci == 2 ? uTop[2] : ci == 3 ? uTop[3] : uTop[4];\n" +
        "float tk = ci == 0 ? uTopK[0] : ci == 1 ? uTopK[1] : ci == 2 ? uTopK[2] : ci == 3 ? uTopK[3] : uTopK[4];\n" +
        "col = mix(col, top * (1.0 + uMacro * mac), graz * tk);\n" +
        "col *= uGainC * (ci == 0 ? uGainT[0] : ci == 1 ? uGainT[1] : ci == 2 ? uGainT[2] : ci == 3 ? uGainT[3] : uGainT[4]);\n" +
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

/* ======================= ciclo de vida ======================= */
function buildAll() {
  if (M.built || !M.ctx || !M.data) return;
  M.built = true;
  const t0 = performance.now();
  const g = buildMesh(M.ctx);
  M.mat = makeMaterial(M.ctx, g.hasH);
  M.mesh = new THREE.Mesh(g.geometry, M.mat);
  M.mesh.frustumCulled = false; M.mesh.renderOrder = CFG.renderOrder; M.mesh.name = "cultivos-dosel";
  M.group.add(M.mesh);
  M.info = { hasRelief: g.hasH, verts: g.verts, tris: g.tris, lotes: M.lots.length, meshMs: g.ms, texMs: TEX.ms, texSize: TEX.size,
             texMB: +(ORD.length * TEX.size * TEX.size * 4 * 1.33 / 1048576).toFixed(1), buildMs: Math.round(performance.now() - t0) };
  setZonas(M.zones.map(z => ({ ...z })));
}
function applyCrops() {
  const a = cultivos.asignado;
  for (let i = 0; i < MAXZ; i++) { const z = M.zones[i]; uZoneCrop.value[i] = z && a[z.cls] ? ORD.indexOf(a[z.cls]) : -1; }
  if (M.mesh) M.mesh.visible = hayCultivos();
  if (map) map.triggerRepaint();
}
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
    M.zones = present.map(cls => ({ cls, ha: data.features.filter(f => f.properties._cls === cls).reduce((s, f) => s + (f.properties._sup || 0), 0) }));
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
    for (const k in TEX.t) TEX.t[k].dispose();
  },

  stats(key) {
    if (key !== "multi" || !M.info) return {};
    return { cultivos: { ...M.info, texMean: DBG ? TEX.mean : undefined } };
  }
};
