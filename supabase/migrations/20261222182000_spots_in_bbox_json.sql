-- spots_in_bbox returned a set, which PostgREST caps at its max-rows (1000): dense viewports (the Alps at zoom 9)
-- lost spots. Return one compact JSON array instead: [[id, kind, name, lng, lat, n, route_count, grade_system,
-- grade_min, grade_max], ...]. Same rules as before (grid cells below zoom 9, spots from 9, at most 5000).
-- Nothing deployed calls the old version yet.
drop function public.spots_in_bbox(double precision, double precision, double precision, double precision, double precision, text[]);

create function public.spots_in_bbox(
  min_lng double precision, min_lat double precision, max_lng double precision, max_lat double precision,
  zoom double precision, kinds text[] default null
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with s as (
    select e.id, e.kind, e.name, e.lng, e.lat, e.route_count, e.grade_system, e.grade_min, e.grade_max
    from public.external_spots e
    where e.lat between min_lat and max_lat
      and case when min_lng <= max_lng then e.lng between min_lng and max_lng
               else e.lng >= min_lng or e.lng <= max_lng end
      and (kinds is null or e.kind = any (kinds))
  ),
  pts as (
    select * from s where zoom >= 9 order by s.route_count desc nulls last limit 5000
  ),
  g as (
    select floor(s.lng / (360.0 / power(2, greatest(0, floor(zoom))) / 8)) as cx,
           floor(s.lat / (360.0 / power(2, greatest(0, floor(zoom))) / 8)) as cy,
           count(*)::int as cnt, avg(s.lng) as alng, avg(s.lat) as alat, (array_agg(s.id))[1] as one_id
    from s where zoom < 9 group by 1, 2
  ),
  rows as (
    select jsonb_build_array(p.id, p.kind, p.name, p.lng, p.lat, 1, p.route_count, p.grade_system, p.grade_min, p.grade_max) as r from pts p
    union all
    select case when g.cnt = 1
             then jsonb_build_array(s.id, s.kind, s.name, s.lng, s.lat, 1, s.route_count, s.grade_system, s.grade_min, s.grade_max)
             else jsonb_build_array('cell:' || g.cx || ':' || g.cy, 'cluster', null, g.alng, g.alat, g.cnt, null, null, null, null) end
    from g left join s on g.cnt = 1 and s.id = g.one_id
  )
  select coalesce(jsonb_agg(r), '[]'::jsonb) from rows;
$$;

revoke all on function public.spots_in_bbox(double precision, double precision, double precision, double precision, double precision, text[]) from public, anon;
grant execute on function public.spots_in_bbox(double precision, double precision, double precision, double precision, double precision, text[]) to authenticated;
