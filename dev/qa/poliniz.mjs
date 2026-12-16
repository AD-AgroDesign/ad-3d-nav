// Simulador de polinizadores: capturas antes (apagado) / después (prendido) sobre el campo sintético + medidas.
// Uso: node poliniz.mjs [--base http://localhost:8080] [--wait 3500] [--size 1280x720] --out out/poliniz
// Salida (mismo nombre en antes/ y despues/: sirve con sheet.mjs --pair y diff.mjs):
//   <out>/antes|despues/<escena>.png, medidas.json (composición de cada nube, bichos, ms de la grilla, stats), console.json
// Escenas: la nube del puntero junto a la naturaleza, a ~100 m y en el centro del lote (paisaje actual, vista media); el punto
// "lejos hoy, cerca con diseño" en los dos paisajes (el momento clave de la demo); un ancla + puntero; y el rasante.
// Los puntos se buscan en el GeoJSON SINTÉTICO cargado (nada de campos reales). Los bichos se mueven con el reloj real: entre dos
// tomas cambian de lugar (comparar composición en medidas.json, no píxeles).
import { parseArgs, launchHeadless, openViewer, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', wait: '3500',
  size: '1280x720', out: './out/poliniz' });
const [W, H] = a.size.split('x').map(Number);
const dirA = mkdirp(path.join(a.out, 'antes')), dirD = mkdirp(path.join(a.out, 'despues'));
const medidas = { escenas: {} };

const browser = await launchHeadless();
const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
medidas.gpu = await gpuRenderer(page); medidas.url = url;
await page.evaluate(() => { window.__nav3d.seed(1); window.__nav3d.poliniz.seed(7); });

// puntos de prueba (se buscan con la grilla del propio simulador: hay que prenderlo una vez)
const P = await page.evaluate(async () => {
  const N = window.__nav3d; await N.poliniz.set(true);
  const b = N.map.getBounds(), out = {}, G = 90;
  for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) {
    const ll = [b.getWest() + (b.getEast() - b.getWest()) * (i + 0.5) / G, b.getSouth() + (b.getNorth() - b.getSouth()) * (j + 0.5) / G];
    const q = N.poliniz.query(ll); if (!q || !q.inside) continue;
    if (!out.borde && q.d > 5 && q.d < 30) out.borde = ll;
    if (!out.cien && q.d > 95 && q.d < 110) out.cien = ll;
    if (q.d > 350 && (!out.centro || q.d > out.dCentro)) { out.centro = ll; out.dCentro = q.d; }
  }
  for (let i = 0; i < G && !out.clave; i++) for (let j = 0; j < G && !out.clave; j++) {
    const ll = [b.getWest() + (b.getEast() - b.getWest()) * (i + 0.5) / G, b.getSouth() + (b.getNorth() - b.getSouth()) * (j + 0.5) / G];
    const q = N.poliniz.query(ll); if (!q || !q.inside || q.d < 350) continue;
    await N.setScenario('multi'); const m = N.poliniz.query(ll); await N.setScenario('inicial');
    if (m && m.inside && m.d > 10 && m.d < 45) out.clave = ll;
  }
  await N.poliniz.set(false);
  return out;
});
medidas.puntos = P;
const vista = (ll, z = 16.4, pitch = 55) => ({ center: ll, zoom: z, pitch, bearing: 15 });
const ESC = [
  ['ini-borde', 'inicial', P.borde, vista(P.borde)],
  ['ini-100m', 'inicial', P.cien, vista(P.cien)],
  ['ini-centro', 'inicial', P.centro, vista(P.centro)],
  ['ini-clave', 'inicial', P.clave, vista(P.clave)],
  ['multi-clave', 'multi', P.clave, vista(P.clave)],
  ['ini-rasante', 'inicial', P.borde, vista(P.borde, 17.6, 76)]
].filter(e => e[2]);

async function tomar(dir, [nombre, esc, ll, v], prendido) {
  await page.evaluate(s => window.__nav3d.setScenario(s), esc);
  await page.evaluate(v => window.__nav3d.setView(v), v);
  await page.waitForTimeout(1200);
  if (prendido) await page.evaluate(ll => window.__nav3d.poliniz.cursor(ll), ll);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, `${nombre}.png`) });
  const st = await page.evaluate(async () => ({ p: window.__nav3d.poliniz.state(), s: await window.__nav3d.stats() }));
  medidas.escenas[`${prendido ? 'despues' : 'antes'}:${nombre}`] = { cursor: st.p.info.cursor || null, bichos: st.p.count,
    drawCalls: st.s.drawCalls, triangles: st.s.triangles };
  console.log(`${nombre} ${prendido ? 'prendido' : 'apagado'}: ${st.p.count} bichos, ${st.s.drawCalls} draws`,
    st.p.info.cursor ? `· ${st.p.info.cursor.n} ind / ${st.p.info.cursor.s} esp a ${Math.round(st.p.info.cursor.d)} m` : '');
}
for (const e of ESC) await tomar(dirA, e, false);
await page.evaluate(() => window.__nav3d.poliniz.set(true));
medidas.gridMs = (await page.evaluate(() => window.__nav3d.poliniz.state())).ms;
for (const e of ESC) await tomar(dirD, e, true);
// ancla + puntero (solo después)
if (P.borde && P.cien) {
  await page.evaluate(() => window.__nav3d.setScenario('inicial'));
  await page.evaluate(ll => window.__nav3d.poliniz.anchor(ll), P.borde);
  await page.evaluate(([b, c]) => window.__nav3d.setView({ center: [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2], zoom: 15.2, pitch: 50, bearing: 15 }), [P.borde, P.cien]);
  await page.evaluate(ll => window.__nav3d.poliniz.cursor(ll), P.cien);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dirD, 'ancla-y-puntero.png') });
}
fs.writeFileSync(path.join(a.out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(a.out, 'console.json'), JSON.stringify(errors, null, 2));
await ctx.close(); await browser.close();
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
