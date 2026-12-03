# Fuentes de modelo de terreno (DEM) y el simulador en campos llanos

Estado: **decidido en parte** (2026-12-03). No cambia nada del código todavía. Es un estudio aparte: los documentos del
simulador (`docs/hidro/`) no se tocaron en esta rama; si se adopta el criterio de abajo, se anota allá.

Decisiones del dueño (2026-12-03):
- Los clientes **no tienen altimetría propia** (RTK, dron) o no está al alcance. Las fuentes a explorar son las públicas de
  alta resolución (IGN 5 m, provinciales) y, si hace falta, un relevamiento propio con dron.
- **Sí** al cambio de criterio: el simulador se habilita si el campo tiene relieve con el DEM de hoy **o** si tiene cargado un
  DEM de alta resolución.
- Campos de referencia para probar las novedades: Monte Hermoso y Silesia (reales: se prueban con login, nunca en el repo).

## 1. El problema
Hoy el relieve y el simulador usan el DEM terrarium de AWS a z13. En Argentina ese dato viene casi todo del **SRTM de ~30 m**
(radar del año 2000). Tiene dos límites que en la pampa pesan más que en las sierras:

- **Ruido vertical de varios metros** (copas de árboles, galpones, artefactos del radar). En un campo llano el desnivel real
  entre una loma y un bajo puede ser de 1–3 m en un kilómetro: el ruido es tan grande como la señal.
- **Celda de ~30 m** (remuestreada a ~15 m en z13, pero sin información nueva): no ve canales, bordos, caminos elevados ni
  las microdepresiones que deciden adónde va el agua en la llanura.

Por eso el plan del simulador (`docs/hidro/MODELO.md §4`) deshabilita el simulador en campos llanos: con SRTM el resultado sería ruido del DEM.
**Achicar el área del mapa no agrega detalle**: el detalle lo da el dato.

## 2. Fuentes posibles, de menor a mayor resolución

| Fuente | Resolución | Precisión vertical | Cobertura | Licencia | Sirve para llanura |
|---|---|---|---|---|---|
| SRTM vía terrarium AWS (lo de hoy) | ~30 m | varios m | global | libre (ya aprobado) | no |
| IGN MDE-Ar v2.1 | 30 m | ~2 m | todo el país | libre, descarga del IGN | apenas mejor que SRTM |
| Copernicus GLO-30 | 30 m | ~2–4 m | global | libre, también para uso comercial (con atribución) | marginal; es de superficie (incluye montes y galpones) |
| FABDEM (GLO-30 sin árboles ni edificios) | 30 m | algo mejor que GLO-30 | global | **CC BY-NC-SA: no comercial** salvo licencia paga de Fathom | marginal, y con traba de licencia |
| IGN MDE aerofotogramétrico 5 m | 5 m | submétrica | **parcial** (vuelos 2011–2016) | consultar al IGN | sí, donde haya cobertura |
| Relevamientos provinciales (p. ej. IDECOR, MDE 5 m en Córdoba) | 5 m o menos | submétrica | provincial, parcial | según la provincia | sí, donde haya cobertura |
| **Altimetría RTK de la maquinaria** (sembradora, pulverizadora o cosechadora con RTK) | pasadas cada 10–40 m, se interpolan a 2–5 m | **2–5 cm** | el lote del cliente | dato del cliente | **sí: es la mejor fuente para llanura** |
| Vuelo de dron (fotogrametría) | 5–20 cm | 3–10 cm (con puntos de control) | el lote + margen | dato propio | sí (en lote con cultivo, mide la superficie del cultivo) |
| LiDAR (avión o dron) | < 1 m | < 10 cm | lo que se vuele | dato propio | sí, el mejor, pero el más caro |

Las precisiones de RTK, dron y LiDAR son valores típicos y orientativos: hay que verificarlas con el dato de cada campo.

Conclusiones:
- **Ningún DEM global de 30 m resuelve la llanura.** Cambiar SRTM por Copernicus mejora poco y no habilita el simulador en la pampa.
- Para la pampa, el camino realista es **dato propio del campo**: altimetría RTK que muchos productores ya tienen en sus
  archivos de siembra o cosecha, un vuelo de dron, o el 5 m del IGN o de la provincia donde exista.
- Ese dato es del cliente: va al bucket privado (`gis3d`) junto al GeoJSON y se baja con URL firmada. Nunca al repo.

## 3. Qué cambiaría en el simulador para campos llanos
Con un DEM de cm en un campo llano, el agua casi no "corre": se **junta**. La pregunta útil del productor no es tanto
"a qué velocidad baja" sino "**dónde se encharca, hacia dónde drena y qué parte del lote aporta a cada bajo**". El modelo de
`MODELO.md` (`docs/hidro/MODELO.md`) ya calcula casi todo eso:

- **Encharcamiento** = el relleno de depresiones (`F − H`, paso 1) que hoy se usa solo para drenar: es la lámina que
  quedaría en cada bajo sin salida. En llanura es la vista más importante.
- **Cuencas de aporte** a cada bajo (la acumulación del paso 7).
- **Velocidad**: sigue valiendo, con valores bajos; los corredores de pasto se lucen igual frenando la lámina.

Cambios propuestos (a decidir):
1. **Disponibilidad por calidad del dato, no solo por relieve**: el simulador se habilita si el campo tiene relieve con SRTM
   (como hoy) **o** si tiene un DEM propio de alta resolución cargado. Con SRTM en llanura sigue deshabilitado.
2. **DEM propio por campo** en el bucket privado (GeoTIFF convertido a teselas terrarium o a una grilla binaria), con una
   herramienta en `tools/` que lo prepare desde el archivo del cliente. Lo usa también el relieve del visor, no solo el
   simulador: el campo se ve con su relieve real.
3. **Celda más fina en el cálculo** (5 m en vez de ~15 m) solo sobre el lote + margen chico; con margen de cuenca de 1,5 km a
   5 m la grilla crece mucho, así que afuera del lote se completa con SRTM.
4. **Vista "Encharcamiento"** (o que "Agua natural" muestre también la lámina de los bajos).

Esto se cruza con la "maqueta" del lote (malla propia, armada de antemano): las dos piden el mismo flujo de "preparar el
terreno de cada campo y subirlo al bucket privado". Conviene diseñarlas juntas.

## Fuentes consultadas
- IGN: [Nuevos Modelos Digitales de Elevaciones](https://www.ign.gob.ar/content/nuevos-modelos-digitales-de-elevaciones-para-la-rep%C3%BAblica-argentina), [Consultas frecuentes](https://www.ign.gob.ar/NuestrasActividades/Geodesia/ModeloDigitalElevaciones/faq), [Informe MDE-Ar 30 m](https://www.ign.gob.ar/archivos/Informe_MDE-Ar_30m.pdf)
- IDECOR: [MDE 5 m](https://www.idecor.gob.ar/te-invitamos-a-utilizar-el-mde-5m/)
- Copernicus: [COP-DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM), [licencia GLO-30](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)
- FABDEM: [licencia (Fathom)](https://www.fathom.global/insight/fabdem-download/)
- Llanura bonaerense: [ajuste de cotas en un DEM de la cuenca del Salado (CIC)](https://digital.cic.gba.gob.ar/server/api/core/bitstreams/6b0d871f-db36-4b14-8320-35a432197906/content)
