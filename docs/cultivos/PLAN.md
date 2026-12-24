# Programa "Simulador de cultivos" — plan

> Hermano de los programas del simulador de escorrentía (`docs/hidro/`) y de Biodiversidad (`docs/biodiv/`). Reglas permanentes:
> `/CLAUDE.md`. Repo PÚBLICO: las capturas de este programa son SOLO del campo sintético (`?fixture=demo_relieve`).

## Qué se construye
Un panel propio, a la izquierda, que lista los macroambientes del paisaje multifuncional (hoy `zona1/2/3`: "Macroamb. mayor PP /
PP intermedio / menor PP"; el panel se arma con los que haya en el GeoJSON, no con tres fijos). Al lado de cada uno, un desplegable
con la estética del de Calidad: **Sin cultivo · Soja · Maíz · Trigo · Girasol**. Al elegir, ese macroambiente pasa a mostrar el
cultivo con una **textura** de dosel (no color pleno, no millones de plantas). Es una ilustración: la UI lo rotula
"Ilustrativo · no es una simulación agronómica".

## Decisiones del dueño (2026-12-02)
- Solo en el **Paisaje Multifuncional** (ahí existen los macroambientes). Si el panel se abre en Paisaje Actual, pasa solo al
  multifuncional y lo avisa.
- **Una etapa por cultivo**, la más reconocible: soja verde plena (R3–R5), maíz con panoja, trigo espigado dorado, girasol en flor.
- **Antes de la implementación definitiva, bocetos** para elegir el modelo visual, evaluados por **hojas de capturas** (sin selector
  de variante en staging).

## Etapa 1 — bocetos (esta entrega)
Tres variantes de dibujo, mismas texturas y mismo costo base (`?cultivovar=1|2|3`, solo con `?qa`/`?debug`; sin el parámetro, 2):

| | Qué suma | Costo extra |
|---|---|---|
| **V1 · Dosel plano** | Tile del cultivo pintado en canvas a escala real (hojas trifoliadas, láminas y panojas, espigas, capítulos), hileras orientadas según el eje del lote, hileras nítidas en perspectiva, huellas de pulverizadora cada 28 m, vetas a lo largo de las hileras, manchones de vigor, vigor por macroambiente (menor PP más claro y amarillento), color de la capa de arriba en el rasante | 1 draw (+ el de las capas existentes), ~110 k triángulos con relieve, 4 tiles de 512² (~5 MB GPU, 256² en Baja) |
| **V2 · Con volumen y viento** | V1 + relieve falso (bump por derivadas desde el brillo del tile: las hojas y las hileras reciben el sol) + brillo de viento animado (ondas que recorren el lote; más en trigo) | 0 draws; repintado en reposo vía `idleDriver` (solo Ultra/Alta/Media) |
| **V3 · Plantas cercanas** | V2 + plantas 3D (tarjetas cruzadas con el sprite lateral del cultivo) solo alrededor de la cámara: radio ~60–70 m en Alta (30 000 tarjetas), ~90–100 m en Ultra (60 000); nada en Media/Baja ni por encima de 260 m de altura | +1 draw instanciado por cultivo a la vista, hasta 240 k triángulos en Ultra |

Costo cero sin cultivos: el sistema no arma nada hasta la primera asignación (verificado: con `cultivos.set({})` no hay malla ni
texturas). Cambiar un cultivo cambia un uniform (no reconstruye).

Capturas: `dev/qa/cultivos.mjs` → hojas en `docs/cultivos/bocetos/`.

## Etapa 2 — implementación (en staging, versión 20261205)
El dueño eligió **V2** (2026-12-02). Se quitaron V1/V3 (`?cultivovar`, plantas 3D, sprites).
- Panel `#cultivos-panel` + botón `#btn-cultivos` (ícono de espiga), exclusivo con los demás paneles (`ui/paneles-ui.js`). Una fila por
  macroambiente presente en el GeoJSON multi: chip y nombre de la leyenda, superficie y desplegable calcado del de Calidad
  (Sin cultivo · Soja · Maíz · Trigo · Girasol). Abrir el panel o elegir un cultivo en el Paisaje Actual pasa al Multifuncional y lo
  avisa (8 s). "Quitar cultivos". Nota ilustrativa. Puntito dorado en el botón con cultivos y panel cerrado.
- Arreglos sobre los bocetos: la capa va a 0,4 m sobre el relieve (las cuñas de la malla de MapLibre daban manchitas verdes); el girasol
  muestra menos capítulos desde arriba (más verde, no se confunde con el trigo de lejos).
- Se apila debajo de "Impacto en la Producción" y del simulador de escorrentía.
- Pendiente para "cantidades variables" de macroambientes: `classify()` de `js/map/data.js` hoy reconoce z1–z3; el panel ya lista los
  que haya, pero z4+ necesita extender `classify` y `CLASS_META` (toca colores de la leyenda: decide el dueño).

### Medido (campo sintético, SwiftShader)
| Vista | Sin cultivos | Con cultivos |
|---|---|---|
| General, Alta | 14 draws · 59 k tris | 15 draws · 173 k tris |
| Rasante, Alta | 24 draws · 164 k tris | 25 draws · 278 k tris |
| General, Baja | 11 draws · 7 k tris | 12 draws · 121 k tris |
- Armado la primera vez: ~470 ms (malla con relieve + 4 tiles). Tiles: 5,3 MB GPU (Baja 1,3 MB). Cambiar un cultivo = un uniform.
- Panel sin desbordes a 1440/830/500/375 px; la barra superior entra con el botón nuevo. Consola limpia.
- Hojas: `entrega/hoja_antes_despues.jpg` (Alta A/B, Baja, sin relieve, con Impacto) y `entrega/hoja_panel.jpg`.

## Barbecho (dueño, 2026-12-04, para el simulador de carbono)
Quinta opción del desplegable: **Barbecho**. Tile propio (suelo pardo con terrones, línea de rastrojo en cada hilera a 52 cm, pajas
sueltas casi todas a lo largo de la hilera, tallos cortados y algún manchón de maleza), sin brillo de viento. Los arreglos uniform del
shader pasaron de 4 a `CFG.orden.length` (5); +1 textura (6,7 MB GPU con las cinco a 512²). En el simulador de carbono el barbecho es
lo que más pierde (−0,5 t C/ha/año × lluvia); "Sin cultivo" sigue siendo no mostrar textura.

## Etapa 3 — bocetos de Sorgo, Camelina y alturas (pedido del equipo técnico, 2026-12-09)
- **Sorgo** (granífero, panoja rojizo-bronce, hileras a 0,52 m) y **Camelina** (en flor, amarillo pálido sobre verde glauco, hileras
  a 0,175 m): tile pintado como los demás y una opción más en el desplegable. Tasas de carbono **provisorias** (sorgo +0,25, camelina −0,1),
  a confirmar con el equipo técnico. Las cadenas por cultivo del shader salen de `CULTIVOS.orden` (sumar un cultivo no toca el GLSL).
- **Alturas** (solo con `?cultivoalt=1|2` y `?qa`/`?debug`; `h` por cultivo en `CULTIVOS.tipos`, diales en `CULTIVOS.alturas`):
  - Opción 1: el dosel sube a 0,88·h y cada lote lleva una pared en el contorno con el cultivo dibujado de costado (tile de canvas con
    alfa recortado: panojas y capítulos asoman). Cambiar de cultivo sigue siendo un uniform. Costo medido: +1 draw, +2 500 triángulos.
  - Opción 1 + 2: además, tarjetas cruzadas con el dibujo de costado cerca de la cámara (debajo de 260 m, radio 90 m en Alta).
    Costo: +1 draw por cultivo visible, ~6 800 plantas, +55 000 triángulos. De lejos se ve como una mancha circular más clara.
- Alturas usadas: soja 0,8 · maíz 2,3 · trigo 0,9 · girasol 1,8 · sorgo 1,4 · camelina 0,7 · barbecho 0,12 m.
- Pendiente de decidir con las alturas: el dosel elevado escribe profundidad y tapa lo que va sobre el suelo del lote (el agua del
  simulador de escorrentía, por ejemplo). Salida posible: bajar el dosel al suelo mientras esas capas están prendidas.
- **Decisión del dueño (2026-12-09): opción 1 a escala real**, a staging con la versión 20261218. Las plantas cercanas (opción 2) se
  descartaron. El dosel y las paredes bajan al suelo mientras el simulador de escorrentía está prendido (`uAltK`, evento `"runoff"`);
  con polinizadores y carbono las alturas quedan. El dosel no escribe profundidad (los aros y bichos de esos simuladores, al ras del
  suelo, quedaban tapados): las paredes se dibujan antes y escriben profundidad, así el dosel vecino tapa su pie. `?cultivoalt=0`
  (solo QA) arranca sin alturas, para comparar. El desplegable con 8 opciones se abre hacia el lado con más lugar y, si no entra, se
  desplaza por dentro (no estira el panel). Entrega: `entrega/hoja_alturas_antes_despues.jpg`; QA `dev/qa/cultivos_combos.mjs`.
- Hojas: `bocetos/hoja_sorgo_camelina.jpg` (cada cultivo de costado a la misma escala y desde arriba; sorgo y camelina en el visor),
  `bocetos/hoja_alturas_maiz.jpg` y `bocetos/hoja_alturas_sorgo.jpg` (sin alturas · opción 1 · opción 1 + 2, mirando el borde de cada
  macroambiente a ~120 m y ~25 m). Capturas: `dev/qa/cultivos_alturas.mjs`. Consola limpia en todas.

## Cultivos de servicio (pedido del dueño, 2026-12-24)
**CS + Soja** y **CS + Maíz**, cada uno debajo de su cultivo principal en el desplegable, con sangría (versión 20261252).
- `CULTIVOS.tipos.csSoja` / `csMaiz` llevan `base`: se dibuja el cultivo principal (misma etapa y altura) y, en el entresurco, el CS ya
  terminado: manto de paja rolada y algo de rebrote; en las paredes de borde, la paja al pie. De lejos el lote se ve más claro.
- Los tiles son 9 en total: 12 MB de GPU a 512² (antes, con 7, 9,3 MB). Mismos draws y triángulos que el cultivo sin CS.
- Tasas de carbono: `docs/carbono/PLAN.md`. El simulador de escorrentía no depende del cultivo elegido, tampoco del CS.
- Hoja: `entrega/hoja_cs_antes_despues.jpg`. QA: `dev/qa/cultivos_cs.mjs` (partes `panel`, `dibujo` y `carbono`).

## Archivos
- `js/cultivos/state.js` — estado `{ asignado, zonas }` y evento `"cultivos"` (agregado a `EVENTS`).
- `js/render/systems/cultivos.js` — malla, tiles pintados y shader. Registrado en `render/host.js`.
- `js/ui/cultivos-ui.js`, `#cultivos-panel`/`#btn-cultivos` en `index.html`, sección `CULTIVOS` de `css/style.css` — el panel.
- Sección `CULTIVOS` de `js/core/config.js` — todos los diales (colores, espaciados, vigor, huellas, viento, plantas por calidad).
- `js/debug/qa-api.js` — `__nav3d.cultivos.set({ zona1: "soja", … })`, `.state()`; números en `stats().instances.multi.cultivos`.
- Integración sin cambio de comportamiento: `export` de `getNoiseTex` (`ground.js`).
- QA: `dev/qa/cultivos.mjs` (antes/después) y `dev/qa/panel_cultivos.mjs` (panel a 4 anchos).

## Medido en la nube (campo sintético, SwiftShader, Alta, 2026-12-02)
| Vista | Sin cultivos | V1 / V2 | V3 |
|---|---|---|---|
| General (home) | 14 draws · 59 k tris | 15 draws · 173 k tris | igual que V2 (sin plantas por la altura) |
| Rasante en soja | 24 draws · 164 k tris | 25 draws · 278 k tris | 26 draws · 514 k tris (29 600 plantas, re-esparcido 27 ms) |
- Armado la primera vez que se asigna un cultivo: ~360 ms (malla con relieve ~330 ms + 4 tiles ~120 ms). Después, cambiar un cultivo = un uniform.
- GPU: 4 tiles de 512² con mipmaps ≈ 5,3 MB (Baja: 256²). Consola limpia en las tres variantes.
- Los fps los mide el dueño con `?fps` (SwiftShader no sirve para medir tiempos de frame).

Hojas: `bocetos/hoja_comparativa.jpg` (cada cultivo, rasante y cerca, V1 · V2 · V3), `bocetos/hoja_V1.jpg`, `hoja_V2.jpg`, `hoja_V3.jpg`
(media, cerca y rasante por cultivo) y `bocetos/hoja_general.jpg` (vista general y referencia sin cultivos).

## Rótulos (2026-12-09, pedido del dueño)
Conmutador "Rótulos de cultivos" en el panel de cultivos y "Rótulos de bandas" en Impacto en la Producción, como los "Rótulos de
ambientes" del simulador de carbono. Apagados al arrancar. Son HTML sobre el mapa (`js/ui/rotulos-mapa.js`): esquivan pisarse entre sí
y con los de carbono; si dos capas chocan, manda la del panel abierto.
- Cultivos: nombre del cultivo en el punto más adentro de cada lote del macroambiente (lotes de menos de 2 ha o del 20 % del mayor no
  llevan; tope 6 por macroambiente). Se calcula en `build()` sin triangular. Solo en el Paisaje Multifuncional.
- Bandas: rango de la banda en los lugares más holgados de cada banda (una pasada de chaflán sobre la grilla de distancia, un candidato
  por bloque de 300 m, separación 450 m, tope 8 por banda). Campo sintético: ~40 ms por escenario, dentro del cálculo de la capa.
- **Todos los fragmentos (dueño, 2026-12-24, versión 20261253):** quedaban sin rótulo los de menos del 20 % del mayor y del séptimo en
  adelante. Ahora lleva rótulo cada fragmento desde 0,5 ha.
- **Uno solo por fragmento (dueño, 2026-12-24, versión 20261254):** repetirlo cada 400 m cargaba la vista de lejos. Se muestra uno; al
  acercarse, si ese punto sale de la pantalla o queda tapado por el panel, el rótulo pasa a un lugar alternativo a la vista. Los fragmentos que en
  pantalla miden menos de 70 px no llevan rótulo hasta acercarse, salvo el mayor de cada macroambiente (versión 20261255: en la vista
  inicial del celular no quedaba ninguno). Diales:
  `CULTIVOS.rotulos`. Hoja: `entrega/hoja_rotulos_antes_despues.jpg` (izquierda, repetidos; derecha, uno por fragmento); QA `dev/qa/cultivos_rotulos.mjs`.
