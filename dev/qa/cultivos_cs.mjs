// Cultivos de servicio ("CS + Soja", "CS + Maíz"), campo SINTÉTICO, Paisaje Multifuncional: cada cultivo solo contra el mismo con CS
// (media, cerca y rasante), el desplegable, y el simulador de carbono (tasas y balance) con y sin CS.
// Uso: node cultivos_cs.mjs --parte panel|dibujo|carbono --out out/cultivos_cs   (las partes no dependen entre sí: se pueden correr a la vez;
// sin --parte, todas; repo servido en :8080; QA_CHROME=<ruta> para otro Chromium)
import { parseArgs, launchHeadless, openViewer, mkdirp, path, fs } from './lib.mjs';
const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', out: './out/cultivos_cs', parte: 'todas' });
const hace = p => a.parte === 'todas' || a.parte === p;
const dir = mkdirp(a.out), med = {};
const browser = await launchHeadless();
const t0 = Date.now();
const { ctx, page, errors } = await openViewer(browser, { base: a.base, extra: '&terreno=1&calidad=alta', viewport: { width: 1280, height: 720 } });
await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); window.__nav3d.setScenario('multi'); });
await page.waitForFunction(() => window.__nav3d.cultivos.state().zonas.length > 0);
const foco = await page.evaluate(() => window.__nav3d.cultivos.state().zonas.find(z => z.cls === 'zona1').etiquetas[0].lngLat);
const foto = (n, opts = {}) => page.screenshot({ path: path.join(dir, n + '.png'), ...opts });
page.setDefaultTimeout(10000);
if (hace('panel')) {   // desplegable real: abrir, ver el orden, elegir CS + Maíz con clic
await page.click('#btn-cultivos'); await page.waitForTimeout(900);
await page.click('#cultivos-lista li:nth-child(1) .cu-btn'); await page.waitForTimeout(500);
med.orden = await page.evaluate(() => [...document.querySelectorAll('.cu-menu.open li .dd-name')].map(e => e.textContent));
await foto('menu');
await page.click('.cu-menu.open li[data-v="csMaiz"]'); await page.waitForTimeout(500);
med.elegido = await page.evaluate(() => window.__nav3d.cultivos.state().asignado);
await foto('elegido');
await page.click('#btn-cultivos');   // el mismo botón lo cierra (la × solo se ve en pantallas chicas)
}
if (hace('dibujo')) {
const css = await page.addStyleTag({ content: '#topbar,#panel,.panel-extra,#flight-controls,.maplibregl-control-container{visibility:hidden!important}' });
const VISTAS = { media: { center: foco, zoom: 16.2, pitch: 60, bearing: 20 }, cerca: { center: foco, zoom: 20, pitch: 45, bearing: 20 }, rasante: { center: foco, zoom: 18.4, pitch: 72, bearing: 20 } };
for (const k of ['soja', 'csSoja', 'maiz', 'csMaiz']) {
  await page.evaluate(k => window.__nav3d.cultivos.set({ zona1: k, zona2: k, zona3: k }), k);
  for (const v in VISTAS) {
    await page.evaluate(w => window.__nav3d.setView(w), VISTAS[v]); await page.waitForTimeout(1800);
    await foto(`${k}-${v}`);
    const st = await page.evaluate(() => window.__nav3d.stats()); med[`${k}-${v}`] = { draws: st.drawCalls, tris: st.triangles, cu: st.instances.multi.cultivos };
  }
}
await css.evaluate(e => e.remove());
}
if (hace('carbono')) {
await page.click('#btn-carbono');
await page.evaluate(async () => { await window.__nav3d.carbono.set(true); });
await page.click('.carbono-modo[data-modo="mapa"]');
await page.evaluate(w => window.__nav3d.setView(w), { center: foco, zoom: 14.2, pitch: 45, bearing: 20 });
for (const [n, m] of [['sin-cs', { zona1: 'maiz', zona2: 'soja', zona3: 'soja' }], ['con-cs', { zona1: 'csMaiz', zona2: 'csSoja', zona3: 'csSoja' }]]) {
  await page.evaluate(m => window.__nav3d.cultivos.set(m), m); await page.waitForTimeout(3000);
  await foto('carbono-' + n);
  med['carbono-' + n] = { balance: await page.evaluate(() => window.__nav3d.carbono.state().balance), tasas: await page.evaluate(() => [...document.querySelectorAll('#carbono-tasas li')].map(e => e.textContent)) };
}
}
med.segundos = Math.round((Date.now() - t0) / 1000);
fs.writeFileSync(path.join(dir, `medidas-${a.parte}.json`), JSON.stringify(med, null, 2));
console.log(JSON.stringify(med));
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? 'Consola:\n  ' + err.slice(0, 12).join('\n  ') : 'consola limpia');
await ctx.close(); await browser.close();
