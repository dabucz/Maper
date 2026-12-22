-- Maper accounts: every user has their own places and lists, and can share a place or a whole list
-- with other users (and take the share back). Everything is enforced by RLS; the browser talks to
-- PostgREST directly with the publishable key and the user's JWT.

-- ───────────────────────── Tables ─────────────────────────

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_.]{3,24}$'),
  display_name text check (char_length(display_name) <= 60),
  created_at timestamptz not null default now()
);
comment on table public.profiles is 'Public face of an account: what other users see when sharing. Never holds the email.';

create table public.places (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  notes text check (char_length(notes) <= 4000),
  lng double precision not null check (lng between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  elevation double precision,
  color text not null default '#4285f4' check (color ~ '^#[0-9a-fA-F]{6}$'),
  -- Category id (see src/places.ts); null means "derive it from the name".
  category text check (char_length(category) <= 32),
  -- Saved camera, same shape as the Google Earth import: {lngLat:[lng,lat], range, heading, tilt}.
  camera jsonb,
  -- Id of the showcase waypoint this was copied from, if any.
  source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index places_owner_idx on public.places (owner_id);

create table public.lists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  color text not null default '#a8c7fa' check (color ~ '^#[0-9a-fA-F]{6}$'),
  icon text not null default 'bookmark' check (icon ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index lists_owner_idx on public.lists (owner_id);

create table public.list_places (
  list_id uuid not null references public.lists (id) on delete cascade,
  place_id uuid not null references public.places (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, place_id)
);
create index list_places_place_idx on public.list_places (place_id);

create table public.place_shares (
  place_id uuid not null references public.places (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);
create index place_shares_user_idx on public.place_shares (user_id);

create table public.list_shares (
  list_id uuid not null references public.lists (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create index list_shares_user_idx on public.list_shares (user_id);

-- ───────────────────────── Triggers ─────────────────────────

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger places_touch before update on public.places for each row execute function public.touch_updated_at();
create trigger lists_touch before update on public.lists for each row execute function public.touch_updated_at();

-- A profile for every new account. Username comes from sign-up metadata or the email's local part,
-- with a numeric suffix if taken; the user can change it later.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text;
  candidate text;
begin
  base := regexp_replace(lower(coalesce(nullif(new.raw_user_meta_data ->> 'username', ''), split_part(new.email, '@', 1), 'user')), '[^a-z0-9_.]', '', 'g');
  if char_length(base) < 3 then base := base || 'user'; end if;
  base := left(base, 20);
  candidate := base;
  while exists (select 1 from public.profiles where username = candidate) loop
    candidate := base || (1000 + floor(random() * 9000))::int;
  end loop;
  insert into public.profiles (id, username, display_name)
  values (new.id, candidate, left(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 60));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ───────────────────────── RLS helpers ─────────────────────────
-- Security definer so policies on one table can look at another without RLS recursion.
-- Kept in a schema the Data API does not expose.

create schema private;
grant usage on schema private to authenticated;

create function private.owns_place(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.places where id = p and owner_id = (select auth.uid()));
$$;

create function private.owns_list(l uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists where id = l and owner_id = (select auth.uid()));
$$;

create function private.can_see_list(l uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists where id = l and owner_id = (select auth.uid()))
      or exists (select 1 from public.list_shares where list_id = l and user_id = (select auth.uid()));
$$;

-- A place is visible to its owner, to anyone it is shared with directly, and to anyone a list holding
-- it is shared with, but only when the list's owner also owns the place: sharing a list never passes
-- on a place someone else shared with you.
create function private.can_see_place(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.places pl
    where pl.id = p
      and (
        pl.owner_id = (select auth.uid())
        or exists (select 1 from public.place_shares s where s.place_id = pl.id and s.user_id = (select auth.uid()))
        or exists (
          select 1
          from public.list_places lp
          join public.lists l on l.id = lp.list_id
          join public.list_shares ls on ls.list_id = lp.list_id
          where lp.place_id = pl.id and l.owner_id = pl.owner_id and ls.user_id = (select auth.uid())
        )
      )
  );
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- ───────────────────────── RLS ─────────────────────────

alter table public.profiles enable row level security;
alter table public.places enable row level security;
alter table public.lists enable row level security;
alter table public.list_places enable row level security;
alter table public.place_shares enable row level security;
alter table public.list_shares enable row level security;

-- Signed-in users can see usernames (needed to show who shared what); emails stay in auth.users.
create policy "profiles: read" on public.profiles for select to authenticated using (true);
create policy "profiles: edit own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "places: read visible" on public.places for select to authenticated
  using (owner_id = (select auth.uid()) or private.can_see_place(id));
create policy "places: create own" on public.places for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "places: edit own" on public.places for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "places: delete own" on public.places for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "lists: read visible" on public.lists for select to authenticated
  using (private.can_see_list(id));
create policy "lists: create own" on public.lists for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "lists: edit own" on public.lists for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "lists: delete own" on public.lists for delete to authenticated
  using (owner_id = (select auth.uid()));

-- You can file any place you can see (yours or shared with you) into your own lists.
create policy "list_places: read" on public.list_places for select to authenticated
  using (private.can_see_list(list_id));
create policy "list_places: add" on public.list_places for insert to authenticated
  with check (private.owns_list(list_id) and private.can_see_place(place_id));
create policy "list_places: remove" on public.list_places for delete to authenticated
  using (private.owns_list(list_id));

-- Shares: the owner manages them; the recipient can see them and drop them ("remove from my map").
create policy "place_shares: read" on public.place_shares for select to authenticated
  using (user_id = (select auth.uid()) or private.owns_place(place_id));
create policy "place_shares: add" on public.place_shares for insert to authenticated
  with check (private.owns_place(place_id) and user_id <> (select auth.uid()));
create policy "place_shares: remove" on public.place_shares for delete to authenticated
  using (user_id = (select auth.uid()) or private.owns_place(place_id));

create policy "list_shares: read" on public.list_shares for select to authenticated
  using (user_id = (select auth.uid()) or private.owns_list(list_id));
create policy "list_shares: add" on public.list_shares for insert to authenticated
  with check (private.owns_list(list_id) and user_id <> (select auth.uid()));
create policy "list_shares: remove" on public.list_shares for delete to authenticated
  using (user_id = (select auth.uid()) or private.owns_list(list_id));

-- Explicit grants (anon gets nothing: every table is signed-in only).
revoke all on public.profiles, public.places, public.lists, public.list_places, public.place_shares, public.list_shares from anon;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.places, public.lists to authenticated;
grant select, insert, delete on public.list_places, public.place_shares, public.list_shares to authenticated;

-- ───────────────────────── RPCs ─────────────────────────

-- Find an account by email or @username, without exposing anyone's email.
create function private.resolve_handle(p_handle text) returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare
  h text := lower(trim(p_handle));
  target public.profiles;
begin
  if h like '%@%' and h not like '@%' then
    select p.* into target from public.profiles p join auth.users u on u.id = p.id where lower(u.email) = h;
  else
    select p.* into target from public.profiles p where p.username = ltrim(h, '@');
  end if;
  if not found then
    raise exception 'No Maper account for "%"', trim(p_handle) using errcode = 'P0002';
  end if;
  if target.id = (select auth.uid()) then
    raise exception 'That''s your own account' using errcode = '22023';
  end if;
  return target;
end $$;
revoke all on function private.resolve_handle(text) from public, anon, authenticated;

create function public.share_place(p_place uuid, p_handle text) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  target public.profiles;
begin
  if not private.owns_place(p_place) then
    raise exception 'You can only share your own places' using errcode = '42501';
  end if;
  target := private.resolve_handle(p_handle);
  insert into public.place_shares (place_id, user_id) values (p_place, target.id) on conflict do nothing;
  return target;
end $$;

create function public.share_list(p_list uuid, p_handle text) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  target public.profiles;
begin
  if not private.owns_list(p_list) then
    raise exception 'You can only share your own lists' using errcode = '42501';
  end if;
  target := private.resolve_handle(p_handle);
  insert into public.list_shares (list_id, user_id) values (p_list, target.id) on conflict do nothing;
  return target;
end $$;

-- Deletes the caller's account and, by cascade, everything they own and every share to or from them.
create function public.delete_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = (select auth.uid());
$$;

revoke all on function public.share_place(uuid, text), public.share_list(uuid, text), public.delete_account() from public, anon;
grant execute on function public.share_place(uuid, text), public.share_list(uuid, text), public.delete_account() to authenticated;
revoke all on function public.handle_new_user(), public.touch_updated_at() from public, anon, authenticated;
