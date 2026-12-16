// Simulador de cultivos: capturas antes (sin cultivos = staging) / después (con cultivos) sobre el campo sintético, paisaje multifuncional.
// Uso: node cultivos.mjs [--base http://localhost:8080] [--calidad alta] [--wait 2500] [--size 1280x720] [--only alta,baja,relieve,impacto] --out out/cultivos
// Salida (mismo nombre en antes/ y despues/: sirve con sheet.mjs --pair y diff.mjs):
//   <out>/antes|despues/multi-<fase>-<zona>-<vista>.png, medidas.json, console.json
// Fases: alta (asignación A y B, home/media/cerca/rasante), baja (A, calidad Baja), relieve (A, relieve apagado en vivo),
//   impacto (A, con la capa "Impacto en la Producción" prendida encima).
// Asignaciones: A = soja / maíz / girasol en zona1 / zona2 / zona3; B = trigo / girasol / soja. Las vistas de cerca se centran en el lote
// más grande de cada macroambiente (coordenadas del campo SINTÉTICO, se leen del GeoJSON cargado).
import { parseArgs, launchHeadless, openViewer, hideUI, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', calidad: 'alta',
  wait: '2500', size: '1280x720', out: './out/cultivos', only: 'alta,baja,relieve,impacto' });
const [W, H] = a.size.split('x').map(Number);
const ASIG = { A: { zona1: 'soja', zona2: 'maiz', zona3: 'girasol' }, B: { zona1: 'trigo', zona2: 'girasol', zona3: 'soja' } };
const fases = a.only.split(',');
const dirA = mkdirp(path.join(a.out, 'antes')), dirD = mkdirp(path.join(a.out, 'despues'));
const medidas = { vistas: {} };

const browser = await launchHeadless();
const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: `&terreno=1&calidad=${a.calidad}`, viewport: { width: W, height: H } });
await hideUI(page);
await page.addStyleTag({ content: '#cultivos-panel,#biodiv-panel,#runoff-panel,#ajustes-panel{display:none!important}' });
await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); });
await page.evaluate(() => window.__nav3d.setScenario('multi'));
medidas.gpu = await gpuRenderer(page); medidas.url = url;
const focos = await page.evaluate(async () => {
  const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1];
  const { state } = await import('/js/core/state.js?v=' + v);
  const out = {};
  for (const f of state.data.multi.features) {
    const c = f.properties._cls; if (!/^zona\d$/.test(c)) continue;
    if (out[c] && out[c].ha >= f.properties._sup) continue;
    const ring = f.geometry.coordinates.reduce((b, p) => (p[0].length > b.length ? p[0] : b), []);
    out[c] = { ha: f.properties._sup, c: ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map(x => x / ring.length) };
  }
  return out;
});
const canon = await page.evaluate(() => window.__nav3d.views());
const vistas = zona => ({
  home: canon.home,
  media: { center: focos[zona].c, zoom: 15.6, pitch: 55, bearing: 20 },
  cerca: { center: focos[zona].c, zoom: 17.6, pitch: 62, bearing: 20 },
  rasante: { center: focos[zona].c, zoom: 19.3, pitch: 76, bearing: 20 }
});
async function tomar(dir, nombre, view, clave) {
  await page.evaluate(v => window.__nav3d.setView(v), view);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, `multi-${nombre}.png`) });
  const st = await page.evaluate(() => window.__nav3d.stats());
  medidas.vistas[clave] = { drawCalls: st.drawCalls, triangles: st.triangles, textures: st.textures, cultivos: st.instances.multi && st.instances.multi.cultivos };
  console.log(`${clave}: ${st.drawCalls} draws, ${st.triangles} tris`);
}
const asignar = m => page.evaluate(m => window.__nav3d.cultivos.set(m), m);
// una fase = las mismas vistas sin cultivos (antes) y con la asignación (después)
async function fase(nombre, asig, lista) {
  for (const [dir, m, tag] of [[dirA, {}, 'antes'], [dirD, asig, 'despues']]) {
    await asignar(m);
    for (const [zona, vs] of lista) for (const v of vs) await tomar(dir, `${nombre}-${zona}-${v}`, vistas(zona)[v], `${tag}:${nombre}-${zona}-${v}`);
  }
}
const TODAS = [['zona1', ['home', 'media', 'cerca', 'rasante']], ['zona2', ['media', 'cerca', 'rasante']], ['zona3', ['media', 'cerca', 'rasante']]];
if (fases.includes('alta')) {
  await fase('A', ASIG.A, TODAS);
  await fase('B', ASIG.B, [['zona1', ['home', 'cerca', 'rasante']], ['zona2', ['cerca', 'rasante']]]);
  // cambiar de cultivo no reconstruye: el armado (buildMs) se mide una sola vez; acá se mide el cambio de un desplegable
  medidas.cambioMs = await page.evaluate(async () => { const t = performance.now(); await window.__nav3d.cultivos.set({ zona1: 'maiz', zona2: 'trigo', zona3: 'soja' }); return Math.round(performance.now() - t); });
}
if (fases.includes('baja')) {
  await page.evaluate(() => window.__nav3d.setQuality('baja')); await page.waitForTimeout(3000);
  await fase('baja', ASIG.A, [['zona1', ['home', 'cerca']], ['zona3', ['rasante']]]);
  await page.evaluate(c => window.__nav3d.setQuality(c), a.calidad); await page.waitForTimeout(3000);
}
if (fases.includes('relieve')) {
  await page.evaluate(async () => { const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1]; window.__r = await import('/js/core/relief.js?v=' + v); });
  await page.evaluate(() => window.__r.setReliefSession(false)); await page.waitForTimeout(5000);
  await fase('sinrelieve', ASIG.A, [['zona1', ['media', 'rasante']]]);
  await page.evaluate(() => window.__r.setReliefSession(true)); await page.waitForTimeout(5000);
}
if (fases.includes('impacto')) {
  await page.evaluate(() => window.__nav3d.biodiv.set(true));
  await fase('impacto', ASIG.A, [['zona1', ['home', 'media']]]);
  await page.evaluate(() => window.__nav3d.biodiv.set(false));
}
fs.writeFileSync(path.join(a.out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(a.out, 'console.json'), JSON.stringify(errors, null, 2));
await ctx.close(); await browser.close();
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
