// The kind of place a result is, for its picture tile, its kind chip and its map pin's ring
// (decision F.21). Seven kinds share five colors: fast food is in the restaurants' blue and
// dessert in the bakeries' pink, each with its own icon. The colors are --bb-kind-* in
// app/globals.css, day and night.

import type { TablerName } from "@/components/icons/TablerIcon";

export type Kind = "restaurant" | "fastfood" | "cafe" | "bakery" | "dessert" | "bar" | "pizza";
export type KindColor = "restaurant" | "cafe" | "sweets" | "bar" | "pizza";

export const KINDS: Record<Kind, { label: string; color: KindColor; icon: TablerName }> = {
  restaurant: { label: "Restaurant", color: "restaurant", icon: "tools-kitchen-2" },
  fastfood: { label: "Fast food", color: "restaurant", icon: "burger" },
  cafe: { label: "Café", color: "cafe", icon: "coffee" },
  bakery: { label: "Bakery", color: "sweets", icon: "bread" },
  dessert: { label: "Dessert", color: "sweets", icon: "ice-cream" },
  bar: { label: "Bar", color: "bar", icon: "beer" },
  pizza: { label: "Pizza", color: "pizza", icon: "pizza" },
};

/** The home page's kind tiles: each starts a plain search for its kind (decision F.23). On the
 *  local live index on 2026-12-18 each query's 20 results were all of its kind, but for pizza
 *  (18 of 20). */
export const KIND_SEARCHES: { kind: Kind; label: string; q: string }[] = [
  { kind: "restaurant", label: "Restaurants", q: "restaurant" },
  { kind: "fastfood", label: "Fast food", q: "fast food" },
  { kind: "cafe", label: "Cafés", q: "cafe" },
  { kind: "bakery", label: "Bakeries", q: "bakery" },
  { kind: "dessert", label: "Desserts", q: "dessert" },
  { kind: "bar", label: "Bars", q: "bar" },
  { kind: "pizza", label: "Pizza", q: "pizza" },
];

// The categories that name a kind, from the live index's most common ones (2026-12-17; the rarer
// bars and sweet shops 2026-12-22, when the neighborhood lists showed them among restaurants).
// Anything else (restaurant, casual_eatery, a cuisine) leaves the place a restaurant.
export const BY_CATEGORY: Record<string, Kind> = {
  pizza_restaurant: "pizza",
  pizza: "pizza",
  coffee_shop: "cafe",
  cafe: "cafe",
  coffee_roastery: "cafe",
  tea_room: "cafe",
  bubble_tea_shop: "cafe",
  bubble_tea: "cafe",
  smoothie_juice_bar: "cafe",
  bakery: "bakery",
  donut: "bakery",
  donut_shop: "bakery",
  bagel_shop: "bakery",
  cupcake_shop: "bakery",
  pastry: "bakery",
  ice_cream_shop: "dessert",
  ice_cream: "dessert",
  dessert_shop: "dessert",
  frozen_yogurt_shop: "dessert",
  gelato_shop: "dessert",
  chocolatier: "dessert",
  chocolate: "dessert",
  candy_store: "dessert",
  confectionery: "dessert",
  bar: "bar",
  pub: "bar",
  irish_pub: "bar",
  cocktail_bar: "bar",
  wine_bar: "bar",
  sports_bar: "bar",
  brewery: "bar",
  beer_garden: "bar",
  winery: "bar",
  distillery: "bar",
  cidery: "bar",
  lounge: "bar",
  gastropub: "bar",
  fast_food: "fastfood",
  fast_food_restaurant: "fastfood",
  burger: "fastfood",
  burger_restaurant: "fastfood",
};

/** The first category that names a kind decides it (Overture lists the main one first). */
export function kindOf(categories: string[]): Kind {
  for (const c of categories) {
    // Its own names only: "constructor" is on every object, and saved places can hold any word.
    if (Object.hasOwn(BY_CATEGORY, c)) return BY_CATEGORY[c];
  }
  return "restaurant";
}
