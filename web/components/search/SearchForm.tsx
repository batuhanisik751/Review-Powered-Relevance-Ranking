import Form from "next/form";

import { SearchButton } from "./SearchButton";

export type FormCity = { slug: string; name: string; coverage: string };

type Props = {
  q?: string;
  city?: string;
  cities: FormCity[] | null;
  area?: { slug: string; name: string }; // searched in, from its page (lib/site/area-search.ts)
  id?: string; // for fields outside the form that go with it (FilterBar's)
};

/**
 * The search box: a GET form to /search, so it works without JavaScript (next/form adds
 * client-side navigation when scripts run). With several cities it has a city select;
 * with one, the line saying what search covers.
 */
export function SearchForm({ q, city, cities, area, id }: Props) {
  const list = cities ?? [];
  const field = "rounded border border-field bg-panel px-3 py-2 text-ink";
  return (
    <Form id={id} action="/search" prefetch={false} role="search" className="space-y-2">
      <label htmlFor="q" className="block text-sm text-muted">
        {area ? `Search ${area.name}, in plain words` : "Describe the place you want, in plain words"}
      </label>
      <div className="flex flex-wrap gap-2">
        {/* Keyed by the page's words: after Back, the box says what the page searched for. */}
        <input
          key={q}
          id="q"
          name="q"
          type="search"
          defaultValue={q}
          maxLength={200}
          required
          autoComplete="off"
          placeholder="quiet cafe with wifi"
          className={`${field} min-w-0 flex-[1_1_16rem] placeholder:text-muted`}
        />
        {list.length > 1 && (
          <>
            <label htmlFor="city" className="sr-only">
              City
            </label>
            <select id="city" name="city" defaultValue={city ?? list[0].slug} className={field}>
              {list.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </>
        )}
        {area && <input type="hidden" name="in" value={area.slug} />}
        <SearchButton />
      </div>
      {list.length === 1 && !area && <p className="text-sm text-muted">Search covers {list[0].coverage}.</p>}
    </Form>
  );
}
