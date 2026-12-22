-- `insert ... returning` on lists failed: can_see_list() is STABLE, so it reads a snapshot taken before
-- the new row existed. Check ownership inline (as places does) and only fall back to the helper for shares.
drop policy "lists: read visible" on public.lists;
create policy "lists: read visible" on public.lists for select to authenticated
  using (owner_id = (select auth.uid()) or private.can_see_list(id));
