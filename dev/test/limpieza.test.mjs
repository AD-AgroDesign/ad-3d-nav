/* Tests del filtro de picos falsos del terreno lejano (js/terrain/limpieza.js). Sin dependencias: node dev/test/limpieza.test.mjs */
import assert from "node:assert/strict";
import { aTerrarium, limpiarPicos } from "../../js/terrain/limpieza.js";

const T = 256, campo = f => Float32Array.from({ length: T * T }, (_, k) => f(k % T, Math.floor(k / T)));
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };
const llano = (x, y) => 150 + 0.02 * x + 2 * Math.sin(x * 0.9) * Math.cos(y * 0.7);

t("llanura sin picos: no cambia nada", () => { const h = campo(llano), a = h.slice(); assert.equal(limpiarPicos(h), 0); assert.deepEqual(h, a); });

t("grupito corrupto (también en el borde de la tesela): vuelve al nivel del suelo y el resto queda igual", () => {
  const h = campo(llano), a = h.slice(), malos = [[100, 80, 389], [101, 80, 389], [100, 79, 235], [101, 79, 237], [0, 255, 500], [200, 10, -60]];
  for (const [x, y, v] of malos) h[y * T + x] = v;
  assert.equal(limpiarPicos(h), malos.length);
  for (let k = 0; k < h.length; k++) assert.ok(Math.abs(h[k] - a[k]) < 8);
});

t("sierra: las cumbres reales quedan", () => {
  const h = campo((x, y) => 900 + 350 * Math.sin(x / 9) * Math.cos(y / 11) + 120 * Math.sin(x / 4 + y / 5)), a = h.slice();
  assert.equal(limpiarPicos(h), 0); assert.deepEqual(h, a);
});

t("terrarium: ida y vuelta a 1/256 m", () => {
  const h = campo((x, y) => -60.3 + x * 7.77 + y / 256), d = aTerrarium(h);
  for (let k = 0; k < h.length; k += 97) assert.ok(Math.abs(d[k * 4] * 256 + d[k * 4 + 1] + d[k * 4 + 2] / 256 - 32768 - h[k]) <= 1 / 256 + 1e-3);
});
console.log(`${ok} tests ok`);
