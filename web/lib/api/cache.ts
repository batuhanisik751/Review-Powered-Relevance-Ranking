// Cache-Control values for API responses. Only Vercel's CDN caches (s-maxage); browsers
// revalidate. Anything with a location, an error or an eval-mode answer is never cached.

export const NO_STORE = "no-store";
export const CDN_HOUR = "public, s-maxage=3600";
// A keyword-only answer (a spent budget, or a model that won't load) for 5 minutes only, so
// full search is back soon after midnight UTC or a fix.
export const CDN_FIVE_MIN = "public, s-maxage=300";
export const CDN_DAY = "public, s-maxage=86400";
