// Bocetos del simulador de cultivos (etapa 1): las tres variantes de dibujo (?cultivovar=1|2|3) con los cuatro cultivos, en vista
// general, media, cerca y rasante, sobre el campo sintético (paisaje multifuncional). Arma también la vista "sin cultivos" (= staging).
// Uso: node cultivos.mjs [--base http://localhost:8080] [--vars 1,2,3] [--calidad alta] [--wait 2500] [--size 1280x720] --out out/cultivos
// Salida: <out>/V<n>/<asignación>-<vista>.png, <out>/sin/multi-<vista>.png, medidas.json, console.json
// Asignaciones: A = soja / maíz / girasol en zona1 / zona2 / zona3; B = trigo / girasol / soja (así cada cultivo sale en dos macroambientes
// y el trigo también). Las vistas de cerca se centran en el lote más grande de cada macroambiente (coordenadas del campo SINTÉTICO).
import { parseArgs, launchHeadless, openViewer, hideUI, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', vars: '1,2,3', calidad: 'alta',
  wait: '2500', size: '1280x720', out: './out/cultivos', only: '' });
const [W, H] = a.size.split('x').map(Number);
const ASIG = { A: { zona1: 'soja', zona2: 'maiz', zona3: 'girasol' }, B: { zona1: 'trigo', zona2: 'girasol', zona3: 'soja' } };
const medidas = { vistas: {} }, consola = {};

async function abrir(browser, v) {
  const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query,
    extra: `&terreno=1&calidad=${a.calidad}` + (v ? `&cultivovar=${v}` : ''), viewport: { width: W, height: H } });
  await hideUI(page);
  await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); });
  await page.evaluate(() => window.__nav3d.setScenario('multi'));
  // centro del lote más grande de cada macroambiente (promedio de vértices del anillo exterior: alcanza para encuadrar)
  const focos = await page.evaluate(async () => {
    const v = (document.querySelector('script[type=module]').src.match(/v=(\d+)/) || [])[1];
    const { state } = await import('/js/core/state.js?v=' + v);
    const out = {};
    for (const f of state.data.multi.features) {
      const c = f.properties._cls; if (!/^zona\d$/.test(c)) continue;
      if (out[c] && out[c].ha >= f.properties._sup) continue;
      const ring = f.geometry.coordinates.reduce((b, p) => (p[0].length > b.length ? p[0] : b), []);
      const m = ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]).map(x => x / ring.length);
      out[c] = { ha: f.properties._sup, c: m };
    }
    return out;
  });
  return { ctx, page, errors, url, focos, canon: await page.evaluate(() => window.__nav3d.views()) };
}
function vistas(canon, focos, zona) {
  const f = focos[zona].c;
  return {
    home: canon.home,
    media: { center: f, zoom: 15.6, pitch: 55, bearing: 20 },
    cerca: { center: f, zoom: 17.6, pitch: 62, bearing: 20 },
    rasante: { center: f, zoom: 19.3, pitch: 76, bearing: 20 }
  };
}
async function tomar(page, dir, nombre, view, clave) {
  await page.evaluate(v => window.__nav3d.setView(v), view);
  await page.waitForTimeout(+a.wait);
  await page.screenshot({ path: path.join(dir, nombre + '.png') });
  const st = await page.evaluate(() => window.__nav3d.stats());
  medidas.vistas[clave] = { drawCalls: st.drawCalls, triangles: st.triangles, textures: st.textures, cultivos: st.instances.multi && st.instances.multi.cultivos };
  console.log(`${clave}: ${st.drawCalls} draws, ${st.triangles} tris`);
}

const browser = await launchHeadless();
// sin cultivos (lo que hoy muestra staging): referencia para las hojas
if (!a.only || a.only.includes('sin')) {
  const o = await abrir(browser, 0);
  medidas.gpu = await gpuRenderer(o.page);
  const dir = mkdirp(path.join(a.out, 'sin'));
  for (const zona of ['zona1', 'zona2', 'zona3']) {
    const V = vistas(o.canon, o.focos, zona);
    for (const n of Object.keys(V)) { if (n === 'home' && zona !== 'zona1') continue; await tomar(o.page, dir, `${zona}-${n}`, V[n], `sin:${zona}-${n}`); }
  }
  consola.sin = o.errors; await o.ctx.close();
}
for (const v of a.vars.split(',').map(Number)) {
  const o = await abrir(browser, v);
  const dir = mkdirp(path.join(a.out, 'V' + v));
  for (const [k, asig] of Object.entries(ASIG)) {
    const t0 = Date.now();
    await o.page.evaluate(m => window.__nav3d.cultivos.set(m), asig);
    medidas['asignar' + k + 'V' + v + 'Ms'] = Date.now() - t0;
    for (const zona of ['zona1', 'zona2', 'zona3']) {
      const V = vistas(o.canon, o.focos, zona);
      for (const n of Object.keys(V)) { if (n === 'home' && zona !== 'zona1') continue; await tomar(o.page, dir, `${k}-${zona}-${asig[zona]}-${n}`, V[n], `V${v}:${k}-${zona}-${n}`); }
    }
  }
  consola['V' + v] = o.errors; await o.ctx.close();
}
fs.writeFileSync(path.join(a.out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(a.out, 'console.json'), JSON.stringify(consola, null, 2));
await browser.close();
const err = Object.values(consola).flat().filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
