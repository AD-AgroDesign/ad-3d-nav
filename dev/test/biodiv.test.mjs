/* Tests del cálculo de distancia al borde vegetado (js/biodiv/distance.js). Sin dependencias: node dev/test/biodiv.test.mjs */
import assert from "node:assert/strict";
import { distanceField } from "../../js/biodiv/distance.js";

const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log("ok -", name); };
const at = (r, x, z) => r.dist[Math.floor((z - r.z0) / r.c) * r.W + Math.floor((x - r.x0) / r.c)];

t("franja vertical: la distancia crece lineal hacia el interior del lote", () => {
  // corredor de 40 m en x ∈ [0, 40], lote de 1000 m a la derecha
  const r = distanceField({ sources: [[rect(0, 0, 40, 1000)]], targets: [[rect(40, 0, 1040, 1000)]], cell: 4 });
  for (const d of [10, 50, 100, 250, 600]) {
    const v = at(r, 40 + d, 500);
    assert.ok(Math.abs(v - d) <= r.c, `d=${d} → ${v}`);
  }
  assert.ok(at(r, 20, 500) === 0, "dentro de la fuente vale 0");
});

t("superficie por bandas y % a menos de 100 m (franja: proporcional al ancho)", () => {
  const r = distanceField({ sources: [[rect(0, 0, 40, 1000)]], targets: [[rect(40, 0, 1040, 1000)]], cell: 4, bands: [50, 100, 200] });
  const ha = r.targetCells * r.cellHa;
  assert.ok(Math.abs(ha - 100) < 1, `área ${ha}`);
  const f = r.bandCells.map(n => n / r.targetCells);
  assert.ok(Math.abs(f[0] - 0.05) < 0.006 && Math.abs(f[1] - 0.05) < 0.006 && Math.abs(f[2] - 0.10) < 0.006 && Math.abs(f[3] - 0.80) < 0.006, f.join(","));
  assert.ok(Math.abs(r.pctWithin(100) - 0.10) < 0.006);
});

t("euclídea en diagonal (no Manhattan): esquina de un parche cuadrado", () => {
  const r = distanceField({ sources: [[rect(0, 0, 100, 100)]], targets: [[rect(100, 100, 600, 600)]], cell: 2 });
  const v = at(r, 100 + 300, 100 + 400);   // a (300, 400) de la esquina → 500 m
  assert.ok(Math.abs(v - 500) <= 2, `diagonal ${v}`);
});

t("huecos: un monte dentro del lote es fuente; el hueco no cuenta como lote", () => {
  const lote = [rect(0, 0, 1000, 1000), rect(450, 450, 550, 550).reverse()];
  const r = distanceField({ sources: [[rect(450, 450, 550, 550)]], targets: [lote], cell: 4 });
  assert.ok(Math.abs(r.targetCells * r.cellHa - 99) < 0.5, "100 ha − 1 ha de monte");
  assert.ok(Math.abs(at(r, 500, 600) - 50) <= 4);
});

t("sin vegetación: distancia infinita, 0 % cerca", () => {
  const r = distanceField({ sources: [], targets: [[rect(0, 0, 500, 500)]], cell: 5 });
  assert.equal(r.hasSources, false);
  assert.equal(r.pctWithin(100), 0);
  assert.equal(r.bandCells[r.bandCells.length - 1], r.targetCells);
});

t("campos grandes: la celda crece para no pasar el tope de la textura", () => {
  const r = distanceField({ sources: [[rect(0, 0, 50, 20000)]], targets: [[rect(50, 0, 20000, 20000)]], cell: 4, maxCells: 2048 });
  assert.ok(r.W <= 2048 && r.H <= 2048, `${r.W}x${r.H}`);
  assert.ok(Math.abs(r.pctWithin(100) - 100 / 19950) < 0.002);
});

t("cinco franjas (umbrales de la UI: 50, 100, 200, 300) y % a menos de 200 m", () => {
  const r = distanceField({ sources: [[rect(0, 0, 40, 1000)]], targets: [[rect(40, 0, 1040, 1000)]], cell: 4, bands: [50, 100, 200, 300] });
  assert.equal(r.bandCells.length, 5);
  const f = r.bandCells.map(n => n / r.targetCells);
  for (const [i, e] of [[0, 0.05], [1, 0.05], [2, 0.10], [3, 0.10], [4, 0.70]]) assert.ok(Math.abs(f[i] - e) < 0.006, f.join(","));
  assert.ok(Math.abs(r.pctWithin(200) - 0.20) < 0.006);
});

console.log(`\n${ok} tests ok`);
