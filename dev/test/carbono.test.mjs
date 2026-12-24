/* Tests del modelo del simulador de carbono (js/carbono/model.js). Sin dependencias: node dev/test/carbono.test.mjs
   La config se lee del texto de config.js (que no se puede importar en Node porque toca window). */
import assert from "node:assert/strict";
import fs from "node:fs";
import { balance, flujo, fmtTasa, girasol, nombre, puntoInterior, puntosInteriores, tasaC, tasaCO2 } from "../../js/carbono/model.js";

const src = fs.readFileSync(new URL("../../js/core/config.js", import.meta.url), "utf8");
const block = src.slice(src.indexOf("export const CARBONO"), src.indexOf("/* === CARBONO: fin === */"));
const CFG = new Function(block.replace("export const CARBONO =", "return "))();
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };

t("orden de los ambientes: monte > pastura > lote agrícola; agua no intercambia", () => {
  assert.ok(tasaC(CFG, "parche-le") > tasaC(CFG, "corr-herb"));
  assert.ok(tasaC(CFG, "corr-herb") > 0 && tasaC(CFG, "agri") < 0);
  assert.equal(tasaC(CFG, "agua"), 0);
  assert.ok(Math.abs(tasaCO2(CFG, "parche-le") - 2.0 * 44 / 12) < 1e-9);
});

t("macroambientes: el cultivo cambia el signo y la lluvia multiplica", () => {
  assert.equal(tasaC(CFG, "zona2", null), tasaC(CFG, "agri"), "sin cultivo elegido = agricultura continua, como el Paisaje Actual");
  assert.ok(tasaC(CFG, "zona2", "maiz") > 0 && tasaC(CFG, "zona2", "soja") < 0);
  assert.ok(tasaC(CFG, "zona1", "maiz") > tasaC(CFG, "zona2", "maiz") && tasaC(CFG, "zona2", "maiz") > tasaC(CFG, "zona3", "maiz"));
  assert.equal(nombre(CFG, "zona1", "maiz"), "macroambiente con maíz");
  assert.equal(nombre(CFG, "zona1", null), "macroambiente agrícola");
  assert.equal(nombre(CFG, "zona1", "barbecho"), "macroambiente en barbecho");
  assert.ok(tasaC(CFG, "zona2", "barbecho") < tasaC(CFG, "zona2", null), "el barbecho pierde más que la agricultura continua");
});

t("cultivo de servicio: suma lo mismo a soja y maíz, y queda por debajo de la pastura perenne", () => {
  const d = (cs, b) => tasaC(CFG, "zona2", cs) - tasaC(CFG, "zona2", b);
  assert.ok(Math.abs(d("csSoja", "soja") - 0.3) < 1e-9 && Math.abs(d("csMaiz", "maiz") - 0.3) < 1e-9);
  assert.ok(tasaC(CFG, "zona2", "csSoja") > 0, "la soja pasa de perder a atrapar");
  assert.ok(tasaC(CFG, "zona1", "csMaiz") < tasaC(CFG, "corr-herb"));
  assert.equal(nombre(CFG, "zona1", "csMaiz"), "macroambiente con CS + maíz");
});

t("flujo: pleno con la referencia, 0 sin intercambio, monótono", () => {
  assert.equal(flujo(CFG, CFG.refCO2), 1);
  assert.equal(flujo(CFG, 0), 0);
  assert.ok(flujo(CFG, -1.1) > 0.3 && flujo(CFG, -1.1) < flujo(CFG, 3.3));
});

t("balance: suma ha × tasa", () => {
  const b = balance(CFG, { "parche-le": 10, agri: 100 });
  assert.ok(Math.abs(b - (10 * 2.0 - 100 * 0.3) * 44 / 12) < 1e-9);
  assert.ok(balance(CFG, { zona1: 50 }, { zona1: "maiz" }) > balance(CFG, { zona1: 50 }, {}));
});

t("punto interior: cae adentro de una L (donde el centroide cae afuera)", () => {
  const L = [[[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100], [0, 0]]];
  const [x, z] = puntoInterior(L);
  assert.ok((x < 20 && z < 100) || (z < 20 && x < 100), `${x},${z}`);
});

t("puntos interiores: se repiten en un lote largo, separados y adentro; uno solo en un lote chico", () => {
  const largo = [[[0, 0], [2000, 0], [2000, 200], [0, 200], [0, 0]]], P = { sepM: 600, minR: 25, max: 8 };
  const ps = puntosInteriores(largo, P);
  assert.ok(ps.length >= 3, `${ps.length}`);
  assert.deepEqual(ps[0], puntoInterior(largo));
  ps.forEach(([x, z], i) => { assert.ok(x > 0 && x < 2000 && z > 0 && z < 200); for (const q of ps.slice(0, i)) assert.ok(Math.hypot(q[0] - x, q[1] - z) >= 600); });
  assert.equal(puntosInteriores([[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]], P).length, 1);
});

t("girasol: n puntos dentro del disco; formato con signo", () => {
  const g = girasol(61);
  assert.equal(g.length, 61);
  assert.ok(g.every(([x, z]) => Math.hypot(x, z) <= 1));
  assert.equal(fmtTasa(7.333), "+7,3");
  assert.equal(fmtTasa(-1.1), "−1,1");
  assert.equal(fmtTasa(0.01), "0");
});
console.log(`${ok} tests ok`);
