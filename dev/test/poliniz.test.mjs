/* Tests del modelo del simulador de polinizadores (js/poliniz/model.js). Sin dependencias: node dev/test/poliniz.test.mjs
   La config se lee del texto de config.js (que no se puede importar en Node porque toca window). */
import assert from "node:assert/strict";
import fs from "node:fs";
import { coloresEspecies, composicion, curvas, especiesPorGrupo } from "../../js/poliniz/model.js";

const src = fs.readFileSync(new URL("../../js/core/config.js", import.meta.url), "utf8");
const block = src.slice(src.indexOf("export const POLINIZ"), src.indexOf("/* === POLINIZ: fin === */"));
const CFG = new Function(block.replace("export const POLINIZ =", "return ") )();
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };

t("la abundancia y la riqueza bajan con la distancia y tienen piso", () => {
  let prev = curvas(CFG, 0);
  for (let d = 10; d <= 1000; d += 10) {
    const c = curvas(CFG, d);
    assert.ok(c.n <= prev.n + 1e-9 && c.s <= prev.s + 1e-9, `d=${d}`);
    prev = c;
  }
  const lejos = curvas(CFG, Infinity);
  assert.ok(Math.abs(lejos.n - CFG.abundancia.min) < 1e-6 && Math.abs(lejos.s - CFG.riqueza.min) < 1e-6);
});

t("la diversidad aguanta más que la cantidad (a 100 m)", () => {
  const c0 = curvas(CFG, 0), c100 = curvas(CFG, 100);
  assert.ok(c100.n / c0.n < 0.6, "la cantidad ya cayó cerca de la mitad");
  assert.ok(c100.s / c0.s > 0.85, "casi todas las especies siguen");
});

t("composición: total = n, especies presentes = s, mínimo 1 por especie, anidada", () => {
  let prevSet = null;
  for (const d of [0, 25, 50, 100, 150, 200, 250, 300, 500, Infinity]) {
    const c = composicion(CFG, d);
    const tot = c.counts.reduce((a, b) => a + b, 0);
    const pres = [...c.counts].map((v, i) => v > 0 ? i : -1).filter(i => i >= 0);
    assert.equal(tot, c.n, `total d=${d}`);
    assert.equal(pres.length, c.s, `riqueza d=${d}`);
    assert.deepEqual(pres, [...Array(c.s).keys()], `anidada (las más tolerantes primero) d=${d}`);
    if (prevSet) assert.ok(pres.length <= prevSet, "al alejarse no aparecen especies");
    prevSet = pres.length;
  }
  const borde = composicion(CFG, 0), centro = composicion(CFG, 400);
  assert.ok(borde.n >= 4 * centro.n * 0.9 && borde.s >= 2.5 * centro.s, `borde ${borde.n}/${borde.s} centro ${centro.n}/${centro.s}`);
  console.log(`   borde ${borde.n} ind / ${borde.s} esp · 100 m ${composicion(CFG, 100).n}/${composicion(CFG, 100).s} · centro ${centro.n}/${centro.s}`);
});

t("catálogo: grupos válidos y leyenda completa", () => {
  const g = especiesPorGrupo(CFG);
  assert.equal(g.reduce((a, x) => a + x.especies.length, 0), CFG.especies.length);
  assert.ok(g.every(x => x.especies.length > 0));
  assert.ok(CFG.maxBichos >= CFG.abundancia.max);
});

t("paletas: cada especie tiene color; en 'cuatro' todo el grupo comparte color; en 'degradado' los tonos del grupo son distintos", () => {
  for (const nombre of Object.keys(CFG.paletas)) {
    const col = coloresEspecies(CFG, nombre);
    assert.equal(col.length, CFG.especies.length);
    assert.ok(col.every(c => /^#[0-9a-f]{6}$/i.test(c)), nombre);
  }
  for (const g of especiesPorGrupo(CFG, "cuatro")) assert.equal(new Set(g.especies.map(e => e.color)).size, 1, g.id);
  for (const g of especiesPorGrupo(CFG, "degradado")) assert.equal(new Set(g.especies.map(e => e.color)).size, g.especies.length, g.id);
});

console.log(`\n${ok} tests ok`);
