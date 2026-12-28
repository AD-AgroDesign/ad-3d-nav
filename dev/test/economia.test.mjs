/* Tests del modelo del simulador económico (js/economia/model.js). Sin dependencias: node dev/test/economia.test.mjs
   La config se lee del texto de config.js (que no se puede importar en Node porque toca window). */
import assert from "node:assert/strict";
import fs from "node:fs";
import { AGRI, NATURA, OTROS, aumento, conNaturaleza, convertidas, distanciaNatura, indiferencia, leerPotencial, rindes, tabla } from "../../js/economia/model.js";

const src = fs.readFileSync(new URL("../../js/core/config.js", import.meta.url), "utf8");
const block = src.slice(src.indexOf("export const ECONOMIA"), src.indexOf("/* === ECONOMIA: fin === */"));
const CFG = new Function(block.replace("export const ECONOMIA =", "return "))();
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };
const cerca = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

/* Campo de 60 × 40 celdas de 10 m: todo agrícola hoy; en el diseño, un corredor de 5 columnas (25..29) y tres macroambientes. */
const W = 60, H = 40, c = 10, N = W * H;
const g = { W, H, c, inicial: new Uint8Array(N), multi: new Uint8Array(N), zona: new Uint8Array(N) };
for (let j = 2; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
  const k = j * W + i; g.inicial[k] = AGRI;
  if (i >= 25 && i < 30) g.multi[k] = NATURA; else { g.multi[k] = AGRI; g.zona[k] = i < 14 ? 1 : i < 25 ? 2 : 3; }
}
const media = y => { let s = 0, n = 0; for (let k = 0; k < N; k++) if (g.inicial[k] === AGRI) { s += y[k]; n++; } return s / n; };

t("rinde de indiferencia: sube cuando baja el precio y sigue a los costos", () => {
  cerca(indiferencia(CFG), 28);
  cerca(indiferencia(CFG, { precio: -20 }), 35);
  cerca(indiferencia(CFG, { alquiler: -100 }), 18);
  assert.ok(indiferencia(CFG, { insumos: 10 }) > 28 && indiferencia(CFG, { precio: 10 }) < 28);
});

t("sin productividad satelital, el relieve sale de los macroambientes y conserva el promedio", () => {
  const r = rindes(CFG, g);
  assert.equal(r.satelital, false);
  cerca(media(r.y), CFG.rinde, 0.02);
  const en = i => r.y[20 * W + i];
  assert.ok(en(6) > en(20) && en(20) > en(45));
});

t("con productividad satelital manda el satélite, no los macroambientes", () => {
  const p = new Float32Array(N); for (let k = 0; k < N; k++) p[k] = 0.4 + 0.5 * (k % W) / W;   // crece hacia el este, al revés que los macroambientes
  const r = rindes(CFG, g, p);
  assert.equal(r.satelital, true);
  cerca(media(r.y), CFG.rinde, 0.02);
  assert.ok(r.y[20 * W + 50] > r.y[20 * W + 6]);
});

t("balance: coincide con la suma celda a celda en cualquier nivel de marea", () => {
  const { y } = rindes(CFG, g);
  for (const key of ["inicial", "multi"]) for (const L of [20, 28, 33.3, 35, 41]) {
    let ha = 0, bajo = 0, res = 0;
    for (let k = 0; k < N; k++) if (g[key][k] === AGRI) { ha += .01; res += (y[k] - L) * .01; if (y[k] < L) bajo += .01; }
    const b = tabla(CFG, g, y, key).en(L);
    cerca(b.ha, ha, 1e-6); cerca(b.resultado, res, 1e-3); cerca(b.bajoHa, bajo, 0.35);
  }
});

t("naturaleza cercana: +20 % en el borde, la mitad a 100 m, nada desde 200 m", () => {
  cerca(aumento(CFG, 0), 0.2); cerca(aumento(CFG, 100), 0.1); cerca(aumento(CFG, 200), 0); cerca(aumento(CFG, Infinity), 0);
  const d = distanciaNatura(g.multi, W, H, c);
  assert.equal(d[20 * W + 27], 0); cerca(d[20 * W + 30], 5); cerca(d[20 * W + 39], 95);
  assert.equal(distanciaNatura(g.inicial, W, H, c)[20 * W + 27], Infinity);
  const y = new Float32Array(N).fill(30), m = conNaturaleza(CFG, g, y);
  cerca(m[20 * W + 30], 30 * (1 + 0.2 * (1 - 5 / 200)), 1e-3);
  cerca(m[20 * W + 56], 30, 1e-6 + 30 * 0.2 * 0);
});

t("naturaleza cercana: la que ya existe hoy no se cuenta dos veces", () => {
  const igual = { ...g, inicial: g.multi }, y = new Float32Array(N).fill(30);
  conNaturaleza(CFG, igual, y).forEach(v => cerca(v, 30, 1e-4));
});

t("hectáreas convertidas a naturaleza", () => {
  const { y } = rindes(CFG, g), v = convertidas(g, y);
  cerca(v.ha, 5 * (H - 4) * 0.01, 1e-9);
  assert.ok(v.rinde > 0 && v.resto > 0);
});

t("archivo de potencial: interpola, respeta lo que no tiene dato y rechaza lo que no entiende", () => {
  const b = Buffer.from([0, 250, 125, 255]).toString("base64"), j = { formato: 1, W: 2, H: 2, lon0: -60, lat0: -34, dlon: 0.001, dlat: -0.001, valores: b };
  const p = leerPotencial(j);
  cerca(p(-60, -34), 0); cerca(p(-59.999, -34), 1); cerca(p(-59.9995, -34), 0.5, 1e-6);
  assert.ok(Number.isNaN(p(-59.999, -34.001)) && Number.isNaN(p(-59, -34)));
  assert.throws(() => leerPotencial({ ...j, formato: 2 })); assert.throws(() => leerPotencial({ ...j, W: 3 }));
});

t("otros usos no cuentan", () => {
  const h = { ...g, multi: g.multi.map(v => v === AGRI ? OTROS : v) };
  assert.equal(tabla(CFG, h, rindes(CFG, g).y, "multi").en(28).ha, 0);
});
console.log(`${ok} pruebas bien`);
