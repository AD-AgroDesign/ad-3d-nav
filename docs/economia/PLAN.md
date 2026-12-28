# Programa "Simulador económico" (la marea) — plan

> Hermano de `docs/carbono/` y `docs/poliniz/`. Reglas permanentes: `/CLAUDE.md`.
> Repo PÚBLICO: acá no se nombra ningún estudio, fuente, campo ni investigador, y no se suben capturas de campos reales.
> Se prueba con el campo sintético (`?fixture=demo_relieve`).

## Qué muestra
El campo se levanta como un **relieve económico** y una **marea** lo va tapando. Se comparan dos alturas, las dos en qq/ha:
- **El bloque:** cuánto rinde cada lugar (no es la topografía).
- **La marea:** el **rinde de indiferencia** = costos ÷ precio, igual en todo el campo. Lo que asoma gana (dorado); lo que queda abajo
  no cubre sus costos (violeta). Naturaleza y otros usos quedan fuera de la cuenta.

Bajar el precio o subir los costos levanta la marea. El Paisaje Actual y el Multifuncional se comparan con la misma marea.

## Decisiones del dueño (2026-12-28)
| Tema | Decisión |
|---|---|
| Dibujo | Propuesta A de tres (relieve económico) con regla vertical en qq/ha. |
| Término | "Rinde de indiferencia". No se usa "empate". |
| Regla ampliada | A demanda: aparece solo al tocar el bastón de la esquina. |
| Postes | Como en polinizadores y carbono: uno sigue al mouse y el clic deja fijos hasta 3. |
| Naturaleza cercana | Hasta +20 % de rinde junto a parches y corredores, hasta 200 m. Valor teórico. |
| Botón | El signo $ dentro de un círculo, de la familia de la C (carbono) y la T (custodia). |
| Publicación | Rama de preview `claude/staging`. |

## Modelo (`js/economia/model.js`; valores en `ECONOMIA` de `js/core/config.js`)
Todo es **teórico**: no hay datos de rinde ni de costos de ningún campo.
- **Rinde** = promedio × (0,45 + 0,55 × productividad ÷ productividad media), con un promedio de 35 qq/ha, acotado a la regla (16 a 48).
- **Productividad**, por orden:
  1. `potencial.json`, si está en la misma carpeta privada que el GeoJSON multifuncional. No se usan las celdas a menos de 20 m de lo no
     agrícola (el píxel del satélite mezcla dos cosas); se completan con las vecinas.
  2. Si no hay archivo, los macroambientes del diseño (1,10 / 1,00 / 0,86), con el borde suavizado.
  El panel dice cuál de los dos se está usando.
- **Rinde de indiferencia** = (insumos y labores 18 + alquiler 10) ÷ precio relativo = 28 qq/ha de referencia.
- **Naturaleza cercana** (solo Multifuncional): aumento = 20 % × (1 − distancia ÷ 200 m), cero desde los 200 m. El rinde de base ya trae el
  efecto de la naturaleza que existe hoy, así que se aplica (1 + aumento del diseño) ÷ (1 + aumento actual). Tiene interruptor propio.
- **Resultado** = suma de (rinde − indiferencia) de las hectáreas agrícolas. Las que pasan a naturaleza dejan de rendir y de tener costos.

### Límites que hay que decir
- Las zonas flojas pueden haber sido elegidas para la naturaleza con esa misma productividad: que el diseño ocupe tierra de menor rinde es
  una consecuencia del método, no un descubrimiento del simulador. Por eso el panel lo muestra solo como dato.
- La productividad satelital sin corregir no es del todo comparable entre lotes con cultivos distintos.
- El aumento por naturaleza cercana depende del cultivo y no está incluido con distinción por cultivo.
- No se cuentan la implantación de la naturaleza ni un alquiler que se siga pagando por ella.

## Archivo `potencial.json`
Grilla regular en lon/lat, un byte por celda: `{ "formato": 1, "W", "H", "lon0", "lat0", "dlon", "dlat", "valores" }`. `lon0/lat0` es el
centro de la primera celda (esquina noroeste, con `dlat` negativo) y `valores` es base64 de W × H bytes por filas: 0..250 = 0..1; 255 = sin dato.
Vive en el bucket privado: **nunca en este repo**.

## Piezas
| Archivo | Qué hace |
|---|---|
| `js/economia/model.js`, `state.js` | Cálculo puro y estado (evento `economia`) |
| `js/render/systems/economia.js` | Relieve, marea, transiciones y lectura por píxel |
| `js/ui/economia-ui.js` | Panel, botón, mouse y táctil |
| `js/ui/economia-regla.js` | Bastón, regla ampliada y postes |
| `dev/test/economia.test.mjs`, `dev/qa/economia.mjs` | Pruebas del modelo y recorrido con capturas |

Excluyente con polinizadores, carbono y custodia. Al arrancar el tour se apaga.

## Ideas para más adelante
Sequía (baja el bloque en vez de subir la marea), costo por distancia, costo de implantación, aumento por cultivo.
