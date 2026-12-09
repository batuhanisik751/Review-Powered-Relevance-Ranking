// Cache-Control values for API responses. Only Vercel's CDN caches (s-maxage); browsers
// revalidate. Anything with a location, an error or an eval-mode answer is never cached.

export const NO_STORE = "no-store";
export const CDN_HOUR = "public, s-maxage=3600";
export const CDN_DAY = "public, s-maxage=86400";
