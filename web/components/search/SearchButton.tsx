"use client";

import { useFormStatus } from "react-dom";

/**
 * The search form's submit button. While a scripted search runs (next/form navigates
 * in a transition), it reads "Searching…" and a polite status says the same. Without
 * scripts the form submits as a plain GET and the next page arrives whole.
 */
export function SearchButton() {
  const { pending } = useFormStatus();
  return (
    <>
      <button
        type="submit"
        aria-disabled={pending || undefined}
        className="rounded bg-accent px-4 py-2 font-medium text-page hover:bg-accent-text"
      >
        {pending ? "Searching…" : "Search"}
      </button>
      <p role="status" aria-live="polite" className="sr-only">
        {pending ? "Searching…" : ""}
      </p>
    </>
  );
}
