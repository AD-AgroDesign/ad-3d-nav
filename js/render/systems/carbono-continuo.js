/* ============ Sistema de render: simulador de carbono, modo continuo (PROPUESTA) ============
   Plan: docs/carbono/PLAN.md · bocetos A y B en docs/carbono/bocetos/. Diales: CARBONO.continuo en core/config.js.

   El modo bolitas mira el campo por una nube que sigue al mouse; el continuo muestra TODO el campo a la vez, con el lenguaje del mapa de
   velocidad de la escorrentía:
     1. Mapa de color sobre el suelo: la tasa de cada ambiente (verde = atrapa, rojo = pierde), difuminada en los bordes (degradado).
     2. Vectores animados: los que bajan al suelo = carbono que se atrapa; los que suben = carbono que se pierde. Más tasa = más largos,
        más altos y más rápidos. Color del vector = el del suelo donde nace.
     3. Nube de CO₂ sobre lo que pierde: se forma de a poco (1 − e^(−t/τ)) desde que se prende el modo o cambia el paisaje/cultivo.
   Variantes (carbono.variante, ?carbonovar=a|b, para comparar):
     A  paleta turbo (la de la escorrentía) · vectores rectos · nube en dos láminas de bruma con ruido fractal.
     B  paleta natural · vectores curvos (bajan en remolino, suben y se doblan con el viento) · nube de copos iluminados por el sol.

   Datos: la grilla de ambientes y las tasas de carbono.js (carbonoDatos), sin otra rasterización. Una textura RGBA8 por paisaje
   (r = tasa normalizada, g = adentro del campo, b = emisión difuminada para la nube), filtrada LINEAR (el degradado lo hace la GPU).
   Costo cero apagado: nada se arma hasta que se elige el modo continuo. Relieve vivo: alturas con relieve completo y a6Low en el VS.
   Draws: suelo 1 + vectores 1 + nube 1. Reposo: idleDriver mientras esté visible (los vectores no paran). */
import * as THREE from "three";
import { CARBONO } from "../../core/config.js?v=20261225";
import { state as appState } from "../../core/state.js?v=20261225";
import { map } from "../../map/style.js?v=20261225";
import { idleDriver } from "../idle.js?v=20261225";
import { uniforms } from "../lighting.js?v=20261225";
import { GLSL_ADFOG, GLSL_FOG_UNIFORMS } from "../shaderlib.js?v=20261225";
import { GLSL_DECL, terrain, withReliefU } from "../../terrain/terrain.js?v=20261225";
import { carbono } from "../../carbono/state.js?v=20261225";
import { normal, glslPaleta } from "../../carbono/paleta.js?v=20261225";
import { carbonoDatos } from "./carbono.js?v=20261225";

const CC = CARBONO.continuo, VC = CC.vectores, NC = CC.nube;
const NP = 10;                     // puntos por vector (cinta en pantalla)
const glf = v => (s => /[.e]/.test(s) ? s : s + ".0")(String(+v));

let scene0 = null, cur = null, alpha = 0, lastNow = 0, t0Nube = 0, edadQA = null;
const vi = (v, i) => v === "a" ? i[0] : i[1];

/* ---------- textura de datos ---------- */
function blur(src, W, H, r, passes) {
  if (r < 1) return src;
  let a = src.slice(), b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < H; j++) {           // horizontal (suma móvil)
      let s = 0, o = j * W;
      for (let i = -r; i <= r; i++) s += a[o + Math.min(W - 1, Math.max(0, i))];
      for (let i = 0; i < W; i++) {
        b[o + i] = s / (2 * r + 1);
        s += a[o + Math.min(W - 1, i + r + 1)] - a[o + Math.max(0, i - r)];
      }
    }
    for (let i = 0; i < W; i++) {           // vertical
      let s = 0;
      for (let j = -r; j <= r; j++) s += b[Math.min(H - 1, Math.max(0, j)) * W + i];
      for (let j = 0; j < H; j++) {
        a[j * W + i] = s / (2 * r + 1);
        s += b[Math.min(H - 1, j + r + 1) * W + i] - b[Math.max(0, j - r) * W + i];
      }
    }
  }
  return a;
}

function armarTextura(g, T, v) {
  const c = Math.max(CC.celdaTex, g.c), f = Math.max(1, Math.round(c / g.c)), cs = g.c * f;
  const padN = Math.ceil(NC.desenfoqueM * 2.2 / cs) + 2;           // margen: la nube y el halo salen un poco del campo
  const nx = Math.ceil(g.W / f) + 2 * padN, ny = Math.ceil(g.H / f) + 2 * padN;
  const sIn = new Float32Array(nx * ny), inn = new Float32Array(nx * ny), em = new Float32Array(nx * ny);
  for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) {
    const k = g.cls[j * g.W + i];
    if (!k) continue;
    const r = T[k], q = (Math.floor(j / f) + padN) * nx + Math.floor(i / f) + padN, w = 1 / (f * f);
    sIn[q] += normal(CC, r) * w; inn[q] += w;
    if (r < 0) em[q] += Math.min(1, -r / CC.refEm) * w;
  }
  const rb = Math.round(vi(v, CC.desenfoqueM) / cs);
  const bs = blur(sIn, nx, ny, Math.max(1, Math.round(rb / 2)), 2), bi = blur(inn, nx, ny, Math.max(1, Math.round(rb / 2)), 2);
  const be = blur(em, nx, ny, Math.max(1, Math.round(NC.desenfoqueM / cs / 2)), 3);
  const px = new Uint8Array(nx * ny * 4);
  for (let q = 0; q < nx * ny; q++) {
    const s = bi[q] > 1e-4 ? bs[q] / bi[q] : 0;
    px[q * 4] = Math.round((s * 0.5 + 0.5) * 255);
    px[q * 4 + 1] = Math.round(Math.min(1, bi[q]) * 255);
    px[q * 4 + 2] = Math.round(Math.min(1, Math.pow(be[q], 0.8) * 1.25) * 255);
    px[q * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(px, nx, ny, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  const X0 = g.x0 - padN * cs, Z0 = g.z0 - padN * cs;
  // afín escena → uv
  const uG = new THREE.Vector4(1 / (nx * cs), -X0 / (nx * cs), 1 / (ny * cs), -Z0 / (ny * cs));
  return { tex, uG, X0, Z0, X1: X0 + nx * cs, Z1: Z0 + ny * cs, em: be, nx, ny, cs };
}

/* ---------- comunes ---------- */
const hS = (ctx, x, z) => ctx && terrain.active ? ctx.heightAtScene(x, z) : 0;
function opaco(m) {   // en la lista opaca, después del dosel de cultivos; no toca el alfa del framebuffer (MapLibre compone con él)
  m.depthTest = true; m.depthWrite = false; m.transparent = false;
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
}
function transp(m) { opaco(m); m.transparent = true; m.toneMapped = false; }
const RELIEF = () => terrain.active ? "#define RELIEF\n" + GLSL_DECL : "";
const FOG = { uFogColor: uniforms.uFogColor, uFogNear: uniforms.uFogNear, uFogFar: uniforms.uFogFar, uFogMax: uniforms.uFogMax, uFogRel: uniforms.uFogRel };
const SRGB2LIN = "vec3 srgb2lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }\n";
const NOISE =
  "float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\n" +
  "float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n" +
  "  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }\n" +
  "float fbm(vec2 p) { float s = 0.0, a = 0.5; mat2 R = mat2(0.8, 0.6, -0.6, 0.8); for (int i = 0; i < 5; i++) { s += a * vn(p); p = R * p * 2.03 + 17.1; a *= 0.5; } return s / 0.96875; }\n";

/* ---------- 1. mapa de color sobre el suelo ---------- */
function suelo(ctx, D, v) {
  const step = CC.mallaM, nx = Math.ceil((D.X1 - D.X0) / step) + 1, nz = Math.ceil((D.Z1 - D.Z0) / step) + 1;
  const pos = new Float32Array(nx * nz * 3), idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = D.X0 + i * step, z = D.Z0 + j * step;
    pos[k * 3] = x; pos[k * 3 + 1] = hS(ctx, x, z); pos[k * 3 + 2] = z;
  }
  let n = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; idx.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], n); n += 6; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() +
      "uniform vec3 uCamPos;\nvarying vec3 vWp;\n" +
      "void main() {\n  vec3 w = position;\n  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
      "  w.y += " + glf(CC.liftDist) + " * max(length(uCamPos - w) - " + glf(CC.liftDesdeM) + ", 0.0) + " + glf(CC.lift) + ";\n" +
      "  vWp = w;\n  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n}\n",
    fragmentShader: "precision highp float;\nvarying vec3 vWp;\n" +
      "uniform sampler2D tD;\nuniform vec4 uG;\nuniform vec3 uCamPos;\nuniform float uA;\nuniform float uGrow;\nuniform vec3 uSunDir;\nuniform float uAlto;\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + SRGB2LIN + glslPaleta(v) +
      "void main() {\n" +
      "  vec2 uv = vec2(vWp.x * uG.x + uG.y, vWp.z * uG.z + uG.w);\n  vec4 d = texture2D(tD, uv);\n" +
      "  float a = uA * smoothstep(0.02, 0.6, d.g);\n  if (a < 0.003) discard;\n" +
      "  vec3 col = paleta(d.r * 2.0 - 1.0);\n" +
      // sombra de la nube: la máscara de emisión corrida según el sol, a la altura de la nube
      "  vec2 sh = vWp.xz + uSunDir.xz / max(uSunDir.y, 0.25) * uAlto;\n" +
      "  float s = texture2D(tD, vec2(sh.x * uG.x + uG.y, sh.y * uG.z + uG.w)).b * uGrow;\n" +
      "  col *= 1.0 - 0.32 * s;\n" +
      "  gl_FragColor = vec4(srgb2lin(col), a);\n  #include <colorspace_fragment>\n" +
      "  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, adFog(length(uCamPos - vWp)));\n}\n",
    uniforms: { ...(terrain.active ? withReliefU({}) : {}), ...FOG, uCamPos: uniforms.uCamPos, uSunDir: uniforms.uSunDir,
      tD: { value: D.tex }, uG: { value: D.uG }, uA: { value: 0 }, uGrow: { value: 0 }, uAlto: { value: NC.alto[0] } }
  });
  opaco(m); m.side = THREE.DoubleSide;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = -7.4; mesh.name = "carbono-continuo-suelo";
  return mesh;
}

/* ---------- 2. vectores ---------- */
function vectores(ctx, g, T, D, v) {
  let haX = 0;
  for (let q = 0; q < g.cls.length; q++) if (T[g.cls[q]]) haX++;
  haX *= g.c * g.c / 1e4;
  const N = Math.min(VC.max, Math.round(haX * VC.porHa));
  let seed = 97531;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const A = new Float32Array(N * 4), B = new Float32Array(N * 4);
  let n = 0, tries = 0;
  while (n < N && tries++ < N * 40) {
    const x = g.x0 + rnd() * g.W * g.c, z = g.z0 + rnd() * g.H * g.c;
    const i = Math.floor((x - g.x0) / g.c), j = Math.floor((z - g.z0) / g.c);
    const r = T[g.cls[j * g.W + i]];
    if (!r) continue;
    const k = Math.sign(r) * Math.min(1, Math.sqrt(Math.abs(r) / CC.refCap));   // largo/alto/velocidad: misma escala para las dos (honesto)
    A.set([x, hS(ctx, x, z), z, k], n * 4);
    B.set([rnd(), rnd() * 6.2832, normal(CC, r), rnd()], n * 4);
    n++;
  }
  const geo = new THREE.InstancedBufferGeometry();
  const idx = [];
  for (let k = 0; k < NP - 1; k++) { const a = 2 * k; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(NP * 2 * 3), 3));
  geo.setIndex(idx);
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(A.subarray(0, n * 4), 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(B.subarray(0, n * 4), 4));
  geo.instanceCount = n;
  const CURVO = v === "b" ? "#define CURVO\n" : "";
  const m = new THREE.ShaderMaterial({
    vertexShader: CURVO + RELIEF() +
      "attribute vec4 iA;\nattribute vec4 iB;\n" +
      "uniform float uTime;\nuniform vec2 uPx;\nuniform vec3 uCamPos;\n" +
      "varying float vT;\nvarying float vA;\nvarying float vSide;\nvarying float vS;\nvarying float vHalf;\nvarying vec3 vWp;\n" +
      "const int NP = " + NP + ";\n" +
      "vec3 camino(float d, float H, float k, float ph) {\n" +   // punto a distancia d (m) del suelo, en la columna de alto H
      "  vec3 p = iA.xyz;\n  float u = clamp(d / H, 0.0, 1.0);\n  p.y += d;\n" +
      "  #ifdef CURVO\n" +
      "  if (k > 0.0) { float R = " + glf(VC.helice) + " * u; float an = ph + d * 0.16; p.x += R * cos(an); p.z += R * sin(an); }\n" +
      "  else { p.x += " + glf(VC.viento[0]) + " * u * u; p.z += " + glf(VC.viento[1]) + " * u * u; p.x += 1.5 * sin(ph + d * 0.12) * u; }\n" +
      "  #endif\n" +
      "  #ifdef RELIEF\n  p.y -= a6Low(p.xz);\n  #endif\n  return p;\n}\n" +
      "void main() {\n" +
      "  float k = iA.w, ak = abs(k);\n" +
      "  float H = mix(" + glf(VC.alto[0]) + ", " + glf(VC.alto[1]) + ", ak), L = mix(" + glf(VC.largo[0]) + ", " + glf(VC.largo[1]) + ", ak);\n" +
      "  float sp = mix(" + glf(VC.vel[0]) + ", " + glf(VC.vel[1]) + ", ak);\n" +
      "  float cyc = (H + L) / sp;\n  float head = fract(uTime / cyc + iB.x) * (H + L);\n" +
      "  int j = gl_VertexID >> 1;\n  float side = float((gl_VertexID & 1) * 2 - 1);\n" +
      "  float tj = float(j) / float(NP - 1);\n" +
      "  float s = head - L * tj;\n" +                            // distancia recorrida por este punto de la cola
      "  float d = k > 0.0 ? H - s : s;\n" +                      // atrapa: baja desde H; pierde: sube desde el suelo
      "  float dc = clamp(d, 0.0, H);\n" +
      "  float e = 1.2;\n" +
      "  vec3 P = camino(dc, H, k, iB.y), Pa = camino(clamp(dc - e, 0.0, H), H, k, iB.y), Pb = camino(clamp(dc + e, 0.0, H), H, k, iB.y);\n" +
      "  vec4 C = projectionMatrix * viewMatrix * vec4(P, 1.0);\n" +
      "  vec4 CA = projectionMatrix * viewMatrix * vec4(Pa, 1.0), CB = projectionMatrix * viewMatrix * vec4(Pb, 1.0);\n" +
      "  float vis = step(0.0, s) * step(s, H);\n" +            // el punto existe (ya salió y todavía no llegó)
      "  float env = smoothstep(0.0, 0.12 * H, s) * (1.0 - smoothstep(0.82 * H, H, s));\n" +
      "  vec2 dd = (CB.xy / CB.w - CA.xy / CA.w) / uPx;\n  float len = length(dd);\n" +
      "  vec2 nn = len > 1e-4 ? vec2(-dd.y, dd.x) / len : vec2(1.0, 0.0);\n" +
      "  float hw = 0.5 * mix(" + glf(VC.anchoPx[0]) + ", " + glf(VC.anchoPx[1]) + ", ak) + 0.8;\n" +   // + borde oscuro
      "  gl_Position = C;\n  gl_Position.xy += nn * side * hw * uPx * C.w;\n" +
      "  if (C.w < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n" +
      "  vT = tj;\n  vA = vis * env * pow(1.0 - tj, 1.1);\n  vSide = side;\n  vS = iB.z;\n  vHalf = hw;\n  vWp = P;\n}\n",
    fragmentShader: "precision highp float;\n" +
      "varying float vT;\nvarying float vA;\nvarying float vSide;\nvarying float vS;\nvarying float vHalf;\nvarying vec3 vWp;\n" +
      "uniform float uA;\nuniform vec3 uCamPos;\n" + GLSL_FOG_UNIFORMS + GLSL_ADFOG + glslPaleta(v) +
      "void main() {\n" +
      "  float dpx = abs(vSide) * vHalf;\n" +
      "  float core = clamp(vHalf - 0.8 + 0.5 - dpx, 0.0, 1.0), edge = clamp(vHalf + 0.5 - dpx, 0.0, 1.0);\n" +
      "  vec3 pc = paleta(vS);\n" +
      // los que suben: naranja encendido hacia el rojo (más claro que el suelo rojo, para que se lean); los que bajan: verde claro
      "  vec3 lt = vS < 0.0 ? mix(pc, vec3(1.0, 0.55, 0.22), 0.55) : mix(pc, vec3(0.80, 1.0, 0.62), 0.35);\n" +
      "  vec3 hd = vS < 0.0 ? vec3(1.0, 0.86, 0.62) : vec3(0.90, 1.0, 0.85);\n" +
      "  vec3 col = mix(hd, lt, smoothstep(0.0, 0.4, vT));\n" +   // cabeza clara, cola del color del ambiente
      "  col = mix(pc * 0.2, col, core / max(edge, 1e-3));\n" +                       // filo oscuro: se lee sobre el mapa del mismo color
      "  float a = vA * max(core, edge * 0.6) * " + glf(VC.alfa) + " * uA;\n" +
      "  if (a < 0.004) discard;\n" +
      "  gl_FragColor = vec4(mix(col, uFogColor, adFog(length(uCamPos - vWp))), a);\n}\n",
    uniforms: { ...(terrain.active ? withReliefU({}) : {}), ...FOG, uCamPos: uniforms.uCamPos, uTime: uniforms.uTime,
      uPx: { value: new THREE.Vector2(0.002, 0.002) }, uA: { value: 0 } }
  });
  transp(m); m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = CARBONO.renderOrder + 0.2; mesh.name = "carbono-continuo-vectores";
  return mesh;
}

/* ---------- 3. nube de CO₂ ---------- */
const NUBE_COL =   // gris humo con un dejo pardo (no es una nube de lluvia: es lo que el campo largó)
  "vec3 nubeCol(float l) { return mix(vec3(0.33, 0.30, 0.285), vec3(0.80, 0.765, 0.72), clamp(l, 0.0, 1.0)); }\n";

/* A: dos láminas de bruma (una malla, dos instancias) a la altura de la nube, siguiendo el relieve suavizado. */
function nubeA(ctx, D) {
  const step = 40, nx = Math.ceil((D.X1 - D.X0) / step) + 1, nz = Math.ceil((D.Z1 - D.Z0) / step) + 1;
  const pos = new Float32Array(nx * nz * 3), idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = D.X0 + i * step, z = D.Z0 + j * step;
    let h = 0; for (const [a, b] of [[0, 0], [-80, 0], [80, 0], [0, -80], [0, 80]]) h += hS(ctx, x + a, z + b);
    pos[k * 3] = x; pos[k * 3 + 1] = h / 5; pos[k * 3 + 2] = z;
    if (i < nx - 1 && j < nz - 1) idx.push(k, k + nx, k + 1, k + 1, k + nx, k + nx + 1);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx); geo.instanceCount = 2;
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() + "uniform vec2 uAlto;\nvarying vec3 vWp;\nvarying float vL;\n" +
      "void main() {\n  vec3 w = position;\n  #ifdef RELIEF\n  w.y -= a6Low(w.xz);\n  #endif\n" +
      "  vL = float(gl_InstanceID);\n  w.y += vL > 0.5 ? uAlto.y : uAlto.x;\n" +
      "  vWp = w;\n  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n}\n",
    fragmentShader: "precision highp float;\nvarying vec3 vWp;\nvarying float vL;\n" +
      "uniform sampler2D tD;\nuniform vec4 uG;\nuniform vec3 uCamPos;\nuniform float uA;\nuniform float uGrow;\nuniform float uTime;\nuniform vec2 uViento;\nuniform vec3 uSunDir;\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + NOISE + NUBE_COL +
      "void main() {\n" +
      "  vec2 w = vWp.xz - uViento * uTime * (1.0 + 0.4 * vL);\n" +
      "  float em = texture2D(tD, vec2(vWp.x * uG.x + uG.y, vWp.z * uG.z + uG.w)).b;\n" +
      "  float cov = em * uGrow;\n  if (cov < 0.01) discard;\n" +
      "  float n = fbm(w * 0.0062 + vL * 7.3);\n" +
      "  float dens = clamp((n - (1.0 - 1.08 * cov)) * 2.3, 0.0, 1.0) * (0.55 + 0.45 * cov) * (vL > 0.5 ? 0.6 : 1.0);\n" +
      // relieve falso del copo: gradiente del ruido contra el sol
      "  float n2 = fbm((w + uSunDir.xz * 14.0) * 0.0062 + vL * 7.3);\n" +
      "  float l = 0.62 + 2.2 * (n - n2) + 0.25 * dens + 0.15 * vL;\n" +
      "  vec3 col = nubeCol(l);\n" +
      "  float a = dens * uA * smoothstep(" + glf(NC.cerca[0]) + ", " + glf(NC.cerca[1]) + ", length(uCamPos - vWp)) * " + glf(NC.alfa[0]) + ";\n  if (a < 0.004) discard;\n" +
      "  gl_FragColor = vec4(mix(col, uFogColor, adFog(length(uCamPos - vWp))), a);\n}\n",
    uniforms: { ...(terrain.active ? withReliefU({}) : {}), ...FOG, uCamPos: uniforms.uCamPos, uTime: uniforms.uTime, uSunDir: uniforms.uSunDir,
      tD: { value: D.tex }, uG: { value: D.uG }, uA: { value: 0 }, uGrow: { value: 0 },
      uAlto: { value: new THREE.Vector2(NC.alto[0], NC.alto[1]) }, uViento: { value: new THREE.Vector2(NC.viento[0], NC.viento[1]) } }
  });
  transp(m); m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = CARBONO.renderOrder + 0.4; mesh.name = "carbono-continuo-nube";
  return mesh;
}

/* B: copos (billboards esféricos con borde de ruido, iluminados por el sol) sobre lo que pierde, en orden de aparición al azar:
   el copo i aparece cuando la formación pasa su umbral, así la nube crece de a poco y no de golpe. */
function nubeB(ctx, D) {
  let seed = 4242;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const N = NC.copos, A = new Float32Array(N * 4), B = new Float32Array(N * 4), K = NC.porCumulo;
  let n = 0, tries = 0;
  // cúmulos: un centro donde más se pierde, y K copos alrededor (los de abajo más anchos, alguno arriba: "coliflor"); el cúmulo
  // aparece entero en su turno (umbral u) y sus copos se suman uno tras otro
  while (n + K <= N && tries++ < N * 60) {
    const i = Math.floor(rnd() * D.nx), j = Math.floor(rnd() * D.ny), e = D.em[j * D.nx + i];
    if (rnd() > e * 1.3) continue;
    const cx = D.X0 + (i + rnd()) * D.cs, cz = D.Z0 + (j + rnd()) * D.cs, u = rnd() * 0.85, ee = Math.min(1, e * 1.4);
    let h = 0; for (const [a, b] of [[0, 0], [-80, 0], [80, 0], [0, -80], [0, 80]]) h += hS(ctx, cx + a, cz + b);
    const y0 = h / 5 + NC.alto[0] + rnd() * (NC.alto[1] - NC.alto[0]), S = 0.7 + 0.5 * ee;
    for (let k = 0; k < K; k++) {
      const an = rnd() * 6.2832, rr = (k === 0 ? 0 : 40 + rnd() * 90) * S, up = k === 0 ? 0 : rnd() * rnd() * 55 * S;
      const R = (NC.copoM[0] + rnd() * (NC.copoM[1] - NC.copoM[0])) * S * (1 - 0.35 * up / 55);
      A.set([cx + Math.cos(an) * rr, y0 + up, cz + Math.sin(an) * rr * 0.8, R], n * 4);
      B.set([u + k * 0.012, rnd() * 100, 0.55 + 0.45 * ee, 0], n * 4);
      n++;
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(A.subarray(0, n * 4), 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(B.subarray(0, n * 4), 4));
  geo.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    vertexShader: RELIEF() + "attribute vec4 iA;\nattribute vec4 iB;\n" +
      "uniform float uGrow;\nuniform float uTime;\nuniform vec2 uViento;\n" +
      "varying vec2 vUv;\nvarying float vF;\nvarying float vSeed;\nvarying vec3 vWp;\nvarying vec3 vR;\nvarying vec3 vU;\nvarying vec3 vF3;\n" +
      "void main() {\n" +
      "  float f = smoothstep(iB.x, iB.x + 0.08, uGrow * 1.04);\n" +   // aparece y crece
      "  vec3 c = iA.xyz;\n  #ifdef RELIEF\n  c.y -= a6Low(c.xz);\n  #endif\n" +
      "  c.xz += uViento * 40.0 * sin(uTime * 0.025 + iB.y);\n  c.y += 3.0 * sin(uTime * 0.2 + iB.y);\n" +
      "  vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);\n  vec3 U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);\n" +
      "  float r = iA.w * (0.55 + 0.45 * f);\n" +
      "  vec3 w = c + (R * position.x + U * position.y * 0.72) * r;\n" +
      "  vUv = position.xy;\n  vF = f * iB.z;\n  vSeed = iB.y;\n  vWp = w;\n  vR = R;\n  vU = U;\n  vF3 = cross(U, R);\n" +
      "  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);\n  if (f <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n}\n",
    fragmentShader: "precision highp float;\n" +
      "varying vec2 vUv;\nvarying float vF;\nvarying float vSeed;\nvarying vec3 vWp;\nvarying vec3 vR;\nvarying vec3 vU;\nvarying vec3 vF3;\n" +
      "uniform vec3 uCamPos;\nuniform float uA;\nuniform vec3 uSunDir;\nuniform float uTime;\n" +
      GLSL_FOG_UNIFORMS + GLSL_ADFOG + NOISE + NUBE_COL +
      "void main() {\n" +
      "  float nz = fbm(vUv * 2.2 + vSeed + uTime * 0.01);\n" +
      "  float r = length(vUv) + 0.38 * (nz - 0.5);\n  if (r > 1.0) discard;\n" +
      "  float rr = clamp(length(vUv), 0.0, 0.999);\n" +
      "  vec3 n = normalize(vR * vUv.x + vU * vUv.y + normalize(uCamPos - vWp) * sqrt(1.0 - rr * rr));\n" +
      "  float l = 0.42 + 0.58 * max(dot(n, normalize(uSunDir)), 0.0) + 0.18 * (nz - 0.5);\n" +
      "  vec3 col = nubeCol(l);\n" +
      "  float a = (1.0 - smoothstep(0.35, 1.0, r)) * vF * uA * smoothstep(" + glf(NC.cerca[0]) + ", " + glf(NC.cerca[1]) + ", length(uCamPos - vWp)) * " + glf(NC.alfa[1]) + ";\n  if (a < 0.004) discard;\n" +
      "  gl_FragColor = vec4(mix(col, uFogColor, adFog(length(uCamPos - vWp))), a);\n}\n",
    uniforms: { ...(terrain.active ? withReliefU({}) : {}), ...FOG, uCamPos: uniforms.uCamPos, uTime: uniforms.uTime, uSunDir: uniforms.uSunDir,
      uA: { value: 0 }, uGrow: { value: 0 }, uViento: { value: new THREE.Vector2(NC.viento[0], NC.viento[1]) } }
  });
  transp(m); m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false; mesh.renderOrder = CARBONO.renderOrder + 0.4; mesh.name = "carbono-continuo-nube";
  return mesh;
}

/* ---------- armado y ciclo ---------- */
function liberar() {
  if (!cur) return;
  for (const m of cur.meshes) { scene0.remove(m); m.geometry.dispose(); m.material.dispose(); }
  cur.D.tex.dispose();
  cur = null;
}

function armar(key, v) {
  const d = carbonoDatos(key);
  if (!d.g || !d.T || !d.ctx || !scene0) return false;
  liberar();
  const t = performance.now();
  const D = armarTextura(d.g, d.T, v);
  const meshes = [suelo(d.ctx, D, v), vectores(d.ctx, d.g, d.T, D, v), v === "a" ? nubeA(d.ctx, D) : nubeB(d.ctx, D)];
  for (const m of meshes) scene0.add(m);
  cur = { key, ver: d.ver, v, D, meshes, ms: Math.round(performance.now() - t), n: meshes[1].geometry.instanceCount };
  t0Nube = performance.now();
  return true;
}

export default {
  id: "carbono-continuo",
  build() { return { object3d: new THREE.Group(), materials: [] }; },
  onRenderer(renderer, scene) { scene0 = scene; },

  update(frame) {
    const now = frame.now, dt = Math.min(0.1, Math.max(0, now - (lastNow || now)) / 1000);
    lastNow = now;
    const want = carbono.on && carbono.ready && carbono.modo === "continuo";
    if (!cur && !want) return;
    if (want) {
      const key = appState.scenario, d = carbonoDatos(key);
      if (!cur || cur.key !== key || cur.ver !== d.ver || cur.v !== carbono.variante) {
        if (!armar(key, carbono.variante)) return;
      }
    }
    alpha += ((want ? 1 : 0) - alpha) * (1 - Math.exp(-dt / 0.3));
    if (!want && alpha < 0.01) { liberar(); alpha = 0; idleDriver.request("carbono-continuo", false); return; }
    const edad = edadQA !== null ? edadQA : Math.max(0, now - t0Nube) / 1000;
    const grow = 1 - Math.exp(-edad / (NC.formacionS / 3));
    const [ms, mv, mn] = cur.meshes;
    ms.material.uniforms.uA.value = alpha * vi(cur.v, CC.opacidad);
    ms.material.uniforms.uGrow.value = grow * 0.9;
    mv.material.uniforms.uA.value = alpha;
    const cv = map.getCanvas();
    mv.material.uniforms.uPx.value.set(2 / (cv.width || 1), 2 / (cv.height || 1));
    mn.material.uniforms.uA.value = alpha;
    mn.material.uniforms.uGrow.value = grow;
    carbono.continuo = { vectores: cur.n, ms: cur.ms, nube: +grow.toFixed(3), variante: cur.v };
    idleDriver.request("carbono-continuo", true);
  },

  dispose() { liberar(); },
  stats() { return cur ? { carbonoContinuo: { vectores: cur.n, ms: cur.ms } } : {}; }
};

/* QA: edad fija de la nube en segundos (null = reloj real), para capturas de la formación. */
export function carbonoNubeEdad(s) { edadQA = s == null ? null : +s; }
