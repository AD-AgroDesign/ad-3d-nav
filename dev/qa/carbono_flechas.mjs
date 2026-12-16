// Simulador de carbono, estilos de las flechitas (dueño 2026-12-16: a veces no contrastan con el suelo pintado). Mismo encuadre con
// cada estilo de CARBONO.continuo.vectores.estilos, en Mapa, sobre suelo verde claro (trigo, corredores) y sobre naranja (lote sin cultivo).
// Uso: node carbono_flechas.mjs [--base http://localhost:8080] --out out/carbono_flechas  → <out>/<escena>-<estilo>.png
// SwiftShader va a ~1 cuadro por segundo: se multiplican los intentos para ver la densidad de una GPU a ~60 fps.
import { parseArgs, launchHeadless, openViewer, mkdirp, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', size: '1100x700', out: './out/carbono_flechas', estilos: '', escenas: '' });
const [W, H] = a.size.split('x').map(Number);
const out = mkdirp(a.out);
const browser = await launchHeadless();
const { page, errors } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
await page.evaluate(() => { window.__nav3d.seed(1); window.__nav3d.carbono.seed(7); });
const ET = await page.evaluate(async () => (await window.__nav3d.carbono.set(true)).etiquetas);
const P = cls => ET.multi.find(x => x.cls === cls && x.principal).lngLat;
await page.evaluate(() => { const N = window.__nav3d; N.cultivos.set({ zona1: 'trigo', zona2: 'trigo', zona3: 'trigo' }); N.setScenario('multi');
  N.carbono.modo('mapa'); for (const el of document.querySelectorAll('#panel, .panel-extra')) el.style.visibility = 'hidden'; });
const url = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name).find(n => /core\/config\.js/.test(n)));
const cfg = (f, arg) => page.evaluate(async ([url, f, arg]) => { const { CARBONO } = await import(url); new Function('C', 'arg', f)(CARBONO, arg); }, [url, f, arg]);
await cfg('C.mapa.vectores.intentosPorSeg *= 8;');
const n = await page.evaluate(async url => (await import(url)).CARBONO.continuo.vectores.estilos.length, url);
const escenas = [
  ['verde', () => ({ center: P('zona1'), zoom: 17.2, pitch: 68, bearing: 25 }), { zona1: 'trigo', zona2: 'trigo', zona3: 'trigo' }],
  ['naranja', () => ({ center: P('zona2'), zoom: 17.2, pitch: 68, bearing: 25 }), { zona1: 'trigo', zona2: 'sin', zona3: 'trigo' }],
  ['rojo', () => ({ center: P('zona2'), zoom: 17.2, pitch: 68, bearing: 25 }), { zona1: 'trigo', zona2: 'barbecho', zona3: 'trigo' }],
  ['monte', () => ({ center: P('parche-le'), zoom: 17.4, pitch: 66, bearing: 25 }), { zona1: 'trigo', zona2: 'trigo', zona3: 'trigo' }]
];
const lista = a.estilos ? a.estilos.split(',').map(Number) : [...Array(n).keys()];   // --estilos 0,2,4,5,6 · --escenas verde,rojo
for (const [nombre, vista, cult] of escenas.filter(e => !a.escenas || a.escenas.split(',').includes(e[0]))) {
  await page.evaluate(([v, c]) => { const N = window.__nav3d; N.cultivos.set(c); N.setView(v); }, [vista(), cult]);
  for (const e of lista) {
    await cfg('C.continuo.vectores.estilo = arg;', e);
    await page.waitForTimeout(9000);
    await page.screenshot({ path: path.join(out, `${nombre}-${e}.png`) });
    console.log(nombre, e, JSON.stringify(await page.evaluate(() => window.__nav3d.carbono.continuo())));
  }
}
console.log('consola', errors.filter(e => !/GPU stall/.test(e)));
await browser.close();
