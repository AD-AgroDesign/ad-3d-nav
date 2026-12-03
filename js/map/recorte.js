/* ============================================================
   Prueba de rendimiento: recorte del mapa alrededor del campo.
   SOLO con ?debug o ?qa: `?recorte=<metros>` limita el satélite (Esri) y el DEM (relieve y hillshade) a la caja del
   campo más ese margen. Afuera MapLibre no pide teselas ni arma malla de relieve con datos: se mide cuánto trabajo y
   cuánta red se ahorra frente al mapa completo de hoy. Sin el parámetro no cambia nada (recorteBounds() da null).
   Es un experimento para decidir; no es la "maqueta" (eso sería una malla propia del lote).
   ============================================================ */
import { params, state } from "../core/state.js?v=20261209";
import { mapStyle } from "./style.js?v=20261209";

const DBG = params.has("debug") || params.has("qa");

/* Caja [oeste, sur, este, norte] en grados = bbox del campo + margen en metros (o null si no hay recorte pedido). */
export function recorteBounds(bbox = state.bbox) {
  if (!DBG || !bbox || !params.has("recorte")) return null;
  const m = Math.max(0, parseFloat(params.get("recorte")) || 0);
  const lat = (bbox[0][1] + bbox[1][1]) / 2;
  const dLat = m / 111320, dLon = m / (111320 * Math.cos(lat * Math.PI / 180));
  return [bbox[0][0] - dLon, bbox[0][1] - dLat, bbox[1][0] + dLon, bbox[1][1] + dLat];
}

/* La fuente del satélite ya existe cuando se conoce el campo: se rehace con `bounds` (MapLibre no deja cambiarlo en
   caliente), igual que hace loadCampos() con el maxzoom. Se llama después de loadData() y antes de initTerrain();
   el DEM toma la misma caja en terrain.js (fuente()). */
export function aplicarRecorte(map) {
  const b = recorteBounds();
  if (!b || !map.getSource("esri")) return false;
  const prev = map.getSource("esri");
  const maxzoom = prev.maxzoom ?? mapStyle.sources.esri.maxzoom;
  map.removeLayer("satellite");
  map.removeSource("esri");
  map.addSource("esri", { ...mapStyle.sources.esri, maxzoom, bounds: b });
  map.addLayer({ id: "satellite", type: "raster", source: "esri" });
  console.info(`Prueba de recorte: satélite y DEM limitados a ±${params.get("recorte")} m del campo`, b);
  return true;
}
