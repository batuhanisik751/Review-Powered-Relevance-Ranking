-- E98: whether a place's town (the city column) came from OpenStreetMap's town boundaries
-- (decision C.10), because no source gave one. Those names are OpenStreetMap data, so the
-- ODbL export lists them (engine export osm-attributes writes osm-towns-<date>.csv).

alter table place add column town_from_osm boolean not null default false;
