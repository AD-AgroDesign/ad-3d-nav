/* ============ Sistema de render: simulador de polinizadores ============
   Plan: docs/poliniz/PLAN.md. Diales: POLINIZ en core/config.js. Modelo (cantidad y especies según la distancia): poliniz/model.js.

   Qué dibuja: nubes de "bichitos" (puntitos de color con halo oscuro: el color es la especie) apoyadas sobre el campo. Una nube
   sigue al puntero (con un resorte: persigue al mouse) y hasta POLINIZ.maxAnclas quedan ancladas. En cada frame la nube mira la
   distancia a la naturaleza bajo su centro, en el paisaje VISIBLE, y ajusta su población: los bichos que sobran se van volando
   y los que faltan llegan volando (a un ritmo tope, así un cambio de paisaje se ve como un flujo y no como un salto). Fuera del
   contorno del establecimiento la nube se vacía.

   Grilla: la de "Impacto en la Producción" (biodiv/distance.js, transformada de distancia exacta), con fuentes = BIODIV.sources
   (misma definición de naturaleza) y "lote" = TODOS los polígonos del escenario (su unión es el contorno del establecimiento).
   Se calcula la primera vez que se prende el simulador, para los dos paisajes: costo cero apagado.

   Dibujo: una sola InstancedMesh (un quad por bicho, tamaño en píxeles: no está a escala) que vive en la escena, fuera de los
   grupos por escenario (las nubes no se funden con el paisaje: cambian su población). La CPU mueve cada bicho (son pocos: ≤ ~400)
   y sube posición, color, alfa y tamaño. Relieve vivo: la altura del suelo se toma con el relieve completo (heightAtScene) y el
   vertex shader resta a6Low (sigue al factor k sin recargar). Reposo: idleDriver mientras haya bichos (nunca un rAF propio). */
import * as THREE from "three";
import { BIODIV, POLINIZ as CFG } from "../../core/config.js?v=20261213";
import { on } from "../../core/events.js?v=20261213";
import { state as appState } from "../../core/state.js?v=20261213";
import { map } from "../../map/style.js?v=20261213";
import { idleDriver } from "../idle.js?v=20261213";
import { uniforms } from "../lighting.js?v=20261213";
import { GLSL_DECL, terrain, withReliefU } from "../../terrain/terrain.js?v=20261213";
import { dedupRing } from "./ground.js?v=20261213";
import { distanceField } from "../../biodiv/distance.js?v=20261213";
import { coloresEspecies, composicion } from "../../poliniz/model.js?v=20261213";
import { PALETA, poliniz, setPolinizReady } from "../../poliniz/state.js?v=20261213";

const TAU = Math.PI * 2;
const MAXI = (1 + CFG.maxAnclas) * CFG.maxBichos * 2;   // ×2: los que se van conviven un rato con los que llegan
const K = CFG.especies.length;
const SP_RGB = coloresEspecies(CFG, PALETA).map(h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; });

let ctx0 = null, scene0 = null, built = false, mesh = null, geo = null, mat = null;
const DATA = {};      // scenarioKey → FeatureCollection
const GRID = {};      // scenarioKey → resultado de distanceField (o null)
const swarms = new Map();   // id → nube ("cursor" o id de ancla)
let lastNow = 0, seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/* ---------- grilla: distancia y máscara del establecimiento ---------- */
function polysOf(ctx, fc, classes) {
  const out = [];
  for (const f of fc.features) {
    if (classes && !classes.includes(f.properties._cls)) continue;
    for (const poly of f.geometry.coordinates) {
      const rings = poly.map(r => dedupRing(r, ctx.toScene)).filter(r => r.length >= 3);
      if (rings.length) out.push(rings);
    }
  }
  return out;
}

function buildGrids() {
  if (built || !ctx0) return;
  built = true;
  const t0 = performance.now();
  for (const key in DATA) {
    const fc = DATA[key];
    GRID[key] = fc ? distanceField({ sources: polysOf(ctx0, fc, BIODIV.sources), targets: polysOf(ctx0, fc, null),
      cell: CFG.cell, maxCells: CFG.maxCells, bands: [] }) : null;
  }
  poliniz.ms = Math.round(performance.now() - t0);
  poliniz.query = lngLat => sampleLL(appState.scenario, lngLat);
  setPolinizReady();
}

/* { inside, d } en coordenadas de escena (x este, z sur). d = Infinity si el paisaje no tiene naturaleza. */
function sample(key, x, z) {
  const g = GRID[key];
  if (!g) return { inside: false, d: Infinity };
  const i = Math.floor((x - g.x0) / g.c), j = Math.floor((z - g.z0) / g.c);
  if (i < 0 || j < 0 || i >= g.W || j >= g.H) return { inside: false, d: Infinity };
  const k = j * g.W + i;
  return { inside: !!g.target[k], d: g.dist[k] };
}
function sampleLL(key, ll) { if (!ctx0 || !ll) return null; const [x, z] = ctx0.toScene(ll[0], ll[1]); return sample(key, x, z); }

/* ---------- material ---------- */
const VS =
  "attribute vec3 iPos;\nattribute vec4 iCol;\nattribute vec2 iSz;\n" +
  "uniform vec2 uPx;\nuniform float uTime;\n" +
  "varying vec2 vUv;\nvarying vec4 vCol;\nvarying float vFlap;\n" +
  "void main() {\n" +
  "  vec3 w = iPos;\n" +
  "  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
  "  vec4 c = projectionMatrix * viewMatrix * vec4(w, 1.0);\n" +
  // quad en píxeles (no está a escala): position.xy ∈ [-1, 1]; iSz.x = diámetro del cuerpo en px de dispositivo
  "  c.xy += position.xy * iSz.x * 1.6 * uPx * c.w;\n" +
  "  gl_Position = c;\n" +
  "  vUv = position.xy * 1.6;\n  vCol = iCol;\n" +
  "  vFlap = 0.5 + 0.5 * sin(uTime * 38.0 + iSz.y);\n" +   // aleteo (fase propia de cada bicho)
  "}\n";

const FS =
  "precision highp float;\n" +
  "varying vec2 vUv;\nvarying vec4 vCol;\nvarying float vFlap;\n" +
  "void main() {\n" +
  "  float r = length(vUv);\n" +
  // alas: dos lóbulos claros a los costados que se abren y cierran (apenas se ven: dan vida sin tapar el color)
  "  vec2 q = vec2(abs(vUv.x) - 0.62, vUv.y - 0.18);\n" +
  "  float wing = 1.0 - smoothstep(0.30, 0.42, length(q * vec2(1.0, 1.0 + 1.4 * vFlap)));\n" +
  "  float body = 1.0 - smoothstep(0.42, 0.52, r);\n" +            // cuerpo de color
  "  float halo = 1.0 - smoothstep(0.62, 0.78, r);\n" +            // borde oscuro: se lee sobre verde, rastrojo y agua
  "  vec3 col = mix(vec3(0.05, 0.05, 0.04), vCol.rgb, body);\n" +
  "  float a = max(halo * 0.75, body);\n" +
  "  col = mix(vec3(0.93, 0.95, 1.0), col, step(0.02, a) * max(body, halo));\n" +
  "  a = max(a, wing * 0.38);\n" +
  "  a *= vCol.a;\n" +
  "  if (a < 0.01) discard;\n" +
  "  gl_FragColor = vec4(col, a);\n" +   // colores sRGB de la leyenda, tal cual (como la capa de biodiv: es un dato, no un material)
  "}\n";

function buildMesh() {
  if (mesh || !scene0) return;
  const hasH = terrain.active;
  geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAXI * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute("iPos", mk(3)); geo.setAttribute("iCol", mk(4)); geo.setAttribute("iSz", mk(2));
  geo.instanceCount = 0;
  mat = new THREE.ShaderMaterial({
    vertexShader: (hasH ? "#define RELIEF\n" + GLSL_DECL : "") + VS, fragmentShader: FS,
    uniforms: { ...(hasH ? withReliefU({}) : {}), uPx: { value: new THREE.Vector2(1, 1) }, uTime: uniforms.uTime }
  });
  mat.toneMapped = false;
  mat.transparent = true; mat.depthWrite = false; mat.depthTest = true;
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation; mat.blendSrc = THREE.SrcAlphaFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor;
  mat.blendSrcAlpha = THREE.ZeroFactor; mat.blendDstAlpha = THREE.OneFactor;   // no toca el alfa del framebuffer (MapLibre lo usa al componer)
  mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = CFG.renderOrder; mesh.name = "poliniz";
  scene0.add(mesh);
}

/* ---------- localizador en el suelo (aros) ----------
   Una malla chica por nube (malla × malla vértices) apoyada en el suelo: la CPU re-muestrea la altura (heightAtScene, relieve completo)
   solo cuando la nube se mueve o cambia de radio; el shader resta a6Low (relieve vivo). El dibujo es todo procedural en el fragmento,
   en coordenadas polares: cinco anillos (fino con cortes, segmentos gruesos, puntos, fino con dos perillas, centro), cada uno girando
   en su sentido, más un latido que agranda y achica todo apenas. Cada anillo lleva un borde oscuro tenue: se lee sobre rastrojo claro. */
const ARO_VS =
  "attribute vec2 aUv;\nvarying vec2 vUv;\n" +
  "void main() {\n  vec3 w = position;\n" +
  "  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
  "  vUv = aUv;\n  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n}\n";
const ARO_FS =
  "precision highp float;\n" +
  "varying vec2 vUv;\nuniform float uTime;\nuniform float uAlpha;\nuniform float uSeed;\nuniform float uLat;\nuniform float uGiro;\n" +
  "uniform vec3 uC1;\nuniform vec3 uC2;\n" +
  "const float TAU = 6.2831853;\n" +
  // banda de ancho w (en unidades del radio) centrada en c; aa = un píxel
  "float band(float r, float c, float w, float aa) { return 1.0 - smoothstep(0.5 * w - aa, 0.5 * w + aa, abs(r - c)); }\n" +
  // n arcos con ciclo de trabajo duty (fracción encendida), girados por ang
  "float arcs(float th, float ang, float n, float duty) { float f = fract((th + ang) / TAU * n); return smoothstep(0.0, 0.015, f) * (1.0 - smoothstep(duty - 0.015, duty, f)); }\n" +
  "void main() {\n" +
  "  float t = uTime * uGiro;\n" +
  "  vec2 p = vUv / (1.0 + uLat * sin(uTime * 2.4 + uSeed));\n" +   // latido
  "  float r = length(p);\n  if (r > 1.08) discard;\n" +
  "  float th = atan(p.y, p.x);\n" +
  "  float aa = max(fwidth(r), 1e-4);\n" +
  // núcleos (color) y bordes (oscuros, 3 px más anchos)
  "  float m1 = arcs(th,  t * 0.30 + uSeed, 3.0, 0.80);\n" +
  "  float m2 = arcs(th, -t * 0.45 - uSeed, 6.0, 0.52);\n" +
  "  float m5 = arcs(th,  t * 1.10, 2.0, 0.70);\n" +
  "  float c1 = band(r, 0.95, 0.014, aa) * m1;\n" +
  "  float c2 = band(r, 0.83, 0.050, aa) * m2;\n" +
  // anillo de puntos: 56 celdas angulares girando, un punto por celda
  "  float cells = 56.0, ac = fract((th + t * 0.65) / TAU * cells) - 0.5;\n" +
  "  float c3 = 1.0 - smoothstep(0.011 - aa, 0.011 + aa, length(vec2(ac * TAU * 0.70 / cells, r - 0.70)));\n" +
  "  float c4 = band(r, 0.55, 0.010, aa);\n" +
  "  vec2 kn = 0.55 * vec2(cos(-t * 0.40 + uSeed), sin(-t * 0.40 + uSeed));\n" +
  "  c4 = max(c4, 1.0 - smoothstep(0.024 - aa, 0.024 + aa, min(length(p - kn), length(p + kn))));\n" +
  "  float c5 = band(r, 0.13, 0.014, aa) * m5;\n" +
  "  float o1 = band(r, 0.95, 0.014 + 6.0 * aa, aa) * m1;\n" +
  "  float o2 = band(r, 0.83, 0.050 + 6.0 * aa, aa) * m2;\n" +
  "  float o4 = band(r, 0.55, 0.010 + 6.0 * aa, aa);\n" +
  "  float core1 = max(max(c1, c3), c5);\n" +   // color principal
  "  float core2 = max(c2, c4);\n" +            // color secundario
  "  float core = max(core1, core2), edge = max(max(o1, o2), o4);\n" +
  "  vec3 col = mix(uC2, uC1, step(core2, core1));\n" +
  "  col = mix(vec3(0.04, 0.06, 0.03), col, core / max(core, 1e-3) * step(1e-3, core));\n" +
  "  float a = max(core * 0.95, edge * 0.32);\n" +
  "  a = max(a, 0.07 * (1.0 - smoothstep(0.0, 0.97, r)));\n" +   // velo muy tenue dentro del aro: marca el área de la nube
  "  col = mix(col, uC1, step(core, 0.001) * step(edge, 0.001));\n" +
  "  a *= uAlpha;\n  if (a < 0.004) discard;\n" +
  "  gl_FragColor = vec4(col, a);\n}\n";

const srgb3 = hex => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const ARO_COL = { cursor: CFG.aro.colores.cursor.map(srgb3), ancla: CFG.aro.colores.ancla.map(srgb3) };

function newAro() {
  const A = CFG.aro, N = A.malla, hasH = terrain.active;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i; uv[k * 2] = -1.08 + 2.16 * i / (N - 1); uv[k * 2 + 1] = -1.08 + 2.16 * j / (N - 1);
    if (i < N - 1 && j < N - 1) idx.push(k, k + N, k + 1, k + 1, k + N, k + N + 1);
  }
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("aUv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    vertexShader: (hasH ? "#define RELIEF\n" + GLSL_DECL : "") + ARO_VS, fragmentShader: ARO_FS,
    uniforms: { ...(hasH ? withReliefU({}) : {}), uTime: uniforms.uTime, uAlpha: { value: 0 }, uSeed: { value: rnd() * TAU },
      uLat: { value: A.latido }, uGiro: { value: A.giro }, uC1: { value: ARO_COL.cursor[0] }, uC2: { value: ARO_COL.cursor[1] } }
  });
  m.toneMapped = false; m.transparent = true; m.depthWrite = false; m.depthTest = true; m.side = THREE.DoubleSide;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = CFG.renderOrder - 0.5; mesh.name = "poliniz-aro";
  scene0.add(mesh);
  return { mesh, g, m, a: 0, cx: NaN, cz: NaN, R: 0 };
}

/* Apoya la malla del aro en el suelo (solo si la nube se movió o cambió de radio) y funde su alfa. */
function updateAro(sw, dt) {
  if (!scene0) return;
  const want = sw.want && sw.inside ? 1 : 0;
  if (!sw.aro) { if (!want) return; sw.aro = newAro(); }
  const ar = sw.aro, A = CFG.aro;
  ar.a += (want - ar.a) * (1 - Math.exp(-dt / 0.25));
  const col = sw.id === "cursor" ? ARO_COL.cursor : ARO_COL.ancla;
  ar.m.uniforms.uC1.value = col[0]; ar.m.uniforms.uC2.value = col[1];
  ar.m.uniforms.uAlpha.value = ar.a * A.alfa;
  ar.mesh.visible = ar.a > 0.01;
  if (!ar.mesh.visible) return;
  const Rr = sw.R * A.escala * 1.08;
  if (Math.hypot(sw.x - ar.cx, sw.z - ar.cz) < 0.3 && Math.abs(Rr - ar.R) < ar.R * 0.01) return;
  ar.cx = sw.x; ar.cz = sw.z; ar.R = Rr;
  const N = A.malla, pos = ar.g.attributes.position.array;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = sw.x + Rr * (-1 + 2 * i / (N - 1)), z = sw.z + Rr * (-1 + 2 * j / (N - 1));
    pos[k * 3] = x; pos[k * 3 + 1] = hScene(x, z) + A.lift; pos[k * 3 + 2] = z;
  }
  ar.g.attributes.position.needsUpdate = true;
}
function disposeAro(sw) { if (!sw.aro) return; scene0.remove(sw.aro.mesh); sw.aro.g.dispose(); sw.aro.m.dispose(); sw.aro = null; }

/* ---------- nubes ---------- */
function newSwarm(id) {
  return { id, x: 0, z: 0, tx: 0, tz: 0, has: false, want: false, bichos: [], budget: 0, R: CFG.radio, d: Infinity, inside: false,
           n: 0, s: 0, lngLat: null };
}

/* Un bicho: especie, lugar "de casa" en el disco unitario, fases y su vuelo de llegada o de salida. */
function newBicho(sw, sp, now) {
  const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.95, dir = rnd() * TAU;
  return { sp, hx: Math.cos(a) * r, hz: Math.sin(a) * r, ph: rnd() * TAU, f1: 0.35 + rnd() * 0.5, f2: 0.6 + rnd() * 0.9,
           hh: CFG.alto[0] + rnd() * (CFG.alto[1] - CFG.alto[0]), sz: 0.8 + rnd() * 0.4, wp: rnd() * 100,
           st: 0, t0: now, dx: Math.cos(dir), dz: Math.sin(dir), px: 0, py: 0, pz: 0 };
}

/* Ajusta la población a la composición objetivo, con tope de cambios por segundo. */
function poblar(sw, target, now, dt) {
  sw.budget = Math.min(sw.budget + CFG.cambiosPorSeg * dt, 12);
  const vivos = new Int32Array(K);
  for (const b of sw.bichos) if (b.st < 2) vivos[b.sp]++;
  // primero las salidas (de las especies que sobran, la más sensible primero: así se "apagan" los colores en orden)
  for (let s = K - 1; s >= 0 && sw.budget >= 1; s--) {
    let extra = vivos[s] - target[s];
    for (let i = sw.bichos.length - 1; i >= 0 && extra > 0 && sw.budget >= 1; i--) {
      const b = sw.bichos[i];
      if (b.sp !== s || b.st === 2) continue;
      b.st = 2; b.t0 = now; b.lx = b.px; b.ly = b.py; b.lz = b.pz; extra--; sw.budget--;
    }
  }
  // después las llegadas, repartidas entre especies (la que más le falta primero)
  while (sw.budget >= 1 && sw.bichos.length < CFG.maxBichos * 2) {
    let best = -1, bf = 0;
    for (let s = 0; s < K; s++) { const f = target[s] - vivos[s]; if (f > bf) { bf = f; best = s; } }
    if (best < 0) break;
    sw.bichos.push(newBicho(sw, best, now)); vivos[best]++; sw.budget--;
  }
}

const ease = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function hScene(x, z) { return ctx0 && terrain.active ? ctx0.heightAtScene(x, z) : 0; }

/* metros por píxel CSS a la distancia de la cámara (para el radio mínimo en pantalla) */
function mPerPx(x, y, z) {
  const c = uniforms.uCamPos.value, dist = Math.hypot(c.x - x, c.y - y, c.z - z);
  const fov = (map && map.transform && map.transform.fov ? map.transform.fov : 36.87) * Math.PI / 180;
  const hpx = map ? map.getCanvas().clientHeight || 800 : 800;
  return dist * 2 * Math.tan(fov / 2) / hpx;
}

function updateSwarm(sw, now, dt, key) {
  // destino: la nube del puntero sigue al mouse; las anclas, a su lugar
  if (sw.want && sw.lngLat) {
    const [tx, tz] = ctx0.toScene(sw.lngLat[0], sw.lngLat[1]);
    sw.tx = tx; sw.tz = tz;
    if (!sw.has) { sw.x = tx; sw.z = tz; sw.has = true; }   // aparece donde está el mouse (no viaja desde la última posición)
  }
  const kf = 1 - Math.exp(-dt / Math.max(0.01, CFG.seguir));
  sw.x += (sw.tx - sw.x) * kf; sw.z += (sw.tz - sw.z) * kf;
  const smp = sample(key, sw.x, sw.z);
  sw.inside = sw.want && smp.inside; sw.d = smp.d;
  const target = sw.inside ? composicion(CFG, smp.d) : { n: 0, s: 0, counts: new Int32Array(K) };
  sw.n = target.n; sw.s = target.s;
  poblar(sw, target.counts, now, dt);
  if (!sw.want && !sw.bichos.length && !(sw.aro && sw.aro.a > 0.01)) sw.has = false;

  // suelo de la nube: plano por tres muestras (alcanza para 40-80 m; el relieve vivo lo resta el shader)
  const g0 = hScene(sw.x, sw.z);
  const y0 = g0;
  sw.R = Math.max(CFG.radio, CFG.radioMinPx * mPerPx(sw.x, y0, sw.z));
  const R = sw.R, gx = (hScene(sw.x + R * 0.5, sw.z) - g0) / (R * 0.5), gz = (hScene(sw.x, sw.z + R * 0.5) - g0) / (R * 0.5);
  const t = now / 1000;
  const keep = [];
  for (const b of sw.bichos) {
    // lugar de casa con deambular propio (suma de senos: nadie se queda quieto) y un giro lento de toda la nube
    const rot = t * 0.07;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const hx = b.hx * cr - b.hz * sr, hz = b.hx * sr + b.hz * cr;
    const wx = 0.16 * Math.sin(t * b.f1 * TAU * 0.5 + b.ph) + 0.06 * Math.sin(t * b.f2 * TAU + b.ph * 2.3);
    const wz = 0.16 * Math.cos(t * b.f1 * TAU * 0.43 + b.ph * 1.7) + 0.06 * Math.cos(t * b.f2 * TAU * 1.1 + b.ph);
    const ox = (hx + wx) * R, oz = (hz + wz) * R;
    const hy = b.hh * (0.75 + 0.25 * Math.sin(t * b.f2 * TAU * 0.7 + b.ph));
    let x = sw.x + ox, z = sw.z + oz, y = y0 + ox * gx + oz * gz + hy, a = 1;
    const age = (now - b.t0) / 1000;
    if (b.st === 0) {   // llega volando desde afuera y desde arriba
      const e = ease(age / CFG.llegada);
      const sx = sw.x + b.dx * R * 2.2, sz = sw.z + b.dz * R * 2.2, sy = y0 + 14;
      x = sx + (x - sx) * e; z = sz + (z - sz) * e; y = sy + (y - sy) * e;
      a = Math.min(1, age / (CFG.llegada * 0.4));
      if (age >= CFG.llegada) b.st = 1;
    } else if (b.st === 2) {   // se va: sale hacia afuera y arriba, y se desvanece
      const u = age / CFG.salida;
      if (u >= 1) continue;
      const e = u * u;
      x = b.lx + b.dx * R * 2.5 * e; z = b.lz + b.dz * R * 2.5 * e; y = b.ly + 16 * e;
      a = 1 - u;
    }
    b.px = x; b.py = y; b.pz = z; b.a = a;
    keep.push(b);
  }
  sw.bichos = keep;
  poliniz.info[sw.id] = { inside: sw.inside, d: sw.d, n: sw.n, s: sw.s, R: sw.R, lngLat: sw.lngLat, visible: sw.want && sw.inside };
  updateAro(sw, dt);
}

/* Sincroniza las nubes con el estado (cursor y anclas). Un ancla nueva sobre la nube del puntero se queda con sus bichos: el
   usuario ve que "deja" esa nube ahí, y el puntero arma una nueva desde cero. */
function syncSwarms() {
  let cur = swarms.get("cursor");
  if (!cur) { cur = newSwarm("cursor"); swarms.set("cursor", cur); }
  cur.want = poliniz.on && !!poliniz.cursor;
  if (cur.want) cur.lngLat = poliniz.cursor.lngLat;
  const ids = new Set(poliniz.anchors.map(a => a.id));
  for (const a of poliniz.anchors) {
    let sw = swarms.get(a.id);
    if (!sw) {
      if (cur.has && cur.bichos.length && ctx0) {
        const [ax, az] = ctx0.toScene(a.lngLat[0], a.lngLat[1]);
        if (Math.hypot(ax - cur.x, az - cur.z) < cur.R) {   // adopta la nube del puntero
          sw = cur; sw.id = a.id; swarms.set(a.id, sw);
          cur = newSwarm("cursor"); swarms.set("cursor", cur);
          cur.want = false;   // el puntero está sobre el ancla recién puesta: la UI lo vuelve a pedir al salir
        }
      }
      if (!sw) { sw = newSwarm(a.id); swarms.set(a.id, sw); }
    }
    sw.want = poliniz.on; sw.lngLat = a.lngLat;
  }
  for (const [id, sw] of swarms) if (id !== "cursor" && !ids.has(id)) { sw.want = false; delete poliniz.info[id]; }
}

on("poliniz", p => {
  if (p.on && !built) {
    // el cálculo tarda decenas a cientos de ms: se difiere para que la UI alcance a pintar "Calculando…"
    setTimeout(() => { buildGrids(); buildMesh(); if (map) map.triggerRepaint(); }, 30);
  }
  if (map) map.triggerRepaint();
});

export default {
  id: "poliniz",

  build(ctx, key, data) {
    ctx0 = ctx; DATA[key] = data;
    const group = new THREE.Group(); group.name = "poliniz-" + key;   // vacío: la malla vive en la escena (onRenderer)
    return { object3d: group, materials: [] };
  },

  onRenderer(renderer, scene) { scene0 = scene; if (built) buildMesh(); },

  update(frame) {
    const now = frame.now, dt = Math.min(0.1, Math.max(0, now - (lastNow || now)) / 1000);
    lastNow = now;
    if (!built || !mesh) return;
    syncSwarms();
    const key = appState.scenario;
    const pos = geo.attributes.iPos.array, col = geo.attributes.iCol.array, sz = geo.attributes.iSz.array;
    // tamaño en píxeles de dispositivo y escala píxel → NDC
    const cv = map.getCanvas(), dbw = cv.width || 1, dbh = cv.height || 1, dpr = dbw / Math.max(1, cv.clientWidth);
    mat.uniforms.uPx.value.set(2 / dbw, 2 / dbh);
    let n = 0, aros = 0;
    poliniz.info = {};   // se rearma en cada frame: lo que no se actualizó no tiene rótulo
    for (const [id, sw] of swarms) {
      if (!sw.has && !sw.want && !(sw.aro && sw.aro.a > 0.01)) continue;
      updateSwarm(sw, now, dt, key);
      for (const b of sw.bichos) {
        if (n >= MAXI) break;
        const c = SP_RGB[b.sp];
        pos[n * 3] = b.px; pos[n * 3 + 1] = b.py; pos[n * 3 + 2] = b.pz;
        col[n * 4] = c[0]; col[n * 4 + 1] = c[1]; col[n * 4 + 2] = c[2]; col[n * 4 + 3] = b.a;
        sz[n * 2] = CFG.puntoPx * b.sz * dpr; sz[n * 2 + 1] = b.wp;
        n++;
      }
      if (sw.aro) aros++;
      if (id !== "cursor" && !sw.want && !sw.bichos.length && !(sw.aro && sw.aro.a > 0.01)) { disposeAro(sw); swarms.delete(id); }
    }
    geo.instanceCount = n;
    geo.attributes.iPos.needsUpdate = geo.attributes.iCol.needsUpdate = geo.attributes.iSz.needsUpdate = true;
    mesh.visible = n > 0;
    let arosVis = false;
    for (const sw of swarms.values()) if (sw.aro && sw.aro.mesh.visible) arosVis = true;
    idleDriver.request("poliniz", n > 0 || arosVis);
    poliniz.count = n;
  },

  dispose() { if (geo) geo.dispose(); if (mat) mat.dispose(); for (const sw of swarms.values()) disposeAro(sw); },

  stats() { return built ? { poliniz: { bichos: poliniz.count || 0, nubes: swarms.size, gridMs: poliniz.ms } } : {}; }
};

/* QA: semilla fija de las posiciones al azar de los bichos (capturas repetibles). */
export function polinizSeed(s) { seed = s >>> 0; }
