// The maps: OpenFreeMap's tiles (docs/DATA_SOURCES.md §4, decision 7.3), drawn by MapLibre.

import type { AreaDots } from "./area-data";
import type { Polygon } from "./areas";
import type { KindColor } from "./kind";
import type { Theme } from "./theme";

/** OpenFreeMap's styles: positron by day, dark at night (night mode, decision F.16). Both
 *  answered 200 with a style JSON (dark on 2026-12-09, positron on 2026-12-16). */
const MAP_STYLE_URLS: Record<Theme, string> = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

/** The map style that goes with the page's theme. */
export function mapStyleUrl(theme: Theme): string {
  return MAP_STYLE_URLS[theme];
}

/** OpenFreeMap's credit. MapLibre shows it from the tiles' TileJSON; pages may quote it. */
export const MAP_ATTRIBUTION = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";
/** MapLibre's worker, copied into public/ when Next starts (next.config.ts). */
export const MAP_WORKER_PATH = "/maplibre-gl-worker.mjs";
/** What a map's region says to screen readers, and after "Map unavailable." if it can't
 * load: where else the same thing is. A results map repeats the list; a place page has no
 * list, but its OpenStreetMap link opens the spot on a full map. */
export const RESULTS_MAP_ALT = "The same places are in the list.";
export const PLACE_MAP_ALT = "The link below the map opens this spot on OpenStreetMap.";
/** A neighborhood's map has a dot for each place its lists hold. */
export const AREA_MAP_ALT = "The same places are in the lists on this page.";
/** Half the side of the box drawn around a single point, in degrees (about 450 m). */
export const ONE_POINT_PAD_DEG = 0.004;

export type LatLon = { lat: number; lon: number };
export type Bounds = [[number, number], [number, number]]; // [[west, south], [east, north]]

/** The box around the points (finite ones only); null for none; one spot gets padded. */
export function boundsFor(points: LatLon[]): Bounds | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    w = Math.min(w, p.lon);
    e = Math.max(e, p.lon);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  if (w === Infinity) return null;
  if (w === e && s === n) {
    return [
      [w - ONE_POINT_PAD_DEG, s - ONE_POINT_PAD_DEG],
      [e + ONE_POINT_PAD_DEG, n + ONE_POINT_PAD_DEG],
    ];
  }
  return [
    [w, s],
    [e, n],
  ];
}

type Shapes = { type: "FeatureCollection"; features: Shape[] };
type Shape = {
  type: "Feature";
  properties: { color?: string };
  geometry:
    | { type: "MultiPolygon"; coordinates: [number, number][][][] }
    | { type: "MultiPoint"; coordinates: [number, number][] };
};

/** A neighborhood's outline and its places' dots as GeoJSON, each dot in its kind's color. */
export function areaShapes(
  polygons: Polygon[],
  dots: AreaDots,
  colorOf: (kind: KindColor) => string,
): { outline: Shapes; dots: Shapes } {
  const rings = polygons.map((p) => [p.outer, ...p.inner]);
  return {
    outline: {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: rings } }],
    },
    dots: {
      type: "FeatureCollection",
      features: (Object.keys(dots) as KindColor[]).map((kind) => ({
        type: "Feature",
        properties: { color: colorOf(kind) },
        geometry: { type: "MultiPoint", coordinates: dots[kind] ?? [] },
      })),
    },
  };
}

/** OpenStreetMap's form for a new note at the point (decision F.29), which works without an account
 *  up to its limit for them. The form of the address was read on 2026-12-21 in the site's own code
 *  (openstreetmap-website: config/routes.rb, index_modules/new_note.js); adding a note is off when
 *  the map is zoomed out, so it opens close in. */
export function osmNoteUrl(lat: number, lon: number): string {
  const a = lat.toFixed(5);
  const b = lon.toFixed(5);
  return `https://www.openstreetmap.org/note/new?lat=${a}&lon=${b}#map=19/${a}/${b}`;
}

/** The page of an OpenStreetMap record ("node/123"), or null for anything else. */
export function osmRecordUrl(record: string | null): string | null {
  return record && /^(node|way|relation)\/\d+$/.test(record) ? `https://www.openstreetmap.org/${record}` : null;
}

/** The point on openstreetmap.org, with a marker. */
export function osmPinUrl(lat: number, lon: number): string {
  const a = lat.toFixed(5);
  const b = lon.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${a}&mlon=${b}#map=18/${a}/${b}`;
}
