# Altimetría precisa del campo (prototipo, 2026-12)

## Por qué
En los campos llanos el relieve del visor sale del SRTM (Terrain Tiles de AWS, ~30 m). Ahí el SRTM tiene **más ruido que
relieve**: 1,5–2,5 m de desvío contra 0,5–1 m de relieve real del lote, y mide la **copa** de los montes (+2 a +8 m sobre el
suelo). Resultado: el campo se ve moteado, los montes aparecen como lomas y el simulador de escorrentía haría rodear al agua
"cerros" que son árboles.

Cuando AgroDesign tiene altimetría propia del campo (curvas de nivel cada 0,20 m), se la cose sobre el SRTM.

## Cómo funciona
1. **`tools/altimetria.py`** (offline, Python: numpy, scipy, pyproj, shapely, pillow) lee el GeoPackage del campo (capa de
   líneas con `ZLEVEL` + planimetría) y escribe teselas terrarium **parchadas** + `manifest.json`:
   - interpolación armónica (Laplace) entre curvas sobre la grilla de píxeles del visor (z13, convención de esquina);
     validación cruzada (interpolando con la mitad de las curvas): RMSE ≈ 0,10 m con 0,40 m de equidistancia, mejor que TIN;
   - corrimiento vertical = mediana de (SRTM − curvas) fuera de montes e instalaciones (las curvas no vienen en EGM96);
   - banda de transición de 250 m fuera del campo hacia el SRTM;
   - pirámide z13 → z8 (con la vista alejada MapLibre pide zooms menores: sin pirámide la malla volvería al SRTM y los
     árboles de Three quedarían flotando);
   - opcional `--suavizar M`: suaviza el SRTM del entorno hasta M m del campo (mediana 5×5 + gaussiana leve), con fundido al SRTM
     crudo antes del borde de las teselas (sin escalones contra AWS). Con el campo preciso, el entorno crudo queda como "ruido
     alrededor de una isla lisa". Es cosmética, no dato medido: el manifest lo declara (`suavizadoM`). Medido con 1500 m: rugosidad
     del entorno −35/−45 %, pendiente p95 −55 %, cero cambio dentro del campo;
   - opcional `--exag N`: exageración vertical sugerida para el campo, en el manifest (queda en el bucket, no en el repo).
     Prioridad en el visor: `A6_TERRAIN.campos[id].exag` > manifest > `A6_TERRAIN.exaggeration`; `?exag=` (QA) manda.
2. **`js/terrain/altimetria.js`**: si el campo trae `altimetria` (ruta del manifest), firma las URLs de las teselas y registra el
   protocolo `adalt://` en MapLibre: tesela parchada si existe, si no la de AWS.
3. **`js/terrain/terrain.js`**: la fuente `raster-dem` (malla + hillshade) y `loadHeightfield` (Three) usan esa misma fuente,
   así la alineación de ±0,05 m del spike A6-1 se mantiene sin tocar ningún sistema de render. Si algo falla, el campo sigue con
   el SRTM (aviso en consola). `?altimetria=0` la apaga para comparar. Con `?debug`/`?qa`: `window.__terrain.altimetria`.

## Campos con relieve (ensayo 2026-12-14)
Ensayo sobre el campo sintético ondulado (`demo_relieve`, desvío 4,6 m, pendiente p95 3,8 %, parecido a los campos serranos):
terreno "verdadero" inventado (SRTM suavizado), curvas cada 0,20 m de ese terreno, esta herramienta y el motor del simulador.
- Superficie: en el campo, error 6–8 cm (SRTM 0,7–0,9 m), aunque en pendiente caen varias curvas por píxel (se promedian).
- Banda de transición: extender el borde del campo plano hacia afuera armaba un "collar" chato en pendiente (error 1,06 m en
  la banda, peor que el SRTM). Ahora la banda sigue la forma regional del SRTM (gaussiana de 120 m) corrida para empalmar con el
  borde: error 0,67–0,70 m, al nivel del SRTM. En los campos llanos solo cambia la banda (≤ 1 m en ~3 % de sus píxeles).
- Simulador: en relieve los ajustes de llanura casi no cambian el patrón (correlación 0,99 del log de la velocidad sobre el
  mismo terreno); bajan el agua rápida en los fondos de valle (el piso de pendiente 0,1 % deja ver que ahí es más lenta).
  Los charcos son los pozos que traen las curvas: si el relevamiento tiene muchos pozos chicos (vegetación, ruido), el
  simulador va a mostrar mucha agua quieta. La herramienta agrega pocos pozos propios (4 ha de 495 con 5 cm; 1 ha con 10 cm).
- Exageración: en campos con relieve no hace falta `--exag` (el relieve ya se ve).

## Picos falsos en el horizonte (2026-12-24)
Las teselas de AWS de zoom 12 o menor, que MapLibre usa para el terreno lejano, traen píxeles corruptos de cientos de metros: en el
horizonte se veían como una torre. `js/terrain/limpieza.js` los corrige al bajarlas, con y sin altimetría precisa. El zoom del campo (z13)
no se toca. Medido contra z13, 9 teselas por zona y zoom (z12 y z11): en la llanura, 17 píxeles con más de 60 m de error → 0; en las
sierras corrige una parte y no aplana cumbres. Costo del filtro: en Tandil baja 6 píxeles de lomas reales (z11, a más de 10 km de la cámara).

## Contrato del manifest (`formato: 1`)
```json
{ "formato": 1, "campo": "<id>", "z": 13, "zmin": 8, "encoding": "terrarium",
  "tiles": ["13/x/y", "12/x/y", "…"], "offsetM": -2.7, "exag": 2, "suavizadoM": 1500,
  "fuente": "AgroDesign · curvas de nivel 0,20 m",
  "generado": "AAAA-MM-DD", "stats": { "desvioResidualCurvas": 0.9, "desvioResidualSrtm": 2.4, "…": 0 } }
```
Las teselas viven al lado del manifest: `<carpeta>/<z>/<x>/<y>.png`. ~1 MB y 11–17 teselas por campo (~1,7 MB y 14–20 con `--suavizar 1500`).

## Uso (local)
```bash
python3 tools/altimetria.py <curvas.gpkg> --validar
python3 tools/altimetria.py <curvas.gpkg> --out data/altimetria/<campo> --qc [--suavizar 1500] [--exag 2]
```
En `data/campos.local.json`, agregar al campo `"altimetria": "altimetria/<campo>/manifest.json"` y abrir `?local&campo=<campo>`.

**Son datos de cliente**: la salida va a `data/` (ignorado por git) o al bucket privado `gis3d`. Nunca al repo.

## Campo sintético `demo_llano`
`python3 dev/fixtures/gen_demo_llano.py` inventa un campo de llanura al sur de Pehuajó (contorno, lotes, monte, casco, laguna y
curvas cada 0,20 m; la pendiente regional es la del SRTM del lugar para que empalme sin "diques"), arma un GeoPackage temporal
con el formato del equipo técnico, corre esta herramienta y deja todo en `fixtures/demo_llano/` (+ la entrada en
`fixtures/campos.fixture.json`). Se ve con `?fixture=demo_llano` (y `&altimetria=0` para compararlo con el SRTM).

## Pendiente para producción (decisión del dueño)
- ~~Columna, login y bucket~~ hecho (2026-12-14, pedido del dueño): columna `campos.nav3d_altimetria` (migración
  `campos_nav3d_altimetria`) con la ruta del manifest; `auth.js` la lee en `afterLogin` y firma las teselas en un pedido
  (`signedUrlsFor`). Los archivos van en `gis3d/<cliente_id>/<slug>/altimetria/`: la policy `gis3d_read_by_role` (primera
  carpeta = cliente) los cubre sin cambios. Se cargaron los tres campos de la prueba (`--suavizar 1500 --exag 2`).
  Para un campo nuevo: generar con la herramienta, subir la carpeta (sin `qc.png`) con una clave secreta temporal y
  `update campos set nav3d_altimetria = '<cliente_id>/<slug>/altimetria/manifest.json'`. Producción (`main`) no lee la columna.
- ~~Regla de "campo llano"~~ hecho en staging: el simulador se habilita por fuente del dato (`HIDRO.altimetria`, MODELO §4 y §8).
- Exageración vertical: con 3–15 m de desnivel en kilómetros, a escala 1 el relieve casi no se ve en 3D. Se probó ×2 (manifest)
  y ×10 (solo QA). Decisión visual del dueño.
- Si el equipo técnico tiene el DEM raster original de donde salieron las curvas, conviene usarlo directo en vez de
  reconstruirlo desde las curvas.
