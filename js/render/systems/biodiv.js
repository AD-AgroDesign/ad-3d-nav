/* ============ Sistema de render: distancia al borde vegetado (programa Biodiversidad, fase A) ============
   Contrato del host: ARQUITECTURA.md §2 (docs/hidro). Diales: BIODIV en core/config.js. Plan: docs/biodiv/PLAN.md.

   Qué dibuja: sobre los lotes agrícolas, bandas de color según la distancia a la vegetación seminatural más cercana
   (0–50, 50–100, 100–200, 200–300, > 300 m), con una línea fina entre bandas. Un escenario = un draw; el fundido entre paisaje actual y
   multifuncional sigue al del host (uFade = bdFade[key]: el del escenario sin la "Opacidad del diseño" × la opacidad propia de la
   capa), así se ve cómo el diseño acerca el hábitat a todo el lote. Se puede prender junto con el simulador (se apilan).

   Costo cero apagado: build() devuelve un grupo vacío. La grilla de distancia (biodiv/distance.js) y las mallas se arman recién
   la primera vez que el usuario prende la capa, en los dos escenarios a la vez (el panel compara uno contra otro).

   Malla: los polígonos agrícolas triangulados igual que el suelo (triangulatePoly de ground.js; la geometría GIS no se toca) y,
   con relieve, refinados con el mismo criterio (arista máxima + flecha contra heightAt) para no quedar por debajo del terreno.
   La distancia va en una textura R8 (BIODIV.texStepM m por unidad: con 2 m, tope 510 m) que el fragmento muestrea en coordenadas de mundo: las bandas salen
   nítidas aunque los triángulos sean grandes. Relieve vivo: el vertex shader resta a6Low (sigue al factor k sin recargar).
   Orden de dibujo: BIODIV.renderOrder (−7,5) = después del suelo, del receptor de sombras (−9) y de las manchas de sombra (−8):
   las sombras de los árboles se ven a través de la capa. Con relieve lleva una pre-pasada de profundidad (ver makeDepthMaterial).
   Sin animación: no pide repintado en reposo (solo un triggerRepaint al prender/apagar). */
import * as THREE from "three";
import { A4_GROUND, BIODIV as CFG } from "../../core/config.js?v=20261225";
import { on } from "../../core/events.js?v=20261225";
import { HOME_VIEW, params, state as appState } from "../../core/state.js?v=20261225";
import { map } from "../../map/style.js?v=20261225";
import { uniforms } from "../lighting.js?v=20261225";
import { GLSL_ADFOG, GLSL_FOG_UNIFORMS, scenarioFade } from "../shaderlib.js?v=20261225";
import { GLSL_DECL, withReliefU } from "../../terrain/terrain.js?v=20261225";
import { dedupRing, refine, triangulatePoly } from "./ground.js?v=20261225";
import { distanceField } from "../../biodiv/distance.js?v=20261225";
import { biodiv, setBiodivResult } from "../../biodiv/state.js?v=20261225";

const DBG = params.has("qa") || params.has("debug");
/* Fundido propio por escenario: el del escenario SIN el factor de la "Opacidad del diseño" (scenarioFade ya lo trae; se divide por
   designOpacity, como hace el simulador con simFade) × la opacidad de la capa (slider de su panel). Lo actualiza update(). */
const bdFade = { inicial: { value: 1 }, multi: { value: 1 } };
const S = {};        // scenarioKey → { group, data, mesh, mat, tex, geometry, info }
let ctx0 = null, built = false;

/* ---------- material ---------- */
const VS =
  "varying vec3 vWp;\n" +
  "void main() {\n  vec4 w = modelMatrix * vec4(position, 1.0);\n  w.y -= a6Low(w.xz);\n  vWp = w.xyz;\n" +
  "  gl_Position = projectionMatrix * viewMatrix * w;\n}\n";

const FS =
  "precision highp float;\n" +
  "varying vec3 vWp;\n" +
  "uniform sampler2D tDist;\nuniform vec4 uDT;\nuniform vec4 uBand;\nuniform float uStep;\n" +
  "uniform vec3 uC0;\nuniform vec3 uC1;\nuniform vec3 uC2;\nuniform vec3 uC3;\nuniform vec3 uC4;\nuniform vec4 uA;\nuniform float uA4;\nuniform float uLine;\n" +
  "uniform vec3 uCamPos;\nuniform float uFade;\nuniform float uModo;\nuniform vec3 uCont;\n" +
  GLSL_FOG_UNIFORMS + GLSL_ADFOG +
  "void main() {\n" +
  "  float d = texture2D(tDist, (vWp.xz - uDT.xy) * uDT.zw).r * 255.0 * uStep;\n" +   // metros (la textura satura en 255·uStep: todo eso es la última banda)
  "  float aa = max(fwidth(d), 1e-3);\n" +                                     // ancho de un píxel en metros: bordes y líneas sin escalones
  "  float s0 = smoothstep(uBand.x - aa, uBand.x + aa, d);\n" +
  "  float s1 = smoothstep(uBand.y - aa, uBand.y + aa, d);\n" +
  "  float s2 = smoothstep(uBand.z - aa, uBand.z + aa, d);\n" +
  "  float s3 = smoothstep(uBand.w - aa, uBand.w + aa, d);\n" +
  "  vec3 col = mix(mix(mix(mix(uC0, uC1, s0), uC2, s1), uC3, s2), uC4, s3);\n" +
  "  float a = mix(mix(mix(mix(uA.x, uA.y, s0), uA.z, s1), uA.w, s2), uA4, s3);\n" +
  // línea entre bandas de ~1,2 px (se mide en píxeles con fwidth: igual de fina de cerca y de lejos)
  "  float ln = 0.0;\n" +
  "  ln = max(ln, 1.0 - smoothstep(0.6, 1.4, abs(d - uBand.x) / aa));\n" +
  "  ln = max(ln, 1.0 - smoothstep(0.6, 1.4, abs(d - uBand.y) / aa));\n" +
  "  ln = max(ln, 1.0 - smoothstep(0.6, 1.4, abs(d - uBand.z) / aa));\n" +
  "  ln = max(ln, 1.0 - smoothstep(0.6, 1.4, abs(d - uBand.w) / aa));\n" +
  "  col *= 1.0 - uLine * ln;\n" +
  "  a = mix(a, max(a, 0.85), ln * uLine);\n" +
  // modo "Continuo": verde (uC0) → amarillo (uC2) → rojo (uC4) entre los cortes uCont, sin líneas. Se mezcla en sRGB, igual que el
  // degradado CSS de la leyenda. uModo es 0 o 1: el mix elige uno de los dos sin bifurcar el shader.
  "  float t1 = clamp((d - uCont.x) / (uCont.y - uCont.x), 0.0, 1.0);\n" +
  "  float t2 = clamp((d - uCont.y) / (uCont.z - uCont.y), 0.0, 1.0);\n" +
  "  vec3 cc = mix(mix(uC0, uC2, t1), uC4, t2);\n" +
  "  float ac = mix(mix(uA.x, uA.z, t1), uA4, t2);\n" +
  "  col = mix(col, cc, uModo);\n" +
  "  a = mix(a, ac, uModo);\n" +
  "  a *= uFade;\n" +
  "  if (a < 0.003) discard;\n" +
  "  gl_FragColor = vec4(col, a);\n" +   // colores sRGB de la leyenda, tal cual (sin tone mapping: la capa es un dato, no un material)
  "  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, adFogT(gl_FragColor.rgb, adFog(distance(vWp, uCamPos))));\n" +
  "}\n";

/* hex sRGB → vec3 sRGB 0..1, a mano: THREE.Color(hex) lo pasa a lineal (ColorManagement) y la capa saldría más saturada y oscura que la
   leyenda del panel. Acá el shader escribe el color tal cual, sin tone mapping ni conversión de salida. */
const srgbVec = hex => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };

/* Pre-pasada de profundidad (solo con relieve). La capa va yOffRelief m sobre el suelo y es translúcida. En el rasante, un rayo que
   roza una cresta atraviesa la capa justo sobre la cresta, pasa POR ENCIMA del terreno (que queda debajo de la capa) y vuelve a
   cortarla del otro lado: los dos fragmentos pasan la prueba de profundidad y el píxel se mezcla dos veces (vetas más saturadas a lo
   largo de las crestas; medido con la capa en rojo puro: 0,75 de cobertura con alfa 0,5 = doble mezcla exacta).
   Esta pasada dibuja la MISMA malla con el mismo shader de vértices y el mismo polygonOffset, sin color y escribiendo profundidad:
   queda la superficie más cercana de la capa y la pasada de color (LessEqual) descarta la de atrás. Para que esa profundidad, 0,4 m
   sobre el suelo, no le tape nada a otro sistema, la capa se dibuja DESPUÉS del receptor de sombras y de las manchas de sombra
   (BIODIV.renderOrder); lo que viene después (árboles, pasto, fauna) no se apoya sobre los lotes agrícolas. +1 draw, sin color. */
function makeDepthMaterial(color) {
  const m = new THREE.ShaderMaterial({ vertexShader: color.vertexShader, fragmentShader: "void main() { gl_FragColor = vec4(0.0); }\n",
    uniforms: { ...withReliefU({}) } });
  m.colorWrite = false; m.depthWrite = true; m.depthTest = true; m.transparent = false; m.side = color.side;
  m.polygonOffset = color.polygonOffset; m.polygonOffsetFactor = color.polygonOffsetFactor; m.polygonOffsetUnits = color.polygonOffsetUnits;
  return m;
}

const uModo = { value: biodiv.modo === "continuo" ? 1 : 0 };   // compartido por los dos escenarios

function makeMaterial(key, hasH, tex, df) {
  const m = new THREE.ShaderMaterial({
    vertexShader: hasH ? GLSL_DECL + VS : VS.replace("  w.y -= a6Low(w.xz);\n", ""),
    fragmentShader: FS,
    uniforms: {
      ...(hasH ? withReliefU({}) : {}),
      uCamPos: uniforms.uCamPos,
      uFogColor: uniforms.uFogColor, uFogNear: uniforms.uFogNear, uFogFar: uniforms.uFogFar, uFogMax: uniforms.uFogMax, uFogRel: uniforms.uFogRel,
      uFade: bdFade[key] || { value: 1 },
      tDist: { value: tex },
      uDT: { value: new THREE.Vector4(df.x0, df.z0, 1 / (df.W * df.c), 1 / (df.H * df.c)) },
      uBand: { value: new THREE.Vector4(...CFG.bands) }, uStep: { value: CFG.texStepM },
      uC0: { value: srgbVec(CFG.colors[0]) }, uC1: { value: srgbVec(CFG.colors[1]) }, uC2: { value: srgbVec(CFG.colors[2]) },
      uC3: { value: srgbVec(CFG.colors[3]) }, uC4: { value: srgbVec(CFG.colors[4]) },
      uA: { value: new THREE.Vector4(...CFG.alpha.slice(0, 4)) }, uA4: { value: CFG.alpha[4] },
      uLine: { value: CFG.line },
      uModo: uModo, uCont: { value: new THREE.Vector3(...CFG.continuo) }
    }
  });
  m.toneMapped = false;
  m.side = THREE.FrontSide;   // las caras miran hacia arriba (buildMesh): una ladera vista de atrás no se dibuja
  m.depthTest = false; m.depthWrite = false; m.transparent = false;   // lista opaca con mezcla a medida (como el suelo y el agua)
  if (hasH) {
    const po = DBG && params.get("bdpo") ? params.get("bdpo").split(",").map(Number) : CFG.polygonOffset;   // ?bdpo=<factor>,<unidades> (solo QA)
    m.depthTest = true; m.polygonOffset = true; m.polygonOffsetFactor = po[0]; m.polygonOffsetUnits = po[1];
  }
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;   // no toca el alfa del framebuffer (MapLibre lo usa al componer)
  return m;
}

/* ---------- cálculo y mallas (una vez, al prender por primera vez) ---------- */
function polysOf(ctx, fc, classes) {
  const out = [];
  for (const f of fc.features) {
    if (!classes.includes(f.properties._cls)) continue;
    for (const poly of f.geometry.coordinates) {
      const rings = poly.map(r => dedupRing(r, ctx.toScene)).filter(r => r.length >= 3);
      if (rings.length) out.push(rings);
    }
  }
  return out;
}

function buildMesh(ctx, targets, hasH) {
  const pos = [], idx = [];
  let nv = 0;
  const adapt = hasH && A4_GROUND.sag && A4_GROUND.sag.tol > 0
    ? { h: (x, z) => ctx.heightAt(...ctx.toLngLat(x, z)), tol: A4_GROUND.sag.tol, minL: A4_GROUND.sag.minL } : null;
  const yOff = DBG && params.get("bdyoff") ? +params.get("bdyoff") : hasH ? CFG.yOffRelief : A4_GROUND.yOff;   // ?bdyoff=<m> (solo QA)
  for (const rings of targets) {
    const tri = triangulatePoly(rings);
    if (!tri || tri.tiny) continue;
    const P = tri.P, T = hasH ? refine(P, tri.T, A4_GROUND.maxEdge, adapt) : tri.T;   // refine agrega los puntos medios a P
    const base = nv;
    for (const p of P) { pos.push(p[0], (hasH ? ctx.heightAt(...ctx.toLngLat(p[0], p[1])) : 0) + yOff, p[1]); nv++; }
    for (const [a, b, c] of T) {   // todas las caras hacia arriba (+Y): el material descarta las traseras (ver makeMaterial)
      const cr = (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]) - (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]);
      idx.push(base + a, cr > 0 ? base + b : base + c, cr > 0 ? base + c : base + b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return { geometry: g, verts: nv, tris: idx.length / 3 };
}

function summarize(df) {
  const edges = [0, ...CFG.bands, Infinity];
  return {
    ha: df.targetCells * df.cellHa,
    pctRef: df.pctWithin(CFG.refM),
    hasSources: df.hasSources,
    cell: df.c,
    bands: df.bandCells.map((n, i) => ({ from: edges[i], to: edges[i + 1], ha: n * df.cellHa, pct: df.targetCells ? n / df.targetCells : 0 }))
  };
}

/* Dónde van los rótulos de las bandas (conmutador "Rótulos de bandas" del panel). Una banda se reparte en muchas franjas y manchas,
   así que lleva varios rótulos: en cada bloque de CFG.rotulos.bloqueM m se busca la celda más adentro de su banda (distancia de
   chaflán hasta el borde de la banda o del lote) y después se eligen, de la más holgada a la más justa, las que tengan al menos
   CFG.rotulos.minR m de holgura y queden a más de CFG.rotulos.sepM m de otro rótulo de la misma banda (tope CFG.rotulos.max por
   banda). En pantalla, ui/biodiv-ui.js descarta los que se pisan. Una sola pasada de chaflán para todas las bandas. */
function etiquetasBandas(df, ctx) {
  const R = CFG.rotulos, { W, H, c, x0, z0, dist, target } = df, nb = CFG.bands.length;
  const band = new Uint8Array(W * H).fill(255);
  for (let k = 0; k < band.length; k++) {
    if (!target[k]) continue;
    let b = 0; while (b < nb && dist[k] >= CFG.bands[b]) b++;
    band[k] = b;
  }
  const d = new Float32Array(W * H);
  for (let k = 0; k < d.length; k++) d[k] = band[k] === 255 ? 0 : 1e9;
  const at = (i, j, b) => (i < 0 || j < 0 || i >= W || j >= H || band[j * W + i] !== b) ? 0 : d[j * W + i];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, b = band[k]; if (b === 255) continue;
    d[k] = Math.min(d[k], at(i - 1, j, b) + 3, at(i, j - 1, b) + 3, at(i - 1, j - 1, b) + 4, at(i + 1, j - 1, b) + 4);
  }
  const B = Math.max(4, Math.round(R.bloqueM / c)), bw = Math.ceil(W / B), cand = new Map();   // (bloque, banda) → mejor celda
  for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
    const k = j * W + i, b = band[k]; if (b === 255) continue;
    d[k] = Math.min(d[k], at(i + 1, j, b) + 3, at(i, j + 1, b) + 3, at(i + 1, j + 1, b) + 4, at(i - 1, j + 1, b) + 4);
    const id = ((Math.floor(j / B) * bw + Math.floor(i / B)) * 8) + b, m = cand.get(id);
    if (!m || d[k] > m.d) cand.set(id, { b, d: d[k], i, j });
  }
  const minD = R.minR / c * 3, sep2 = R.sepM * R.sepM, out = [], porBanda = new Array(nb + 1).fill(0);
  const lista = [...cand.values()].filter(q => q.d >= minD).sort((p, q) => q.d - p.d);
  for (const q of lista) {
    if (porBanda[q.b] >= R.max) continue;
    const x = x0 + (q.i + 0.5) * c, z = z0 + (q.j + 0.5) * c;
    if (out.some(o => o.band === q.b && (o.x - x) ** 2 + (o.z - z) ** 2 < sep2)) continue;
    porBanda[q.b]++;
    out.push({ band: q.b, x, z });
  }
  return out.map(o => ({ band: o.band, lngLat: ctx.toLngLat(o.x, o.z) }));
}

function buildAll() {
  if (built || !ctx0) return;
  built = true;
  const t0 = performance.now(), ctx = ctx0, result = {};
  // ¿hay terreno? (heightAt devuelve 0 sin relieve): mismo criterio que el agua y el suelo
  const c = HOME_VIEW.center;
  const hasH = [[0, 0], [0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]].some(([a, b]) => ctx.heightAt(c[0] + a, c[1] + b) !== 0);
  for (const key in S) {
    const s = S[key], tk = performance.now();
    const targets = polysOf(ctx, s.data, CFG.targets), sources = polysOf(ctx, s.data, CFG.sources);
    const df = distanceField({ sources, targets, cell: CFG.cell, maxCells: CFG.maxCells, bands: CFG.bands });
    result[key] = df ? summarize(df) : { ha: 0, pctRef: 0, hasSources: false, cell: CFG.cell, bands: [], etiquetas: [] };
    if (df) { const te = performance.now(); result[key].etiquetas = df.targetCells && df.hasSources ? etiquetasBandas(df, ctx) : []; result[key].etqMs = Math.round(performance.now() - te); }
    if (!df || !df.targetCells) { s.info = { tris: 0, ms: Math.round(performance.now() - tk) }; continue; }
    const tdk = performance.now();
    const px = new Uint8Array(df.W * df.H);
    for (let k = 0; k < px.length; k++) { const u = df.dist[k] / CFG.texStepM; px[k] = u >= 255 ? 255 : Math.round(u); }
    const tex = new THREE.DataTexture(px, df.W, df.H, THREE.RedFormat, THREE.UnsignedByteType);
    tex.unpackAlignment = 1; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
    const g = buildMesh(ctx, targets, hasH);
    const mat = makeMaterial(key, hasH, tex, df);
    const mesh = new THREE.Mesh(g.geometry, mat);
    mesh.frustumCulled = false; mesh.renderOrder = CFG.renderOrder; mesh.name = "biodiv-" + key;
    s.group.add(mesh);
    let pre = null;
    if (hasH && CFG.depthPrepass) {
      pre = new THREE.Mesh(g.geometry, makeDepthMaterial(mat));
      pre.frustumCulled = false; pre.renderOrder = CFG.renderOrder - 0.01; pre.name = "biodiv-prof-" + key;
      s.group.add(pre);
    }
    Object.assign(s, { mesh, pre, mat, tex, geometry: g.geometry });
    s.info = { hasRelief: hasH, verts: g.verts, tris: g.tris, tex: df.W + "x" + df.H + "@" + df.c.toFixed(1) + "m",
               gridMs: Math.round(tdk - tk), meshMs: Math.round(performance.now() - tdk) };
  }
  setBiodivResult(result, Math.round(performance.now() - t0));
}

function applyVisible() {
  uModo.value = biodiv.modo === "continuo" ? 1 : 0;
  for (const key in S) { const s = S[key]; if (s.mesh) s.mesh.visible = biodiv.on; if (s.pre) s.pre.visible = biodiv.on; }
  if (map) map.triggerRepaint();
}

on("biodiv", b => {
  if (b.on && !built) {
    /* El cálculo tarda decenas a cientos de ms: se difiere un poco para que la UI alcance a pintar "Calculando…". */
    setTimeout(() => { buildAll(); applyVisible(); }, 30);
    return;
  }
  applyVisible();
});

export default {
  id: "biodiv",

  build(ctx, key, data) {
    ctx0 = ctx;
    const group = new THREE.Group();
    group.name = "biodiv";
    S[key] = { group, data, mesh: null, info: null };
    return { object3d: group, materials: [] };   // ShaderMaterial propio: maneja su niebla y su fundido
  },

  update() {
    if (!built || !biodiv.on) return;
    const dOp = Math.max(0.05, appState.designOpacity || 1);
    for (const k in bdFade) bdFade[k].value = Math.min(1, (scenarioFade[k] ? scenarioFade[k].value : 0) / dOp) * biodiv.opacity;
  },

  dispose() {
    for (const k in S) { const s = S[k]; if (s.mesh) { s.geometry.dispose(); s.mat.dispose(); s.tex.dispose(); } if (s.pre) s.pre.material.dispose(); }
  },

  stats(key) { return S[key] && S[key].info ? { biodiv: S[key].info } : {}; }
};
