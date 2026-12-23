// The neighborhoods and towns with a page (decision F.32): their outlines (config/areas.json,
// written by `engine areas build`) and which one a place is in. No place has its area stored:
// areaAt decides from its position, for lists, counts and place pages alike, so they agree and
// each place is in one area at most.

import areasJson from "../../../config/areas.json";

import type { Kind } from "./kind";

export type Ring = [number, number][]; // [lon, lat], closed
export type Polygon = { outer: Ring; inner: Ring[] };
export type AreaKind = "neighborhood" | "town";
export type AreaPage = {
  slug: string;
  name: string;
  kind: AreaKind;
  partial: boolean; // the data covers only part of it
  polygons: Polygon[];
};
export type Box = { south: number; west: number; north: number; east: number };

/** How far outside every outline a place still goes with the nearest: ten of Boston's stand on
 *  piers, up to 59 m out, and simplified outlines leave gaps of a few meters. */
const NEAR_M = 100;
const M_PER_DEG = 111_320;

/** Biggest first, by places when the file was written. */
export const AREAS = (areasJson.cities.boston as unknown as AreaPage[]).map((a) => ({ ...a, box: boxOf(a.polygons) }));

const BY_SLUG = new Map(AREAS.map((a) => [a.slug, a]));

function boxOf(polygons: Polygon[]): Box {
  const points = polygons.flatMap((p) => p.outer);
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return { south: Math.min(...lats), west: Math.min(...lons), north: Math.max(...lats), east: Math.max(...lons) };
}

export function areaBySlug(slug: string): (typeof AREAS)[number] | null {
  return BY_SLUG.get(slug) ?? null;
}

export function areasOf(kind: AreaKind): AreaPage[] {
  return AREAS.filter((a) => a.kind === kind);
}

/** A box grown by the distance a place may be outside its area's outline. */
export function searchBox({ south, west, north, east }: Box): Box {
  const lat = NEAR_M / M_PER_DEG;
  const lon = lat / Math.cos((north * Math.PI) / 180);
  return { south: south - lat, west: west - lon, north: north + lat, east: east + lon };
}

function within(b: Box, lat: number, lon: number): boolean {
  return lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
}

/** Ray casting. */
function inRing(ring: Ring, lat: number, lon: number): boolean {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[(i || ring.length) - 1];
    const [x2, y2] = ring[i];
    if (y1 > lat !== y2 > lat && lon < x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
  }
  return inside;
}

function inPolygons(polygons: Polygon[], lat: number, lon: number): boolean {
  return polygons.some((p) => inRing(p.outer, lat, lon) && !p.inner.some((hole) => inRing(hole, lat, lon)));
}

/** Meters from the point to the nearest side of an outline. */
export function nearestOutline(polygons: Polygon[], lat: number, lon: number): number {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const { outer } of polygons) {
    for (let i = 1; i < outer.length; i++) {
      const ax = (outer[i - 1][0] - lon) * kx;
      const ay = (outer[i - 1][1] - lat) * M_PER_DEG;
      const dx = (outer[i][0] - lon) * kx - ax;
      const dy = (outer[i][1] - lat) * M_PER_DEG - ay;
      const length = dx * dx + dy * dy;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** The area a point is in: the outline around it, or the nearest within NEAR_M; else null. */
export function areaAt(lat: number, lon: number): (typeof AREAS)[number] | null {
  const around = AREAS.find((a) => within(a.box, lat, lon) && inPolygons(a.polygons, lat, lon));
  if (around) return around;
  let best: (typeof AREAS)[number] | null = null;
  let bestM = NEAR_M;
  for (const a of AREAS) {
    if (!within(searchBox(a.box), lat, lon)) continue;
    const m = nearestOutline(a.polygons, lat, lon);
    if (m <= bestM) [best, bestM] = [a, m];
  }
  return best;
}

export type AreaList = { slug: string; label: string; kind: Kind | null }; // kind null: the travel guide's

/** The lists an area's page links to, in the order shown. */
export const AREA_LISTS: AreaList[] = [
  { slug: "restaurants", label: "Restaurants", kind: "restaurant" },
  { slug: "cafes", label: "Cafés", kind: "cafe" },
  { slug: "bars", label: "Bars", kind: "bar" },
  { slug: "pizza", label: "Pizza", kind: "pizza" },
  { slug: "bakeries", label: "Bakeries", kind: "bakery" },
  { slug: "fast-food", label: "Fast food", kind: "fastfood" },
  { slug: "desserts", label: "Desserts", kind: "dessert" },
  { slug: "travel-guide", label: "In the travel guide", kind: null },
];

/** The area the build makes a page for: none, so it makes a 404 without the database. */
export const BUILD_AREA = "not-an-area";

/** The list and page an address names (/neighborhoods/<area>/cafes/2); null for any other spelling,
 *  so each page has one address. */
export function listFromPath(path: string[]): { list: string; page: number } | null {
  const [list, page, ...rest] = path;
  if (!AREA_LISTS.some((l) => l.slug === list) || rest.length > 0) return null;
  if (page === undefined) return { list, page: 1 };
  return /^([2-9]|[1-9]\d{1,2})$/.test(page) ? { list, page: Number(page) } : null;
}

/** /neighborhoods, an area's page, or a page of one of its lists; a list's first page has no number. */
export function areaPath(slug?: string, list?: string, page = 1): string {
  return ["/neighborhoods", slug, list, page > 1 ? page : null].filter(Boolean).join("/");
}

/** Where an area's search box leads: app/neighborhoods/[area]/find/route.ts. */
export function areaSearchPath(slug: string): string {
  return `${areaPath(slug)}/find`;
}

/** What a page of a town the data covers only in part says beside its number of places. */
export function partialNote(area: AreaPage): string | null {
  return area.partial ? `The site covers only part of ${area.name}, so some of its places may be missing.` : null;
}

/** "the North End", "Back Bay": the name inside a sentence. */
export function inSentence({ name }: Pick<AreaPage, "name">): string {
  return /(^Seaport| End| District)$/.test(name) ? `the ${name}` : name;
}

/** A list's title: "Cafés in the North End", "The North End in the travel guide". */
export function listTitle(area: Pick<AreaPage, "name">, list: string): string {
  const found = AREA_LISTS.find((l) => l.slug === list);
  const where = inSentence(area);
  return found?.kind ? `${found.label} in ${where}` : `${where[0].toUpperCase()}${where.slice(1)} in the travel guide`;
}
