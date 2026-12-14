// Simulador de carbono, modo continuo (variante B, con la nube del modo bolitas): capturas sobre el campo sintético.
// Uso: node carbono_continuo.mjs [--base http://localhost:8080] [--size 1280x720] --out out/carbono_continuo
// Salida: <out>/<escena>.png, <out>/anim/NN.png (la nube deslizándose), medidas.json (vectores y copos vivos, draws), console.json.
// Todo corre con el reloj real (SwiftShader va lento: los tiempos son aproximados); la semilla del azar es fija.
import { parseArgs, launchHeadless, openViewer, gpuRenderer, mkdirp, fs, path } from './lib.mjs';

const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', query: 'fixture=demo_relieve', size: '1280x720',
  out: './out/carbono_continuo', anim: '16' });
const [W, H] = a.size.split('x').map(Number);
const out = mkdirp(a.out);
const medidas = { escenas: {} };

const browser = await launchHeadless();
const { ctx, page, errors, url } = await openViewer(browser, { base: a.base, query: a.query, extra: '&terreno=1&calidad=alta', viewport: { width: W, height: H } });
medidas.gpu = await gpuRenderer(page); medidas.url = url;
await page.evaluate(() => { window.__nav3d.seed(1); window.__nav3d.carbono.seed(7); });
// sin paneles en las tomas de escena; el panel tiene su propia toma
const paneles = on => page.evaluate(on => {
  let st = document.getElementById('qa-sin-paneles');
  if (!st) { st = document.createElement('style'); st.id = 'qa-sin-paneles'; document.head.append(st); }
  st.textContent = on ? '' : '#panel, .panel-extra { visibility: hidden !important; }';
}, on);
await paneles(false);

const ET = await page.evaluate(async () => { const N = window.__nav3d; const s = await N.carbono.set(true); await N.carbono.set(false); return s.etiquetas; });
const P = (esc, cls) => ET[esc].find(x => x.cls === cls).lngLat;
const monte = P('inicial', 'parche-le'), z1 = P('multi', 'zona1'), z2 = P('multi', 'zona2'), z3 = P('multi', 'zona3'), past = P('multi', 'parche-herb');
const off = (p, dx, dy) => [p[0] + dx, p[1] + dy];
const borde = off(monte, 0.0012, 0);                          // mitad monte, mitad lote
const lote = off(monte, 0.0035, 0.0008);
const vista = (c, zoom = 16.4, pitch = 58, bearing = 15) => ({ center: c, zoom, pitch, bearing });

async function toma(nombre) {
  await page.screenshot({ path: path.join(out, `${nombre}.png`) });
  const st = await page.evaluate(async () => ({ c: window.__nav3d.carbono.continuo(), s: await window.__nav3d.stats(), i: window.__nav3d.carbono.state().info }));
  medidas.escenas[nombre] = { ...st.c, drawCalls: st.s.drawCalls, cursor: st.i.cursor ? { r: st.i.cursor.r, dom: st.i.cursor.dom } : null };
  console.log(nombre, st.s.drawCalls, 'draws', JSON.stringify(st.c));
}

// apagado y modo bolitas (mismo lugar), para comparar draws
await page.evaluate(v => { const N = window.__nav3d; N.setScenario('inicial'); N.setView(v); }, vista(off(monte, 0.0022, 0.0004)));
await page.waitForTimeout(3000);
await toma('0-apagado');
await page.evaluate(async ll => { const N = window.__nav3d; await N.carbono.set(true); N.carbono.modo('bolitas'); N.carbono.cursor(ll); }, borde);
await page.waitForTimeout(4000);
await toma('1-modo-bolitas');

// 1) nube quieta en el borde monte | lote: el CO₂ se va juntando
await page.evaluate(() => { const N = window.__nav3d; N.carbono.cursor(null); N.carbono.modo('continuo'); });
await page.waitForTimeout(1500);
await page.evaluate(ll => window.__nav3d.carbono.cursor(ll), borde);
await page.waitForTimeout(3000); await toma('2-quieta-03s');
await page.waitForTimeout(7000); await toma('3-quieta-10s');
await page.waitForTimeout(15000); await toma('4-quieta-25s');

// 2) deslizándola por el lote: deja atrás los copos, que el viento se lleva (cuadros para la animación)
const ad = mkdirp(path.join(out, 'anim'));
const A0 = borde, A1 = off(lote, 0.0015, -0.0012), NF = +a.anim;
for (let i = 0; i < NF; i++) {
  const t = i / (NF - 1), ll = [A0[0] + (A1[0] - A0[0]) * t, A0[1] + (A1[1] - A0[1]) * t];
  await page.evaluate(ll => window.__nav3d.carbono.cursor(ll), ll);
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(ad, String(i).padStart(2, '0') + '.png') });
}
await toma('5-deslizando');

// 3) Multifuncional: tres anclas (pastura, macroambiente con maíz, macroambiente en barbecho) y el puntero en un corredor
const p3 = off(z3, -0.004, 0.001);   // el punto más adentro de zona3 queda lejos: uno más cerca, dentro del mismo macroambiente
await page.evaluate(([p1, p2, p3]) => { const N = window.__nav3d; N.carbono.cursor(null); N.cultivos.set({ zona1: 'maiz', zona2: 'soja', zona3: 'barbecho' });
  N.setScenario('multi'); N.carbono.anchor(p1); N.carbono.anchor(p2); N.carbono.anchor(p3);
  const lo = [p1, p2, p3].map(p => p[0]), la = [p1, p2, p3].map(p => p[1]);
  N.map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 170, pitch: 50, bearing: 15, duration: 0 }); },
  [past, z1, p3]);
const q3 = await page.evaluate(p => window.__nav3d.carbono.query(p), p3);
console.log('tercera ancla en', JSON.stringify(q3));
await page.waitForTimeout(20000);
await toma('6-multi-tres-anclas');
await page.evaluate(() => window.__nav3d.carbono.ambientes(true));
await page.waitForTimeout(1500);
await toma('7-multi-anclas-y-ambientes');
await page.evaluate(() => window.__nav3d.carbono.ambientes(false));

// 4) panel abierto
await paneles(true);
await page.click('#btn-carbono');
await page.waitForTimeout(2500);
await toma('8-panel');
await page.click('#btn-carbono');

fs.writeFileSync(path.join(out, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(out, 'console.json'), JSON.stringify(errors, null, 2));
await ctx.close(); await browser.close();
const err = errors.filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
