/** What to know about the travel guide's words: who writes them, and that they may be old. */
export function GuideNote({ lead }: { lead: string }) {
  return (
    <p className="text-sm text-muted">
      {lead} Volunteers write the guide, and it can be out of date, so check that a place is still open before you go.
    </p>
  );
}
