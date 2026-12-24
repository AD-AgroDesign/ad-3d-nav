// Rótulos de cultivos en el campo SINTÉTICO, Multifuncional: cuántos fragmentos hay, cuántos rótulos se ven, y capturas de lejos y de cerca.
// Uso: node cultivos_rotulos.mjs [--base http://localhost:8080] --out out/rotulos
import { parseArgs, launchHeadless, openViewer, mkdirp, path } from './lib.mjs';
const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', out: './out/rotulos' }), dir = mkdirp(a.out);
const b = await launchHeadless();
const { page, errors } = await openViewer(b, { base: a.base, extra: '&terreno=1&calidad=alta', viewport: { width: 1500, height: 820 } });
page.setDefaultTimeout(15000);
await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.setScenario('multi'); });
await page.waitForFunction(() => window.__nav3d.cultivos.state().zonas.length > 0);
await page.evaluate(() => window.__nav3d.cultivos.set({ zona1: 'csMaiz', zona2: 'soja', zona3: 'csSoja' }));
await page.click('#btn-cultivos'); await page.click('#cultivos-rot'); await page.waitForTimeout(1000);
const zonas = await page.evaluate(() => window.__nav3d.cultivos.state().zonas), center = zonas[1].etiquetas[0].lngLat;
console.log(zonas.map(z => `${z.cls}: ${z.etiquetas.length}`).join(' · '));
for (const [k, v] of Object.entries({ lejos: { zoom: 14.3, pitch: 40, bearing: 0 }, cerca: { zoom: 15.6, pitch: 70, bearing: 30 }, muycerca: { zoom: 17.3, pitch: 50, bearing: 30, dx: 0.0035 } })) {
  await page.evaluate(w => window.__nav3d.setView(w), { center: [center[0] + (v.dx || 0), center[1]], zoom: v.zoom, pitch: v.pitch, bearing: v.bearing }); await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(dir, k + '.png') });
  console.log(k, 'visibles', await page.evaluate(() => [...document.querySelectorAll('#cultivos-rotulos .rotulo-mapa')].filter(e => e.style.visibility !== 'hidden').length));
}
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? err.slice(0, 8).join('\n') : 'consola limpia');
await b.close();
