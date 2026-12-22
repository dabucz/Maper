-- Climbing overlay: crags, boulders, areas and via ferratas from OpenStreetMap, imported from the openclimbing.org
-- SQLite export by scripts/import-climbing.ts (service role). Read-only and signed-in only for everyone else:
-- the data is ODbL, and keeping the derived table behind sign-in keeps it out of "public use" (see README).

create table public.external_spots (
  -- OSM object, e.g. 'osm:relation/4808517'. A via ferrata merged from several ways uses its relation, or its lowest way id.
  id text primary key check (id ~ '^osm:(node|way|relation)/[0-9]+$'),
  kind text not null check (kind in ('area', 'crag', 'boulder', 'ferrata')),
  name text,
  -- Another name worth searching for (name:de on Czech sandstone, alt_name, ...).
  name_alt text,
  -- Pin position: the feature's centre, or a via ferrata's start point.
  lng double precision not null check (lng between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  country text,
  -- The area this spot belongs to ('osm:relation/…'); may point at a row that isn't imported.
  parent_id text,
  -- Routes mapped in OSM under this spot (recursive), not the guidebook total.
  route_count int,
  -- Native grade scale ('saxon', 'uiaa', 'french', 'font', 'hueco', 'yds_class', ..., or 'via_ferrata'), never converted.
  grade_system text,
  grade_min text,
  grade_max text,
  -- Raw OSM via_ferrata_scale of the hardest section ('3+').
  ferrata_scale text,
  rock text,
  length_min real,
  length_max real,
  website text,
  wikidata text,
  -- Wikimedia Commons file name ('File:Ostrov - Krteček 1.jpg').
  image text,
  -- All OSM tags of the main object.
  tags jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
comment on table public.external_spots is 'Climbing spots from OpenStreetMap (ODbL, © OpenStreetMap contributors) via the openclimbing.org export. Written only by scripts/import-climbing.ts.';

create index external_spots_point_idx on public.external_spots using gist (point(lng, lat));
create index external_spots_kind_idx on public.external_spots (kind);
create index external_spots_parent_idx on public.external_spots (parent_id);

alter table public.external_spots enable row level security;
create policy "external_spots: read for signed-in" on public.external_spots for select to authenticated using (true);
-- No insert / update / delete policies: only the service role (the import) writes.
revoke all on public.external_spots from anon, authenticated;
grant select on public.external_spots to authenticated;

-- Spots in a viewport. Below zoom 9 they are aggregated on a grid of roughly 64 px cells (a cell holding one spot
-- returns the spot itself); from zoom 9 the spots themselves, biggest first. A box with min_lng > max_lng crosses
-- the antimeridian. Security invoker, so the table's RLS applies (anon gets nothing).
create function public.spots_in_bbox(
  min_lng double precision, min_lat double precision, max_lng double precision, max_lat double precision,
  zoom double precision, kinds text[] default null
)
returns table (
  id text, kind text, name text, lng double precision, lat double precision, n int,
  route_count int, grade_system text, grade_min text, grade_max text
)
language plpgsql stable security invoker set search_path = '' as $$
declare
  cell double precision := 360.0 / power(2, greatest(0, floor(zoom))) / 8;
begin
  return query
  with s as (
    select e.* from public.external_spots e
    where e.lat between min_lat and max_lat
      and case when min_lng <= max_lng then e.lng between min_lng and max_lng
               else e.lng >= min_lng or e.lng <= max_lng end
      and (kinds is null or e.kind = any (kinds))
  )
  select s.id, s.kind, s.name, s.lng, s.lat, 1, s.route_count, s.grade_system, s.grade_min, s.grade_max
  from s where zoom >= 9
  order by s.route_count desc nulls last
  limit 5000;

  if zoom >= 9 then return; end if;

  return query
  with s as (
    select e.* from public.external_spots e
    where e.lat between min_lat and max_lat
      and case when min_lng <= max_lng then e.lng between min_lng and max_lng
               else e.lng >= min_lng or e.lng <= max_lng end
      and (kinds is null or e.kind = any (kinds))
  ), g as (
    select floor(s.lng / cell) as cx, floor(s.lat / cell) as cy, count(*)::int as cnt,
           avg(s.lng) as alng, avg(s.lat) as alat,
           (array_agg(s.id))[1] as one_id
    from s group by 1, 2
  )
  select case when g.cnt = 1 then g.one_id else 'cell:' || g.cx || ':' || g.cy end,
         case when g.cnt = 1 then s.kind else 'cluster' end,
         case when g.cnt = 1 then s.name end,
         case when g.cnt = 1 then s.lng else g.alng end,
         case when g.cnt = 1 then s.lat else g.alat end,
         g.cnt,
         case when g.cnt = 1 then s.route_count end,
         case when g.cnt = 1 then s.grade_system end,
         case when g.cnt = 1 then s.grade_min end,
         case when g.cnt = 1 then s.grade_max end
  from g left join s on g.cnt = 1 and s.id = g.one_id;
end $$;

revoke all on function public.spots_in_bbox(double precision, double precision, double precision, double precision, double precision, text[]) from public, anon;
grant execute on function public.spots_in_bbox(double precision, double precision, double precision, double precision, double precision, text[]) to authenticated;
