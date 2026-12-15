import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlaceResting } from "./PlaceResting";

describe("PlaceResting", () => {
  it("the resting place page has its own level-1 heading and no search wording", () => {
    const out = renderToStaticMarkup(<PlaceResting />);
    expect(out).toMatch(/<h1[^>]*>This place can&#x27;t be shown right now<\/h1>/);
    expect(out).toContain("Try again in a moment.");
    expect(out).not.toContain("Search is resting");
  });
});
