-- Phase 6: anonymous thumbs up or down on a search result (decision 6.1). Exactly these
-- columns are stored: no location, IP address, cookie or user agent. place_key has no
-- foreign key because keys outlive index versions and ids don't. The API stops adding
-- rows at its cap (FEEDBACK_MAX_ROWS in web/lib/api/feedback.ts), so it can't fill the
-- free database.

create table feedback (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    query text not null check (char_length(query) between 1 and 200),
    place_key text not null check (char_length(place_key) between 1 and 200),
    vote smallint not null check (vote in (-1, 1))
);
