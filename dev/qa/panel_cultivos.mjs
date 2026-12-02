// Panel "Simulador de cultivos": abierto desde el Paisaje Actual (cambia solo a Multifuncional y avisa), con el desplegable abierto y con
// cultivos asignados, a 1440/830/500/375 px. Mide desbordes del panel y de la barra superior (el botón nuevo tiene que entrar).
// Uso: node panel_cultivos.mjs [--base http://localhost:8080] [--widths 1440,830,500,375] --out out/panel_cultivos --sheet hoja_panel.jpg
// Salida: <out>/<ancho>-<estado>.png (pantalla completa: se ve el panel y la escena), medidas.json, console.json, hoja JPG.
import { parseArgs, launchHeadless, openViewer, mkdirp, path, fs } from './lib.mjs';
const a = parseArgs(process.argv.slice(2), { base: 'http://localhost:8080', widths: '1440,830,500,375', out: './out/panel_cultivos', h: '900',
  sheet: '', quality: '80' });
const dir = mkdirp(a.out), widths = a.widths.split(',').map(Number), ESTADOS = ['abierto', 'menu', 'con-cultivos'];
const browser = await launchHeadless();
const consola = {}, medidas = {};
for (const w of widths) {
  const { ctx, page, errors } = await openViewer(browser, { base: a.base, extra: '&terreno=1&calidad=alta', viewport: { width: w, height: +a.h } });
  await page.evaluate(() => { window.__nav3d.freezeTime(12.5); window.__nav3d.seed(1); });
  await page.waitForSelector('#cultivos-section', { state: 'attached', timeout: 30000 });
  const mide = () => page.evaluate(() => {
    const p = document.querySelector('#cultivos-panel'), pr = p.getBoundingClientRect(), out = [];
    for (const el of p.querySelectorAll('#cultivos-lista > li, #cultivos-lista .cu-btn, #cultivos-quitar')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > pr.right + 1 || r.left < pr.left - 1)) out.push(el.tagName + '.' + String(el.className).slice(0, 20)); }
    const tb = document.querySelector('#topbar'), tools = document.querySelector('.topbar-tools').getBoundingClientRect();
    return { escenario: document.querySelector('#sw-multi').classList.contains('active') ? 'multi' : 'inicial',
      aviso: !document.querySelector('#cultivos-aviso').hidden, filas: document.querySelectorAll('#cultivos-lista > li').length,
      botonActivo: document.querySelector('#btn-cultivos').classList.contains('active'),
      panelW: Math.round(pr.width), scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
      herramientasDentro: tools.right <= innerWidth + 1 && tools.left >= -1, topbarScrollW: tb.scrollWidth, topbarW: tb.clientWidth, desbordan: out };
  });
  const foto = async e => { await page.waitForTimeout(900); await page.screenshot({ path: path.join(dir, `${w}-${e}.png`) }); medidas[`${w}-${e}`] = await mide(); console.log(w, e, JSON.stringify(medidas[`${w}-${e}`])); };
  await page.click('#btn-cultivos');                       // desde el Paisaje Actual: tiene que pasar a Multifuncional
  await foto('abierto');
  await page.click('#cultivos-lista li:nth-child(2) .cu-btn');
  await foto('menu');
  await page.click('#cultivos-lista li:nth-child(2) .cu-menu li[data-v="maiz"]');
  await page.click('#cultivos-lista li:nth-child(1) .cu-btn'); await page.click('#cultivos-lista li:nth-child(1) .cu-menu li[data-v="soja"]');
  await page.click('#cultivos-lista li:nth-child(3) .cu-btn'); await page.click('#cultivos-lista li:nth-child(3) .cu-menu li[data-v="girasol"]');
  medidas[`${w}-asignado`] = await page.evaluate(() => window.__nav3d.cultivos.state().asignado);
  await foto('con-cultivos');
  consola[w] = errors; await ctx.close();
}
fs.writeFileSync(path.join(dir, 'medidas.json'), JSON.stringify(medidas, null, 2));
fs.writeFileSync(path.join(dir, 'console.json'), JSON.stringify(consola, null, 2));
if (a.sheet) {
  const b64 = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const rows = widths.map(w => `<div style="display:flex;gap:10px;align-items:flex-start;margin:8px 0">${ESTADOS.map(e =>
    `<figure style="margin:0"><img src="${b64(path.join(dir, `${w}-${e}.png`))}" style="width:${w >= 1000 ? 460 : w >= 800 ? 400 : 230}px;display:block;border:1px solid #444"><figcaption style="padding:3px 2px">${w} px · ${e}</figcaption></figure>`).join('')}</div>`).join('');
  const page = await browser.newPage({ viewport: { width: 1420, height: 400 } });
  await page.setContent(`<body style="margin:0;background:#111;font:14px sans-serif;color:#eee;padding:8px"><h3 style="margin:4px">Panel "Simulador de cultivos" (campo sintético): abierto desde Paisaje Actual · desplegable · con cultivos</h3>${rows}</body>`);
  await page.screenshot({ path: a.sheet, type: 'jpeg', quality: +a.quality, fullPage: true });
  console.log('hoja', a.sheet);
}
await browser.close();
const err = Object.values(consola).flat().filter(m => !/GPU stall|ReadPixels/.test(m));
console.log(err.length ? `Consola con ${err.length} mensajes:\n  ` + err.slice(0, 12).join('\n  ') : 'Consola limpia');
