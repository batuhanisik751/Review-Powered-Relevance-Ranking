// Request limits shared by search() and the API's validation (docs/API.md).

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;
/** offset + limit may reach this: the ranked places a search keeps (at most DEFAULT_K per list). */
export const MAX_WINDOW = 100;
export const RADIUS_KM = { min: 0.5, max: 50 } as const;
