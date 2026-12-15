/** A place page while the database rests: its own level-1 heading, since there is no place
 * name to show, and no search wording (lib/site/place-meta.ts keeps it out of search engines). */
export function PlaceResting() {
  return (
    <section aria-labelledby="place-resting" className="space-y-2 border-l-2 border-accent py-1 pl-4">
      <h1 id="place-resting" className="text-3xl leading-tight">
        This place can&apos;t be shown right now
      </h1>
      <p>The site&apos;s data is resting. Try again in a moment.</p>
    </section>
  );
}
