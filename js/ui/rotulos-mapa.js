/* ============ Rótulos HTML sobre el mapa (simulador de cultivos e Impacto en la Producción) ============
   Mismo lenguaje que los rótulos de ambientes del simulador de carbono (ui/carbono-ui.js): píldora oscura con borde, sin eventos
   del mouse, reubicada en cada "render" del mapa con map.project. Cada panel crea su capa y en cada cuadro le pasa la lista de
   rótulos en orden de prioridad; los que se pisan con uno ya puesto de esta capa, de una capa de más prioridad o del simulador de
   carbono no se muestran. Prioridad de una capa: la de su panel si está abierto (lo que el usuario está mirando manda), si no la base.
     const capa = capaRotulos("cultivos-rotulos", { base: 1, panel: "cultivos-panel" });
     capa.poner([{ id, lngLat, html, clase, margen }])   margen: px libres extra que pide alrededor para mostrarse (0) */
import { map } from "../map/style.js?v=20261253";

const capas = [];   // todas las capas: cada una esquiva lo que pusieron las anteriores en el mismo cuadro

export function capaRotulos(id, { base = 0, panel = null } = {}) {
  const div = document.createElement("div");
  div.id = id; div.className = "rotulos-mapa";
  (document.getElementById("map") || document.body).appendChild(div);
  const els = new Map();
  const pnl = panel && document.getElementById(panel);
  const capa = {
    puestos: [],
    prio: () => (pnl && !pnl.classList.contains("collapsed") ? 10 : 0) + base,
    poner(items) {
      capa.puestos = [];
      const vivos = new Set();
      if (items.length && map) {
        const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight;
        const pr = capa.prio(), otros = capas.filter(c => c !== capa && c.prio() > pr).flatMap(c => c.puestos);
        // los rótulos del simulador de carbono (su propia capa) también se esquivan: van en el punto más adentro de cada ambiente
        const cb = document.getElementById("carbono-rotulos");
        if (cb && cb.childElementCount) {
          const r0 = cv.getBoundingClientRect();
          for (const e of cb.children) { const r = e.getBoundingClientRect(); if (r.width) otros.push({ x: r.left - r0.left, y: r.top - r0.top, w: r.width, h: r.height }); }
        }
        for (const it of items) {
          const p = map.project(it.lngLat);
          if (p.x < -60 || p.y < -30 || p.x > W + 60 || p.y > H + 30) continue;
          let el = els.get(it.id);
          if (!el) { el = document.createElement("div"); div.appendChild(el); els.set(it.id, el); }
          if (el._c !== it.clase) { el.className = "rotulo-mapa " + (it.clase || ""); el._c = it.clase; }
          if (el._t !== it.html) { el.innerHTML = it.html; el._t = it.html; }
          const w = el.offsetWidth, h = el.offsetHeight, x = p.x - w / 2, y = p.y - h / 2;
          const mg = it.margen || 0, mx = 4 + mg, my = 3 + mg / 2;
          const pisa = q => x < q.x + q.w + mx && q.x < x + w + mx && y < q.y + q.h + my && q.y < y + h + my;
          if (capa.puestos.some(pisa) || otros.some(pisa)) { el.style.visibility = "hidden"; vivos.add(it.id); continue; }
          el.style.visibility = "";
          capa.puestos.push({ x, y, w, h });
          el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
          vivos.add(it.id);
        }
      }
      for (const [k, el] of els) if (!vivos.has(k)) { el.remove(); els.delete(k); }
    }
  };
  capas.push(capa);
  return capa;
}
