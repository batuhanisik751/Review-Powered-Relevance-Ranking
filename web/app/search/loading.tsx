/** Shown while a search runs. */
export default function Loading() {
  return (
    <div aria-busy="true" className="space-y-6">
      <p role="status" className="text-sm text-muted">
        Searching…
      </p>
      <ul aria-hidden="true" className="divide-y divide-rule">
        {[0, 1, 2].map((i) => (
          <li key={i} className="space-y-2 py-6 pl-11">
            <div className="h-5 w-1/2 rounded bg-panel" />
            <div className="h-4 w-1/3 rounded bg-panel" />
            <div className="h-12 rounded bg-panel" />
          </li>
        ))}
      </ul>
    </div>
  );
}
