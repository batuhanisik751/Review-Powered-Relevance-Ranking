// The search errors, in a module of their own so the API's error handling can use them
// without pulling the search code (and its model runtime) into every route.

/** There is no live index version yet (the API answers 503). */
export class IndexNotReady extends Error {}

/** The request is invalid (the API answers 422). */
export class SearchInputError extends Error {}
