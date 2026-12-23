import { type Week, weekTable } from "@/lib/hours";

import { OpenLabel } from "./OpenLabel";

/** Anyone can edit OpenStreetMap, so what it says is shown as text, and only so much of it. */
const MAX_SHOWN = 200;

/** When a place is open (decision F.35): now, and each day of the week. `written` is OpenStreetMap's own
 *  text, shown when this site couldn't read it. */
export function Hours({ hours, written }: { hours: Week | null; written: string | null }) {
  if (hours === null) {
    if (!written) {
      return <p>Hours aren&apos;t listed. bostonbites takes them from OpenStreetMap, and has none for this place.</p>;
    }
    const shown = Array.from(written);
    return (
      <>
        <p className="break-words">{shown.slice(0, MAX_SHOWN).join("") + (shown.length > MAX_SHOWN ? "\u2026" : "")}</p>
        <p className="text-xs text-muted">
          This is how OpenStreetMap lists the hours. bostonbites can&apos;t be sure what they mean, so it doesn&apos;t say
          whether the place is open now.
        </p>
      </>
    );
  }
  return (
    <>
      <div className="noscript:hidden">
        <OpenLabel hours={hours} />
      </div>
      <table className="text-sm">
        <caption className="sr-only">Opening hours by day</caption>
        <tbody>
          {weekTable(hours).map((r) => (
            <tr key={r.day}>
              <th scope="row" className="py-0.5 pr-6 text-left align-top font-normal text-muted">
                {r.day}
              </th>
              <td className="py-0.5">{r.hours}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted">
        From OpenStreetMap, the public map that volunteers edit. Hours there can be out of date, and often differ on
        holidays. If these are wrong, use <a href="#features">Fix this listing</a>.
      </p>
    </>
  );
}
