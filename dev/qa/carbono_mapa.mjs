// Simulador de carbono, modo mapa (dueño 2026-12-14): todo el campo pintado con la escala del modo continuo, con deslizador de opacidad.
// Uso: node carbono_mapa.mjs [--base http://localhost:8080] [--size 1280x720] --out out/carbono_mapa
// Salida: <out>/<escena>.png (antes = modo continuo con la nube; después = modo mapa), panel-*.png, medidas.json, console.json.
import { parseArgs, launchHeadless, openViewer, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', size: '1280x720',
  out: './out/carbono_mapa' });
const [W, H] = a.size.split('x').map(Number);
const out = mkdirp(a.out);
const medidas = { escenas: {} };

const browser = await launchHeadless();
const { page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
medidas.gpu = await gpuRenderer(page); medidas.url = url;
await page.evaluate(() => { window.__nav3d.seed(1); window.__nav3d.carbono.seed(7); });
const paneles = on => page.evaluate(on => {
  let st = document.getElementById('qa-sin-paneles');
  if (!st) { st = document.createElement('style'); st.id = 'qa-sin-paneles'; document.head.append(st); }
  st.textContent = on ? '' : '#panel, .panel-extra { visibility: hidden !important; }';
}, on);

async function toma(nombre) {
  await page.screenshot({ path: path.join(out, `${nombre}.png`) });
  const st = await page.evaluate(async () => ({ c: window.__nav3d.carbono.continuo(), s: await window.__nav3d.stats() }));
  medidas.escenas[nombre] = { ...st.c, drawCalls: st.s.drawCalls };
  console.log(nombre, st.s.drawCalls, 'draws', JSON.stringify(st.c));
}

await paneles(false);
const ET = await page.evaluate(async () => { const N = window.__nav3d; const s = await N.carbono.set(true); return s.etiquetas; });
const centro = ET.inicial.reduce((s, e) => [s[0] + e.lngLat[0] / ET.inicial.length, s[1] + e.lngLat[1] / ET.inicial.length], [0, 0]);
const general = { center: centro, zoom: 14.6, pitch: 50, bearing: 15 };

for (const esc of ['inicial', 'multi']) {
  await page.evaluate(([v, esc, ll]) => { const N = window.__nav3d; N.setScenario(esc); N.setView(v); N.carbono.modo('continuo'); N.carbono.cursor(ll); },
    [general, esc, centro]);
  await page.waitForTimeout(5000);
  await toma(`${esc}-antes-continuo`);
  await page.evaluate(() => { const N = window.__nav3d; N.carbono.modo('mapa'); });
  await page.waitForTimeout(4000);
  await toma(`${esc}-despues-mapa`);
}
// cultivos: el mapa del Multifuncional cambia con lo elegido en los macroambientes
for (const [n, c] of [['maiz', { zona1: 'maiz', zona2: 'maiz', zona3: 'maiz' }], ['barbecho', { zona1: 'barbecho', zona2: 'barbecho', zona3: 'barbecho' }]]) {
  await page.evaluate(c => { window.__nav3d.cultivos.set(c); window.__nav3d.carbono.cursor(null); }, c);
  await page.waitForTimeout(2500);
  await toma(`multi-mapa-${n}`);
}
for (const v of [0.3, 1]) {
  await page.evaluate(v => window.__nav3d.carbono.opacidad(v), v);
  await page.waitForTimeout(1500);
  await toma(`multi-mapa-opacidad-${Math.round(v * 100)}`);
}
// en reposo el mapa no pide repintado
medidas.reposo = await page.evaluate(async () => { const m = window.__nav3d.map; let n = 0; const f = () => n++;
  m.on('render', f); await new Promise(r => setTimeout(r, 2500)); m.off('render', f); return { rendersEn2_5s: n }; });

// panel: el conmutador de tres modos y el deslizador (solo en el modo mapa)
await paneles(true);
await page.evaluate(() => { window.__nav3d.carbono.opacidad(0.75); const b = document.getElementById('btn-carbono'); if (b && !b.classList.contains('active')) b.click(); });
for (const m of ['bolitas', 'continuo', 'mapa']) {
  await page.evaluate(m => window.__nav3d.carbono.modo(m), m);
  await page.waitForTimeout(800);
  const el = await page.$('#carbono-panel');
  await (el || page).screenshot({ path: path.join(out, `panel-${m}.png`) });
}
// clic real en el botón y en el deslizador
await page.click('#carbono-seg [data-modo="continuo"]');
await page.click('#carbono-seg [data-modo="mapa"]');
medidas.ui = await page.evaluate(() => ({ modo: window.__nav3d.carbono.state && document.querySelector('#carbono-seg [aria-pressed="true"]').dataset.modo,
  sliderVisible: !document.getElementById('carbono-opacidad').hidden, val: document.getElementById('carbono-opacity-val').textContent }));
const box = await (await page.$('#carbono-opacity-slider')).boundingBox();
await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
medidas.ui.valTrasClic = await page.evaluate(() => document.getElementById('carbono-opacity-val').textContent);

fs.writeFileSync(path.join(out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(out, 'console.json'), JSON.stringify(errors, null, 2));
console.log('ui', JSON.stringify(medidas.ui), 'reposo', JSON.stringify(medidas.reposo), 'consola', errors.length);
await browser.close();
