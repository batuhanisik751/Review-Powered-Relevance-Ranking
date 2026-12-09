-- Phase 5: an index version built only to compare models in the eval. Builds never
-- delete it, the gate never compares it and promote never switches it live; only
-- `engine index drop-experiments` removes it. Production requests can't select it
-- (the API takes a version only in EVAL_MODE).

alter table index_version drop constraint index_version_status_check;
alter table index_version add constraint index_version_status_check
    check (status in ('building', 'live', 'retired', 'experiment'));
