-- Visitor ratings (decision F.25): 1 to 5 stars on a place, from anyone, with no account.
-- Exactly these columns are stored: the place (its key and all its sources' keys when rated),
-- the stars and the time; nothing about the person rating (no location, IP address, cookie or
-- user agent), as with votes (0005). A place's summary counts the ratings that share any source
-- key with it, so they survive a refresh that changes its key while one of its sources remains.
-- place_key has no foreign key because keys outlive index versions and ids don't. The API
-- stops adding rows at its daily and total limits (config/usage.json), so ratings can't fill
-- the free database. The site role may add and read ratings, never change or delete them.

create table place_rating (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    place_key text not null check (char_length(place_key) between 1 and 200),
    source_keys text[] not null check (cardinality(source_keys) between 1 and 50),
    stars smallint not null check (stars between 1 and 5)
);
create index place_rating_place on place_rating (place_key);
create index place_rating_sources on place_rating using gin (source_keys);
create index place_rating_created on place_rating (created_at);
