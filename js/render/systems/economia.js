/* ============ Sistema de render: simulador económico, vista "La marea" ============
   Contrato del host: ARQUITECTURA.md §2 (docs/hidro). Diales: ECONOMIA en core/config.js. Plan: docs/economia/PLAN.md.

   Qué dibuja: el campo como un bloque cuya altura es el RINDE de cada celda (qq/ha), no la topografía, y un plano translúcido a la altura del
   rinde de indiferencia (la marea). Lo que asoma gana (dorado), lo que queda abajo no cubre sus costos (violeta). La naturaleza y el resto de
   los usos no entran en la cuenta: van en su color y nunca quedan bajo el agua.

   - Un solo bloque para los dos paisajes: el rinde de base es el mismo y cambia la clase de cada celda, que se funde en el shader (uEsc).
   - En el paisaje rediseñado el rinde puede sumar el efecto teórico de la naturaleza cercana (uNat; interruptor del panel).
   - Relieve vivo: el piso del bloque sigue al factor k (el pie de las paredes resta a6Low; uBase se recalcula por cuadro).
   - La escala vertical se achica sola cuando la cámara baja (uK), para que el bloque nunca quede por encima del ojo. La regla usa la misma uK.
   - Costo cero apagado: la grilla y las mallas se arman la primera vez que se prende; apagado no se dibuja.
   - Sin animación en reposo: solo pide cuadros mientras el bloque sube o baja, la marea se mueve o cambia el paisaje. */
import * as THREE from "three";
import { ECONOMIA as CFG, NATURE_CLASSES } from "../../core/config.js?v=20261256";
import { on } from "../../core/events.js?v=20261256";
import { state as appState } from "../../core/state.js?v=20261256";
import { map } from "../../map/style.js?v=20261256";
import { fillPoly } from "../../biodiv/distance.js?v=20261256";
import { GLSL_DECL, terrain, withReliefU } from "../../terrain/terrain.js?v=20261256";
import { uniforms } from "../lighting.js?v=20261256";
import { GLSL_ADFOG, GLSL_FOG_UNIFORMS } from "../shaderlib.js?v=20261256";
import { dedupRing } from "./ground.js?v=20261256";
import { AGRI, NATURA, OTROS, conNaturaleza, convertidas, leerPotencial, rindes, tabla } from "../../economia/model.js?v=20261256";
import { economia, setEconomia, setEconomiaReady } from "../../economia/state.js?v=20261256";

const DATA = {};
const ES_AGRI = new Set(["agri", "zona1", "zona2", "zona3"]);
const claseDe = c => ES_AGRI.has(c) ? AGRI : NATURE_CLASSES.includes(c) ? NATURA : OTROS;
let ctx0 = null, scene0 = null, armado = false, grupo = null, G = null, maxSuelo = 0, kBase = CFG.altura.mPorQq;
const [Q0, Q1] = CFG.regla;
const U = { uL: { value: economia.L }, uBase: { value: 0 }, uK: { value: kBase }, uSube: { value: 0 }, uEsc: { value: 0 }, uNat: { value: 0 } };
const anim = { sube: 0, marea: null, esc: 0, nat: economia.natu ? 1 : 0 };   // esc: 0 = Paisaje Actual, 1 = Multifuncional

/* ---------- grilla ---------- */
function armarGrilla() {
  const pol = { inicial: [], multi: [] };
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const key in pol) for (const f of (DATA[key] ? DATA[key].features : [])) for (const poly of f.geometry.coordinates) {
    const rings = poly.map(r => dedupRing(r, ctx0.toScene)).filter(r => r.length >= 3);
    if (!rings.length) continue;
    pol[key].push({ cls: f.properties._cls, rings });
    for (const p of rings[0]) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  }
  if (!(x1 > x0)) return null;
  const c = Math.max(CFG.cell, Math.sqrt((x1 - x0) * (z1 - z0) / CFG.maxCeldas));
  x0 -= 2 * c; z0 -= 2 * c;
  const W = Math.ceil((x1 - x0) / c) + 3, H = Math.ceil((z1 - z0) / c) + 3;
  const g = { W, H, c, x0, z0, inicial: new Uint8Array(W * H), multi: new Uint8Array(W * H), zona: new Uint8Array(W * H) };
  for (const key in pol) for (const p of pol[key]) fillPoly(g[key], W, H, x0, z0, c, p.rings, claseDe(p.cls));
  for (const p of pol.multi) fillPoly(g.zona, W, H, x0, z0, c, p.rings, p.cls.startsWith("zona") ? +p.cls[4] : 0);
  g.diag = Math.hypot(x1 - x0, z1 - z0);
  return g;
}

/* Productividad satelital del campo: potencial.json al lado del GeoJSON multifuncional, en el bucket privado. Es opcional: sin el archivo
   (o si no se puede leer) el relieve sale de los macroambientes del diseño. */
async function bajarPotencial() {
  const campo = appState.campo || {}, fixture = new URLSearchParams(location.search).has("fixture");
  const ruta = campo.potencial || (!fixture && campo.pathMulti && campo.pathMulti.includes("/") ? campo.pathMulti.replace(/[^/]*$/, "potencial.json") : null);
  if (!ruta) return null;
  try {
    const r = await fetch(await window.AD_AUTH.signedUrlFor(ruta));
    return r.ok ? leerPotencial(await r.json()) : null;
  } catch (e) { return null; }
}

/* ---------- shaders ---------- */
const VERT = `
uniform float uL, uBase, uK, uSube, uEsc, uNat;
attribute vec4 aC;
/* rinde de base → con el efecto de la naturaleza cercana (solo en el paisaje rediseñado) */
float ecoRinde(vec2 y) { return mix(y.x, y.y, uEsc * uNat); }
float ecoNat() { return mix(aC.x, aC.z, uEsc); }
float ecoOtr() { return mix(aC.y, aC.w, uEsc); }
float ecoAlto(float q) { return uBase + (q - ${Q0.toFixed(1)}) * uK; }
float ecoSuelo(vec2 xz, float s) {
#ifdef RELIEF
  return s - a6Low(xz);
#else
  return s;
#endif
}
/* lo que no es agrícola flota a la altura de la marea cuando ésta lo pasa */
float ecoTecho(float y) { return mix(y, max(y, uL), clamp(ecoNat() + ecoOtr(), 0.0, 1.0)); }
`;
const FRAG = `
precision highp float;
uniform float uL; uniform vec3 uCamPos;
${GLSL_FOG_UNIFORMS}${GLSL_ADFOG}
vec3 oro(float d) { d = clamp(d / 13.0, 0.0, 1.0); return mix(mix(vec3(.93, .87, .66), vec3(.93, .74, .30), smoothstep(0., .45, d)), vec3(.80, .52, .08), smoothstep(.45, 1., d)); }
vec3 violeta(float d) { d = clamp(d / 12.0, 0.0, 1.0); return mix(vec3(.47, .36, .52), vec3(.17, .10, .24), d); }
float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float ruido(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void sale(vec3 c, float a, vec3 w) { c = mix(c, uFogColor, adFogT(c, adFog(distance(w, uCamPos)))); gl_FragColor = vec4(c, a); }
`;
const VS_RELIEVE = `
attribute vec2 aY; attribute float aS; attribute vec4 aG;
varying float vY, vNat, vOtr; varying vec3 vN, vW;
void main() {
  vY = ecoRinde(aY); vNat = ecoNat(); vOtr = ecoOtr();
  float h = mix(ecoSuelo(position.xz, aS) + 2.0, ecoAlto(ecoTecho(vY)), uSube);
  vec2 pend = mix(aG.xy, aG.zw, uEsc * uNat) * uK * uSube;
  vN = vec3(-pend.x, 1.0, -pend.y);
  vW = vec3(position.x, h, position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vW, 1.0);
}`;
const FS_RELIEVE = `
varying float vY, vNat, vOtr; varying vec3 vN, vW;
void main() {
  float d = vY - uL, fuera = clamp(vNat + vOtr, 0., 1.);
  float luz = .62 + .5 * max(0., dot(normalize(vN), normalize(vec3(-.55, .62, -.45))));
  vec3 c = d > 0. ? oro(d) : violeta(-d);
  float q = vY / 2., cv = 1. - smoothstep(.6, 1.5, abs(fract(q - .5) - .5) / max(fwidth(q), 1e-4));   // curvas cada 2 qq/ha
  float costa = 1. - smoothstep(1.2, 2.6, abs(d) / max(fwidth(d), 1e-4));
  c = mix(c * (1. - .16 * cv) * luz, vec3(1., .97, .88), costa);
  float borde = smoothstep(.45, .55, fuera);
  vec3 f = mix(vec3(.62, .60, .55), vec3(.22, .42, .20) * (.85 + .3 * ruido(vW.xz / 14.)), step(vOtr, vNat));
  sale(mix(c, f * luz, borde), 1., vW);
}`;
const VS_AGUA = `
attribute vec2 aY; attribute float aS;
varying float vY, vFuera; varying vec3 vW;
void main() {
  vY = ecoRinde(aY); vFuera = ecoNat() + ecoOtr();
  vW = vec3(position.x, mix(ecoSuelo(position.xz, aS) + 2.0, ecoAlto(uL), uSube), position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vW, 1.0);
}`;
const FS_AGUA = `
varying float vY, vFuera; varying vec3 vW;
void main() {
  float d = uL - vY; if (d < 0. || vFuera > .5) discard;
  vec3 v = normalize(uCamPos - vW); vec2 q = vW.xz / 70.;
  float n = ruido(q) + .5 * ruido(q * 2.3 + 7.), fr = pow(1. - abs(v.y), 3.);
  vec3 c = mix(vec3(.42, .33, .50), vec3(.20, .13, .28), clamp(d / 9., 0., 1.)) + .10 * (n - .75);
  c = mix(c, vec3(.82, .78, .86), .35 * fr) + .18 * smoothstep(1.17, 1.30, n + .12 * ruido(q * 9.));
  sale(c, mix(.50, .86, clamp(d / 5., 0., 1.)), vW);
}`;
/* Paredes: aW = (rinde, rinde con naturaleza cercana, suelo), aT = 1 arriba / 0 abajo. La del agua va del relieve a la marea. */
const VS_PARED = `
attribute vec3 aW; attribute float aT;
varying float vH; varying vec3 vW;
void main() {
  float top = ecoAlto(ecoTecho(ecoRinde(aW.xy))), piso = ecoSuelo(position.xz, aW.z);
#ifdef AGUA
  float y = mix(top, max(top, ecoAlto(uL)), aT);
#else
  float y = mix(piso, top, aT);
#endif
  y = mix(piso, y, uSube);
  vH = (y - uBase) / uK + ${Q0.toFixed(1)};
  vW = vec3(position.x, y, position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vW, 1.0);
}`;
const FS_PARED = `
varying float vH; varying vec3 vW;
void main() {
#ifdef AGUA
  sale(vec3(.36, .27, .45), .72, vW);
#else
  sale(mix(vec3(.23, .17, .13), vec3(.42, .32, .23), clamp((vH - 10.) / 26., 0., 1.)) * (.9 + .1 * smoothstep(0., .1, fract(vH / 2.5))), 1., vW);
#endif
}`;
function material(vs, fs, { solido, agua } = {}) {
  const def = (terrain.active ? "#define RELIEF\n" + GLSL_DECL : "") + (agua ? "#define AGUA\n" : "");
  const m = new THREE.ShaderMaterial({ vertexShader: def + VERT + vs, fragmentShader: (agua ? "#define AGUA\n" : "") + FRAG + fs,
    uniforms: { ...(terrain.active ? withReliefU({}) : {}), ...U, uCamPos: uniforms.uCamPos,
      uFogColor: uniforms.uFogColor, uFogNear: uniforms.uFogNear, uFogFar: uniforms.uFogFar, uFogMax: uniforms.uFogMax, uFogRel: uniforms.uFogRel } });
  m.toneMapped = false; m.transparent = true; m.depthTest = true; m.depthWrite = !!solido; m.side = THREE.DoubleSide;
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;   // no toca el alfa del framebuffer (MapLibre compone con él)
  return m;
}

/* ---------- mallas ---------- */
function armarMallas(g, y, ym) {
  const { W, H, c, x0, z0 } = g, N = W * H, X = i => x0 + (i + 0.5) * c, Z = j => z0 + (j + 0.5) * c;
  const id = new Int32Array(N).fill(-1); let n = 0;
  for (let k = 0; k < N; k++) if (g.inicial[k] || g.multi[k]) id[k] = n++;
  const pos = new Float32Array(n * 3), aY = new Float32Array(n * 2), aS = new Float32Array(n), aG = new Float32Array(n * 4), aC = new Uint8Array(n * 4);
  const suelo = new Float32Array(N), at = (a, i, j) => a[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))];
  // una clase que falta en un paisaje (el borde no coincide celda a celda) toma la del otro
  const clase = (key, k) => g[key][k] || g[key === "multi" ? "inicial" : "multi"][k];
  const cl = k => { const a = clase("inicial", k), b = clase("multi", k); return [a === NATURA ? 255 : 0, a === OTROS ? 255 : 0, b === NATURA ? 255 : 0, b === OTROS ? 255 : 0]; };
  maxSuelo = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, v = id[k]; if (v < 0) continue;
    const x = X(i), z = Z(j), s = suelo[k] = ctx0.heightAtScene(x, z);
    maxSuelo = v ? Math.max(maxSuelo, s) : s;
    pos[v * 3] = x; pos[v * 3 + 1] = s; pos[v * 3 + 2] = z; aY[v * 2] = y[k]; aY[v * 2 + 1] = ym[k]; aS[v] = s; aC.set(cl(k), v * 4);
    [y, ym].forEach((a, q) => { aG[v * 4 + q * 2] = (at(a, i + 1, j) - at(a, i - 1, j)) / (2 * c); aG[v * 4 + q * 2 + 1] = (at(a, i, j + 1) - at(a, i, j - 1)) / (2 * c); });
  }
  const lleno = (i, j) => { if (i < 0 || j < 0 || i >= W - 1 || j >= H - 1) return false; const k = j * W + i; return id[k] >= 0 && id[k + 1] >= 0 && id[k + W] >= 0 && id[k + W + 1] >= 0; };
  const idx = [], wp = [], ww = [], wt = [], wc = [];
  const muro = (k1, k2) => { for (const [k, t] of [[k1, 1], [k1, 0], [k2, 1], [k2, 1], [k1, 0], [k2, 0]]) { wp.push(X(k % W), 0, Z(Math.floor(k / W))); ww.push(y[k], ym[k], suelo[k]); wt.push(t); wc.push(...cl(k)); } };
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    if (!lleno(i, j)) continue;
    const k = j * W + i, a = id[k], b = id[k + 1], e = id[k + W], f = id[k + W + 1];
    idx.push(a, e, b, b, e, f);
    if (!lleno(i - 1, j)) muro(k, k + W); if (!lleno(i + 1, j)) muro(k + 1, k + W + 1);
    if (!lleno(i, j - 1)) muro(k, k + 1); if (!lleno(i, j + 1)) muro(k + W, k + W + 1);
  }
  const geo = new THREE.BufferGeometry(), atr = (q, nom, a, m, norm) => q.setAttribute(nom, new THREE.BufferAttribute(a, m, norm));
  atr(geo, "position", pos, 3); atr(geo, "aY", aY, 2); atr(geo, "aS", aS, 1); atr(geo, "aG", aG, 4); atr(geo, "aC", aC, 4, true);
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  const pg = new THREE.BufferGeometry();
  atr(pg, "position", new Float32Array(wp), 3); atr(pg, "aW", new Float32Array(ww), 3); atr(pg, "aT", new Float32Array(wt), 1); atr(pg, "aC", new Uint8Array(wc), 4, true);
  grupo = new THREE.Group(); grupo.name = "economia"; grupo.visible = false;
  const poner = (q, m, orden) => { const o = new THREE.Mesh(q, m); o.frustumCulled = false; o.renderOrder = CFG.renderOrder + orden; grupo.add(o); };
  poner(pg, material(VS_PARED, FS_PARED, { solido: true }), 0);
  poner(geo, material(VS_RELIEVE, FS_RELIEVE, { solido: true }), 1);
  poner(pg, material(VS_PARED, FS_PARED, { agua: true }), 2);
  poner(geo, material(VS_AGUA, FS_AGUA), 3);
  scene0.add(grupo);
  g.tris = idx.length / 3 + wp.length / 9;
  // esquinas del campo (extremos en diagonal): ahí se planta la regla
  const esq = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => { let m = -Infinity, r = 0; for (let k = 0; k < N; k++) if (id[k] >= 0) { const s = a * (k % W) + b * Math.floor(k / W); if (s > m) { m = s; r = k; } } return [X(r % W) + a * 4 * c, Z(Math.floor(r / W)) + b * 4 * c]; });
  return esq;
}

/* ---------- lo que usan el panel y la regla ---------- */
const mInv = new THREE.Matrix4(), va = new THREE.Vector4();
const altoDe = q => U.uBase.value + (q - Q0) * U.uK.value;
function celda(x, z) {
  const i = Math.floor((x - G.x0) / G.c), j = Math.floor((z - G.z0) / G.c);
  if (i < 0 || j < 0 || i >= G.W || j >= G.H) return null;
  const k = j * G.W + i, a = G.inicial[k], b = G.multi[k];
  return a || b ? { x, z, y: G.y[k], ym: G.ym[k], inicial: a || b, multi: b || a } : null;
}
const techoVisible = p => Math.max(p.y + (p.ym - p.y) * U.uEsc.value * U.uNat.value, U.uL.value);   // lo que se ve arriba: el relieve o la marea
const matriz = () => scene0.userData.vp;
function pantalla(x, h, z) {
  const m = matriz(); if (!m) return null;
  const e = m.elements, w = e[3] * x + e[7] * h + e[11] * z + e[15], cv = map.getCanvas();
  if (w <= 0) return null;
  return [((e[0] * x + e[4] * h + e[8] * z + e[12]) / w * .5 + .5) * cv.clientWidth, (.5 - (e[1] * x + e[5] * h + e[9] * z + e[13]) / w * .5) * cv.clientHeight];
}
/* Celda bajo un punto de la pantalla: recorre el rayo de la cámara sobre el relieve económico (map.unproject daría el suelo, corrido). */
function pick(px, py) {
  const m = matriz(); if (!m || !grupo || !grupo.visible) return null;
  const cv = map.getCanvas(), nx = px / cv.clientWidth * 2 - 1, ny = 1 - py / cv.clientHeight * 2;
  mInv.copy(m).invert();
  const des = z => { va.set(nx, ny, z, 1).applyMatrix4(mInv); return [va.x / va.w, va.y / va.w, va.z / va.w]; };
  const a = des(0.2), b = des(0.9), dy = b[1] - a[1];
  if (Math.abs(dy) < 1e-6) return null;
  const en = h => { const t = (h - a[1]) / dy; return [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t]; };
  const arriba = altoDe(Q1), abajo = altoDe(Q0), p = en(arriba), q = en(abajo);
  const pasos = Math.min(4000, Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (G.c * .7))));
  for (let i = 0; i <= pasos; i++) {
    const t = i / pasos, r = celda(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t);
    if (r && arriba + (abajo - arriba) * t <= altoDe(techoVisible(r)) + 1e-3) return r;
  }
  return null;
}
const geo = { techo: techoVisible, pantalla, alto: altoDe, esquinas: [], listo: () => !!(grupo && grupo.visible && anim.sube >= 1) };

async function armar() {
  if (armado || !ctx0 || !scene0) return;
  armado = true;
  const pot = await bajarPotencial(), t0 = performance.now(), g = G = armarGrilla();
  if (!g) { setEconomia(false); return; }
  let valores = null;
  if (pot) {
    valores = new Float32Array(g.W * g.H);
    for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) { const [lo, la] = ctx0.toLngLat(g.x0 + (i + .5) * g.c, g.z0 + (j + .5) * g.c); valores[j * g.W + i] = pot(lo, la); }
  }
  const r = rindes(CFG, g, valores);
  g.y = r.y; g.ym = conNaturaleza(CFG, g, r.y);
  const [k0, k1] = CFG.altura.k;
  kBase = CFG.altura.mPorQq * Math.min(k1, Math.max(k0, g.diag / CFG.altura.diagRef));
  geo.esquinas = armarMallas(g, r.y, g.ym);
  g.ms = Math.round(performance.now() - t0);
  setEconomiaReady({ tablas: { inicial: tabla(CFG, g, r.y, "inicial"), multi: tabla(CFG, g, r.y, "multi"), multiNat: tabla(CFG, g, g.ym, "multi") },
    conv: r.satelital ? convertidas(g, r.y) : null, satelital: r.satelital, geo, pick, celda });
}

on("economia", e => {
  if (e.on && !armado) setTimeout(armar, 30);   // difiere: la UI alcanza a pintar "Calculando…"
  if (!anim.marea ? e.L !== U.uL.value : e.L !== anim.marea.a) anim.marea = { de: U.uL.value, a: e.L, t: 0 };
  if (map) map.triggerRepaint();
});
const pasoSuave = t => t * t * (3 - 2 * t);

export default {
  id: "economia",
  build(ctx, key, data) {
    ctx0 = ctx; DATA[key] = data;
    return { object3d: new THREE.Group(), materials: [] };
  },
  onRenderer(renderer, scene) { scene0 = scene; if (economia.on && !armado) armar(); },

  update(frame) {
    if (!grupo) return;
    if (economia.on && appState.tour.running) setEconomia(false);   // el tour y el rasante vuelan más bajo que el bloque
    const quiere = economia.on ? 1 : 0;
    if (!quiere && anim.sube <= 0) { grupo.visible = false; return; }
    const dt = Math.min(64, Math.max(0, frame.dt));
    let sigue = false;
    if (!grupo.visible) { anim.esc = appState.scenario === "multi" ? 1 : 0; grupo.visible = true; }   // recién prendido: sin fundido de paisaje
    if (anim.sube !== quiere) { const p = dt / CFG.subidaMs; anim.sube = quiere ? Math.min(1, anim.sube + p) : Math.max(0, anim.sube - p * 1.6); sigue = true; }
    const esc = appState.scenario === "multi" ? 1 : 0;
    if (anim.esc !== esc) { const p = dt / 700; anim.esc = esc ? Math.min(1, anim.esc + p) : Math.max(0, anim.esc - p); sigue = true; }
    const nat = economia.natu ? 1 : 0;
    if (anim.nat !== nat) { const p = dt / 700; anim.nat = nat ? Math.min(1, anim.nat + p) : Math.max(0, anim.nat - p); sigue = true; }
    if (anim.marea) {
      const m = anim.marea; m.t = Math.min(1, m.t + dt / CFG.mareaMs);
      U.uL.value = m.de + (m.a - m.de) * pasoSuave(m.t);
      if (m.t >= 1) { U.uL.value = m.a; anim.marea = null; } else sigue = true;
    }
    economia.Lviva = U.uL.value;
    U.uSube.value = pasoSuave(anim.sube); U.uEsc.value = pasoSuave(anim.esc); U.uNat.value = pasoSuave(anim.nat);
    U.uBase.value = maxSuelo * (terrain.active ? terrain.k : 1) + CFG.altura.despegue;
    const alto = (Q1 - Q0) * kBase, libre = (frame.camPosScene.y - U.uBase.value) * CFG.altura.bajoCamara;
    U.uK.value = kBase * Math.min(1, Math.max(0.04, libre / alto));
    scene0.userData.vp = frame.viewProj;
    if (sigue) map.triggerRepaint();
  },

  dispose() { if (grupo) grupo.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); },
  stats(key) { return G && G.y && key === "multi" ? { economia: { grilla: `${G.W}x${G.H}@${G.c.toFixed(1)}m`, tris: G.tris, ms: G.ms, satelital: economia.satelital, visible: grupo.visible } } : {}; }
};
