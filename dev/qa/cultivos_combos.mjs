// Cultivos etapa 3: alturas combinadas con los otros simuladores, campo SINTÉTICO, paisaje multifuncional.
// Uso: node cultivos_combos.mjs <0|1> <carpeta>   (0 = ?cultivoalt=0, sin alturas = como staging; 1 = con alturas)
// Escenas (mismo nombre en las dos carpetas, sirven de antes/después): escorrentía prendida (debe quedar igual que sin alturas),
// polinizadores y carbono con la nube sobre un macroambiente, relieve apagado en vivo y calidad Baja.
import { launchHeadless, openViewer, hideUI, fs, path } from './lib.mjs';
const [alt, out] = [process.argv[2] || '1', process.argv[3]];
fs.mkdirSync(out, { recursive: true });
const ASIG = { zona1: 'maiz', zona2: 'soja', zona3: 'girasol' };
const browser = await launchHeadless();
const { ctx, page, errors } = await openViewer(browser, { base: 'http://localhost:8080', query: 'fixture=demo_relieve', extra: `&terreno=1&calidad=alta${alt === '0' ? '&cultivoalt=0' : ''}`, viewport: { width: 1280, height: 720 } });
await hideUI(page);
await page.addStyleTag({ content: '#cultivos-panel,#biodiv-panel,#runoff-panel,#ajustes-panel,#poliniz-panel,#carbono-panel{display:none!important}' });
await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); window.__nav3d.setScenario('multi'); });
const foco = await page.evaluate(async () => {
  const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1];
  const { state } = await import('/js/core/state.js?v=' + v);
  let best = null;
  for (const f of state.data.multi.features) if (f.properties._cls === 'zona1' && (!best || f.properties._sup > best.properties._sup)) best = f;
  const ring = best.geometry.coordinates.reduce((b, p) => (p[0].length > b.length ? p[0] : b), []);
  return ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map(x => x / ring.length);
});
await page.evaluate(m => window.__nav3d.cultivos.set(m), ASIG);
const med = {};
async function tomar(nombre, view, wait = 2500) {
  await page.evaluate(w => window.__nav3d.setView(w), view);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: path.join(out, nombre + '.png') });
  const st = await page.evaluate(() => window.__nav3d.stats());
  med[nombre] = { draws: st.drawCalls, tris: st.triangles, cultivos: st.instances.multi && st.instances.multi.cultivos && { altK: st.instances.multi.cultivos.altK, wallTris: st.instances.multi.cultivos.wallTris } };
}
const media = { center: foco, zoom: 16.2, pitch: 60, bearing: 20 }, cerca = { center: foco, zoom: 18.4, pitch: 72, bearing: 20 };
await tomar('base-media', media); await tomar('base-cerca', cerca);
const ok = await page.evaluate(async () => { const r = await window.__nav3d.runoff.set('natural'); if (r) await window.__nav3d.runoff.ready; return r; });
await tomar('escorrentia-media', media, 4000); await tomar('escorrentia-cerca', cerca);
await page.evaluate(() => window.__nav3d.runoff.set('off'));
await tomar('escorrentia-apagada-cerca', cerca);
await page.evaluate(async ll => { await window.__nav3d.poliniz.set(true); window.__nav3d.poliniz.cursor(ll); }, foco);
await tomar('polinizadores-media', media, 3500); await tomar('polinizadores-cerca', cerca, 3500);
await page.evaluate(async ll => { await window.__nav3d.poliniz.set(false); await window.__nav3d.carbono.set(true); window.__nav3d.carbono.cursor(ll); }, foco);
await tomar('carbono-media', media, 3500); await tomar('carbono-cerca', cerca, 3500);
await page.evaluate(() => window.__nav3d.carbono.set(false));
await page.evaluate(async () => { const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1]; const r = await import('/js/core/relief.js?v=' + v); r.setReliefSession(false); });
await tomar('sinrelieve-cerca', cerca, 5000);
await page.evaluate(async () => { const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1]; const r = await import('/js/core/relief.js?v=' + v); r.setReliefSession(true); });
await page.evaluate(() => window.__nav3d.setQuality('baja')); await page.waitForTimeout(3000);
await tomar('baja-cerca', cerca, 4000);
med.escorrentiaDisponible = ok;
fs.writeFileSync(path.join(out, 'medidas.json'), JSON.stringify(med, null, 2));
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(JSON.stringify(med));
console.log(err.length ? 'Consola:\n  ' + err.slice(0, 12).join('\n  ') : 'consola limpia');
await ctx.close(); await browser.close();
