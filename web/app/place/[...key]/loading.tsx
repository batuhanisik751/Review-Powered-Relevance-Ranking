/** Shown while a place loads. */
export default function Loading() {
  return (
    <div aria-busy="true" className="space-y-4">
      <p role="status" className="text-sm text-muted">
        Loading this place…
      </p>
      <div aria-hidden="true" className="h-9 w-2/3 rounded bg-panel" />
      <div aria-hidden="true" className="h-5 w-1/3 rounded bg-panel" />
    </div>
  );
}
