/* ============ Sistema de render: simulador de carbono, modo continuo ============
   Plan: docs/carbono/PLAN.md (C3). Diales: CARBONO.continuo en core/config.js. Variante B de los bocetos (docs/carbono/bocetos/),
   elegida por el dueño el 2026-12-10, con la MISMA nube del modo bolitas: sigue al mouse y hasta 3 quedan ancladas (carbono.js las
   mueve, dibuja el aro y escribe el rótulo; acá solo se leen con carbonoNubes()). Dentro de cada nube:
     1. Suelo pintado con la tasa (paleta natural: verde atrapa, rojo pierde), en degradado y con el borde de la nube difuminado.
     2. Vectores: nacen en puntos al azar del disco como las bolitas (model.flujo: más tasa, más vectores). Los que atrapan bajan en
        remolino y se meten en el suelo; los que pierden suben y se doblan con el viento. Más tasa = más largos, más altos y más rápidos.
     3. Copos de CO₂: sobre lo que pierde nacen cúmulos que crecen y suben a la altura de la nube y quedan flotando: con la nube quieta
        la región se va cubriendo (hasta maxPorNube); al moverla, lo que quedó atrás se aleja con el viento y se deshace de a poco.
   Vectores y copos quedan en el mundo (no viajan con la nube), así al deslizarla dejan su estela, como las bolitas.

   Medidas en fracciones del radio de la nube (R): crecen con el zoom igual que la nube (radioMinPx).
   CPU: nacimientos y compactado de los vivos en buffers preasignados (≤ 3000 vectores, ≤ 500 copos); la posición de cada vector y de cada
   copo en su edad la calcula el vertex shader (t0 por instancia y un reloj propio uNow). Suelo: textura RGBA8 de la tasa normalizada por
   paisaje (r = s, g = adentro), LINEAR. Draws: suelo 1 + vectores 1 + copos 1 (solo los que tienen algo). Relieve vivo: alturas con
   relieve completo y a6Low en el VS. Reposo: idleDriver mientras haya nubes, vectores o copos. Costo cero hasta elegir el modo.

   Modo mapa (CARBONO.mapa, dueño 2026-12-14/15): la misma malla y la misma textura pintadas en todo el campo (uT = 1, con su opacidad
   uAT del deslizador del panel), y los vectores naciendo en todo el campo según la tasa de cada ambiente (nacerCampo). La nube ya no
   larga vectores ni copos ni pinta su disco: queda para leer la tasa (aro y rótulo de carbono.js). En la UI, el modo "continuo" se
   llama "Nube" y el de bolitas está oculto. */
import * as THREE from "three";
import { CARBONO } from "../../core/config.js?v=20261254";
import { state as appState } from "../../core/state.js?v=20261254";
import { map } from "../../map/style.js?v=20261254";
import { idleDriver } from "../idle.js?v=20261254";
import { uniforms } from "../lighting.js?v=20261254";
import { GLSL_ADFOG, GLSL_FOG_UNIFORMS } from "../shaderlib.js?v=20261254";
import { GLSL_DECL, lowAt, terrain, withReliefU } from "../../terrain/terrain.js?v=20261254";
import { carbono } from "../../carbono/state.js?v=20261254";
import { flujo } from "../../carbono/model.js?v=20261254";
import { normal, GLSL_PALETA } from "../../carbono/paleta.js?v=20261254";
import { carbonoDatos, carbonoNubes } from "./carbono.js?v=20261254";

const CC = CARBONO.continuo, VC = CC.vectores, NC = CC.nube;
const NP = 10;                     // puntos por vector (cinta en pantalla)
const MAXN = 4;                    // nubes a la vez: el puntero + CARBONO.maxAnclas
const TAU = Math.PI * 2;
const glf = v => (s => /[.e]/.test(s) ? s : s + ".0")(String(+v));

let scene0 = null, suelo = null, vec = null, cop = null, lastNow = 0, t0 = 0, alpha = 0, todo = 0;   // todo: fundido del modo mapa
let seed = 13579;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const vivos = { v: [], c: [] };    // { ... } por vector / copo
const acc = new Map();             // acumuladores de intentos por nube (clave: índice de nube en el frame)

/* ---------- comunes ---------- */
const hS = (ctx, x, z) => ctx && terrain.active ? ctx.heightAtScene(x, z) : 0;
function mezcla(m, transparente) {   // no toca el alfa del framebuffer (MapLibre compone con él)
  m.depthTest = true; m.depthWrite = false; m.transparent = transparente; m.toneMapped = false;
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  m.side = THREE.DoubleSide;
}
const RELIEF = () => terrain.active ? "#define RELIEF\n" + GLSL_DECL : "";
const reliefU = () => terrain.active ? withReliefU({}) : {};
const FOG = { uFogColor: uniforms.uFogColor, uFogNear: uniforms.uFogNear, uFogFar: uniforms.uFogFar, uFogMax: uniforms.uFogMax, uFogRel: uniforms.uFogRel };
const SRGB2LIN = "vec3 srgb2lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }\n";
const NOISE =
  "float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\n" +
  "float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n" +
  "  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }\n" +
  "float fbm(vec2 p) { float s = 0.0, a = 0.5; mat2 R = mat2(0.8, 0.6, -0.6, 0.8); for (int i = 0; i < 5; i++) { s += a * vn(p); p = R * p * 2.03 + 17.1; a *= 0.5; } return s / 0.96875; }\n";

/* ---------- 1. suelo: textura de la tasa por paisaje + malla sobre el campo, visible solo dentro de las nubes ---------- */
function blur(src, W, H, r, passes) {
  let a = src.slice(), b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < H; j++) {           // horizontal (suma móvil)
      let s = 0; const o = j * W;
      for (let i = -r; i <= r; i++) s += a[o + Math.min(W - 1, Math.max(0, i))];
      for (let i = 0; i < W; i++) { b[o + i] = s / (2 * r + 1); s += a[o + Math.min(W - 1, i + r + 1)] - a[o + Math.max(0, i - r)]; }
    }
    for (let i = 0; i < W; i++) {           // vertical
      let s = 0;
      for (let j = -r; j <= r; j++) s += b[Math.min(H - 1, Math.max(0, j)) * W + i];
      for (let j = 0; j < H; j++) { a[j * W + i] = s / (2 * r + 1); s += b[Math.min(H - 1, j + r + 1) * W + i] - b[Math.max(0, j - r) * W + i]; }
    }
  }
  return a;
}

function armarSuelo(key) {
  const d = carbonoDatos(key), g = d.g, T = d.T, ctx = d.ctx;
  if (!g || !T || !ctx) return null;
  const f = Math.max(1, Math.round(Math.max(CC.celdaTex, g.c) / g.c)), cs = g.c * f, pad = 3;
  const nx = Math.ceil(g.W / f) + 2 * pad, ny = Math.ceil(g.H / f) + 2 * pad;
  const sIn = new Float32Array(nx * ny), inn = new Float32Array(nx * ny);
  for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) {
    const k = g.cls[j * g.W + i];
    if (!k) continue;
    const q = (Math.floor(j / f) + pad) * nx + Math.floor(i / f) + pad, w = 1 / (f * f);
    sIn[q] += normal(CC, T[k]) * w; inn[q] += w;
  }
  const r = Math.max(1, Math.round(CC.desenfoqueM / cs / 2));
  const bs = blur(sIn, nx, ny, r, 2), bi = blur(inn, nx, ny, r, 2);
  const px = new Uint8Array(nx * ny * 4);
  for (let q = 0; q < nx * ny; q++) {
    const s = bi[q] > 1e-4 ? bs[q] / bi[q] : 0;   // promedio pesado por "adentro": el borde del campo no se aclara hacia 0
    px[q * 4] = Math.round((s * 0.5 + 0.5) * 255); px[q * 4 + 1] = Math.round(Math.min(1, bi[q]) * 255); px[q * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(px, nx, ny, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  const X0 = g.x0 - pad * cs, Z0 = g.z0 - pad * cs, X1 = X0 + nx * cs, Z1 = Z0 + ny * cs;
  const uG = new THREE.Vector4(1 / (nx * cs), -X0 / (nx * cs), 1 / (ny * cs), -Z0 / (ny * cs));
  // malla sobre el relieve
  const st = CC.mallaM, mx = Math.ceil((X1 - X0) / st) + 1, mz = Math.ceil((Z1 - Z0) / st) + 1;
  const pos = new Float32Array(mx * mz * 3), idx = new Uint32Array((mx - 1) * (mz - 1) * 6);
  for (let j = 0; j < mz; j++) for (let i = 0; i < mx; i++) {
    const k = j * mx + i, x = X0 + i * st, z = Z0 + j * st;
    pos[k * 3] = x; pos[k * 3 + 1] = hS(ctx, x, z); pos[k * 3 + 2] = z;
  }
  let n = 0;
  for (let j = 0; j < mz - 1; j++) for (let i = 0; i < mx - 1; i++) { const a = j * mx + i; idx.set([a, a + mx, a + 1, a + 1, a + mx, a + mx + 1], n); n += 6; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return { key, ver: d.ver, tex, uG, geo };
}

function nuevoSuelo() {
  const C = []; for (let i = 0; i < MAXN; i++) C.push(new THREE.Vector4(0, 0, 1, 0));
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() +
      "uniform vec3 uCamPos;\nvarying vec3 vWp;\n" +
      "void main() {\n  vec3 w = position;\n  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
      "  w.y += " + glf(CC.liftDist) + " * max(length(uCamPos - w) - " + glf(CC.liftDesdeM) + ", 0.0) + " + glf(CC.lift) + ";\n" +
      "  vWp = w;\n  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n}\n",
    fragmentShader: "precision highp float;\nvarying vec3 vWp;\n" +
      "uniform sampler2D tD;\nuniform vec4 uG;\nuniform vec3 uCamPos;\nuniform float uA;\nuniform float uT;\nuniform float uAT;\nuniform vec4 uC[" + MAXN + "];\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + SRGB2LIN + GLSL_PALETA + NOISE +
      "void main() {\n" +
      // máscara de las nubes (x, z, R, alfa): borde difuminado y un poco irregular, para que no sea un disco pintado
      "  float m = 0.0;\n" +
      "  for (int i = 0; i < " + MAXN + "; i++) { vec4 c = uC[i]; if (c.w <= 0.0) continue;\n" +
      "    float d = length(vWp.xz - c.xy) / c.z + 0.12 * (fbm(vWp.xz / c.z * 2.5) - 0.5);\n" +
      "    m = max(m, c.w * (1.0 - smoothstep(" + glf(CC.borde) + ", 1.0, d))); }\n" +
      "  vec4 d = texture2D(tD, vec2(vWp.x * uG.x + uG.y, vWp.z * uG.z + uG.w));\n" +
      "  float a = max(uA * m, uAT * uT) * smoothstep(0.02, 0.6, d.g);\n  if (a < 0.003) discard;\n" +   // uT: modo mapa (todo el campo)
      "  gl_FragColor = vec4(srgb2lin(paleta(d.r * 2.0 - 1.0)), a);\n  #include <colorspace_fragment>\n" +
      "  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, adFog(length(uCamPos - vWp)));\n}\n",
    uniforms: { ...reliefU(), ...FOG, uCamPos: uniforms.uCamPos, tD: { value: null }, uG: { value: new THREE.Vector4() },
      uA: { value: CC.opacidad }, uT: { value: 0 }, uAT: { value: 1 }, uC: { value: C } }
  });
  mezcla(m, false);   // lista opaca, después del dosel de cultivos (que no escribe profundidad) y antes de los vectores
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
  mesh.frustumCulled = false; mesh.renderOrder = -7.4; mesh.name = "carbono-continuo-suelo"; mesh.visible = false;
  scene0.add(mesh);
  return { mesh, m, cache: {} };
}

/* ---------- 2. vectores ---------- */
/* Estilo de las flechitas (CARBONO.continuo.vectores.estilo / ?flechas=N): lo lee en cada frame, así QA y staging lo cambian en vivo. */
let estiloPuesto = -1;
function aplicarEstilo(u) {
  const n = VC.estilo | 0;
  if (n === estiloPuesto) return;
  const e = VC.estilos[n] || VC.estilos[0];
  estiloPuesto = n;
  u.uAnchoK.value = e.anchoK; u.uCola.value = e.cola; u.uAlfaBorde.value = e.alfaBorde; u.uLargoK.value = e.largoK || 1;
  u.uBordePx.value.set(...[].concat(e.bordePx, e.bordePx).slice(0, 2));   // número, o [atrapa, pierde]
  u.uFijo.value = e.cuerpo ? 1 : 0;
  if (e.cuerpo) {
    u.uCuerpoC.value.fromArray(e.cuerpo[0]); u.uCuerpoE.value.fromArray(e.cuerpo[1]);
    u.uBordeC.value.fromArray(e.borde[0]); u.uBordeE.value.fromArray(e.borde[1]);
    u.uCabezaC.value.fromArray(e.cabeza[0]); u.uCabezaE.value.fromArray(e.cabeza[1]);
  }
}

function nuevosVectores() {
  const geo = new THREE.InstancedBufferGeometry(), idx = [];
  for (let k = 0; k < NP - 1; k++) { const a = 2 * k; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(NP * 2 * 3), 3));   // ficticio: el shader usa gl_VertexID
  geo.setIndex(idx);
  const mk = () => { const a = new THREE.InstancedBufferAttribute(new Float32Array(VC.max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute("iA", mk()); geo.setAttribute("iB", mk());
  geo.instanceCount = 0;
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() +
      "attribute vec4 iA;\nattribute vec4 iB;\n" +   // iA = (x, suelo, z, k = ±√(|tasa|/ref)) · iB = (t0, fase, s del color, R)
      "uniform float uNow;\nuniform vec2 uPx;\nuniform float uAnchoK;\nuniform float uLargoK;\nuniform vec2 uBordePx;\nuniform float uCola;\nvarying float vBorde;\n" +
      "varying float vT;\nvarying float vA;\nvarying float vSide;\nvarying float vS;\nvarying float vHalf;\nvarying vec3 vWp;\n" +
      "const int NP = " + NP + ";\n" +
      "vec3 camino(float d, float H, float k, float ph, float R) {\n" +   // punto a d m del suelo en una columna de alto H
      "  vec3 p = iA.xyz;\n  float u = clamp(d / H, 0.0, 1.0);\n  p.y += d;\n" +
      "  if (k > 0.0) { float r = " + glf(VC.helice) + " * R * u; float an = ph + d / R * 8.0; p.x += r * cos(an); p.z += r * sin(an); }\n" +
      "  else { p.x += " + glf(VC.viento[0]) + " * R * u * u + 0.03 * R * sin(ph + d / R * 6.5) * u; p.z += " + glf(VC.viento[1]) + " * R * u * u; }\n" +
      "  #ifdef RELIEF\n  p.y -= a6Low(p.xz);\n  #endif\n  return p;\n}\n" +
      "void main() {\n" +
      "  float k = iA.w, ak = abs(k), R = iB.w;\n" +
      "  float H = mix(" + glf(VC.alto[0]) + ", " + glf(VC.alto[1]) + ", ak) * R, L = mix(" + glf(VC.largo[0]) + ", " + glf(VC.largo[1]) + ", ak) * R * uLargoK;\n" +
      "  float sp = mix(" + glf(VC.vel[0]) + ", " + glf(VC.vel[1]) + ", ak) * R;\n" +
      "  float head = (uNow - iB.x) * sp;\n" +
      "  int j = gl_VertexID >> 1;\n  float side = float((gl_VertexID & 1) * 2 - 1);\n" +
      "  float tj = float(j) / float(NP - 1);\n  float s = head - L * tj;\n" +   // distancia recorrida por este punto de la cola
      "  float d = k > 0.0 ? H - s : s;\n  float dc = clamp(d, 0.0, H), e = 0.02 * R;\n" +
      "  vec3 P = camino(dc, H, k, iB.y, R), Pa = camino(clamp(dc - e, 0.0, H), H, k, iB.y, R), Pb = camino(clamp(dc + e, 0.0, H), H, k, iB.y, R);\n" +
      "  vec4 C = projectionMatrix * viewMatrix * vec4(P, 1.0);\n" +
      "  vec4 CA = projectionMatrix * viewMatrix * vec4(Pa, 1.0), CB = projectionMatrix * viewMatrix * vec4(Pb, 1.0);\n" +
      "  float vis = step(0.0, s) * step(s, H);\n" +
      "  float env = smoothstep(0.0, 0.12 * H, s) * (1.0 - smoothstep(0.82 * H, H, s));\n" +
      "  vec2 dd = (CB.xy / CB.w - CA.xy / CA.w) / uPx;\n  float len = length(dd);\n" +
      "  vec2 nn = len > 1e-4 ? vec2(-dd.y, dd.x) / len : vec2(1.0, 0.0);\n" +
      "  float hw = 0.5 * mix(" + glf(VC.anchoPx[0]) + ", " + glf(VC.anchoPx[1]) + ", ak) * uAnchoK + (k > 0.0 ? uBordePx.x : uBordePx.y);\n  vBorde = k > 0.0 ? uBordePx.x : uBordePx.y;\n" +   // + filo de contraste
      "  gl_Position = C;\n  gl_Position.xy += nn * side * hw * uPx * C.w;\n" +
      "  if (C.w < 0.01 || vis <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n" +
      "  vT = tj;\n  vA = vis * env * pow(1.0 - tj, uCola);\n  vSide = side;\n  vS = iB.z;\n  vHalf = hw;\n  vWp = P;\n}\n",
    fragmentShader: "precision highp float;\n" +
      "varying float vT;\nvarying float vA;\nvarying float vSide;\nvarying float vS;\nvarying float vHalf;\nvarying vec3 vWp;\n" +
      "uniform float uA;\nuniform vec3 uCamPos;\nvarying float vBorde;\nuniform float uAlfaBorde;\nuniform float uFijo;\n" +
      "uniform vec3 uCuerpoC;\nuniform vec3 uCuerpoE;\nuniform vec3 uBordeC;\nuniform vec3 uBordeE;\nuniform vec3 uCabezaC;\nuniform vec3 uCabezaE;\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + GLSL_PALETA +
      "void main() {\n" +
      "  float dpx = abs(vSide) * vHalf;\n" +
      "  float core = clamp(vHalf - vBorde + 0.5 - dpx, 0.0, 1.0), edge = clamp(vHalf + 0.5 - dpx, 0.0, 1.0);\n" +
      "  vec3 pc = paleta(vS);\n" +
      // los que suben: naranja encendido hacia el rojo (más claro que el suelo rojo, para que se lean); los que bajan: verde claro
      "  vec3 lt = vS < 0.0 ? mix(pc, vec3(1.0, 0.55, 0.22), 0.55) : mix(pc, vec3(0.80, 1.0, 0.62), 0.35);\n" +
      "  vec3 hd = vS < 0.0 ? vec3(1.0, 0.86, 0.62) : vec3(0.90, 1.0, 0.85);\n" +
      "  vec3 col = mix(hd, lt, smoothstep(0.0, 0.4, vT));\n" +                 // cabeza clara, cola del color del ambiente
      "  vec3 bd = pc * 0.2;\n" +
      // estilos con colores fijos (CARBONO.continuo.vectores.estilos): no dependen del suelo, así contrastan sobre cualquier color
      "  if (uFijo > 0.5) { bool cap = vS >= 0.0;\n" +
      "    col = mix(cap ? uCabezaC : uCabezaE, cap ? uCuerpoC : uCuerpoE, smoothstep(0.0, 0.3, vT)); bd = cap ? uBordeC : uBordeE; }\n" +
      "  col = mix(bd, col, core / max(edge, 1e-3));\n" +                // filo de contraste: se lee sobre el suelo del mismo color
      "  float a = vA * max(core, edge * uAlfaBorde) * " + glf(VC.alfa) + " * uA;\n" +
      "  if (a < 0.004) discard;\n" +
      "  gl_FragColor = vec4(mix(col, uFogColor, adFog(length(uCamPos - vWp))), a);\n}\n",
    uniforms: { ...reliefU(), ...FOG, uCamPos: uniforms.uCamPos, uNow: { value: 0 }, uPx: { value: new THREE.Vector2(0.002, 0.002) }, uA: { value: 1 },
      uAnchoK: { value: 1 }, uLargoK: { value: 1 }, uBordePx: { value: new THREE.Vector2(0.8, 0.8) }, uCola: { value: 1.1 }, uAlfaBorde: { value: 0.6 }, uFijo: { value: 0 },
      uCuerpoC: { value: new THREE.Vector3() }, uCuerpoE: { value: new THREE.Vector3() }, uBordeC: { value: new THREE.Vector3() },
      uBordeE: { value: new THREE.Vector3() }, uCabezaC: { value: new THREE.Vector3() }, uCabezaE: { value: new THREE.Vector3() } }
  });
  mezcla(m, true);
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = CARBONO.renderOrder + 0.2; mesh.name = "carbono-continuo-vectores"; mesh.visible = false;
  scene0.add(mesh);
  return { mesh, geo, m };
}

/* ---------- 3. copos de CO₂ ---------- */
function nuevosCopos() {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mk = () => { const a = new THREE.InstancedBufferAttribute(new Float32Array(NC.max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute("iA", mk()); geo.setAttribute("iB", mk()); geo.setAttribute("iC", mk());
  geo.instanceCount = 0;
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() +
      "attribute vec4 iA;\nattribute vec4 iB;\nattribute vec4 iC;\n" +   // iA = (x, y final, z, radio) · iB = (t0, semilla, vida, densidad) · iC = (subida, viento x, viento z, -)
      "uniform float uNow;\n" +
      "varying vec2 vUv;\nvarying float vF;\nvarying float vSeed;\nvarying vec3 vWp;\nvarying vec3 vR;\nvarying vec3 vU;\n" +
      "void main() {\n" +
      "  float age = uNow - iB.x;\n" +
      "  float g = smoothstep(0.0, " + glf(NC.formacionS) + ", age);\n" +     // se forma: crece y sube
      "  float f = g * (1.0 - smoothstep(iB.z - " + glf(NC.deshacer) + ", iB.z, age));\n" +          // y al final de su vida se deshace
      "  vec3 c = iA.xyz;\n  #ifdef RELIEF\n  c.y -= a6Low(c.xz);\n  #endif\n" +
      "  c.y -= iC.x * (1.0 - g) * (1.0 - g);\n  c.xz += iC.yz * age;\n  c.y += 0.04 * iA.w * sin(age * 0.35 + iB.y);\n" +
      "  vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);\n  vec3 U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);\n" +
      "  float r = iA.w * (0.35 + 0.65 * g) * (1.0 + 0.15 * (1.0 - f) * step(0.99, g));\n" +   // al deshacerse se abre un poco
      "  vec3 w = c + (R * position.x + U * position.y * 0.72) * r;\n" +
      "  vUv = position.xy;\n  vF = f * iB.w;\n  vSeed = iB.y;\n  vWp = w;\n  vR = R;\n  vU = U;\n" +
      "  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n  if (f <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n}\n",
    fragmentShader: "precision highp float;\n" +
      "varying vec2 vUv;\nvarying float vF;\nvarying float vSeed;\nvarying vec3 vWp;\nvarying vec3 vR;\nvarying vec3 vU;\n" +
      "uniform vec3 uCamPos;\nuniform float uA;\nuniform vec3 uSunDir;\nuniform float uNow;\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + NOISE +
      "void main() {\n" +
      "  float nz = fbm(vUv * 2.2 + vSeed + uNow * 0.012);\n" +
      "  float r = length(vUv) + 0.38 * (nz - 0.5);\n  if (r > 1.0) discard;\n" +
      "  float rr = clamp(length(vUv), 0.0, 0.999);\n" +
      "  vec3 n = normalize(vR * vUv.x + vU * vUv.y + normalize(uCamPos - vWp) * sqrt(1.0 - rr * rr));\n" +
      "  float l = 0.42 + 0.58 * max(dot(n, normalize(uSunDir)), 0.0) + 0.18 * (nz - 0.5);\n" +
      // gris humo con un dejo pardo (no es una nube de lluvia: es lo que el campo largó)
      "  vec3 col = mix(vec3(0.33, 0.30, 0.285), vec3(0.80, 0.765, 0.72), clamp(l, 0.0, 1.0));\n" +
      "  float a = (1.0 - smoothstep(0.35, 1.0, r)) * vF * uA * smoothstep(" + glf(NC.cerca[0]) + ", " + glf(NC.cerca[1]) + ", length(uCamPos - vWp)) * " + glf(NC.alfa) + ";\n" +
      "  if (a < 0.004) discard;\n" +
      "  gl_FragColor = vec4(mix(col, uFogColor, adFog(length(uCamPos - vWp))), a);\n}\n",
    uniforms: { ...reliefU(), ...FOG, uCamPos: uniforms.uCamPos, uSunDir: uniforms.uSunDir, uNow: { value: 0 }, uA: { value: 1 } }
  });
  mezcla(m, true);
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = CARBONO.renderOrder + 0.4; mesh.name = "carbono-continuo-copos"; mesh.visible = false;
  scene0.add(mesh);
  return { mesh, geo, m };
}

/* ---------- nacimientos ---------- */
function clsAt(g, x, z) {
  const i = Math.floor((x - g.x0) / g.c), j = Math.floor((z - g.z0) / g.c);
  return i < 0 || j < 0 || i >= g.W || j >= g.H ? 0 : g.cls[j * g.W + i];
}
const enDisco = (nb, f = 1) => { const a = rnd() * TAU, r = Math.sqrt(rnd()) * nb.R * f; return [nb.x + Math.cos(a) * r, nb.z + Math.sin(a) * r]; };

/* Nube (dueño 2026-12-16): la cola más larga del estilo (largoK) hace vivir más a cada vector y, con los mismos nacimientos, habría
   más vectores a la vez. Se compensa la probabilidad de nacer con la vida relativa: misma cantidad en pantalla que antes del estilo. */
function densidadNube(r) {
  const lk = (VC.estilos[VC.estilo | 0] || {}).largoK || 1;
  if (lk === 1) return 1;
  const ak = Math.min(1, Math.sqrt(Math.abs(r) / CC.refCap));
  const H = VC.alto[0] + (VC.alto[1] - VC.alto[0]) * ak, L = VC.largo[0] + (VC.largo[1] - VC.largo[0]) * ak;
  return (H + L) / (H + L * lk);
}

/* Un vector en (x, z) con tasa r y escala R (m): largo, altura y velocidad con la misma escala para los dos signos. */
function nacerVector(x, z, r, R, now, ctx) {
  const k = Math.sign(r) * Math.min(1, Math.sqrt(Math.abs(r) / CC.refCap));
  const ak = Math.abs(k), H = (VC.alto[0] + (VC.alto[1] - VC.alto[0]) * ak) * R, L = (VC.largo[0] + (VC.largo[1] - VC.largo[0]) * ak) * R;
  const sp = (VC.vel[0] + (VC.vel[1] - VC.vel[0]) * ak) * R;
  const lk = (VC.estilos[VC.estilo | 0] || {}).largoK || 1;   // el estilo puede alargar la cola: vive lo que tarda en salir entera
  vivos.v.push({ x, y: hS(ctx, x, z), z, k, t0: now, ph: rnd() * TAU, s: normal(CC, r), R, fin: now + 1000 * (H + L * lk) / sp });
  vivos.nuevosV = true;
}

/* Metros por píxel de pantalla en un punto de la escena (misma cuenta que el radio de la nube en carbono.js). */
function mPerPx(x, y, z) {
  const c = uniforms.uCamPos.value, dist = Math.hypot(c.x - x, c.y - y, c.z - z);
  const fov = (map && map.transform && map.transform.fov ? map.transform.fov : 36.87) * Math.PI / 180;
  return dist * 2 * Math.tan(fov / 2) / (map.getCanvas().clientHeight || 800);
}

/* Modo mapa (dueño 2026-12-15): los vectores nacen en todo el campo, no en la nube. Puntos al azar parejos EN PANTALLA (así el campo
   visible tiene la misma densidad de cerca y de lejos, y al acercarse la vista se llena igual), proyectados al suelo; cada intento
   prospera con model.flujo de la tasa del ambiente del punto. El tamaño del vector sigue a la distancia (CARBONO.mapa.vectores.radioPx):
   se ven del mismo tamaño en pantalla, como las flechas de la nube. Sin copos de CO₂. */
let accCampo = 0, msMedio = 0, sueloY = 0, sueloG = null;   // sueloY: altura del plano de muestreo (la del centro de la grilla sueloG)
const INV = new THREE.Matrix4(), P0 = new THREE.Vector4(), P1 = new THREE.Vector4();
/* Pantalla → suelo con la inversa de la matriz de la escena del frame (un plano horizontal a la altura media del campo): map.unproject
   costaba ~0,2 ms por punto y eran ~20 por frame (los tirones del modo mapa). El desvío por el relieve solo corre un poco la densidad:
   el vector se dibuja igual sobre el suelo real. */
let yPlano = 0;
function aSuelo(px, py, out) {
  P0.set(px * 2 - 1, 1 - py * 2, 0, 1).applyMatrix4(INV); P1.set(px * 2 - 1, 1 - py * 2, 0.9, 1).applyMatrix4(INV);
  if (!P0.w || !P1.w) return false;
  const ax = P0.x / P0.w, ay = P0.y / P0.w, az = P0.z / P0.w, bx = P1.x / P1.w, by = P1.y / P1.w, bz = P1.z / P1.w;
  const dy = by - ay;
  if (Math.abs(dy) < 1e-9) return false;
  const t = (yPlano - ay) / dy;
  if (!(t > 0)) return false;   // rayo que no baja al suelo (horizonte, cielo)
  out[0] = ax + (bx - ax) * t; out[1] = az + (bz - az) * t;
  return true;
}
const XZ = [0, 0];
function nacerCampo(d, dt, now, viewProj) {
  const M = CARBONO.mapa.vectores, g = d.g, T = d.T, ctx = d.ctx;
  accCampo = Math.min(accCampo + M.intentosPorSeg * dt, M.intentosPorSeg * 0.2);
  if (accCampo < 1) return;
  // con el relieve vivo (k): lo horneado menos lo que el suelo está bajado. Sin esto, al apagarse el relieve (a mano o por fluidez)
  // el plano quedaba a la altura del relieve completo, cientos de metros arriba del suelo plano, y las flechitas nacían fuera de cuadro
  const cx = g.x0 + g.W * g.c / 2, cz = g.z0 + g.H * g.c / 2;
  if (sueloG !== g) { sueloG = g; sueloY = hS(ctx, cx, cz); }
  yPlano = sueloY - lowAt(cx, cz);
  INV.copy(viewProj).invert();
  while (accCampo >= 1 && vivos.v.length < VC.max) {
    accCampo--;
    if (!aSuelo(rnd(), M.desdeArriba + rnd() * (1 - M.desdeArriba), XZ)) continue;
    const x = XZ[0], z = XZ[1], r = T[clsAt(g, x, z)];
    if (!r || rnd() >= flujo(CARBONO, r)) continue;
    nacerVector(x, z, r, Math.max(M.radioMinM, M.radioPx * mPerPx(x, hS(ctx, x, z) - lowAt(x, z), z)), now, ctx);
  }
}

function nacer(nubes, d, dt, now) {
  const g = d.g, T = d.T, ctx = d.ctx;
  nubes.forEach((nb, i) => {
    if (!nb.activa) { acc.delete(i); return; }
    const A = acc.get(i) || { v: 0, c: 0 };
    acc.set(i, A);
    // vectores
    A.v = Math.min(A.v + VC.intentosPorSeg * dt, 12);
    while (A.v >= 1 && vivos.v.length < VC.max) {
      A.v--;
      const [x, z] = enDisco(nb), r = T[clsAt(g, x, z)];
      if (!r || rnd() >= flujo(CARBONO, r) * densidadNube(r)) continue;
      nacerVector(x, z, r, nb.R, now, ctx);
    }
    // copos: solo sobre lo que pierde, hasta llenar la nube
    A.c = Math.min(A.c + NC.intentosPorSeg * dt, 4);
    while (A.c >= 1) {
      A.c--;
      const [x, z] = enDisco(nb, 0.9), r = T[clsAt(g, x, z)];
      if (!(r < 0) || rnd() >= Math.sqrt(Math.min(1, -r / CC.refEm))) continue;
      let cerca = 0;
      for (const c of vivos.c) if (Math.hypot(c.x - nb.x, c.z - nb.z) < nb.R * 1.1 && now < c.t0 + (c.vida - NC.deshacer) * 1000) cerca++;
      if (cerca >= NC.maxPorNube) break;
      const n = 1 + Math.floor(rnd() * NC.porCumulo), e = Math.min(1, -r / CC.refEm);
      let h = 0; for (const [a, b] of [[0, 0], [-0.6, 0], [0.6, 0], [0, -0.6], [0, 0.6]]) h += hS(ctx, x + a * nb.R, z + b * nb.R);
      const y0 = h / 5 + (NC.alto[0] + rnd() * (NC.alto[1] - NC.alto[0])) * nb.R;
      for (let q = 0; q < n && vivos.c.length < NC.max; q++) {   // un cúmulo: el primero al centro, los otros alrededor y alguno más arriba
        const an = rnd() * TAU, rr = q ? (0.2 + rnd() * 0.35) * nb.R : 0, up = q ? rnd() * rnd() * 0.35 * nb.R : 0;
        vivos.c.push({ x: x + Math.cos(an) * rr, y: y0 + up, z: z + Math.sin(an) * rr * 0.8,
          r: (NC.copo[0] + rnd() * (NC.copo[1] - NC.copo[0])) * nb.R * (q ? 0.8 : 1), t0: now + q * 350, seed: rnd() * 100,
          vida: NC.vida[0] + rnd() * (NC.vida[1] - NC.vida[0]), dens: 0.6 + 0.4 * e,
          sub: NC.subida * nb.R, wx: NC.viento[0] * nb.R, wz: NC.viento[1] * nb.R });
        vivos.nuevosC = true;
      }
    }
  });
}

/* Compacta los vivos en los buffers de instancias (tiempos relativos a t0: floats chicos en la GPU). */
function subir(now) {
  // sin arrays nuevos por frame (el modo mapa mueve ~1000 vectores: filter + set([...]) por vector daban tirones de GC) y solo se sube
  // a la GPU cuando nace o muere alguno, y solo el tramo usado
  const vv = vivos.v; let n = 0;
  for (let i = 0; i < vv.length; i++) if (now < vv[i].fin) vv[n++] = vv[i];
  if (n !== vv.length || vivos.nuevosV) {
    vv.length = n; vivos.nuevosV = false;
    const aA = vec.geo.attributes.iA, aB = vec.geo.attributes.iB, A = aA.array, B = aB.array;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const v = vv[i];
      A[o] = v.x; A[o + 1] = v.y; A[o + 2] = v.z; A[o + 3] = v.k;
      B[o] = (v.t0 - t0) / 1000; B[o + 1] = v.ph; B[o + 2] = v.s; B[o + 3] = v.R;
    }
    for (const a of [aA, aB]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(4, n * 4)); a.needsUpdate = true; }
    vec.geo.instanceCount = n;
  }
  const cc = vivos.c; let m = 0;
  for (let i = 0; i < cc.length; i++) if (now < cc[i].t0 + cc[i].vida * 1000) cc[m++] = cc[i];
  if (m !== cc.length || vivos.nuevosC) {
    cc.length = m; vivos.nuevosC = false;
    const aA = cop.geo.attributes.iA, aB = cop.geo.attributes.iB, aC = cop.geo.attributes.iC, A = aA.array, B = aB.array, C = aC.array;
    for (let i = 0, o = 0; i < m; i++, o += 4) {
      const c = cc[i];
      A[o] = c.x; A[o + 1] = c.y; A[o + 2] = c.z; A[o + 3] = c.r;
      B[o] = (c.t0 - t0) / 1000; B[o + 1] = c.seed; B[o + 2] = c.vida; B[o + 3] = c.dens;
      C[o] = c.sub; C[o + 1] = c.wx; C[o + 2] = c.wz; C[o + 3] = 0;
    }
    for (const a of [aA, aB, aC]) { a.clearUpdateRanges(); a.addUpdateRange(0, Math.max(4, m * 4)); a.needsUpdate = true; }
    cop.geo.instanceCount = m;
  }
}

export default {
  id: "carbono-continuo",
  build() { return { object3d: new THREE.Group(), materials: [] }; },
  onRenderer(renderer, scene) { scene0 = scene; },

  update(frame) {
    const tq = performance.now();
    const now = frame.now, dt = Math.min(0.1, Math.max(0, now - (lastNow || now)) / 1000);
    lastNow = now;
    // modo mapa: suelo pintado y vectores en todo el campo; la nube solo lee la tasa (sin vectores ni copos propios; dueño 2026-12-15)
    const wantMapa = carbono.on && carbono.ready && carbono.modo === "mapa";
    const want = carbono.on && carbono.ready && (carbono.modo === "continuo" || wantMapa);
    if (!suelo && !want) return;
    if (!scene0) return;
    if (!suelo) { suelo = nuevoSuelo(); vec = nuevosVectores(); cop = nuevosCopos(); t0 = now; }
    alpha += ((want ? 1 : 0) - alpha) * (1 - Math.exp(-dt / 0.3));
    const tObj = wantMapa ? 1 : 0;
    todo += (tObj - todo) * (1 - Math.exp(-dt / CARBONO.mapa.fundidoS));
    if (Math.abs(tObj - todo) < 0.004) todo = tObj;
    const key = appState.scenario, d = carbonoDatos(key);
    if (!d.g || !d.T) return;
    // textura del paisaje visible (se rearma si cambian los cultivos)
    let S = suelo.cache[key];
    if (!S || S.ver !== d.ver) {
      if (S) { S.tex.dispose(); S.geo.dispose(); }
      S = suelo.cache[key] = armarSuelo(key);
      if (!S) return;
    }
    if (suelo.mesh.geometry !== S.geo) suelo.mesh.geometry = S.geo;
    suelo.m.uniforms.tD.value = S.tex; suelo.m.uniforms.uG.value = S.uG;
    const nubes = want ? carbonoNubes().slice(0, MAXN) : [];
    const C = suelo.m.uniforms.uC.value;
    // con el mapa, la nube no pinta su disco encima (el suelo ya está pintado): se desvanece con el fundido del modo
    for (let i = 0; i < MAXN; i++) { const nb = nubes[i]; if (nb) C[i].set(nb.x, nb.z, nb.R, nb.a * alpha * (1 - todo)); else C[i].w = 0; }
    suelo.m.uniforms.uA.value = CC.opacidad;
    suelo.m.uniforms.uT.value = todo; suelo.m.uniforms.uAT.value = carbono.opacidad;
    const nubesSuelo = nubes.length > 0 && alpha > 0.01 && todo < 0.997;
    suelo.mesh.visible = nubesSuelo || todo > 0.003;
    if (want && !wantMapa) nacer(nubes, d, dt, now);
    if (wantMapa) nacerCampo(d, dt, now, frame.viewProj); else accCampo = 0;
    subir(now);
    const tn = (now - t0) / 1000;
    vec.m.uniforms.uNow.value = cop.m.uniforms.uNow.value = tn;
    vec.m.uniforms.uA.value = cop.m.uniforms.uA.value = alpha;
    aplicarEstilo(vec.m.uniforms);
    const cv = map.getCanvas();
    vec.m.uniforms.uPx.value.set(2 / (cv.width || 1), 2 / (cv.height || 1));
    vec.mesh.visible = vec.geo.instanceCount > 0 && alpha > 0.01;
    cop.mesh.visible = cop.geo.instanceCount > 0 && alpha > 0.01;
    if (!want && alpha < 0.01 && (vivos.v.length || vivos.c.length)) { vivos.v.length = 0; vivos.c.length = 0; vec.geo.instanceCount = cop.geo.instanceCount = 0; acc.clear(); }   // al apagar (o volver a bolitas), no queda nada colgado
    const msq = performance.now() - tq;   // costo de CPU del sistema por frame (promedio móvil, para stats y QA)
    msMedio = msMedio ? msMedio * 0.95 + msq * 0.05 : msq;
    carbono.continuo = { vectores: vec.geo.instanceCount, copos: cop.geo.instanceCount, nubes: nubes.length, mapa: +todo.toFixed(3), cpuMs: +msMedio.toFixed(3) };
    // el mapa quieto no se anima: solo pide repintado mientras funde (las nubes y las partículas, siempre)
    idleDriver.request("carbono-continuo", nubesSuelo || todo !== tObj || vec.mesh.visible || cop.mesh.visible);
  },

  dispose() {
    if (!suelo) return;
    for (const S of Object.values(suelo.cache)) if (S) { S.tex.dispose(); S.geo.dispose(); }
    for (const o of [suelo, vec, cop]) { scene0.remove(o.mesh); o.m.dispose(); }
    vec.geo.dispose(); cop.geo.dispose();
  },
  stats() { return suelo ? { carbonoContinuo: { ...(carbono.continuo || {}) } } : {}; }
};

/* QA: semilla fija del azar (capturas repetibles). */
export function carbonoContinuoSeed(s) { seed = s >>> 0; }
