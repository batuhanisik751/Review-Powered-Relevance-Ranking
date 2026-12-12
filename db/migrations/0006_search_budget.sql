-- Phase 9 (task 9.0, decision 8.10): the day's count of searches, so the site can cap the
-- full ones (each runs the embedding model) and serve keyword matches past the cap until
-- midnight UTC. One row a day, keyed by the UTC date the app passes in; nothing about a
-- visitor is stored. The site's role may insert and update it (engine db grant-site).

create table search_budget (
    day date primary key,
    used integer not null check (used >= 0)
);
