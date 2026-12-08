-- Where each chunk's text came from, so the site can credit it: Wikivoyage text is
-- CC BY-SA and must link to its article, even when it was matched to a place by name.

alter table chunk add column source_id text references source (id);
alter table chunk add column source_ref text;  -- e.g. 'Boston/South Boston#Flour Bakery'
alter table chunk add column position integer not null default 0 check (position >= 0);
-- A profile is written from several sources and has neither; source text has both.
alter table chunk add constraint chunk_source_ref check ((source_id is null) = (source_ref is null));
