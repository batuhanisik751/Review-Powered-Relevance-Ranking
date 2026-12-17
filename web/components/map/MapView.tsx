"use client";

// The MapLibre map itself. Loaded only in the browser (next/dynamic, ssr: false), so the
// tiles and the 1 MB library load only where a map is shown.

import "maplibre-gl/dist/maplibre-gl.css";

import { getVersion, Map as MapLibreMap, Marker, setWorkerUrl } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import type { KindColor } from "@/lib/site/kind";
import { boundsFor, type LatLon, MAP_WORKER_PATH, mapStyleUrl } from "@/lib/site/map";
import { currentTheme } from "@/lib/site/theme";
import { useTheme } from "@/lib/site/use-theme";

import { MapFrame } from "./MapFrame";

export type Pin = LatLon & { label: string; href?: string; kindColor?: KindColor };

type Props = { label: string; alt: string; pins: Pin[]; maxZoom?: number };

const FIT = { padding: 36 };

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A pin: the rank the list shows too, hidden from screen readers (the list has it all). */
function pinElement(pin: Pin): HTMLElement {
  const el = document.createElement(pin.href ? "a" : "span");
  el.className = "map-pin";
  el.textContent = pin.label;
  if (pin.kindColor) el.dataset.kindColor = pin.kindColor; // its ring (globals.css)
  el.setAttribute("aria-hidden", "true");
  if (el instanceof HTMLAnchorElement && pin.href) {
    el.href = pin.href;
    el.tabIndex = -1;
  }
  return el;
}

export default function MapView({ label, alt, pins, maxZoom = 15 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const style = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useTheme();

  // The map, once. An error before the style has loaded (no WebGL, tiles unreachable)
  // shows the words instead; later errors (one missing tile) don't.
  useEffect(() => {
    if (!box.current) return;
    let m: MapLibreMap;
    try {
      setWorkerUrl(`${MAP_WORKER_PATH}?v=${getVersion()}`);
      style.current = mapStyleUrl(currentTheme());
      m = new MapLibreMap({
        container: box.current,
        style: style.current,
        bounds: boundsFor(pins) ?? undefined,
        fitBoundsOptions: { ...FIT, maxZoom },
        attributionControl: { compact: true },
        cooperativeGestures: true,
      });
    } catch {
      queueMicrotask(() => setFailed(true));
      return;
    }
    let loaded = false;
    m.on("load", () => {
      loaded = true;
    });
    m.on("error", () => {
      if (!loaded) setFailed(true);
    });
    map.current = m;
    return () => {
      map.current = null;
      m.remove();
    };
    // The map is made once; the pins effect below follows the pins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Day or night: the map's style follows the page's theme (decision F.16). The pins are page
  // elements, so they stay as they are.
  useEffect(() => {
    const m = map.current;
    if (!m || !theme || style.current === mapStyleUrl(theme)) return;
    style.current = mapStyleUrl(theme);
    m.setStyle(style.current);
  }, [theme]);

  // The pins, and the view around them, each time they change.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const markers = pins.map((p) => new Marker({ element: pinElement(p) }).setLngLat([p.lon, p.lat]).addTo(m));
    const b = boundsFor(pins);
    if (b) m.fitBounds(b, { ...FIT, maxZoom, animate: !reducedMotion() });
    return () => markers.forEach((mk) => mk.remove());
  }, [pins, maxZoom]);

  return (
    <MapFrame label={label} alt={alt} failed={failed}>
      <div ref={box} className="h-full w-full" />
    </MapFrame>
  );
}
