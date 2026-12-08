-- Phase 2 schema (see docs/DECISIONS.md 1.6 for the vector size).
create extension if not exists vector;

-- One row per data source, with the credit the site must show.
create table source (
    id text primary key,                 -- e.g. 'overture', 'osm', 'wikivoyage'
    name text not null,
    license text not null,
    attribution text not null,
    url text not null,
    fetched_at timestamptz
);

-- Each refresh builds a new version; exactly one may be live.
create table index_version (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    sources jsonb not null default '{}'::jsonb,
    embed_model text not null,
    dim integer not null check (dim > 0),
    status text not null default 'building'
        check (status in ('building', 'live', 'retired'))
);
-- Not deferrable: a switch retires the old version before marking the new one live,
-- inside one transaction.
create unique index index_version_one_live on index_version (status) where status = 'live';

create table place (
    id bigint generated always as identity primary key,
    index_version bigint not null references index_version (id) on delete cascade,
    source_id text not null references source (id),
    source_place_id text not null,
    name text not null,
    categories text[] not null default '{}',
    address text,
    city text,
    region text,
    country text,
    lat double precision not null check (lat between -90 and 90),
    lon double precision not null check (lon between -180 and 180),
    attributes jsonb not null default '{}'::jsonb,
    rating numeric,
    rating_count integer check (rating_count >= 0),
    website text,
    phone text,
    data_as_of date not null,
    unique (index_version, source_id, source_place_id),
    unique (id, index_version)  -- lets a chunk reference (place, version) together
);

-- Searchable text: full-text (tsv) and embedding per chunk.
create table chunk (
    id bigint generated always as identity primary key,
    place_id bigint not null,
    index_version bigint not null references index_version (id) on delete cascade,
    kind text not null check (kind in ('profile', 'description', 'review')),
    text text not null,
    tsv tsvector generated always as (to_tsvector('english', text)) stored,
    embedding vector(384),
    -- A chunk always belongs to the same index version as its place.
    foreign key (place_id, index_version) references place (id, index_version) on delete cascade
);
create index chunk_place_idx on chunk (place_id);
create index chunk_index_version_idx on chunk (index_version);
create index chunk_tsv_idx on chunk using gin (tsv);
create index chunk_embedding_idx on chunk using hnsw (embedding vector_cosine_ops);
