import type { City, LatLon } from "./types";

export const KM_PER_DEG_LAT = 111.32;
const EARTH_RADIUS_KM = 6371.0088; // mean Earth radius (IUGG), as engine/ingest/merge.py

/** [min lon, min lat, max lon, max lat] */
export type Box = [number, number, number, number];

/** The city's bounding box grown by km on every side (engine.gazetteer.widened_bbox). */
export function widenedBox(city: City, km: number): Box {
  const [minLon, minLat, maxLon, maxLat] = city.bbox;
  const dLat = km / KM_PER_DEG_LAT;
  const midLat = (minLat + maxLat) / 2;
  const dLon = km / (KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180));
  return [minLon - dLon, minLat - dLat, maxLon + dLon, maxLat + dLat];
}

/** The box reaching km from p on every side. */
export function boxAround(p: LatLon, km: number): Box {
  const dLat = km / KM_PER_DEG_LAT;
  const dLon = km / (KM_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180));
  return [p.lon - dLon, p.lat - dLat, p.lon + dLon, p.lat + dLat];
}

export function inBox(p: LatLon, box: Box): boolean {
  return p.lon >= box[0] && p.lon <= box[2] && p.lat >= box[1] && p.lat <= box[3];
}

export function haversineKm(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}
