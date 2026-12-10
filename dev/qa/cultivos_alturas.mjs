// Bocetos de cultivos (etapa 3: sorgo, camelina y alturas). Capturas del campo SINTÉTICO, paisaje multifuncional.
// Uso: node cultivos_alturas.mjs <alt 0|1|2> <carpeta> '<asignación JSON>' '<vistas JSON>'
//   alt = ?cultivoalt (0 = sin alturas, 1 = dosel elevado + borde, 2 = 1 + plantas cerca)
//   vistas: media, cerca, rasante (centro del lote más grande del macroambiente); borde, costado, bajo (mirando su borde más largo
//   desde afuera, cada vez más cerca). Salida: <carpeta>/<zona>-<cultivo>-<vista>.png; stats y consola por stdout.
import { launchHeadless, openViewer, hideUI, fs, path } from './lib.mjs';
const [alt, out, asig] = [process.argv[2] || '0', process.argv[3], JSON.parse(process.argv[4] || '{"zona1":"sorgo","zona2":"camelina","zona3":"trigo"}')];
const views = JSON.parse(process.argv[5] || '["cerca"]');
fs.mkdirSync(out, { recursive: true });
const browser = await launchHeadless();
const { ctx, page, errors } = await openViewer(browser, { base: 'http://localhost:8080', query: 'fixture=demo_relieve', extra: `&terreno=1&calidad=alta&cultivoalt=${alt}`, viewport: { width: 1280, height: 720 } });
await hideUI(page);
await page.addStyleTag({ content: '#cultivos-panel,#biodiv-panel,#runoff-panel,#ajustes-panel{display:none!important}' });
await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); window.__nav3d.setScenario('multi'); });
const focos = await page.evaluate(async () => {
  const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1];
  const { state } = await import('/js/core/state.js?v=' + v);
  const o = {};
  for (const f of state.data.multi.features) { const c = f.properties._cls; if (!/^zona\d$/.test(c)) continue; if (o[c] && o[c].ha >= f.properties._sup) continue;
    const ring = f.geometry.coordinates.reduce((b, p) => (p[0].length > b.length ? p[0] : b), []);
    o[c] = { ha: f.properties._sup, c: ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map(x => x / ring.length), ring }; }
  return o;
});
await page.evaluate(m => window.__nav3d.cultivos.set(m), asig);
const V = { media: [15.6, 55], cerca: [17.6, 62], rasante: [19.3, 76], borde: [19.2, 74], costado: [20.4, 78], bajo: [21.4, 82], piso: [23.4, 85] };
for (const z of Object.keys(asig)) for (const v of views) {
  let center = focos[z].c;
  let bearing = 20;
  if (v === 'borde' || v === 'costado' || v === 'bajo' || v === 'piso') {   // mirando el borde más largo del lote desde afuera
    const R = focos[z].ring, k = Math.cos(R[0][1] * Math.PI / 180); let A = 0, best = null;
    for (let i = 0; i < R.length - 1; i++) { const [p, q] = [R[i], R[i + 1]]; A += p[0] * k * q[1] - q[0] * k * p[1]; const L = Math.hypot((q[0] - p[0]) * k, q[1] - p[1]); if (!best || L > best.L) best = { p, q, L }; }
    const dx = (best.q[0] - best.p[0]) * k, dy = best.q[1] - best.p[1], l = Math.hypot(dx, dy), s = A > 0 ? 1 : -1;
    const oe = s * dy / l, on = -s * dx / l;   // afuera (este, norte)
    const m = [(best.p[0] + best.q[0]) / 2, (best.p[1] + best.q[1]) / 2], back = v === 'borde' ? 25 : v === 'bajo' ? 4 : v === 'piso' ? -3 : 12;   // centro un poco adentro del lote
    center = [m[0] - oe * back / 111320 / k, m[1] - on * back / 110574];
    bearing = Math.atan2(-oe, -on) * 180 / Math.PI;
  }
  await page.evaluate(w => window.__nav3d.setView(w), { center, zoom: V[v][0], pitch: V[v][1], bearing });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(out, `${z}-${asig[z]}-${v}.png`) });
}
const st = await page.evaluate(() => window.__nav3d.stats());
console.log(JSON.stringify({ draws: st.drawCalls, tris: st.triangles, cu: st.instances.multi && st.instances.multi.cultivos }));
console.log(errors.filter(m => !/GPU stall|ReadPixels/.test(m)).slice(0, 10).join('\n') || 'consola limpia');
await ctx.close(); await browser.close();
