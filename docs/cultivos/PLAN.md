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

## Etapa 2 — implementación definitiva (después de elegir)
Se queda solo la variante elegida; panel `#cultivos-panel` + botón `#btn-cultivos` (patrón de `ui/biodiv-ui.js` y
`ui/paneles-ui.js`); desplegable calcado de `ui/quality-dd.js`; nota ilustrativa; versión de caché nueva; merge a `claude/staging`
para que el equipo lo pruebe; PR a `main` solo con la aprobación del dueño.

Pendiente para "cantidades variables" de macroambientes: `classify()` de `js/map/data.js` hoy reconoce z1–z3; el panel ya lista
los que haya, pero z4+ necesita extender `classify` y `CLASS_META` (toca colores de la leyenda: decide el dueño).

## Archivos
- `js/cultivos/state.js` — estado `{ asignado, zonas }` y evento `"cultivos"` (agregado a `EVENTS`).
- `js/render/systems/cultivos.js` — malla, tiles pintados, shader, plantas cercanas (V3). Registrado en `render/host.js`.
- Sección `CULTIVOS` de `js/core/config.js` — todos los diales (colores, espaciados, vigor, huellas, viento, plantas por calidad).
- `js/debug/qa-api.js` — `__nav3d.cultivos.set({ zona1: "soja", … })`, `.state()`; números en `stats().instances.multi.cultivos`.
- Integraciones sin cambio de comportamiento: `export` de `getNoiseTex` (`ground.js`) y de `fillPoly` (`biodiv/distance.js`).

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
