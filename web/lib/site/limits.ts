import { MAX_WINDOW } from "@/lib/search/limits";

/** Results per page on the site, and the pages a search can have (offset + limit <= MAX_WINDOW). */
export const PAGE_SIZE = 20;
export const MAX_PAGES = MAX_WINDOW / PAGE_SIZE;
