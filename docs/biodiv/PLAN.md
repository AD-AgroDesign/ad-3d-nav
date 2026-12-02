# Programa "Biodiversidad" — plan

> Hermano del programa del simulador de escorrentía (`docs/hidro/`). Reglas permanentes: `/CLAUDE.md`.
> Este repo es PÚBLICO: los resultados de los monitoreos de campo (informes, coordenadas de muestreo, nombres de campos)
> NO se commitean. Viven en el bucket privado `gis3d` y se prueban acá solo con el campo sintético (`?fixture=demo_relieve`).

## Por qué
Los monitoreos de biodiversidad en campos rediseñados muestran un gradiente de polinizadores desde el borde vegetado hacia
el centro del lote: más riqueza y más abundancia cerca de corredores y parches. Coincide con la literatura (Ricketts et al.
2008, *Ecology Letters*; Albrecht et al. 2020, *Ecology Letters*). El visor puede mostrar ese mensaje sin inventar datos,
empezando por lo que sí se sabe con certeza: la geometría del diseño.

## Fases
| Fase | Qué se ve | Datos | Estado |
|---|---|---|---|
| **A** | Distancia de cada lote agrícola al borde vegetado más cercano (franjas 0–50, 50–100, 100–200, 200–300, > 300 m) e indicador "% del área agrícola a < 200 m de vegetación", hoy → con diseño | Solo el GeoJSON | **en staging (esta entrega)** |
| B | Estaciones de muestreo en 3D con popup (riqueza, abundancia, n, campaña) y selector de campaña/estación | JSON privado por campo en `gis3d` (pedir coordenadas a los investigadores) | propuesta |
| C | Superficie estimada (curva de decaimiento con la distancia ajustada a los modelos), vista Diferencia, desvanecida lejos de las estaciones | B + modelo | propuesta, con ≥ 2 campañas |
| D | Fauna guiada por el dato (densidad de polinizadores por temporada) | B | propuesta, toca diseño de fauna: decide el dueño |
| E | Malezas (cobertura y banco de semillas por distancia) | análisis formal pendiente | en espera |

## Fase A — cómo está hecha
- `js/biodiv/distance.js`: cálculo puro (sin Three ni DOM). Rasteriza fuentes (`BIODIV.sources` = corredores y parches) y
  lotes (`BIODIV.targets` = agrícola y macroambientes) en una grilla de 4 m y aplica la transformada de distancia euclídea
  exacta (Felzenszwalb–Huttenlocher). Tests: `node dev/test/biodiv.test.mjs`.
- `js/biodiv/state.js`: estado `{ on, status, result, ms }` y evento `"biodiv"`.
- `js/render/systems/biodiv.js`: malla de los lotes (triangulación y refinamiento del suelo, `ground.js`) + textura R8 de
  distancia; bandas y líneas antialias en el fragmento; relieve vivo con `a6Low`; fundido de escenario del host.
  **Costo cero apagada**: no calcula ni dibuja nada hasta que se prende por primera vez.
  Con relieve lleva una pre-pasada de profundidad (ver el comentario de `makeDepthMaterial`: sin ella, en el rasante, los
  rayos que rozan una cresta cortaban la capa dos veces y la mezclaban doble).
- `js/ui/biodiv-ui.js` + `#biodiv-panel` / `#btn-biodiv` en `index.html`: panel propio **"Impacto en la Producción"**, exclusivo con
  la tabla, el simulador y los ajustes (`paneles-ui.js`), con "Opacidad de la capa" (propia: no la mueve la "Opacidad del
  diseño"; el render divide el fundido del escenario por `designOpacity`, como `simFade` del simulador), interruptor, leyenda
  por banda, indicador hoy → con diseño y nota "ilustrativo". Puntito dorado en el botón si la capa está prendida con el panel cerrado.
- Paleta: la del mapa "Impacto Producción" del dashboard de AgroDesign (verde cerca → rojo lejos), en franjas de color pleno.
- Se puede prender junto con el simulador de escorrentía: se apilan (la capa queda por encima del agua sobre los lotes).
- Diales en la sección `BIODIV` de `js/core/config.js`. QA: `__nav3d.biodiv.set(true|false)`, `__nav3d.biodiv.state()`,
  `?bdyoff=<m>`, `?bdpo=<factor>,<unidades>`.

## Medido en la nube (campo sintético, SwiftShader)
- Apagada: capturas idénticas a staging (diff 0,000 % en 6 vistas) y `stats()` iguales.
- Prendida: +2 draws por escenario visible con relieve (color + pre-pasada), +1 sin relieve; ~110 k triángulos por
  escenario con relieve (misma densidad que el suelo); textura 687×599 R8 (~0,4 MB, 2 m por unidad, tope 510 m). Cálculo de los dos escenarios:
  ~0,6 s la primera vez (grilla ~40 ms, el resto es la malla con relieve).
- Fps: los mide el dueño con `?fps`.

## Decisiones del dueño (2026-12-02)
- Panel propio con botón y slider de opacidad, como el simulador. Nombre: "Impacto en la Producción" (como en el dashboard).
- Paleta del dashboard, pero en franjas plenas (no degradado).
- La capa y el simulador se prenden por separado; si se apilan, el dueño evalúa cómo se ve.
- "Bajo en recuperación" y "Ganadería" NO cuentan como vegetación seminatural.
- Indicador a 200 m (distancia de referencia de la base científica de AgroDesign) y 5 franjas: verde oscuro, verde claro,
  amarillo (100–200 m), naranja (200–300 m) y rojo (> 300 m).
