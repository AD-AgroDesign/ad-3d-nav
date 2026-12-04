# Prueba de rendimiento: recorte del mapa alrededor del campo

2026-12-03 · proyecto de prueba **aislado** (no forma parte del simulador, de cultivos ni de impacto en la producción).
Base: el código de staging (`claude/staging`, versión 20261209, con los tres proyectos en revisión). Campo sintético
`demo_relieve` del repo · calidad Alta · relieve prendido · Chromium sin GPU (SwiftShader).

Cómo se corre: `?fixture=demo_relieve&qa&terreno=1&calidad=alta&recorte=<m>` (el recorte solo existe con `?debug`/`?qa`,
`js/map/recorte.js`; sin el parámetro el visor no cambia). Recorrido: vista inicial + una vuelta de 360° a ras (pitch 80,
zoom 15,2, 8 rumbos), esperando reposo en cada una.

| recorte | carga (s) | teselas satélite | teselas DEM | relieve dibujado (teselas, a ras) | vuelta hasta reposo (s) | memoria JS (MB) |
|---|---|---|---|---|---|---|
| mapa completo (hoy) | 7,2 | 226 | 179 | 30 | 44,8 | 117 |
| 3000 m | 5,0 | 138 | 34 | 30 | 27,6 | 78 |
| 1000 m | 4,7 | 107 | 18 | 30 | 25,6 | 58 |
| 300 m | 5,2 | 97 | 18 | 30 | 25,9 | 61 |

Tiempo por cuadro (mediana, a ras): ~290–310 ms en las cuatro variantes, sin diferencia (con SwiftShader, que dibuja por
CPU, solo sirve para comparar entre sí; no son fps reales). Una primera corrida sobre `main` dio lo mismo en proporción.

## Lectura
- **Lo que mejora: la carga.** Teselas de relieve pedidas −86 a −93 %, satélite −40 a −58 %, la vuelta completa llega a
  reposo en casi la mitad del tiempo y la memoria baja a la mitad. Es la parte de "fluidez" que se siente como tirones al
  girar o al acercarse: menos cosas llegando y decodificándose mientras uno navega.
- **Lo que no cambia: el dibujo de cada cuadro.** MapLibre sigue armando la malla de relieve para todas las teselas a la
  vista (36–37), con o sin datos afuera del recorte, y los sistemas Three (pasto, árboles, sombras) son los mismos. Para
  bajar el costo por cuadro hay que ir a la "maqueta" (malla propia del lote) o achicar lo que se ve (niebla más cerca,
  menos inclinación máxima).
- Con 1000 m ya se gana casi todo; 300 m no agrega nada y deja el borde muy a la vista.
- **Cómo se ve**: afuera del recorte queda el color de fondo (franja verde oscura) que se funde con la niebla. Para producción
  habría que diseñar ese borde (fundido, satélite de baja resolución o paredes tipo maqueta).
- Si se descarta la idea, se borran `js/map/recorte.js` y sus dos llamadas (en `js/app.js` y en `js/terrain/terrain.js`).

## Pendiente
- fps reales en un equipo con GPU (el dueño, con `?fps`), mapa completo vs `recorte=1000`, en campos reales (Monte Hermoso,
  Silesia) con login.

## Prueba del dueño en staging (2026-12-04) y cierre
Probado con un campo real con `&recorte=` en staging. **Resultado: se descarta por ahora.** El recorte genera artefactos
que no se aceptan:
- **Paredes verticales en el borde del recorte**: afuera de la caja MapLibre no tiene DEM y arma el relieve a altura 0,
  así que el borde del campo (que está a la altura real del terreno) queda como un escalón con "paredes" estiradas.
- **Placas flotando en el horizonte**: las teselas lejanas sin datos se dibujan como planos sueltos con faldones verticales.
Arreglarlo pediría diseñar el borde (rellenar afuera con un DEM de baja resolución en vez de dejarlo sin datos, o una malla
propia tipo maqueta). Queda como antecedente si se retoma la idea; el código de la prueba se saca de staging.
