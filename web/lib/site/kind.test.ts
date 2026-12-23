import { describe, expect, it } from "vitest";

import { KINDS, kindOf } from "./kind";

describe("kind of place", () => {
  it.each([
    [["pizza_restaurant", "restaurant", "pizza"], "pizza"],
    [["restaurant", "pizza", "eat"], "pizza"],
    [["coffee_shop", "fast_food", "donut"], "cafe"],
    [["cafe"], "cafe"],
    [["bubble_tea_shop", "bubble_tea"], "cafe"],
    [["bakery"], "bakery"],
    [["donut_shop"], "bakery"],
    [["ice_cream_shop", "ice_cream"], "dessert"],
    [["chocolatier"], "dessert"],
    [["candy_store", "confectionery"], "dessert"],
    [["chocolate"], "dessert"],
    [["gelato_shop"], "dessert"],
    [["cupcake_shop"], "bakery"],
    [["casual_eatery", "pastry"], "bakery"],
    [["bar"], "bar"],
    [["irish_pub", "pub"], "bar"],
    [["brewery"], "bar"],
    [["beer_garden"], "bar"],
    [["winery"], "bar"],
    [["distillery", "bar"], "bar"],
    [["cidery"], "bar"],
    [["fast_food", "burger"], "fastfood"],
    [["burger_restaurant"], "fastfood"],
    [["restaurant", "thai", "eat"], "restaurant"],
    [["casual_eatery"], "restaurant"],
    [[], "restaurant"],
  ] as const)("%j is %s", (categories, kind) => {
    expect(kindOf([...categories])).toBe(kind);
  });

  it("the first category that names a kind decides it, as Overture lists the main one first", () => {
    expect(kindOf(["coffee_shop", "bakery"])).toBe("cafe");
    expect(kindOf(["bakery", "coffee_shop"])).toBe("bakery");
  });

  it("each kind has words, an icon and one of five colors", () => {
    const colors = new Set(Object.values(KINDS).map((k) => k.color));
    expect([...colors].sort()).toEqual(["bar", "cafe", "pizza", "restaurant", "sweets"]);
    expect(KINDS.fastfood.color).toBe("restaurant"); // same blue, its own burger icon
    expect(KINDS.dessert.color).toBe("sweets");
    for (const k of Object.values(KINDS)) {
      expect(k.label).toMatch(/^[A-Z]/);
      expect(k.icon).toBeTruthy();
    }
  });
});
