import type { MetadataRoute } from "next";

// What search engines' robots are asked to leave alone (decision F.34): the pages each costing
// something. A place's page is written to the account's cache on its first visit, and the
// neighborhood lists link all 8,000 of them; every search and every filter on it runs a function.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/place/", "/search", "/api/"] } };
}
