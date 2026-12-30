#!/usr/bin/env node
// Draws assets/link-picture.png, what apps show beside a shared link to the site (decision F.41):
// 1200 x 630, in the site's colors (app/globals.css), its icons and its typeface. Run it by hand
// after changing it; the site only serves the file. It asks Google Fonts for Inter.
//
//   PW_CHANNEL=chrome node scripts/link-picture.mjs
import { readFileSync } from "node:fs";

import { chromium } from "@playwright/test";

const at = (path) => new URL(`../${path}`, import.meta.url);
const icons = readFileSync(at("components/icons/TablerIcon.tsx"), "utf8");
const TABLER = Function(`return ${icons.split("export const TABLER = ")[1].split(" as const;")[0]}`)();

const icon = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${TABLER[
    name
  ]
    .map((d) => `<path d="${d}"/>`)
    .join("")}</svg>`;
// The kinds of place, in the home page's order and colors.
const TILES = [
  ["tools-kitchen-2", "#257de0", "#ffffff"],
  ["burger", "#257de0", "#ffffff"],
  ["coffee", "#00b894", "#0e2240"],
  ["bread", "#ee7fac", "#0e2240"],
  ["ice-cream", "#ee7fac", "#0e2240"],
  ["beer", "#f2a600", "#0e2240"],
  ["pizza", "#008a17", "#ffffff"],
];

const html = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,500;14..32,700&display=block">
<style>
  * { box-sizing: border-box; margin: 0 }
  body { width: 1200px; height: 630px; background: #123f7a; color: #fff; font: 500 40px/1.2 Inter; overflow: hidden }
  main { padding: 56px 64px 0 }
  .name { display: flex; align-items: center; gap: 18px; font-weight: 700; font-size: 40px; letter-spacing: -0.02em }
  .name svg { width: 56px }
  h1 { font-size: 80px; line-height: 1.06; letter-spacing: -0.035em; margin-top: 36px }
  .search { display: flex; margin-top: 40px; height: 100px; gap: 14px }
  .search p { flex: 1; background: #fff; color: #0e2240; border-radius: 10px; padding: 0 32px; line-height: 100px }
  .search b { background: #8fc0ff; color: #0e2240; border-radius: 10px; padding: 0 40px; line-height: 100px; font-weight: 700 }
  ul { display: flex; justify-content: space-between; padding: 0; margin-top: 40px }
  li { list-style: none; width: 132px; height: 132px; border-radius: 28px; display: grid; place-items: center }
  li svg { width: 72px }
</style>
<main>
  <div class="name">${readFileSync(at("assets/icon.svg"), "utf8")}bostonbites</div>
  <h1>Find food and drink in Boston</h1>
  <div class="search"><p>quiet cafe with wifi</p><b>Search</b></div>
  <ul>${TILES.map(([name, back, ink]) => `<li style="background:${back};color:${ink}">${icon(name)}</li>`).join("")}</ul>
</main>`;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: "networkidle" });
if (!(await page.evaluate(() => document.fonts.check("700 80px Inter")))) throw new Error("Inter didn't load");
await page.screenshot({ path: at("assets/link-picture.png").pathname });
await browser.close();
