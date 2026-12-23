import { TablerIcon } from "@/components/icons/TablerIcon";

import { absentAttributeLabels, formatList, placeAttributeLabels, unlistedAttributes } from "@/lib/site/format";
import { osmNoteUrl, osmRecordUrl } from "@/lib/site/map";

type Props = {
  name: string;
  attributes: Record<string, string | boolean>;
  osm: string | null; // the place's OpenStreetMap record ("node/123"), if it has one
  lat: number;
  lon: number;
  texts: string[]; // the place's other words on the page: its name, kinds and what the sources say
};

/**
 * What a place has, what it is known not to have, and what nobody has said (decision F.28). The
 * features come only from OpenStreetMap, so a place with no record there has none known.
 */
function Features({ attributes, osm, texts }: Pick<Props, "attributes" | "osm" | "texts">) {
  const has = placeAttributeLabels(attributes);
  const lacks = absentAttributeLabels(attributes);
  const unlisted = unlistedAttributes(attributes, texts);
  if (osm === null && has.length + lacks.length === 0) {
    return (
      <p>
        Features such as wifi and takeout aren&apos;t listed. They come from OpenStreetMap, where bostonbites found no
        record it could match to this place.
      </p>
    );
  }
  return (
    <>
      {has.length + lacks.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 text-sm">
          {has.map((words) => (
            <li key={words} className="rounded-full border border-field px-2 py-0.5">
              {words}
            </li>
          ))}
          {lacks.map((words) => (
            <li key={words} className="rounded-full border border-dashed border-field px-2 py-0.5">
              {words}
            </li>
          ))}
        </ul>
      )}
      {unlisted.length > 0 && <p className="text-sm text-muted">Not listed: {formatList(unlisted)}.</p>}
    </>
  );
}

/** The features, and a way to put them right where they come from (decision F.29): a note on
 *  OpenStreetMap at the place's spot. Plain links; the site sends OpenStreetMap nothing. */
export function GoodToKnow({ name, attributes, osm, lat, lon, texts }: Props) {
  const record = osmRecordUrl(osm);
  return (
    <>
      <Features attributes={attributes} osm={osm} texts={texts} />
      <div className="space-y-1.5">
        <a
          href={osmNoteUrl(lat, lon)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded border border-field px-2 py-0.5 text-xs text-accent-text no-underline hover:border-accent hover:underline"
        >
          <TablerIcon name="pencil" size={14} />
          Fix this listing
          <span className="sr-only">: {name}, opens OpenStreetMap in a new tab</span>
        </a>
        <p className="text-xs text-muted">
          This opens a note on OpenStreetMap, the public map that features and hours here come from. You usually don&apos;t
          need an account. Name the place, and write what you know yourself, not what another site says.
          {record && (
            <>
              {" "}
              With an account, you can edit <a href={record}>its record</a> yourself.
            </>
          )}
        </p>
        <p className="text-xs text-muted">
          Once a volunteer there makes the change, features and hours reach bostonbites with a monthly data refresh. The
          name, address and contact details, and whether a place is still listed at all, may come from another source.
        </p>
      </div>
    </>
  );
}
