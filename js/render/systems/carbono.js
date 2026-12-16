/* ============ Sistema de render: simulador de carbono ============
   Plan: docs/carbono/PLAN.md. Diales: CARBONO en core/config.js. Modelo (tasa de cada ambiente, balance): carbono/model.js.

   Qué dibuja: nubes de "bolitas" de carbono (esferitas negras con brillo) sobre el campo, con la misma lógica que la nube de
   polinizadores: una sigue al puntero y hasta CARBONO.maxAnclas quedan ancladas. Cada nube larga bolitas en puntos al azar de su
   disco y CADA BOLITA mira el ambiente donde nace: donde el suelo atrapa carbono cae desde arriba y se hunde en el terreno; donde
   lo pierde sale del suelo, sube y se aleja con el viento; donde no hay intercambio (agua, caminos) no nace nada. La cantidad por
   segundo sigue a la tasa (model.flujo). Así una nube a caballo entre el monte y un lote muestra las dos cosas a la vez.
   Las bolitas quedan en el mundo (no viajan con la nube): al mover la nube rápido dejan una estela corta.

   Grilla: índice de ambiente por celda (CARBONO.cell m), una por paisaje, armada la primera vez que se prende (costo cero apagado).
   Con la grilla salen también las hectáreas por ambiente (balance del campo) y el punto de cada rótulo de ambiente.

   Localizador: los aros de polinizadores, con una malla más fina y un atributo por vértice con la tasa del suelo debajo: cada sector
   del aro toma verde (atrapa), terracota (pierde) o neutro (sin intercambio), así se ve dónde pasa cada cosa dentro de la nube.

   Relieve vivo: altura con relieve completo (heightAtScene) y el vertex shader resta a6Low. Reposo: idleDriver mientras haya
   bolitas o aros (nunca un rAF propio). */
import * as THREE from "three";
import { CARBONO as CFG, CLASS_META } from "../../core/config.js?v=20261251";
import { on } from "../../core/events.js?v=20261251";
import { state as appState } from "../../core/state.js?v=20261251";
import { map } from "../../map/style.js?v=20261251";
import { idleDriver } from "../idle.js?v=20261251";
import { uniforms } from "../lighting.js?v=20261251";
import { GLSL_DECL, terrain, withReliefU } from "../../terrain/terrain.js?v=20261251";
import { dedupRing } from "./ground.js?v=20261251";
import { fillPoly } from "../../biodiv/distance.js?v=20261251";
import { flujo, girasol, puntoInterior, areaAnillo, tasaCO2, balance } from "../../carbono/model.js?v=20261251";
import { carbono, setCarbonoReady } from "../../carbono/state.js?v=20261251";
import { cultivos } from "../../cultivos/state.js?v=20261251";

const TAU = Math.PI * 2;
const CLS = Object.keys(CLASS_META);            // índice de ambiente = posición + 1 (0 = afuera del establecimiento)
const MAXI = CFG.maxBolitas;
const MUESTRAS = girasol(CFG.muestras);

let ctx0 = null, scene0 = null, built = false, mesh = null, geo = null, mat = null;
const DATA = {};      // scenarioKey → FeatureCollection
const GRID = {};      // scenarioKey → { W, H, c, x0, z0, cls: Uint8Array }
const RATE = {};      // scenarioKey → Float32Array(CLS.length + 1): t CO₂e/ha·año por índice de ambiente
let rateVer = 0;      // cambia con los cultivos: los aros vuelven a muestrear el suelo
const swarms = new Map();
let bolitas = [];
let lastNow = 0, seed = 24680;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/* ---------- grilla de ambientes ---------- */
function buildGrids() {
  if (built || !ctx0) return;
  built = true;
  const t0 = performance.now();
  carbono.ha = {}; carbono.etiquetas = {};
  for (const key in DATA) {
    const fc = DATA[key];
    if (!fc) { GRID[key] = null; continue; }
    const polys = [];   // { k, rings }
    for (const f of fc.features) {
      const k = CLS.indexOf(f.properties._cls) + 1;
      if (!k) continue;
      for (const poly of f.geometry.coordinates) {
        const rings = poly.map(r => dedupRing(r, ctx0.toScene)).filter(r => r.length >= 3);
        if (rings.length) polys.push({ k, rings });
      }
    }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of polys) for (const q of p.rings[0]) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    if (!polys.length) { GRID[key] = null; continue; }
    const c = Math.max(CFG.cell, Math.max(x1 - x0, z1 - z0) / (CFG.maxCells - 4));
    x0 -= c; z0 -= c;
    const W = Math.ceil((x1 - x0) / c) + 2, H = Math.ceil((z1 - z0) / c) + 2;
    const cls = new Uint8Array(W * H);
    for (const p of polys) fillPoly(cls, W, H, x0, z0, c, p.rings, p.k);
    GRID[key] = { W, H, c, x0, z0, cls };
    // hectáreas por ambiente (de la grilla: lo mismo que "ve" la nube)
    const n = new Float64Array(CLS.length + 1);
    for (let i = 0; i < cls.length; i++) n[cls[i]]++;
    const ha = {};
    for (let k = 1; k <= CLS.length; k++) if (n[k]) ha[CLS[k - 1]] = n[k] * c * c / 10000;
    carbono.ha[key] = ha;
    // rótulo de cada tipo de ambiente: en su polígono más grande, en el punto más adentro
    const mayor = {};
    for (const p of polys) { const a = Math.abs(areaAnillo(p.rings[0])); if (!mayor[p.k] || a > mayor[p.k].a) mayor[p.k] = { a, rings: p.rings }; }
    const prin = Object.entries(mayor).map(([k, m]) => { const [x, z] = puntoInterior(m.rings); return { k: +k, x, z }; });
    carbono.etiquetas[key] = prin.map(p => ({ cls: CLS[p.k - 1], lngLat: ctx0.toLngLat(p.x, p.z), principal: true }))
      .concat(etiquetasExtra(GRID[key], prin).map(o => ({ cls: CLS[o.k - 1], lngLat: ctx0.toLngLat(o.x, o.z), principal: false })));
  }
  carbono.ms = Math.round(performance.now() - t0);
  carbono.query = ll => { if (!ll) return null; const [x, z] = ctx0.toScene(ll[0], ll[1]); const k = clsAt(appState.scenario, x, z); return { inside: k > 0, cls: k ? CLS[k - 1] : null }; };
  tasas();
}

/* Rótulos extra de cada ambiente, en los tres modos (CARBONO.mapa.rotulos; mismo método que etiquetasBandas de biodiv.js): un
   ambiente repetido en muchas manchas (un macroambiente con el mismo cultivo, un corredor largo) lleva un rótulo en cada una. Distancia
   de chaflán (3-4) al borde del ambiente en la grilla de clases, la mejor celda por bloque y ambiente, y de la más holgada a la más justa
   las que queden lejos de otro rótulo del mismo ambiente (incluido el principal). */
function etiquetasExtra(g, prin) {
  const R = CFG.mapa.rotulos, { W, H, c, x0, z0, cls } = g, NK = CLS.length + 1;
  const d = new Float32Array(W * H);
  for (let k = 0; k < d.length; k++) d[k] = cls[k] ? 1e9 : 0;
  const at = (i, j, b) => (i < 0 || j < 0 || i >= W || j >= H || cls[j * W + i] !== b) ? 0 : d[j * W + i];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, b = cls[k]; if (!b) continue;
    d[k] = Math.min(d[k], at(i - 1, j, b) + 3, at(i, j - 1, b) + 3, at(i - 1, j - 1, b) + 4, at(i + 1, j - 1, b) + 4);
  }
  const B = Math.max(4, Math.round(R.bloqueM / c)), bw = Math.ceil(W / B), cand = new Map();   // (bloque, ambiente) → mejor celda
  for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
    const k = j * W + i, b = cls[k]; if (!b) continue;
    d[k] = Math.min(d[k], at(i + 1, j, b) + 3, at(i, j + 1, b) + 3, at(i + 1, j + 1, b) + 4, at(i - 1, j + 1, b) + 4);
    const id = (Math.floor(j / B) * bw + Math.floor(i / B)) * NK + b, m = cand.get(id);
    if (!m || d[k] > m.d) cand.set(id, { k: b, d: d[k], i, j });
  }
  const minD = R.minR / c * 3, sep2 = R.sepM * R.sepM, out = [], usados = prin.slice(), porK = {};
  for (const q of [...cand.values()].filter(q => q.d >= minD).sort((p, q) => q.d - p.d)) {
    if ((porK[q.k] || 0) >= R.max) continue;
    const x = x0 + (q.i + 0.5) * c, z = z0 + (q.j + 0.5) * c;
    if (usados.some(o => o.k === q.k && (o.x - x) ** 2 + (o.z - z) ** 2 < sep2)) continue;
    porK[q.k] = (porK[q.k] || 0) + 1;
    const o = { k: q.k, x, z }; usados.push(o); out.push(o);
  }
  return out;
}

/* Tasas por ambiente y balance del campo (los cultivos solo cuentan en el Multifuncional: ahí están los macroambientes). */
function tasas() {
  if (!built) return;
  const asig = cultivos.asignado || {};
  for (const key in DATA) {
    const t = new Float32Array(CLS.length + 1);
    for (let k = 1; k <= CLS.length; k++) t[k] = tasaCO2(CFG, CLS[k - 1], key === "multi" ? asig[CLS[k - 1]] : null);
    RATE[key] = t;
  }
  carbono.balance = {};
  for (const key in carbono.ha) carbono.balance[key] = balance(CFG, carbono.ha[key], key === "multi" ? asig : {});
  rateVer++;
  setCarbonoReady();
}

function clsAt(key, x, z) {
  const g = GRID[key];
  if (!g) return 0;
  const i = Math.floor((x - g.x0) / g.c), j = Math.floor((z - g.z0) / g.c);
  if (i < 0 || j < 0 || i >= g.W || j >= g.H) return 0;
  return g.cls[j * g.W + i];
}

/* ---------- bolitas: esferitas negras con brillo ---------- */
const VS =
  "attribute vec3 iPos;\nattribute vec2 iSz;\n" +
  "uniform vec2 uPx;\n" +
  "varying vec2 vUv;\nvarying float vA;\n" +
  "void main() {\n" +
  "  vec3 w = iPos;\n" +
  "  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
  "  vec4 c = projectionMatrix * viewMatrix * vec4(w, 1.0);\n" +
  "  c.xy += position.xy * iSz.x * 0.5 * uPx * c.w;\n" +   // iSz.x = diámetro en px de dispositivo
  "  gl_Position = c;\n" +
  "  vUv = position.xy;\n  vA = iSz.y;\n" +
  "}\n";
const FS =
  "precision highp float;\n" +
  "varying vec2 vUv;\nvarying float vA;\n" +
  "void main() {\n" +
  "  float r = length(vUv);\n  if (r > 1.0) discard;\n" +
  "  vec3 n = vec3(vUv, sqrt(max(0.0, 1.0 - r * r)));\n" +
  "  vec3 l = normalize(vec3(-0.45, 0.55, 0.75));\n" +       // luz de arriba a la izquierda (en pantalla)
  "  float dif = max(dot(n, l), 0.0);\n" +
  "  float spec = pow(max(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);\n" +
  "  float rim = pow(1.0 - n.z, 3.0);\n" +
  "  vec3 col = vec3(0.025, 0.027, 0.03) + 0.13 * dif + 0.95 * spec + vec3(0.16, 0.17, 0.18) * rim;\n" +   // negro brillante, con un filo claro: se lee sobre el monte oscuro
  "  float a = (1.0 - smoothstep(0.86, 1.0, r)) * vA;\n" +
  "  if (a < 0.01) discard;\n" +
  "  gl_FragColor = vec4(col, a);\n" +
  "}\n";

function blend(m) {
  m.toneMapped = false; m.transparent = true; m.depthWrite = false; m.depthTest = true;
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;   // no toca el alfa del framebuffer (MapLibre compone con él)
}

function buildMesh() {
  if (mesh || !scene0) return;
  const hasH = terrain.active;
  geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mk = n => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute("iPos", mk(3)); geo.setAttribute("iSz", mk(2));
  geo.instanceCount = 0;
  mat = new THREE.ShaderMaterial({
    vertexShader: (hasH ? "#define RELIEF\n" + GLSL_DECL : "") + VS, fragmentShader: FS,
    uniforms: { ...(hasH ? withReliefU({}) : {}), uPx: { value: new THREE.Vector2(1, 1) } }
  });
  blend(mat);
  mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = CFG.renderOrder; mesh.name = "carbono";
  scene0.add(mesh);
}

/* ---------- aros coloreados por lo que hay debajo ---------- */
const ARO_VS =
  "attribute vec2 aUv;\nattribute float aR;\nvarying vec2 vUv;\nvarying float vR;\n" +
  "void main() {\n  vec3 w = position;\n" +
  "  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
  "  vUv = aUv;\n  vR = aR;\n  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n}\n";
const ARO_FS =
  "precision highp float;\n" +
  "varying vec2 vUv;\nvarying float vR;\nuniform float uTime;\nuniform float uAlpha;\nuniform float uSeed;\nuniform float uLat;\nuniform float uGiro;\n" +
  "uniform vec3 uCap1;\nuniform vec3 uCap2;\nuniform vec3 uEm1;\nuniform vec3 uEm2;\nuniform vec3 uNe1;\nuniform vec3 uNe2;\n" +
  "const float TAU = 6.2831853;\n" +
  "float band(float r, float c, float w, float aa) { return 1.0 - smoothstep(0.5 * w - aa, 0.5 * w + aa, abs(r - c)); }\n" +
  "float arcs(float th, float ang, float n, float duty) { float f = fract((th + ang) / TAU * n); return smoothstep(0.0, 0.015, f) * (1.0 - smoothstep(duty - 0.015, duty, f)); }\n" +
  "void main() {\n" +
  "  float t = uTime * uGiro;\n" +
  "  vec2 p = vUv / (1.0 + uLat * sin(uTime * 2.4 + uSeed));\n" +
  "  float r = length(p);\n  if (r > 1.08) discard;\n" +
  "  float th = atan(p.y, p.x);\n" +
  "  float aa = max(fwidth(r), 1e-4);\n" +
  "  float m1 = arcs(th,  t * 0.30 + uSeed, 3.0, 0.80);\n" +
  "  float m2 = arcs(th, -t * 0.45 - uSeed, 6.0, 0.52);\n" +
  "  float m5 = arcs(th,  t * 1.10, 2.0, 0.70);\n" +
  "  float c1 = band(r, 0.95, 0.014, aa) * m1;\n" +
  "  float c2 = band(r, 0.83, 0.050, aa) * m2;\n" +
  "  float cells = 56.0, ac = fract((th + t * 0.65) / TAU * cells) - 0.5;\n" +
  "  float c3 = 1.0 - smoothstep(0.011 - aa, 0.011 + aa, length(vec2(ac * TAU * 0.70 / cells, r - 0.70)));\n" +
  "  float c4 = band(r, 0.55, 0.010, aa);\n" +
  "  vec2 kn = 0.55 * vec2(cos(-t * 0.40 + uSeed), sin(-t * 0.40 + uSeed));\n" +
  "  c4 = max(c4, 1.0 - smoothstep(0.024 - aa, 0.024 + aa, min(length(p - kn), length(p + kn))));\n" +
  "  float c5 = band(r, 0.13, 0.014, aa) * m5;\n" +
  "  float o1 = band(r, 0.95, 0.014 + 6.0 * aa, aa) * m1;\n" +
  "  float o2 = band(r, 0.83, 0.050 + 6.0 * aa, aa) * m2;\n" +
  "  float o4 = band(r, 0.55, 0.010 + 6.0 * aa, aa);\n" +
  "  float core1 = max(max(c1, c3), c5);\n  float core2 = max(c2, c4);\n" +
  "  float core = max(core1, core2), edge = max(max(o1, o2), o4);\n" +
  // color del sector según el suelo: vR = tasa normalizada (−1 pierde … +1 atrapa; 0 sin intercambio)
  "  float kc = smoothstep(-0.08, 0.08, vR), kn0 = 1.0 - smoothstep(0.03, 0.12, abs(vR));\n" +
  "  vec3 C1 = mix(mix(uEm1, uCap1, kc), uNe1, kn0), C2 = mix(mix(uEm2, uCap2, kc), uNe2, kn0);\n" +
  "  vec3 col = mix(C2, C1, step(core2, core1));\n" +
  "  col = mix(vec3(0.04, 0.05, 0.03), col, core / max(core, 1e-3) * step(1e-3, core));\n" +
  "  float a = max(core * 0.95, edge * 0.32);\n" +
  "  a = max(a, 0.07 * (1.0 - smoothstep(0.0, 0.97, r)));\n" +
  "  col = mix(col, C1, step(core, 0.001) * step(edge, 0.001));\n" +
  "  a *= uAlpha;\n  if (a < 0.004) discard;\n" +
  "  gl_FragColor = vec4(col, a);\n}\n";

const srgb3 = hex => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const AC = CFG.aro.colores;

function newAro() {
  const A = CFG.aro, N = A.malla, hasH = terrain.active;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), rr = new Float32Array(N * N), idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i; uv[k * 2] = -1.08 + 2.16 * i / (N - 1); uv[k * 2 + 1] = -1.08 + 2.16 * j / (N - 1);
    if (i < N - 1 && j < N - 1) idx.push(k, k + N, k + 1, k + 1, k + N, k + N + 1);
  }
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("aUv", new THREE.BufferAttribute(uv, 2));
  g.setAttribute("aR", new THREE.BufferAttribute(rr, 1).setUsage(THREE.DynamicDrawUsage));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    vertexShader: (hasH ? "#define RELIEF\n" + GLSL_DECL : "") + ARO_VS, fragmentShader: ARO_FS,
    uniforms: { ...(hasH ? withReliefU({}) : {}), uTime: uniforms.uTime, uAlpha: { value: 0 }, uSeed: { value: rnd() * TAU },
      uLat: { value: A.latido }, uGiro: { value: A.giro },
      uCap1: { value: srgb3(AC.captura[0]) }, uCap2: { value: srgb3(AC.captura[1]) },
      uEm1: { value: srgb3(AC.emision[0]) }, uEm2: { value: srgb3(AC.emision[1]) },
      uNe1: { value: srgb3(AC.neutro[0]) }, uNe2: { value: srgb3(AC.neutro[1]) } }
  });
  blend(m); m.side = THREE.DoubleSide;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = CFG.renderOrder - 0.5; mesh.name = "carbono-aro";
  scene0.add(mesh);
  return { mesh, g, m, a: 0, cx: NaN, cz: NaN, R: 0, ver: -1, key: "" };
}

function updateAro(sw, dt, key) {
  if (!scene0) return;
  const want = sw.want && sw.inside ? 1 : 0;
  if (!sw.aro) { if (!want) return; sw.aro = newAro(); }
  const ar = sw.aro, A = CFG.aro;
  ar.a += (want - ar.a) * (1 - Math.exp(-dt / 0.25));
  ar.m.uniforms.uAlpha.value = ar.a * A.alfa;
  ar.mesh.visible = ar.a > 0.01;
  if (!ar.mesh.visible) return;
  const Rr = sw.R * A.escala * 1.08;
  if (ar.ver === rateVer && ar.key === key && Math.hypot(sw.x - ar.cx, sw.z - ar.cz) < 0.3 && Math.abs(Rr - ar.R) < ar.R * 0.01) return;
  ar.cx = sw.x; ar.cz = sw.z; ar.R = Rr; ar.ver = rateVer; ar.key = key;
  const N = A.malla, pos = ar.g.attributes.position.array, rr = ar.g.attributes.aR.array, T = RATE[key];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = sw.x + Rr * (-1 + 2 * i / (N - 1)), z = sw.z + Rr * (-1 + 2 * j / (N - 1));
    pos[k * 3] = x; pos[k * 3 + 1] = hScene(x, z) + A.lift; pos[k * 3 + 2] = z;
    const r = T ? T[clsAt(key, x, z)] : 0;
    rr[k] = Math.max(-1, Math.min(1, r / 1.5));   // ±1,5 t CO₂e ya es color pleno: el lote agrícola se ve terracota igual
  }
  ar.g.attributes.position.needsUpdate = true; ar.g.attributes.aR.needsUpdate = true;
}
function disposeAro(sw) { if (!sw.aro) return; scene0.remove(sw.aro.mesh); sw.aro.g.dispose(); sw.aro.m.dispose(); sw.aro = null; }

/* ---------- nubes ---------- */
const newSwarm = id => ({ id, x: 0, z: 0, tx: 0, tz: 0, has: false, want: false, R: CFG.radio, inside: false, acc: 0, r: 0, dom: null, lngLat: null });

function hScene(x, z) { return ctx0 && terrain.active ? ctx0.heightAtScene(x, z) : 0; }

function mPerPx(x, y, z) {
  const c = uniforms.uCamPos.value, dist = Math.hypot(c.x - x, c.y - y, c.z - z);
  const fov = (map && map.transform && map.transform.fov ? map.transform.fov : 36.87) * Math.PI / 180;
  const hpx = map ? map.getCanvas().clientHeight || 800 : 800;
  return dist * 2 * Math.tan(fov / 2) / hpx;
}

/* Nace una bolita en (x, z) con tasa r: +1 cae y se hunde, −1 sale y se aleja. */
function nacer(x, z, r, now) {
  if (bolitas.length >= MAXI) return;
  const cap = r > 0, P = cap ? CFG.caida : CFG.salida;
  bolitas.push({ x, z, g: hScene(x, z), cap, t0: now, vida: P.vida * (0.85 + rnd() * 0.3),
    h: P.alto[0] + rnd() * (P.alto[1] - P.alto[0]), ph: rnd() * TAU, gir: (rnd() < 0.5 ? -1 : 1) * (2 + rnd() * 3), sz: 0.8 + rnd() * 0.4 });
}

function updateSwarm(sw, now, dt, key) {
  if (sw.want && sw.lngLat) {
    const [tx, tz] = ctx0.toScene(sw.lngLat[0], sw.lngLat[1]);
    sw.tx = tx; sw.tz = tz;
    if (!sw.has) { sw.x = tx; sw.z = tz; sw.has = true; }
  }
  const kf = 1 - Math.exp(-dt / Math.max(0.01, CFG.seguir));
  sw.x += (sw.tx - sw.x) * kf; sw.z += (sw.tz - sw.z) * kf;
  const g0 = hScene(sw.x, sw.z);
  sw.R = Math.max(CFG.radio, CFG.radioMinPx * mPerPx(sw.x, g0, sw.z));
  sw.inside = sw.want && clsAt(key, sw.x, sw.z) > 0;
  const T = RATE[key];
  // tasa media y ambiente que más ocupa (para el rótulo), sobre puntos fijos del disco
  let sum = 0, n = 0;
  const cnt = {};
  for (const [u, v] of MUESTRAS) {
    const k = clsAt(key, sw.x + u * sw.R, sw.z + v * sw.R);
    if (!k) continue;
    n++; sum += T ? T[k] : 0; cnt[k] = (cnt[k] || 0) + 1;
  }
  sw.r = n ? sum / n : 0;
  let dk = 0; for (const k in cnt) if (!dk || cnt[k] > cnt[dk]) dk = k;
  sw.dom = dk ? CLS[dk - 1] : null;
  // nacimientos: intentos parejos en el disco; cada uno prospera según la tasa del punto
  if (sw.inside && T && carbono.modo === "bolitas") {   // en los modos continuo y mapa la nube no larga bolitas (lo dibuja carbono-continuo.js)
    sw.acc = Math.min(sw.acc + CFG.intentosPorSeg * dt, 8);
    while (sw.acc >= 1) {
      sw.acc--;
      const a = rnd() * TAU, rr = Math.sqrt(rnd()) * sw.R, x = sw.x + Math.cos(a) * rr, z = sw.z + Math.sin(a) * rr;
      const r = T[clsAt(key, x, z)];
      if (r && rnd() < flujo(CFG, r)) nacer(x, z, r, now);
    }
  } else sw.acc = 0;
  if (!sw.want && !(sw.aro && sw.aro.a > 0.01)) sw.has = false;
  carbono.info[sw.id] = { inside: sw.inside, r: sw.r, dom: sw.dom, R: sw.R, lngLat: sw.lngLat, visible: sw.want && sw.inside };
  updateAro(sw, dt, key);
}

function syncSwarms() {
  let cur = swarms.get("cursor");
  if (!cur) { cur = newSwarm("cursor"); swarms.set("cursor", cur); }
  cur.want = carbono.on && !!carbono.cursor;
  if (cur.want) cur.lngLat = carbono.cursor.lngLat;
  const ids = new Set(carbono.anchors.map(a => a.id));
  for (const a of carbono.anchors) {
    let sw = swarms.get(a.id);
    if (!sw) {
      if (cur.has && ctx0) {
        const [ax, az] = ctx0.toScene(a.lngLat[0], a.lngLat[1]);
        if (Math.hypot(ax - cur.x, az - cur.z) < cur.R) {   // adopta la nube del puntero (y su aro): "la deja ahí"
          sw = cur; sw.id = a.id; swarms.set(a.id, sw);
          cur = newSwarm("cursor"); swarms.set("cursor", cur);
          cur.want = false;
        }
      }
      if (!sw) { sw = newSwarm(a.id); swarms.set(a.id, sw); }
    }
    sw.want = carbono.on; sw.lngLat = a.lngLat;
  }
  for (const [id, sw] of swarms) if (id !== "cursor" && !ids.has(id)) sw.want = false;
}

/* Posición, tamaño y alfa de una bolita en su edad. */
function mover(b, now, out) {
  const u = (now - b.t0) / 1000 / b.vida;
  if (u >= 1) return false;
  const t = (now - b.t0) / 1000;
  let x = b.x, z = b.z, y, s = 1, a = 1;
  if (b.cap) {
    // cae acelerando con un remolino que se cierra; al final se hunde en el suelo achicándose
    const e = Math.pow(u, 1.7), sp = 2.6 * (1 - e), ang = b.ph + b.gir * t * 0.5;
    x += Math.cos(ang) * sp; z += Math.sin(ang) * sp;
    y = b.g + b.h * (1 - e) - 0.6 * Math.max(0, (u - (1 - CFG.hundir)) / CFG.hundir);
    a = Math.min(1, u / 0.12);
    const hu = (u - (1 - CFG.hundir)) / CFG.hundir;
    if (hu > 0) s = 1 - hu * hu;
  } else {
    // brota del suelo creciendo, sube frenando, se abre y se la lleva el viento; se desvanece arriba
    const e = 1 - Math.pow(1 - u, 1.8), sp = 3.0 * e, ang = b.ph + b.gir * t * 0.35;
    x += Math.cos(ang) * sp + CFG.viento[0] * t * e; z += Math.sin(ang) * sp + CFG.viento[1] * t * e;
    y = b.g + b.h * e;
    s = Math.min(1, u / 0.1);
    a = 1 - Math.max(0, (u - 0.55) / 0.45);
  }
  out[0] = x; out[1] = y; out[2] = z; out[3] = s; out[4] = a;
  return true;
}

on("carbono", c => {
  if (c.on && !built) setTimeout(() => { buildGrids(); buildMesh(); if (map) map.triggerRepaint(); }, 30);
  if (map) map.triggerRepaint();
});
on("cultivos", () => { if (built) { tasas(); if (map) map.triggerRepaint(); } });

const tmp = new Float32Array(5);
export default {
  id: "carbono",

  build(ctx, key, data) {
    ctx0 = ctx; DATA[key] = data;
    const group = new THREE.Group(); group.name = "carbono-" + key;   // vacío: la malla vive en la escena (onRenderer)
    return { object3d: group, materials: [] };
  },

  onRenderer(renderer, scene) { scene0 = scene; if (built) buildMesh(); },

  update(frame) {
    const now = frame.now, dt = Math.min(0.1, Math.max(0, now - (lastNow || now)) / 1000);
    lastNow = now;
    if (!built || !mesh) return;
    syncSwarms();
    const key = appState.scenario;
    carbono.info = {};
    let arosVis = false;
    for (const [id, sw] of swarms) {
      if (!sw.has && !sw.want && !(sw.aro && sw.aro.a > 0.01)) continue;
      updateSwarm(sw, now, dt, key);
      if (sw.aro && sw.aro.mesh.visible) arosVis = true;
      if (id !== "cursor" && !sw.want && !(sw.aro && sw.aro.a > 0.01)) { disposeAro(sw); swarms.delete(id); }
    }
    const pos = geo.attributes.iPos.array, sz = geo.attributes.iSz.array;
    const cv = map.getCanvas(), dbw = cv.width || 1, dbh = cv.height || 1, dpr = dbw / Math.max(1, cv.clientWidth);
    mat.uniforms.uPx.value.set(2 / dbw, 2 / dbh);
    let n = 0;
    const keep = [];
    for (const b of bolitas) {
      if (!mover(b, now, tmp)) continue;
      keep.push(b);
      pos[n * 3] = tmp[0]; pos[n * 3 + 1] = tmp[1]; pos[n * 3 + 2] = tmp[2];
      sz[n * 2] = CFG.bolitaPx * b.sz * tmp[3] * dpr; sz[n * 2 + 1] = tmp[4];
      n++;
    }
    bolitas = keep;
    geo.instanceCount = n;
    geo.attributes.iPos.needsUpdate = geo.attributes.iSz.needsUpdate = true;
    mesh.visible = n > 0;
    idleDriver.request("carbono", n > 0 || arosVis);
    carbono.count = n;
  },

  dispose() { if (geo) geo.dispose(); if (mat) mat.dispose(); for (const sw of swarms.values()) disposeAro(sw); },

  stats() { return built ? { carbono: { bolitas: carbono.count || 0, nubes: swarms.size, gridMs: carbono.ms } } : {}; }
};

/* Modo continuo (carbono-continuo.js): la grilla de ambientes y las tasas del paisaje, sin copiar. `ver` cambia con los cultivos. */
export function carbonoDatos(key) {
  if (!built) buildGrids();
  return { g: GRID[key] || null, T: RATE[key] || null, ver: rateVer, ctx: ctx0, scene: scene0 };
}
/* Las nubes vivas (puntero y anclas) en coordenadas de escena: { x, z, R, a } con a = alfa del aro (0..1, sigue al fundido de la nube). */
export function carbonoNubes() {
  const out = [];
  for (const sw of swarms.values()) {
    const a = sw.aro ? sw.aro.a : 0;
    if (sw.has && a > 0.01) out.push({ x: sw.x, z: sw.z, R: sw.R, a, activa: sw.want && sw.inside });
  }
  return out;
}

/* QA: semilla fija del azar de las bolitas (capturas repetibles). */
export function carbonoSeed(s) { seed = s >>> 0; }
