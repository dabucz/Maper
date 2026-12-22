-- Trails: approximate routes drawn with the measure tool and saved to the account.
-- Same ownership and sharing model as places: visible to the owner and to anyone it is shared with.

-- Every element must be a [lng, lat] pair of in-range numbers.
create function private.valid_path(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p) <> 'array' then return false; end if;
  return coalesce((
    select bool_and(
      jsonb_typeof(e) = 'array' and jsonb_array_length(e) = 2
      and jsonb_typeof(e -> 0) = 'number' and jsonb_typeof(e -> 1) = 'number'
      and (e ->> 0)::float8 between -180 and 180 and (e ->> 1)::float8 between -90 and 90)
    from jsonb_array_elements(p) e
  ), false);
end $$;
grant execute on function private.valid_path(jsonb) to authenticated;

create table public.trails (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  notes text check (char_length(notes) <= 4000),
  color text not null default '#ff7043' check (color ~ '^#[0-9a-fA-F]{6}$'),
  -- [[lng, lat], ...] in drawing order; a closed trail (loop) does not repeat the first point.
  points jsonb not null check (
    private.valid_path(points) and jsonb_array_length(points) between 2 and 5000
  ),
  closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not closed or jsonb_array_length(points) >= 3)
);
create index trails_owner_idx on public.trails (owner_id);
create trigger trails_touch before update on public.trails for each row execute function public.touch_updated_at();

create table public.trail_shares (
  trail_id uuid not null references public.trails (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trail_id, user_id)
);
create index trail_shares_user_idx on public.trail_shares (user_id);

create function private.owns_trail(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trails where id = t and owner_id = (select auth.uid()));
$$;

create function private.shared_trail(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trail_shares where trail_id = t and user_id = (select auth.uid()));
$$;

revoke all on function private.owns_trail(uuid), private.shared_trail(uuid) from public, anon;
grant execute on function private.owns_trail(uuid), private.shared_trail(uuid) to authenticated;

alter table public.trails enable row level security;
alter table public.trail_shares enable row level security;

-- Owner check inline first (see the lists fix): a STABLE helper can't see a row inserted in the same statement.
create policy "trails: read visible" on public.trails for select to authenticated
  using (owner_id = (select auth.uid()) or private.shared_trail(id));
create policy "trails: create own" on public.trails for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "trails: edit own" on public.trails for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "trails: delete own" on public.trails for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "trail_shares: read" on public.trail_shares for select to authenticated
  using (user_id = (select auth.uid()) or private.owns_trail(trail_id));
create policy "trail_shares: add" on public.trail_shares for insert to authenticated
  with check (private.owns_trail(trail_id) and user_id <> (select auth.uid()));
create policy "trail_shares: remove" on public.trail_shares for delete to authenticated
  using (user_id = (select auth.uid()) or private.owns_trail(trail_id));

revoke all on public.trails, public.trail_shares from anon;
grant select, insert, update, delete on public.trails to authenticated;
grant select, insert, delete on public.trail_shares to authenticated;

create function public.share_trail(p_trail uuid, p_handle text) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  target public.profiles;
begin
  if not private.owns_trail(p_trail) then
    raise exception 'You can only share your own trails' using errcode = '42501';
  end if;
  target := private.resolve_handle(p_handle);
  insert into public.trail_shares (trail_id, user_id) values (p_trail, target.id) on conflict do nothing;
  return target;
end $$;

revoke all on function public.share_trail(uuid, text) from public, anon;
grant execute on function public.share_trail(uuid, text) to authenticated;
