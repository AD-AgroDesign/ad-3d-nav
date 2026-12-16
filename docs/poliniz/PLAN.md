# Programa "Simulador de polinizadores" — plan

> Hermano de `docs/hidro/`, `docs/biodiv/` y `docs/cultivos/`. Reglas permanentes: `/CLAUDE.md`.
> Repo PÚBLICO: acá no se nombra ningún estudio, fuente, campo ni investigador (decisión del dueño, 2026-12-04).
> Se prueba solo con el campo sintético (`?fixture=demo_relieve`).

## Qué se construye
Una nube de "bichitos" (puntitos de color) que sigue al mouse sobre el campo. El **color** es la especie y la **cantidad de
puntitos** la cantidad de individuos. Al moverse por el campo la nube cambia en vivo según la **distancia a la naturaleza**
más cercana: cerca de corredores y parches hay muchos individuos y muchas especies; hacia el centro del lote la nube se
ralea y pierde colores. Mensaje: **el diseño multifuncional acerca la naturaleza a todo el lote**. Al pasar de "Paisaje
Actual" a "Multifuncional" las distancias cambian y la nube se repuebla en el mismo lugar.

No está a escala (ni los bichos ni su cantidad): la UI dice que es una simulación ilustrativa.

## Decisiones del dueño (2026-12-04)
| Tema | Decisión |
|---|---|
| Fuente | No se menciona ningún estudio ni campo. Los números son orientativos y se exageran con fines estéticos. La nota del panel aclara (dueño, 2026-12-10) que los valores de referencia vienen de estudios científicos y mediciones estadísticas a campo con el respaldo de grupos de investigación certificadores (texto del dueño), sin nombrarlos, y que las cantidades están ampliadas. |
| Estación | Sin estacionalidad: se toma el mejor caso (verano). |
| Qué es naturaleza | La misma definición que "Impacto en la Producción": parches y corredores, leñosos y herbáceos (`BIODIV.sources`). |
| Centro del lote | Más de ~250 m: ahí la curva llega a su piso y no se extrapola hacia cero. |
| Especies | Catálogo genérico de 12 morfoespecies en 4 grupos, paleta propia en degradado (amarillo → naranja → coral → frambuesa): el tramo de la escala es el grupo, el tono la especie. Las especialistas desaparecen primero. |
| Botón | Abejita en la barra superior. Abre un panel propio como los demás (exclusivo con la tabla, el simulador, impacto y cultivos). |
| Panel | Interruptor "Simular polinizadores", leyenda de grupos, lectura numérica (a prueba), nota ilustrativa, "Quitar nubes ancladas". |
| Fuera del campo | Si el mouse sale del contorno del establecimiento (cualquier polígono del escenario), la nube desaparece. |
| Fauna existente | Mariposas decorativas y bandadas quedan: enriquecen el entorno. |
| Nubes ancladas | Clic ancla la nube (hasta 3). Se arrastran para moverlas; clic sin arrastrar la quita. |
| Celular | Un toque pone la nube; otro toque la mueve; toque sobre la nube la ancla; el arrastre del mapa sigue igual. |
| Tamaño | Radio fijo de 55 m con un mínimo visible en pantalla (46 px); puntos de 8 px. **Cerrado** (dueño, 2026-12-04). |
| Lectura numérica | Rótulo junto a cada nube (individuos, especies y distancia a la naturaleza), con interruptor en el panel. **Se queda** (dueño, 2026-12-04). |
| Mapa de calor | Ya existe: es la capa "Impacto en la Producción". Se pueden prender juntas. |
| Publicación | Rama de preview `claude/staging` junto con escorrentía, cultivos e impacto. Producción la decide el equipo. |
| Localizador | Anillos concéntricos proyectados en el suelo bajo cada nube, girando en sentidos distintos, con un latido leve. Colores pastel claros (verde para la nube del puntero, amarillo para las ancladas; `POLINIZ.aro.colores`). **Quedan así** (dueño, 2026-12-04). |

## Modelo (js/poliniz/model.js, puro, con tests en `dev/test/poliniz.test.mjs`)
- Distancia `d` (m) a la naturaleza, de la grilla de `js/biodiv/distance.js` (4 m, transformada exacta).
- Abundancia: `N(d) = Nmin + (Nmax − Nmin) · e^(−d/λ)`; cae rápido (a la mitad cerca de los 100 m).
- Riqueza: meseta y caída (`S(d)` logística): aguanta hasta ~100 m y cae hacia el piso más allá de ~250 m.
- Composición anidada: las especies tienen un orden de sensibilidad; con riqueza `S` están las `S` más tolerantes.
  Los individuos se reparten con pesos por especie (abejas dominan cerca del borde).
- Diales en la sección `POLINIZ` de `js/core/config.js`.

## Código
| Archivo | Qué |
|---|---|
| `js/poliniz/model.js` | catálogo, curvas, composición (sin Three ni DOM) |
| `js/poliniz/state.js` | estado `{ on, status, cursor, anchors }` y evento `"poliniz"` |
| `js/render/systems/poliniz.js` | grilla de distancia y máscara del campo por escenario, enjambres (CPU), InstancedMesh de puntitos, relieve vivo, idleDriver |
| `js/ui/poliniz-ui.js` | panel, interacción mouse/táctil, rótulos flotantes |
| `index.html`, `css/style.css` (sección `POLINIZ`) | botón y panel |

Costo cero apagado: no calcula ni dibuja nada hasta que se prende por primera vez.

## Fases
| Fase | Qué | Estado |
|---|---|---|
| P1 | Nube que sigue al mouse, transiciones, anclas, panel, rótulos, celular | **en curso** |
| P2 | Rondas del dueño (2026-12-04): instrucciones con iconos (manito tocando en el celular), paleta en degradado de una misma escala (**definitiva**; se probaron un color por grupo y familias distintas), textos con mayúsculas, barra en tres líneas en celular y tablet | **en staging** |
| P3 | Cierre (dueño, 2026-12-04): colores de los aros, rótulo, tamaño, cantidades y radio quedan como están. **No se toca nada más** salvo pedido nuevo del dueño. | **cerrado** |

## QA
`node dev/qa/poliniz.mjs --out out/poliniz` (con el repo servido en :8080): capturas del campo sintético apagado/prendido con la nube
junto a la naturaleza, a 100 m, en el centro del lote, el punto "lejos hoy / cerca con diseño" en los dos paisajes, el rasante y un
ancla + puntero; `medidas.json` trae la composición de cada nube y los draws. Hoja: `node sheet.mjs --pair out/poliniz/antes
out/poliniz/despues --cols 3 --cell 420 --out hoja.jpg`. Entrega P1: `docs/poliniz/entrega/`.
Costo medido (SwiftShader, 1280×720): +2 draws prendido (bichos + aro por nube), 0 apagado; grilla de distancia de los dos
paisajes en ~50-80 ms la primera vez que se prende.
Cambio compartido: con la abejita la botonera tiene 9 botones; a ≤ 500 px bajan de 38 a 34 px (a 375 px desbordaba 41 px). Helpers: `__nav3d.poliniz.set(on)`, `.cursor([lng, lat])`,
`.anchor([lng, lat])`, `.state()`.
