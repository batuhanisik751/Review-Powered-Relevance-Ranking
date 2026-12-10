import Link from "next/link";

import { DataDates } from "./DataDates";

export function SiteFooter({ dates }: { dates: Record<string, string> | null }) {
  return (
    <footer className="mt-16 border-t border-rule">
      <div className="mx-auto max-w-5xl space-y-2 px-4 py-6 text-sm text-muted sm:px-6">
        {dates ? <DataDates dates={dates} /> : null}
        <p>
          Place data © OpenStreetMap contributors (ODbL), Overture Maps Foundation and
          Wikivoyage. <Link href="/about#data">Sources and licenses</Link>
        </p>
      </div>
    </footer>
  );
}
