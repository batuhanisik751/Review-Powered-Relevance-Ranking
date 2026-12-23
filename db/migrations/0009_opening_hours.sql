-- Opening hours (decision F.35), from OpenStreetMap's opening_hours tag. opening_hours is the
-- text as written. open_minutes is what engine/hours.py read in it: when the place is open, in
-- minutes of the week from Monday 00:00, in the place's own time. Null means unknown (no text,
-- or one that isn't understood); empty means it is never open. Both are null in index versions
-- built before this, which stay usable.

alter table place add column opening_hours text;
alter table place add column open_minutes int4multirange;
alter table place add constraint place_open_minutes check (
    open_minutes is null
    or (opening_hours is not null and open_minutes <@ '{[0,10080)}'::int4multirange)
);
