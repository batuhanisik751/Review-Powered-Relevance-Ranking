"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="space-y-4" role="alert">
      <h1 className="text-2xl">This page couldn&apos;t load</h1>
      <p className="text-muted">Something went wrong on our side. Try again.</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-md border border-field px-4 py-2 hover:border-accent"
      >
        Try again
      </button>
    </div>
  );
}
