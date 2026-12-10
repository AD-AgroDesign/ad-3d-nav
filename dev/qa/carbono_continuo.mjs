// Simulador de carbono, modo continuo: capturas de las dos propuestas (A y B) sobre el campo sintético, para la hoja de bocetos.
// Uso: node carbono_continuo.mjs [--base http://localhost:8080] [--size 1280x720] [--wait 3500] --out out/carbono_continuo
// Salida: <out>/<variante>/<escena>.png, <out>/<variante>/anim/NN.png (cuadros de la animación), medidas.json, console.json.
// La nube usa una edad fija (__nav3d.carbono.nube(s)) para que la formación sea repetible; los vectores corren con el reloj real.
import { parseArgs, launchHeadless, openViewer, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', wait: '3500',
  size: '1280x720', out: './out/carbono_continuo', variantes: 'a,b', anim: '14' });
const [W, H] = a.size.split('x').map(Number);
const medidas = { escenas: {} };

const browser = await launchHeadless();
const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
medidas.gpu = await gpuRenderer(page); medidas.url = url;

const ET = await page.evaluate(async () => { const N = window.__nav3d; const s = await N.carbono.set(true); return s.etiquetas; });
const P = (esc, cls) => { const e = ET[esc].find(x => x.cls === cls); return e ? e.lngLat : null; };
const centro = [-59.2495, -37.4115];
const monte = P('inicial', 'parche-le');
const general = { center: centro, zoom: 15.1, pitch: 60, bearing: 15 };
const cerca = { center: [monte[0] + 0.0012, monte[1] + 0.0016], zoom: 16.9, pitch: 64, bearing: 200 };
const rasante = { center: [monte[0] + 0.004, monte[1] + 0.003], zoom: 16.4, pitch: 78, bearing: 215 };
const MIX = { zona1: 'maiz', zona2: 'soja', zona3: 'barbecho' };            // uno que atrapa, dos que pierden
const ATRAPA = { zona1: 'maiz', zona2: 'sorgo', zona3: 'trigo' };          // los tres atrapan: la nube casi no se forma
const ESC = [
  // nombre, paisaje, vista, cultivos, edad de la nube (s)
  ['1-actual-general', 'inicial', general, {}, 60],
  ['2-multi-sin-cultivo', 'multi', general, {}, 60],
  ['3-multi-maiz-soja-barbecho', 'multi', general, MIX, 60],
  ['4-multi-cultivos-que-atrapan', 'multi', general, ATRAPA, 60],
  ['5-formacion-03s', 'inicial', general, {}, 3],
  ['6-formacion-10s', 'inicial', general, {}, 10],
  ['7-formacion-30s', 'inicial', general, {}, 30],
  ['8-actual-cerca-del-monte', 'inicial', cerca, {}, 60],
  ['9-multi-cerca', 'multi', cerca, {}, 60],
  ['10-multi-rasante', 'multi', rasante, MIX, 60]
];

// sin paneles en las tomas de escena (se comparan limpias); el panel tiene su propia toma
const SIN_PANELES = '#panel, .panel-extra { visibility: hidden !important; }';
const paneles = async on => page.evaluate(([on, css]) => {
  let st = document.getElementById('qa-sin-paneles');
  if (!st) { st = document.createElement('style'); st.id = 'qa-sin-paneles'; document.head.append(st); }
  st.textContent = on ? '' : css;
}, [on, SIN_PANELES]);
await paneles(false);

async function escena(dir, [nombre, esc, v, cult, edad]) {
  await page.evaluate(([esc, v, cult, edad]) => { const N = window.__nav3d; N.cultivos.set(cult); N.setScenario(esc); N.setView(v); }, [esc, v, cult, edad]);
  await page.waitForTimeout(1200);
  await page.evaluate(e => window.__nav3d.carbono.nube(e), edad);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, `${nombre}.png`) });
  const st = await page.evaluate(async () => ({ c: window.__nav3d.carbono.continuo(), b: window.__nav3d.carbono.state().balance, s: await window.__nav3d.stats() }));
  medidas.escenas[`${path.basename(dir)}:${nombre}`] = { ...st.c, balance: st.b, drawCalls: st.s.drawCalls, triangles: st.s.triangles };
  console.log(`${path.basename(dir)} ${nombre}: ${st.s.drawCalls} draws`, JSON.stringify(st.c));
}

// línea base: modo bolitas apagado en la misma vista general (para contar draws)
await page.evaluate(async v => { const N = window.__nav3d; await N.carbono.set(false); N.setScenario('inicial'); N.setView(v); }, general);
await page.waitForTimeout(+a.wait);
medidas.apagado = await page.evaluate(async () => { const s = await window.__nav3d.stats(); return { drawCalls: s.drawCalls, triangles: s.triangles }; });
await page.screenshot({ path: path.join(mkdirp(path.join(a.out, 'base')), 'apagado-general.png') });

for (const v of a.variantes.split(',')) {
  const dir = mkdirp(path.join(a.out, v));
  await page.evaluate(async v => { const N = window.__nav3d; await N.carbono.set(true); N.carbono.variante(v); N.carbono.modo('continuo'); }, v);
  for (const e of ESC) await escena(dir, e);
  // panel abierto (modo continuo, leyenda) sobre la vista general del Multifuncional
  await page.evaluate(([v]) => { const N = window.__nav3d; N.cultivos.set({}); N.setScenario('multi'); N.setView(v); N.carbono.nube(60); }, [general]);
  await paneles(true);
  await page.click('#btn-carbono');
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, '0-panel.png') });
  await paneles(false);
  await page.click('#btn-carbono');   // el mismo botón lo cierra (la × es del celular)
  // animación: la nube formándose (edad 0 → 40 s) mientras corren los vectores, en el Paisaje Actual cerca del monte
  const ad = mkdirp(path.join(dir, 'anim'));
  await page.evaluate(v => { const N = window.__nav3d; N.setScenario('inicial'); N.setView(v); }, { ...cerca, zoom: 16.3, pitch: 62 });
  await page.waitForTimeout(2500);
  const NF = +a.anim;
  for (let i = 0; i < NF; i++) {
    await page.evaluate(e => window.__nav3d.carbono.nube(e), 40 * i / (NF - 1));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(ad, String(i).padStart(2, '0') + '.png') });
  }
  await page.evaluate(() => window.__nav3d.carbono.nube(null));
}
// el conmutador vuelve a bolitas: lo de siempre (mismo campo, cursor sobre el monte)
await page.evaluate(ll => { const N = window.__nav3d; N.cultivos.set({}); N.carbono.modo('bolitas'); N.setScenario('inicial'); N.setView({ center: ll, zoom: 16.6, pitch: 55, bearing: 15 }); N.carbono.cursor(ll); }, monte);
await page.waitForTimeout(+a.wait);
await page.screenshot({ path: path.join(a.out, 'base', 'modo-bolitas.png') });

fs.writeFileSync(path.join(a.out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(a.out, 'console.json'), JSON.stringify(errors, null, 2));
await ctx.close(); await browser.close();
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
