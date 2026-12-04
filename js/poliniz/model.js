/* ============ Simulador de polinizadores · modelo (cálculo puro) ============
   Sin Three ni DOM: corre igual en el navegador y en Node (dev/test/poliniz.test.mjs). Recibe la config (POLINIZ de
   core/config.js) como argumento porque config.js toca `window` y no se puede importar desde Node.

   Qué modela: cuántos individuos y cuántas morfoespecies de polinizadores hay en una nube, según la distancia `d` (m) a la
   naturaleza más cercana (parches y corredores). Es ILUSTRATIVO: los números siguen el fenómeno conocido (más cantidad y
   más diversidad junto a la vegetación, menos hacia el centro del lote) pero están exagerados para que se vea en pantalla.
     - Abundancia: cae rápido con la distancia →  N(d) = Nmin + (Nmax − Nmin) · e^(−d/λ)
     - Riqueza: aguanta cerca y cae más lejos   →  S(d) = Smin + (Smax − Smin) / (1 + e^((d − d50)/ancho))
       (la diversidad "resiste" más que la cantidad: a 100 m ya hay la mitad de bichos pero casi todas las especies).
     - Más allá de lo medido (centro del lote) las curvas quedan en su piso: no se extrapola hacia cero.
   Composición anidada: las especies del catálogo están ordenadas de más tolerante a más sensible; con riqueza S están las S
   primeras (las especialistas son las primeras en irse). La que está "entrando" (parte fraccionaria de S) pesa menos, así el
   cambio es gradual. Cada especie presente tiene al menos 1 individuo: si no, la riqueza no se vería. */

/* Curvas continuas. d = Infinity (escenario sin naturaleza) → pisos. */
export function curvas(cfg, d) {
  const a = cfg.abundancia, r = cfg.riqueza, S = cfg.especies.length;
  const dd = Number.isFinite(d) ? Math.max(0, d) : 1e9;
  const n = a.min + (a.max - a.min) * Math.exp(-dd / a.lambda);
  const smax = Math.min(r.max, S), smin = Math.min(r.min, smax);
  const s = smin + (smax - smin) / (1 + Math.exp((dd - r.d50) / r.ancho));
  return { n, s };
}

/* Composición entera de una nube a la distancia d: { n, s, counts } con counts[i] = individuos de cfg.especies[i]. */
export function composicion(cfg, d) {
  const sp = cfg.especies, K = sp.length;
  const { n: nf, s: sf } = curvas(cfg, d);
  const sFull = Math.min(K, Math.floor(sf + 1e-9)), frac = sf - sFull;
  const w = new Float64Array(K);
  for (let i = 0; i < K; i++) w[i] = i < sFull ? sp[i].peso : i === sFull ? sp[i].peso * frac : 0;
  const present = [];
  for (let i = 0; i < K; i++) if (i < sFull || (i === sFull && frac >= 0.5)) present.push(i);
  let n = Math.round(nf);
  if (n < present.length) n = present.length;
  const counts = new Int32Array(K);
  for (const i of present) counts[i] = 1;   // mínimo 1 por especie presente
  // el resto, proporcional al peso entre las presentes (mayor resto: reparto entero estable)
  let rest = n - present.length, wsum = 0;
  for (const i of present) wsum += w[i];
  if (rest > 0 && wsum > 0) {
    const rem = [];
    let given = 0;
    for (const i of present) { const q = rest * w[i] / wsum, f = Math.floor(q); counts[i] += f; given += f; rem.push([q - f, i]); }
    rem.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    for (let k = 0; k < rest - given; k++) counts[rem[k % rem.length][1]]++;
  }
  return { n, s: present.length, counts };
}

/* Color (hex) de cada especie con la paleta `nombre`: la n-ésima especie de un grupo toma el n-ésimo tono del grupo (el último se
   repite si faltan tonos; con un solo tono, todo el grupo es del mismo color). */
export function coloresEspecies(cfg, nombre) {
  const pal = cfg.paletas[nombre] || cfg.paletas[cfg.paleta];
  const n = {};
  return cfg.especies.map(e => { const tonos = pal[e.grupo], k = n[e.grupo] = (n[e.grupo] ?? -1) + 1; return tonos[Math.min(k, tonos.length - 1)]; });
}

/* Especies agrupadas por grupo, en el orden de cfg.grupos (para la leyenda), con su color en la paleta `nombre`. */
export function especiesPorGrupo(cfg, nombre) {
  const col = coloresEspecies(cfg, nombre || cfg.paleta);
  return cfg.grupos.map(g => ({ ...g, especies: cfg.especies.map((e, i) => ({ ...e, i, color: col[i] })).filter(e => e.grupo === g.id) }));
}
