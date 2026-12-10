import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">No page here</h1>
      <p className="text-muted">The address may be mistyped, or the place may be gone since the last data refresh.</p>
      <p>
        <Link href="/" className="text-accent-text">
          Search for a place
        </Link>
      </p>
    </div>
  );
}
