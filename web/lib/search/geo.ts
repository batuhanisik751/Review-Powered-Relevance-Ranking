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

/** Degrees a radius box is snapped out to (about 1.1 km of latitude). */
export const RADIUS_GRID_DEG = 0.01;

/**
 * The box reaching km from p, snapped outward to the RADIUS_GRID_DEG grid. Candidate
 * queries carry this box, never the exact location; the exact distance is checked after.
 */
export function radiusBox(p: LatLon, km: number): Box {
  const steps = 1 / RADIUS_GRID_DEG;
  const [minLon, minLat, maxLon, maxLat] = boxAround(p, km);
  return [
    Math.floor(minLon * steps) / steps,
    Math.floor(minLat * steps) / steps,
    Math.ceil(maxLon * steps) / steps,
    Math.ceil(maxLat * steps) / steps,
  ];
}

/** The part of a inside b (min above max when they don't overlap: nothing is inside). */
export function intersectBoxes(a: Box, b: Box): Box {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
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
