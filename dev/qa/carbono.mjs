// Simulador de carbono: capturas antes (apagado) / después (prendido) sobre el campo sintético + medidas.
// Uso: node carbono.mjs [--base http://localhost:8080] [--wait 4000] [--size 1280x720] --out out/carbono
// Salida (mismo nombre en antes/ y despues/: sirve con sheet.mjs --pair y diff.mjs):
//   <out>/antes|despues/<escena>.png, medidas.json (tasa y ambiente de cada nube, bolitas, balance, ms de la grilla, stats), console.json
// Escenas: la nube sobre el monte y sobre el lote (Paisaje Actual); en el borde de una pastura (aro mitad verde, mitad terracota) y
// sobre un macroambiente sin cultivo y con maíz (Multifuncional); tres anclas para comparar con los rótulos de ambientes; el rasante.
// Los puntos salen de los rótulos de ambientes del propio simulador (GeoJSON SINTÉTICO). Las bolitas nacen con el reloj real: entre
// dos tomas cambian (comparar medidas.json, no píxeles).
import { parseArgs, launchHeadless, openViewer, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', wait: '4000',
  size: '1280x720', out: './out/carbono' });
const [W, H] = a.size.split('x').map(Number);
const dirA = mkdirp(path.join(a.out, 'antes')), dirD = mkdirp(path.join(a.out, 'despues'));
const medidas = { escenas: {} };

const browser = await launchHeadless();
const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
medidas.gpu = await gpuRenderer(page); medidas.url = url;
await page.evaluate(() => { window.__nav3d.seed(1); window.__nav3d.carbono.seed(7); });

const ET = await page.evaluate(async () => { const N = window.__nav3d; const s = await N.carbono.set(true); await N.carbono.set(false); return s.etiquetas; });
const P = (esc, cls) => { const e = ET[esc].find(x => x.cls === cls); return e ? e.lngLat : null; };
const ph = P('multi', 'parche-herb');
const pts = { monte: P('inicial', 'parche-le'), lote: P('inicial', 'agri'), bordePastura: ph && [ph[0] + 0.0005, ph[1]],
  macro: P('multi', 'zona1'), monteM: P('multi', 'parche-le'), pastura: ph };
medidas.puntos = pts;
const vista = (ll, z = 16.6, pitch = 55) => ({ center: ll, zoom: z, pitch, bearing: 15 });
const ESC = [
  ['ini-monte', 'inicial', pts.monte, vista(pts.monte), null],
  ['ini-lote', 'inicial', pts.lote, vista(pts.lote), null],
  ['multi-borde-pastura', 'multi', pts.bordePastura, vista(pts.bordePastura, 17.4), null],
  ['multi-macro-sin-cultivo', 'multi', pts.macro, vista(pts.macro), {}],
  ['multi-macro-maiz', 'multi', pts.macro, vista(pts.macro), { zona1: 'maiz' }],
  ['ini-rasante', 'inicial', pts.monte, vista(pts.monte, 17.8, 76), null]
].filter(e => e[2]);

async function tomar(dir, [nombre, esc, ll, v, cult], prendido) {
  if (cult) await page.evaluate(c => window.__nav3d.cultivos.set(c), cult);
  await page.evaluate(s => window.__nav3d.setScenario(s), esc);
  await page.evaluate(v => window.__nav3d.setView(v), v);
  await page.waitForTimeout(1200);
  if (prendido) await page.evaluate(ll => window.__nav3d.carbono.cursor(ll), ll);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, `${nombre}.png`) });
  const st = await page.evaluate(async () => ({ c: window.__nav3d.carbono.state(), s: await window.__nav3d.stats() }));
  medidas.escenas[`${prendido ? 'despues' : 'antes'}:${nombre}`] = { cursor: st.c.info.cursor || null, bolitas: st.c.count,
    balance: st.c.balance, drawCalls: st.s.drawCalls, triangles: st.s.triangles };
  const cu = st.c.info.cursor;
  console.log(`${nombre} ${prendido ? 'prendido' : 'apagado'}: ${st.c.count} bolitas, ${st.s.drawCalls} draws`,
    cu ? `· ${cu.r.toFixed(2)} t CO2e/ha·año, mayormente ${cu.dom}` : '');
}
for (const e of ESC) await tomar(dirA, e, false);
await page.evaluate(() => window.__nav3d.cultivos.set({}));
await page.evaluate(() => window.__nav3d.carbono.set(true));
medidas.gridMs = (await page.evaluate(() => window.__nav3d.carbono.state())).ms;
for (const e of ESC) await tomar(dirD, e, true);
// tres anclas (monte, pastura, macroambiente) con los rótulos de ambientes (solo después)
if (pts.monteM && pts.pastura && pts.macro) {
  await page.evaluate(() => { window.__nav3d.cultivos.set({}); window.__nav3d.setScenario('multi'); });
  await page.evaluate(([x, y, z]) => { const N = window.__nav3d; N.carbono.cursor(null); N.carbono.anchor(x); N.carbono.anchor(y); N.carbono.anchor(z); N.carbono.ambientes(true);
    const lo = [x, y, z].map(p => p[0]), la = [x, y, z].map(p => p[1]);
    N.map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 140, pitch: 45, bearing: 15, duration: 0 }); }, [pts.monteM, pts.pastura, pts.macro]);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dirD, 'anclas-y-ambientes.png') });
}
fs.writeFileSync(path.join(a.out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(a.out, 'console.json'), JSON.stringify(errors, null, 2));
await ctx.close(); await browser.close();
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
