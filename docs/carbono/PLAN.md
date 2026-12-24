# Programa "Simulador de carbono" — plan

> Hermano de `docs/poliniz/` (mismos preceptos y mismo lenguaje visual). Reglas permanentes: `/CLAUDE.md`.
> Repo PÚBLICO: acá no se nombra ningún estudio, fuente, campo ni investigador (decisión del dueño, 2026-12-04).
> Se prueba solo con el campo sintético (`?fixture=demo_relieve`).

## Qué se construye
Una nube que sigue al mouse sobre el campo, como la de polinizadores. Larga **bolitas negras** (esferitas con brillo) y cada una
mira el ambiente donde nace:
- **Atrapa carbono** (monte, pasturas perennes, bajo, pastizal; macroambientes con maíz o trigo): la bolita cae desde arriba con
  un remolino y se hunde en el suelo.
- **Pierde carbono** (agricultura continua, soja, girasol, suelo desnudo): la bolita brota del suelo, sube y se la lleva el viento.
- **Sin intercambio** (agua, caminos, instalaciones): no nace nada.

Más bolitas por segundo = tasa más alta. Una nube a caballo entre dos ambientes muestra las dos cosas a la vez, y el aro del suelo se
pinta por sectores: **verde** donde atrapa, **terracota** donde pierde, neutro donde no hay intercambio. No está a escala; la UI dice
que es una simulación ilustrativa. Mensaje: **el diseño multifuncional convierte al campo en sumidero de carbono**.

## Decisiones del dueño (2026-12-04)
| Tema | Decisión |
|---|---|
| Unidad | t CO₂e/ha·año (t C × 44/12). |
| Fuente | No se menciona ningún estudio ni fuente. Tasas orientativas; se pueden exagerar. |
| Horizonte | Tasa fija de los primeros ~10 años (la etapa más rápida), sin saturación. El selector de años con carbono acumulado quedó como idea para más adelante. |
| Dibujo | Bolitas negras (no nube de humo), con brillo para que parezcan esferitas. Captura y emisión, todas negras. |
| Aros | Los de polinizadores, coloreados por sector según lo que hay debajo. |
| Convivencia | Excluyente con polinizadores: prender uno apaga el otro. |
| Rótulos de ambientes | Uno por tipo de ambiente (en su polígono más grande, en el punto más adentro), con interruptor en el panel, **apagado de arranque**. |
| Rótulo de la nube | Tasa media dentro de la nube + el ambiente que más ocupa ("+5,8 t CO₂e/ha·año · mayormente monte"). |
| Paisaje Actual | Los lotes agrícolas usan la tasa de agricultura continua, sin importar el cultivo. |
| Balance | Tarjeta (KPI) con el balance de todo el campo en los dos paisajes y lo que suma el diseño. |
| Botón | Opción A de tres: una C dentro de un círculo (como ©). |
| Publicación | Rama de preview `claude/staging`, como el resto. Producción la decide el equipo. |

**Barbecho (dueño, 2026-12-04):** "Sin cultivo" es el estado de arranque de todos los macroambientes; tomado como barbecho, el balance
de arranque daba al Multifuncional peor que al Actual (−589 contra −470 t CO₂e). Quedó así: sin cultivo elegido = la misma agricultura
continua del Paisaje Actual (arranque −267 contra −470), y el barbecho es una **opción propia del desplegable de cultivos** (textura
de suelo con rastrojo en hileras, `CULTIVOS.tipos.barbecho`), con −0,5 t C/ha/año.

## Tasas (CARBONO en `js/core/config.js`; orientativas)
| Ambiente | t C/ha/año | t CO₂e/ha·año |
|---|---|---|
| Parche o corredor leñoso (monte) | +2,0 | +7,3 |
| Parche o corredor herbáceo (pastura perenne) | +0,9 | +3,3 |
| Bajo en recuperación | +0,6 | +2,2 |
| Ganadería (pastizal) | +0,3 | +1,1 |
| Lote agrícola (agricultura continua) y macroambiente sin cultivo | −0,3 | −1,1 |
| Macroambiente con maíz / trigo | +0,2 / +0,1 | +0,7 / +0,4 |
| Macroambiente con girasol / soja | −0,1 / −0,2 | −0,4 / −0,7 |
| Macroambiente con CS + maíz / CS + soja (provisorias) | +0,5 / +0,1 | +1,8 / +0,4 |
| Macroambiente en barbecho | −0,5 | −1,8 |
| Suelo desnudo | −0,6 | −2,2 |
| Agua, caminos, instalaciones, otros | 0 | sin bolitas |

**Cultivos de servicio (2026-12-24):** la tasa del cultivo principal + 0,3 t C/ha/año (+1,1 t CO₂e), igual para soja y maíz. El orden de
magnitud publicado va de 0,2 a 0,5; no hay una diferencia firme entre cultivos principales. Provisoria, a confirmar con el equipo técnico.
Campo sintético, maíz en zona1 y soja en zona2 y zona3: balance Multifuncional +102 → +584 t CO₂e/año al sumar el CS.

Macroambientes × lluvia: mayor PP ×1,2 · intermedia ×1 · menor PP ×0,8.
Flujo: `intentosPorSeg` (70) por nube, cada intento prospera con `(|tasa| / 7,3)^0,5`: el lote agrícola igual se ve.

## Código
| Archivo | Qué |
|---|---|
| `js/carbono/model.js` | tasas, nombres, flujo, balance, punto interior para rótulos (sin Three ni DOM; tests en `dev/test/carbono.test.mjs`) |
| `js/carbono/state.js` | estado `{ on, status, cursor, anchors, rotulos, ambientes, balance, ha, etiquetas }` y evento `"carbono"` |
| `js/render/systems/carbono.js` | grilla de ambientes por paisaje, nubes, bolitas (InstancedMesh, esferitas en el shader), aros por sector, relieve vivo, idleDriver |
| `js/ui/carbono-ui.js` | panel, tarjeta de balance, tasas por ambiente, interacción mouse/táctil (calcada de polinizadores), rótulos |
| `index.html`, `css/style.css` (sección `CARBONO`) | botón y panel; regla ≤ 360 px de la barra (10 botones) |
| Compartidos | `biodiv/distance.js` (exporta `fillPoly`), `map/interact.js` (sin popups con el simulador prendido), `events.js`, `host.js`, `app.js`, `qa-api.js` |

El código de polinizadores no se tocó (quedó cerrado): la exclusión se hace desde `carbono-ui.js`, escuchando su evento.
Costo cero apagado: no calcula ni dibuja nada hasta que se prende por primera vez.

## Fases
| Fase | Qué | Estado |
|---|---|---|
| C1 | Nube, bolitas que caen o salen, aros por sector, anclas, panel con balance y tasas, rótulos de nube y de ambientes, celular, excluyente con polinizadores | **en staging** |
| C2 | Opción "Barbecho" en el desplegable de cultivos (textura y tasa propias). Con barbecho en zona1, maíz en zona2 y soja en zona3: balance Multifuncional +9 t CO₂e/año | **en staging** |
| C3 | **Modo continuo** (pedido del dueño, 2026-12-10): "Modo bolitas \| Modo continuo" debajo del interruptor. Misma nube que las bolitas (sigue al mouse, hasta 3 anclas); adentro, el suelo pintado con la tasa, vectores animados y copos de CO₂ sobre lo que pierde | **listo para staging**, esperando el OK del dueño |

### C3 · Modo continuo
Bocetos A y B del modo pintado en todo el campo (`docs/carbono/bocetos/hoja_comparativa.jpg`): el dueño eligió **B** (paleta natural,
corrientes curvas, cúmulos) y pidió que funcione **dentro de la nube**, como polinizadores y las bolitas, no en todo el campo a la vez
(2026-12-10). Así quedó (`docs/carbono/bocetos/c3_*`):
- La nube, el aro por sectores, las anclas, el arrastre y el rótulo son los del modo bolitas (`carbono.js`); en el modo continuo la nube
  deja de largar bolitas y `carbono-continuo.js` dibuja adentro:
  - **Suelo** pintado con la tasa (verde monte → crema → rojo ladrillo, en degradado), con el borde de la nube difuminado.
  - **Vectores** que nacen como las bolitas (`model.flujo`): los que atrapan bajan en remolino; los que pierden suben y se doblan con el viento.
    Más tasa = más largos, más altos y más rápidos.
  - **Copos de CO₂** sobre lo que pierde: cúmulos que crecen y suben arriba de los vectores. Con la nube quieta, la región se va cubriendo
    (hasta `maxPorNube`); al moverla, lo que quedó atrás se aleja con el viento y se deshace (vida 10–16 s, los últimos 4 s deshaciéndose; dueño 2026-12-10).
- Vectores y copos quedan en el mundo (dejan estela al deslizar la nube). Medidas en fracciones del radio de la nube: crecen con el zoom.
- El color usa referencias distintas para cada signo (+7,3 y −2,2 t CO₂e/ha·año: si no, el lote agrícola, −1,1, quedaría casi crema); el
  largo, la altura y la velocidad de los vectores usan la MISMA escala para los dos (√(|tasa|/7,3)).
- Diales: `CARBONO.continuo`. Draws: +3 sobre el modo bolitas por paisaje (suelo, vectores, copos). Paleta única para shader y leyenda: `carbono/paleta.js`.
QA: `node dev/qa/carbono_continuo.mjs --out out/carbono_continuo` (apagado, bolitas, nube quieta a 3/10/25 s, deslizándola con los cuadros
de la animación, tres anclas en el Multifuncional con maíz/soja/barbecho, panel).

### Modo mapa (dueño, 2026-12-14)
Tercer botón del conmutador "Bolitas | Continuo | Mapa", a la derecha de Continuo (sin la palabra "modo", como "Bandas | Continuo" de Impacto en la Producción; dueño 2026-12-14). Pinta **todo el campo** con el mismo suelo del modo
continuo (misma textura, paleta y escala, misma leyenda): un mapa de calor de la tasa, como el "Continuo" de Impacto en la Producción.
Por lo demás se comporta igual que el continuo: la nube con vectores y copos de CO₂ (dueño 2026-12-15: es la única diferencia). Cambiar los cultivos de los macroambientes recalcula la textura y el mapa cambia en vivo.
- Al elegirlo aparece **"Opacidad del mapa"** (deslizador calcado de "Opacidad de la capa" de Impacto en la Producción; 75 % de arranque,
  10–100 %), independiente de la "Opacidad del diseño". Estado: `carbono.opacidad` / `setOpacidad` (`carbono/state.js`).
- La nube sigue al mouse y se ancla igual que en los otros modos, con sus vectores y copos; no pinta su disco de suelo (ya está pintado).
- Render: `carbono-continuo.js` reutiliza la malla del suelo con `uT` (fundido del modo, `CARBONO.mapa.fundidoS`) y `uAT` (opacidad).
  Sin nube ni partículas no pide repintado en reposo. Draws: los mismos del continuo.
- "Rótulos de ambientes" en Mapa (dueño 2026-12-15): además del principal de cada ambiente, uno por mancha o franja del mismo ambiente
  (`CARBONO.mapa.rotulos`, método de los rótulos de bandas de Impacto en la Producción); los extra que se pisan con otro no se muestran.
  Después el dueño los pidió también en Bolitas y Continuo: rige en los tres modos. Campo sintético, Multifuncional: 9 → 35 rótulos (grilla +~60 ms al prender).
- **Cambio del 2026-12-15 (pedido del equipo):** Bolitas queda **oculto** en la UI (no se borró: botón con `hidden` en
  `ui/carbono-ui.js`; el modo de arranque pasa a ser "continuo"). El modo "continuo" se llama **"Nube"** en la UI (el id interno no
  cambia). En **Mapa** los vectores nacen en **todo el campo** según la tasa de cada ambiente (`CARBONO.mapa.vectores`: puntos parejos
  en pantalla proyectados al suelo, tamaño constante en pantalla) y la nube deja de largar vectores y copos: queda para leer la tasa
  (aro y rótulo). Sin copos de CO₂ en Mapa.
  Ajuste del mismo día (dueño: "algo insuficientes" y "tironea"): más y más grandes (`intentosPorSeg` 900 → 1300, `radioPx` 40 → 50).
  Tirones: `map.unproject` costaba ~0,2 ms por punto (≈ 20 por frame); ahora pantalla → suelo con la inversa de la matriz de la escena
  contra un plano a la altura media del campo, y los buffers de instancias se compactan sin arrays nuevos y se suben solo al cambiar
  (y solo el tramo usado). SwiftShader con 10× intentos: ~270 → ~18 ms de CPU por frame del sistema (`stats().carbonoContinuo.cpuMs`).
- **Contraste de las flechitas (dueño, 2026-12-16):** con la paleta del suelo, a veces se pierden contra el suelo del mismo color.
  Propuestas en `CARBONO.continuo.vectores.estilos` (0 Actual, 1 Claras con contorno, 2 Oscuras con halo, 3 Blancas y humo: colores
  fijos que no dependen del suelo, más anchas, filo de contraste y cola más visible). Se prueban en staging con `?flechas=N`. Hoja:
  `docs/carbono/bocetos/c4_flechas_estilos.jpg` (`node dev/qa/carbono_flechas.mjs`). De arranque: la 12 (ver abajo).
  Segunda tanda (dueño: "más cerca de la 2", pero con un color para atrapa y otro para pierde): 4 Verde oscuro y bordó, 5 Verde y
  bordó con halo teñido (menta / rosado), 6 Verde intenso y carmín; hoja `c4_flechas_estilos_2.jpg` (también sobre suelo rojo de barbecho).
  Tercera tanda, sobre la 5, para que la emisión se lea también sobre el rojo del barbecho (el filo ahora puede ser distinto para
  atrapa y pierde: `bordePx: [atrapa, pierde]`): 7 Bordó con halo grueso, 8 Vino con halo rosado, 9 Bordó con halo crema; hoja
  `c4_flechas_estilos_3.jpg` (con un detalle del rojo a tamaño real).
  Ojo: en la versión 20261247 un comentario mal puesto dejó sin aplicar `cola` y `alfaBorde` de cada estilo (quedaban 1,1 y 0,6, los de
  la flechita actual): la hoja 3 y lo que se vio en staging con 5 y 7–9 tenían el desvanecido de antes y el halo más tenue. Corregido.
  Cuarta tanda (dueño: más finas, más largas, con el desvanecido de antes y halos apenas visibles; emisión amarilla o naranja con halo
  apenas más oscuro; `largoK` alarga la cola): 10 Delicadas verde y bordó, 11 verde y amarillo, 12 verde y ámbar; hoja `c4_flechas_estilos_4.jpg`.
  **Elegida por el dueño (2026-12-16): la 12, "Delicadas: verde y ámbar"**, de arranque en Nube y en Mapa. Las demás siguen con `?flechas=N`.
  En Nube se mantiene la densidad de antes (dueño): la cola más larga hace vivir más a cada vector, y se compensa la probabilidad de nacer
  con la vida relativa (`densidadNube`). Arreglo: en Mapa, con el relieve apagado (a mano o por fluidez) las flechitas nacían fuera de
  cuadro: el plano de muestreo y la escala usaban la altura del relieve completo; ahora restan `lowAt` (relieve vivo).
  Después el dueño pidió menos flechitas en Nube (se veía cargada): `CARBONO.continuo.vectores.intentosPorSeg` 110 → 75 (−32 %). Mapa no cambia.
QA: `node dev/qa/carbono_mapa.mjs --out out/carbono_mapa` (antes = continuo con la nube, después = mapa, en los dos paisajes; maíz y
barbecho en los macroambientes; opacidad 30 % y 100 %; panel en los tres modos y clic real en el botón y el deslizador).

## QA
`node dev/qa/carbono.mjs --out out/carbono` (con el repo servido en :8080): campo sintético apagado/prendido con la nube sobre el
monte y sobre el lote (Actual), en el borde de una pastura y sobre un macroambiente sin cultivo y con maíz (Multifuncional), el
rasante y tres anclas con los rótulos de ambientes; `medidas.json` trae tasa, ambiente, bolitas, balance y draws. Entrega C1:
`docs/carbono/entrega/`.
Medido (SwiftShader, 1280×720): +2 draws prendido (bolitas + aro por nube), 0 apagado; grilla de los dos paisajes ~20 ms.
Balance del campo sintético: Actual −470 · Multifuncional −267 sin cultivos (+203 el diseño) · con maíz en zona1 y soja en zona2 +60.
Barra superior: sin desbordes ni solapes de 320 a 1440 px. Táctil (Pixel 7 emulado): un toque pone la nube, tocarla la ancla.
Helpers: `__nav3d.carbono.set(on)`, `.cursor([lng, lat])`, `.anchor([lng, lat])`, `.ambientes(on)`, `.state()`.
