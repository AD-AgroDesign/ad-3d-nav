/* ============ Sistema de render: grilla de tokenización de naturaleza ============
   Contrato del host: §6.3 (ver render/host.js). Lógica de la grilla y las claves: js/token/grid.js. UI: js/ui/token-ui.js.

   Qué dibuja: una malla de cuadrados ENTEROS, uno por cuadrícula que toca un parche o corredor (TOKEN.classes; conjunto de
   grid.buildCells). Decisión del dueño (2026-12-14): en el borde la cuadrícula se ve completa aunque una parte caiga sobre el
   cultivo (la geometría GIS no se toca: solo decide qué cuadrículas entran). Vértices compartidos en las esquinas, apoyados en
   heightAt (10 m de lado: siguen el DEM sin flecha visible). Un shader pinta la cuadrícula:
     - líneas de cuadrícula (10 m) y de manzana (100 m) con antialias analítico (fwidth) y ancho constante en píxeles;
       las de cuadrícula se funden cuando la celda baja de ~4 px (de lejos queda la manzana y el relleno);
     - relleno por estado (custodia / reservada / disponible), decidido por el MISMO hash que usa el popup (GLSL_TOKEN_HASH);
       de lejos el relleno tiende a su promedio para que no centellee;
     - cuadrícula elegida resaltada; la que está bajo el cursor "late" (TOKEN.hover): aparece con un pequeño salto, el
       perímetro brilla y un cuadrado interior dorado crece y se achica suavemente. Señala que se puede tocar. Mientras
       hay cursor encima se pide repintado al idleDriver (en Baja, sin repintado en reposo: queda quieta).
   La grilla está alineada con UTM/MGRS: el vértice pasa (x, z) de escena a (e, n) locales con una afín (grid.makeFrame).

   Costo cero apagado: la malla se arma recién la primera vez que se prende (ensure()) y, apagada, el grupo queda invisible.
   Dibujo: lista opaca con mezcla alfa a medida (como el suelo), renderOrder −8 (después del suelo −10 y del receptor de
   sombras −9: la grilla se lee nítida, no se oscurece con las sombras), sin escribir profundidad. Con relieve, prueba de
   profundidad + polygonOffset; árboles y pasto, que dibujan después con profundidad, quedan encima: la grilla es del suelo.
   Relieve vivo: a6Low en el vertex shader (sigue al factor k sin reconstruir). */
import * as THREE from "three";
import { A4_GROUND, TOKEN } from "../../core/config.js?v=20261237";
import { HOME_VIEW } from "../../core/state.js?v=20261237";
import { quality } from "../../core/quality.js?v=20261237";
import { idleDriver } from "../idle.js?v=20261237";
import { uniforms } from "../lighting.js?v=20261237";
import { GLSL_ADFOG, GLSL_FOG_UNIFORMS, scenarioFade } from "../shaderlib.js?v=20261237";
import { GLSL_DECL, terrain, withReliefU } from "../../terrain/terrain.js?v=20261237";
import { map } from "../../map/style.js?v=20261237";
import { GLSL_TOKEN_HASH, buildCells, glslTokenState, makeFrame } from "../../token/grid.js?v=20261237";

const col = c => new THREE.Color(c);   // sRGB tal cual: el shader escribe el color sin conversión (como un overlay de UI)

const VS = () =>
  GLSL_DECL +
  "uniform vec3 uAffE;\nuniform vec3 uAffN;\n" +
  "varying vec2 vLoc;\nvarying vec3 vWp;\n" +
  "void main() {\n" +
  "  vec3 p = position;\n" +
  "  p.y -= a6Low(p.xz);\n" +
  "  vLoc = vec2(uAffE.x + uAffE.y * p.x + uAffE.z * p.z, uAffN.x + uAffN.y * p.x + uAffN.z * p.z);\n" +
  "  vWp = (modelMatrix * vec4(p, 1.0)).xyz;\n" +
  "  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);\n" +
  "}\n";

const FS = () => {
  const S = TOKEN.states;
  let stateCols = "";
  S.forEach((s, k) => { stateCols += "  if (st == " + k + ") { c = uSt[" + k + "].rgb; a = uSt[" + k + "].a; }\n"; });
  const avgA = S.reduce((t, s) => t + s.share * s.fill, 0);
  const avgC = S.reduce((t, s) => t.add(col(s.color).multiplyScalar(s.share * s.fill)), new THREE.Color(0, 0, 0)).multiplyScalar(1 / avgA);
  return "precision highp float;\nprecision highp int;\n" +
    "varying vec2 vLoc;\nvarying vec3 vWp;\n" +
    "uniform vec3 uCamPos;\nuniform float uFade;\nuniform float uOn;\n" +
    "uniform ivec2 uBase;\nuniform float uCell;\nuniform float uBlock;\n" +
    "uniform vec4 uSt[" + S.length + "];\n" +
    "uniform vec4 uLine;\nuniform vec4 uBlockL;\nuniform vec2 uLinePx;\n" +
    "uniform ivec2 uHover;\nuniform ivec2 uSel;\nuniform vec4 uHov;\nuniform vec4 uSelC;\nuniform float uSelPx;\n" +
    "uniform float uTime;\nuniform float uHovT0;\nuniform vec4 uBeat;\n" +
    GLSL_FOG_UNIFORMS + GLSL_ADFOG + GLSL_TOKEN_HASH + glslTokenState() +
    /* distancia en píxeles a la línea más cercana de una grilla de período 1 en coordenadas q */
    "float gridPx(vec2 q, vec2 fw) { vec2 g = abs(fract(q - 0.5) - 0.5) / max(fw, vec2(1e-5)); return min(g.x, g.y); }\n" +
    "void main() {\n" +
    "  vec2 q = vLoc / uCell;\n" +
    "  vec2 fw = fwidth(q);\n" +
    "  float px = max(fw.x, fw.y);\n" +                       // tamaño del píxel en cuadrículas (1/px = cuadrícula en píxeles)
    "  ivec2 cl = ivec2(floor(q));\n" +
    "  ivec2 cg = uBase + cl;\n" +                            // índice global (MGRS) de la cuadrícula
    "  int st = tkState(cg);\n" +
    "  vec3 c = vec3(1.0); float a = 0.0;\n" +
    stateCols +
    /* de lejos: el estado es por LOTE, así que se sigue viendo hasta que el lote baja de ~2 px (recién ahí tiende al promedio,
       sin centelleo); mientras tanto el relleno se refuerza (TOKEN.farBoost) para que parches y corredores se lean desde la vista general */
    "  a *= mix(1.0, " + TOKEN.farBoost.toFixed(2) + ", smoothstep(0.15, 0.6, px));\n" +
    "  float far = smoothstep(0.3, 0.7, px * " + TOKEN.lotCells.toFixed(1) + ");\n" +
    "  c = mix(c, vec3(" + avgC.r.toFixed(4) + ", " + avgC.g.toFixed(4) + ", " + avgC.b.toFixed(4) + "), far);\n" +
    "  a = mix(a, " + (avgA * TOKEN.farBoost).toFixed(4) + ", far);\n" +
    "  vec4 o = vec4(c, a);\n" +
    /* líneas de cuadrícula: visibles mientras la cuadrícula mide más de ~4 px */
    "  float lc = (1.0 - clamp(gridPx(q, fw) - (uLinePx.x * 0.5 - 0.5), 0.0, 1.0)) * (1.0 - smoothstep(0.12, 0.3, px));\n" +
    "  o = mix(o, vec4(uLine.rgb, 1.0), lc * uLine.a);\n" +
    /* líneas de manzana (blockCells cuadrículas): se ven desde más lejos */
    "  vec2 qb = q / uBlock; vec2 fb = fw / uBlock;\n" +
    "  float lb = (1.0 - clamp(gridPx(qb, fb) - (uLinePx.y * 0.5 - 0.5), 0.0, 1.0)) * (1.0 - smoothstep(0.06, 0.16, max(fb.x, fb.y)));\n" +
    "  o = mix(o, vec4(uBlockL.rgb, 1.0), lb * uBlockL.a);\n" +
    /* cuadrícula bajo el cursor y elegida (borde interior de uSelPx px) */
    "  vec2 f = fract(q); vec2 dd = min(f, 1.0 - f) / max(fw, vec2(1e-5)); float edge = 1.0 - clamp(min(dd.x, dd.y) - uSelPx + 0.5, 0.0, 1.0);\n" +
    /* cursor: entrada con salto (pop), latido (beat 0..1, período uBeat.x s), perímetro que brilla y cuadrado interior dorado
       cuyo lado va de uBeat.y a uBeat.z de la cuadrícula; brillo suave hacia adentro del perímetro (uBeat.w px) */
    "  if (cl == uHover) {\n" +
    "    float t = max(0.0, uTime - uHovT0);\n" +
    "    float pop = smoothstep(0.0, 0.22, t);\n" +
    "    float beat = 0.5 - 0.5 * cos(6.2831853 * t / uBeat.x);\n" +
    "    float pw = max(max(fw.x, fw.y), 1e-5);\n" +
    "    float dEdge = min(dd.x, dd.y);\n" +
    "    o = mix(o, vec4(uHov.rgb, 1.0), uHov.a * (0.75 + 0.25 * beat) * pop);\n" +
    "    o = mix(o, vec4(uHov.rgb, 1.0), exp(-dEdge / uBeat.w) * (0.25 + 0.3 * beat) * pop);\n" +
    "    o = mix(o, vec4(uHov.rgb, 1.0), edge * (0.6 + 0.4 * beat));\n" +
    "    float sz = mix(0.55, mix(uBeat.y, uBeat.z, beat), pop);\n" +
    "    vec2 cf = abs(f - 0.5);\n" +
    "    float ring = 1.0 - clamp(abs(max(cf.x, cf.y) - sz * 0.5) / pw - 0.6, 0.0, 1.0);\n" +
    "    o = mix(o, vec4(uSelC.rgb, 1.0), ring * (0.55 + 0.45 * beat) * pop);\n" +
    "  }\n" +
    "  if (cl == uSel) { o = mix(o, vec4(uSelC.rgb, 1.0), uSelC.a); o = mix(o, vec4(uSelC.rgb, 1.0), edge); }\n" +
    "  o.a *= uFade * uOn;\n" +
    "  if (o.a < 0.003) discard;\n" +
    "  o.rgb = mix(o.rgb, uFogColor, adFog(distance(vWp, uCamPos)));\n" +
    "  gl_FragColor = o;\n" +
    "}\n";
};

/* ---------- geometría: un cuadrado entero por cuadrícula ----------
   Vértices compartidos por esquina (índice global i, j), a la altura del suelo + yOff (el mismo margen que el suelo de A4 más
   TOKEN.yOff); la afín inversa del marco los lleva de (e, n) locales a escena. */
function buildGeometry(ctx, cells, hasH) {
  const fr = frame, cm = fr.cellM, [bi, bj] = fr.base;
  const yOff = (hasH ? A4_GROUND.yOffRelief : A4_GROUND.yOff) + TOKEN.yOff;
  const pos = [], idx = [], vid = new Map();
  let nv = 0;
  const v = (i, j) => {
    const k = i + "," + j; let n = vid.get(k);
    if (n === undefined) {
      const [x, z] = fr.toSceneLocal((i - bi) * cm, (j - bj) * cm);
      pos.push(x, (hasH ? ctx.heightAtScene(x, z) : 0) + yOff, z);
      vid.set(k, (n = nv++));
    }
    return n;
  };
  for (const { i, j } of cells.values()) {
    const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return { geometry: g, verts: nv, tris: idx.length / 3, cells: cells.size };
}

/* ---------- estado del sistema ---------- */
const S = {};               // scenarioKey → { group, mesh, info }
let CTX = null, DATA = {}, frame = null;
let target = 0, from = 0, t0 = 0, built = false, hovering = false;
const CELLS = {};           // scenarioKey → resultado de grid.buildCells (lo comparte la UI: conteos, clic, cursor)
const U = {                  // uniformes compartidos por los dos escenarios
  uCamPos: uniforms.uCamPos,
  uFogColor: uniforms.uFogColor, uFogNear: uniforms.uFogNear, uFogFar: uniforms.uFogFar, uFogMax: uniforms.uFogMax, uFogRel: uniforms.uFogRel,
  uOn: { value: 0 },
  uAffE: { value: new THREE.Vector3() }, uAffN: { value: new THREE.Vector3() },
  uBase: { value: new THREE.Vector2() },   // ivec2 en el shader (Three sube Vector2 con uniform2i si el tipo es ivec2)
  uCell: { value: TOKEN.cellM }, uBlock: { value: TOKEN.blockCells },
  uSt: { value: TOKEN.states.map(s => { const c = col(s.color); return new THREE.Vector4(c.r, c.g, c.b, s.fill); }) },
  uLine: { value: (() => { const c = col(TOKEN.line.cell); return new THREE.Vector4(c.r, c.g, c.b, TOKEN.line.cellA); })() },
  uBlockL: { value: (() => { const c = col(TOKEN.line.block); return new THREE.Vector4(c.r, c.g, c.b, TOKEN.line.blockA); })() },
  uLinePx: { value: new THREE.Vector2(TOKEN.line.cellPx, TOKEN.line.blockPx) },
  uHover: { value: new THREE.Vector2(-1e6, -1e6) }, uSel: { value: new THREE.Vector2(-1e6, -1e6) },
  uHov: { value: (() => { const c = col(TOKEN.hover.color); return new THREE.Vector4(c.r, c.g, c.b, TOKEN.hover.fill); })() },
  uSelC: { value: (() => { const c = col(TOKEN.selected.color); return new THREE.Vector4(c.r, c.g, c.b, TOKEN.selected.fill); })() },
  uSelPx: { value: TOKEN.selected.borderPx },
  uTime: uniforms.uTime, uHovT0: { value: 0 },
  uBeat: { value: new THREE.Vector4(TOKEN.hover.beatS, TOKEN.hover.inner[0], TOKEN.hover.inner[1], TOKEN.hover.glowPx) }
};

/* Cuadrículas de un escenario (perezoso: la primera vez que alguien las pide). */
function cellsFor(key) {
  if (!CELLS[key]) {
    const t = performance.now();
    CELLS[key] = buildCells(frame, DATA[key], TOKEN.classes, CTX.toScene);
    CELLS[key].ms = Math.round(performance.now() - t);
  }
  return CELLS[key];
}

function hasRelief() { return terrain.active; }

/* Arma las mallas de los dos escenarios (una sola vez, la primera vez que se prende). */
function ensure() {
  if (built || !CTX) return;
  built = true;
  const t = performance.now();
  const hasH = hasRelief();
  /* Decisión del dueño (2026-12-14): la tokenización existe SOLO sobre el Paisaje Multifuncional (es el diseño lo que se custodia).
     El grupo del Paisaje Actual queda vacío y nunca se calculan sus cuadrículas. */
  for (const key of ["multi"]) {
    const gg = buildGeometry(CTX, cellsFor(key).cells, hasH);
    const m = new THREE.ShaderMaterial({
      uniforms: withReliefU({ ...U, uFade: scenarioFade[key] }),
      vertexShader: VS(), fragmentShader: FS()
    });
    m.transparent = false; m.depthWrite = false; m.depthTest = hasH; m.toneMapped = false;
    m.side = THREE.DoubleSide;   // la triangulación del earcut no sale orientada hacia arriba (el suelo la da vuelta a mano): así no importa
    if (hasH) { m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -8; }
    m.blending = THREE.CustomBlending;   // mezcla alfa en la lista opaca (como el suelo de A4)
    m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
    const mesh = new THREE.Mesh(gg.geometry, m);
    mesh.frustumCulled = false; mesh.renderOrder = -8; mesh.name = "token-grid-" + key;
    S[key].group.add(mesh);
    S[key].mesh = mesh;
    S[key].info = { verts: gg.verts, tris: gg.tris, cells: gg.cells, cellsMs: CELLS[key].ms };
  }
  S.multi.info.buildMs = Math.round(performance.now() - t);
}

function applyVisible() {
  const v = U.uOn.value > 0.001;
  for (const k in S) S[k].group.visible = v;
}

const token = {
  id: "token",

  build(ctx, key, data) {
    CTX = ctx; DATA[key] = data;
    const group = new THREE.Group();
    group.name = "token";
    group.visible = false;
    S[key] = { group, mesh: null, info: null };
    if (!frame) {
      frame = makeFrame(HOME_VIEW.center, ctx.toScene, ctx.toLngLat);
      const [a0, ax, az, b0, bx, bz] = frame.aff;
      U.uAffE.value.set(a0, ax, az); U.uAffN.value.set(b0, bx, bz);
      U.uBase.value.set(frame.base[0], frame.base[1]);
    }
    return { object3d: group, materials: [] };   // material propio: niebla y fundido van en el shader
  },

  /* ---------- API para la UI (token-ui.js) ---------- */
  get frame() { return frame; },
  get active() { return target === 1; },
  cells: key => cellsFor(key),
  setActive(on) {
    if (on) ensure();
    from = U.uOn.value; target = on ? 1 : 0; t0 = performance.now();
    if (!(quality.idleFps > 0)) U.uOn.value = target;   // Baja (sin repintado en reposo): sin animación
    applyVisible();
    if (target === 1) for (const k in S) S[k].group.visible = true;
    idleDriver.request("token", U.uOn.value !== target || hovering);
  },
  /* índices GLOBALES de la cuadrícula bajo el cursor / elegida (null = ninguna); el shader los recibe relativos a la base */
  setHover(c) {
    hovering = !!c;
    if (c) { U.uHover.value.set(c[0] - frame.base[0], c[1] - frame.base[1]); U.uHovT0.value = uniforms.uTime.value; }   // el latido arranca al entrar
    else U.uHover.value.set(-1e6, -1e6);
    idleDriver.request("token", U.uOn.value !== target || hovering);
  },
  setSelected(c) { if (c) U.uSel.value.set(c[0] - frame.base[0], c[1] - frame.base[1]); else U.uSel.value.set(-1e6, -1e6); },

  update(fr) {
    if (U.uOn.value === target) { if (hovering) idleDriver.request("token", true); return; }
    const dt = Math.max(0, fr.now - t0), k = Math.min(1, dt / TOKEN.fadeMs);
    U.uOn.value = from + (target - from) * k * k * (3 - 2 * k);
    if (k >= 1) U.uOn.value = target;
    applyVisible();
    /* el fundido es una transición corta y finita (como el cambio de escenario): pide su próximo cuadro sin depender del repintado en
       reposo (que no corre con el tiempo congelado ni en Baja; en Baja igual no hay fundido, ver setActive) */
    if (U.uOn.value !== target) map.triggerRepaint();
    idleDriver.request("token", hovering);
  },

  dispose() { for (const k in S) if (S[k].mesh) { S[k].mesh.geometry.dispose(); S[k].mesh.material.dispose(); } },

  stats(key) { return S[key] ? { token: { activo: target === 1, construido: built, ...(S[key].info || {}) } } : {}; }
};
export default token;
