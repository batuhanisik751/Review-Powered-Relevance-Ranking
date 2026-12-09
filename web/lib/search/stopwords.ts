// Common English function words: skipped when highlighting, and a query made only of
// them counts as empty. A wording choice, not a source fact; edit freely.
export const STOPWORDS = new Set(
  (
    "a an and are as at be but by can do for from get has have i in is it its me my near " +
    "of on or our place places please so some that the their there these this to us want " +
    "was we what where which who with you your"
  ).split(" "),
);
