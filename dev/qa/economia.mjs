// Simulador económico (la marea): recorrido funcional + capturas, sobre un campo sintético.
//   node economia.mjs [--query fixture=demo_relieve] [--out out/economia] [--base http://localhost:8080]
import { launchHeadless, mkdirp, openViewer, parseArgs, path } from './lib.mjs';
const a = parseArgs(process.argv.slice(2), { query: 'fixture=demo_relieve', out: 'out/economia', base: 'http://localhost:8080', zoom: '0.6' });
mkdirp(a.out);
const b = await launchHeadless(), fallas = [];
const limpio = e => e.filter(x => !/GPU stall due to ReadPixels/.test(x));   // aviso del Chromium sin GPU al sacar capturas
const ver = (n, ok, x = '') => { console.log(ok ? 'ok  ' : 'FALLA', n, x); if (!ok) fallas.push(n); };
{
  const { page, errors, ctx } = await openViewer(b, { base: a.base, query: a.query, viewport: { width: 1440, height: 810 } });
  const foto = async n => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(a.out, n + '.png') }); };
  const Q = (f, ...x) => page.evaluate(([f, x]) => window.__nav3d.economia[f](...x), [f, x]);
  // de cerca e inclinado: el campo ocupa el centro de la pantalla
  const vista = z => page.evaluate(async z => { const n = window.__nav3d, h = n.views().home; await n.setView({ ...h, zoom: h.zoom + z, pitch: 58 }); }, z);
  await vista(+a.zoom); await page.evaluate(() => window.__nav3d.setScenario('multi', { animate: false }));
  await foto('00_antes');
  const st = async n => console.log(n, JSON.stringify(await page.evaluate(async () => { const s = await window.__nav3d.stats(); return { drawCalls: s.drawCalls, triangles: s.triangles }; })));
  await st('stats antes');
  await page.click('#btn-economia'); await page.click('#economia-sw');
  let s = await Q('set', true); await page.waitForTimeout(1500); console.log(JSON.stringify(s, null, 0));
  ver('listo', s.status === 'listo', s.status);
  ver('la regla ampliada arranca cerrada', await page.$eval('#eco-regla', e => e.hidden));
  await foto('01_multi');
  await page.mouse.move(850, 420); await foto('02_mouse');
  ver('un poste sigue al mouse', await page.$$eval('.eco-cartel:not(.fijo)', e => e.length) === 1);
  for (const [x, y] of [[700, 380], [900, 330], [1050, 440], [820, 520]]) { await page.mouse.move(x, y); await page.mouse.click(x, y); await page.waitForTimeout(120); }
  ver('máximo 3 postes fijos', (await Q('state')).puntos.length === 3, await page.$$eval('.eco-cartel.fijo', e => e.length));
  await page.click('#eco-baston'); await page.waitForTimeout(200);
  ver('el bastón abre la regla', !(await page.$eval('#eco-regla', e => e.hidden)));
  await foto('03_regla');
  await page.keyboard.press('Escape'); ver('Escape la cierra', await page.$eval('#eco-regla', e => e.hidden));
  await page.click('#eco-baston'); await Q('marea', { precio: -20 }); await foto('04_precio-20');
  await page.click('#eco-regla-x'); ver('la × la cierra', await page.$eval('#eco-regla', e => e.hidden));
  await Q('natu', false); await page.waitForTimeout(900); await foto('05_sin_naturaleza');
  await page.evaluate(() => window.__nav3d.setScenario('inicial')); await page.waitForTimeout(2500); await foto('06_actual');
  console.log(JSON.stringify((await Q('state')).balance)); await st('stats con la marea');
  await Q('quitar'); ver('quita los postes', (await Q('state')).puntos.length === 0);
  await page.evaluate(() => window.__nav3d.poliniz.set(true)); await page.waitForTimeout(500);
  ver('excluyente con polinizadores', !(await Q('state')).on);
  await foto('07_apagado');
  ver('consola limpia', !limpio(errors).length, limpio(errors).slice(0, 6).join('\n')); await ctx.close();
}
{
  const { page, errors, ctx } = await openViewer(b, { base: a.base, query: a.query, viewport: { width: 390, height: 844 }, ctxOpts: { isMobile: true, hasTouch: true } });
  await page.screenshot({ path: path.join(a.out, 'm0.png') });
  await page.evaluate(() => window.__nav3d.economia.set(true)); await page.waitForTimeout(1500);
  await page.evaluate(async () => { const n = window.__nav3d, h = n.views().home; await n.setView({ ...h, pitch: 50, zoom: h.zoom + 0.5 }); }); await page.waitForTimeout(500);
  await page.touchscreen.tap(195, 470); await page.waitForTimeout(500); await page.screenshot({ path: path.join(a.out, 'm1_poste.png') });
  await page.tap('#eco-baston'); await page.waitForTimeout(400); await page.screenshot({ path: path.join(a.out, 'm2_regla.png') });
  await page.tap('#btn-economia'); await page.waitForTimeout(700); await page.screenshot({ path: path.join(a.out, 'm3_panel.png') });
  ver('celular: botones dentro de la pantalla', await page.$$eval('.topbar-right button', e => e.every(x => { const r = x.getBoundingClientRect(); return !r.width || r.right <= innerWidth + 1; })));
  ver('celular: consola limpia', !limpio(errors).length, limpio(errors).slice(0, 6).join('\n')); await ctx.close();
}
await b.close();
console.log(fallas.length ? 'FALLAS: ' + fallas.join(', ') : 'TODO BIEN'); process.exit(fallas.length ? 1 : 0);
