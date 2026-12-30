import type { MetadataRoute } from "next";

// What search engines' robots are asked to leave alone (decision F.34): the pages each costing
// something. A place's page is written to the account's cache on its first visit, and the
// neighborhood lists link all 8,000 of them; every search and every filter on it runs a function.
const COSTLY = ["/search", "/api/"];

// These draw the preview of a link someone shared, one page each time, so they may read a place's
// page too (decision F.41). A robot obeys only the rules that name it, so theirs repeat the rest.
const PREVIEWS = ["LinkedInBot", "Twitterbot", "facebookexternalhit"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: ["/place/", ...COSTLY] },
      { userAgent: PREVIEWS, allow: "/", disallow: COSTLY },
    ],
  };
}
