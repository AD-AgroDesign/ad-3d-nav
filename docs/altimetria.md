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
     árboles de Three quedarían flotando).
2. **`js/terrain/altimetria.js`**: si el campo trae `altimetria` (ruta del manifest), firma las URLs de las teselas y registra el
   protocolo `adalt://` en MapLibre: tesela parchada si existe, si no la de AWS.
3. **`js/terrain/terrain.js`**: la fuente `raster-dem` (malla + hillshade) y `loadHeightfield` (Three) usan esa misma fuente,
   así la alineación de ±0,05 m del spike A6-1 se mantiene sin tocar ningún sistema de render. Si algo falla, el campo sigue con
   el SRTM (aviso en consola). `?altimetria=0` la apaga para comparar. Con `?debug`/`?qa`: `window.__terrain.altimetria`.

## Contrato del manifest (`formato: 1`)
```json
{ "formato": 1, "campo": "<id>", "z": 13, "zmin": 8, "encoding": "terrarium",
  "tiles": ["13/x/y", "12/x/y", "…"], "offsetM": -2.7, "fuente": "AgroDesign · curvas de nivel 0,20 m",
  "generado": "AAAA-MM-DD", "stats": { "desvioResidualCurvas": 0.9, "desvioResidualSrtm": 2.4, "…": 0 } }
```
Las teselas viven al lado del manifest: `<carpeta>/<z>/<x>/<y>.png`. ~1 MB y 11–17 teselas por campo.

## Uso (local)
```bash
python3 tools/altimetria.py <curvas.gpkg> --validar
python3 tools/altimetria.py <curvas.gpkg> --out data/altimetria/<campo> --qc
```
En `data/campos.local.json`, agregar al campo `"altimetria": "altimetria/<campo>/manifest.json"` y abrir `?local&campo=<campo>`.

**Son datos de cliente**: la salida va a `data/` (ignorado por git) o al bucket privado `gis3d`. Nunca al repo.

## Pendiente para producción (decisión del dueño)
- Columna `nav3d_altimetria` en la tabla `campos` + leerla en `auth.js` (`afterLogin`) + subir las teselas al bucket `gis3d`.
  Toca el modelo de acceso: no se hace sin pedido explícito.
- Regla de "campo llano" (`A6_TERRAIN.auto`, y la disponibilidad del simulador en `docs/hidro/MODELO.md §4`): sus umbrales
  (2,7 m / 2,5 %) miden lo que el SRTM puede resolver. Con altimetría precisa el relieve real de estos campos da 0,5–0,9 m:
  habría que habilitar el simulador por fuente del dato, no por esos umbrales.
- Exageración vertical por campo (`A6_TERRAIN.campos[id].exag`): con 3–15 m de desnivel en kilómetros, a escala 1 el relieve
  casi no se ve en 3D (sí en el hillshade y en el agua). Decisión visual del dueño.
- Si el equipo técnico tiene el DEM raster original de donde salieron las curvas, conviene usarlo directo en vez de
  reconstruirlo desde las curvas.
