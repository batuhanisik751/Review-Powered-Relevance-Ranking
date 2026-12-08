-- Stable place keys for URLs, and every source record merged into a place.

-- '<source>:<source_place_id>' of the place's primary source. No rows exist yet,
-- so the column can start as not null.
alter table place add column key text not null;
alter table place add constraint place_key_per_version unique (index_version, key);

-- One row per source record merged into a place (the primary one included).
create table place_source (
    place_id bigint not null,
    index_version bigint not null,
    source_id text not null references source (id),
    source_place_id text not null,
    primary key (place_id, source_id, source_place_id),
    foreign key (place_id, index_version) references place (id, index_version) on delete cascade
);
create index place_source_lookup on place_source (index_version, source_id, source_place_id);
