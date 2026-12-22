// End-to-end check of the Supabase schema + RLS against the real project.
// Creates three throwaway users, exercises places/lists/sharing as each, then deletes them.
//   bun run test:backend      (reads VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY from .env.local)
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL!
const publishable = process.env.VITE_SUPABASE_PUBLISHABLE_KEY!
const secret = process.env.SUPABASE_SECRET_KEY!
if (!url || !publishable || !secret) throw new Error('Missing Supabase env vars (see .env.example)')

const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
const run = Math.random().toString(36).slice(2, 8)
const created: string[] = []
let failures = 0

function check(cond: unknown, label: string) {
  if (cond) console.log(`  ✓ ${label}`)
  else {
    failures++
    console.log(`  ✗ ${label}`)
  }
}

async function signUp(name: string): Promise<{ db: SupabaseClient; id: string; email: string; username: string }> {
  const email = `maper-test-${run}-${name}@example.com`
  // Random per run: these accounts are deleted at the end, and nothing credential-like lives in the repo.
  const password = crypto.randomUUID()
  const db = createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await db.auth.signUp({ email, password, options: { data: { username: `t${run}${name}` } } })
  if (error || !data.session) throw new Error(`sign up ${name}: ${error?.message ?? 'no session (is email confirmation off?)'}`)
  created.push(data.user!.id)
  const { data: profile } = await db.from('profiles').select('username').eq('id', data.user!.id).single()
  return { db, id: data.user!.id, email, username: profile!.username }
}

async function main() {
  console.log('Accounts')
  const a = await signUp('ana')
  const b = await signUp('ben')
  const c = await signUp('cid')
  check(a.username === `t${run}ana`, `profile created with requested username (${a.username})`)

  const anon = createClient(url, publishable, { auth: { persistSession: false } })
  const { data: anonPlaces } = await anon.from('places').select('id')
  check((anonPlaces ?? []).length === 0, 'signed-out visitors see no places')

  console.log('Own places')
  const { data: pa, error: e1 } = await a.db
    .from('places')
    .insert({ name: 'Ana secret spot', lng: 14.42, lat: 50.08, color: '#ab47bc', camera: { lngLat: [14.42, 50.08], range: 800, heading: 10, tilt: 0 } })
    .select()
    .single()
  check(!e1 && pa?.owner_id === a.id, 'A creates a place (owner defaults to A)')
  const { data: pa2 } = await a.db.from('places').insert({ name: 'Ana listed spot', lng: 15, lat: 49 }).select().single()
  const { data: pb } = await b.db.from('places').insert({ name: 'Ben spot', lng: 16, lat: 48 }).select().single()

  const { error: forge } = await b.db.from('places').insert({ name: 'forged', lng: 0, lat: 0, owner_id: a.id })
  check(!!forge, 'B cannot create a place owned by A')
  const { data: bSees } = await b.db.from('places').select('id')
  check(bSees?.length === 1 && bSees[0].id === pb!.id, 'B only sees their own place')
  const { data: hijack } = await b.db.from('places').update({ name: 'pwned' }).eq('id', pa!.id).select()
  check((hijack ?? []).length === 0, 'B cannot edit A’s place')
  const { data: moved } = await a.db.from('places').update({ owner_id: b.id }).eq('id', pa!.id).select()
  check(!!moved === false || moved!.length === 0, 'A cannot hand a place to B by rewriting owner_id')

  console.log('Sharing a place')
  const { data: sharedTo, error: e2 } = await a.db.rpc('share_place', { p_place: pa!.id, p_handle: b.email.toUpperCase() })
  check(!e2 && sharedTo?.id === b.id, 'A shares a place with B by email (case-insensitive)')
  const { data: bSees2, error: eS } = await b.db.from("places").select("id, owner:profiles!places_owner_id_fkey(username)").eq("id", pa!.id)
  if (eS) console.log("   ", eS.message)
  check(bSees2?.length === 1, 'B now sees A’s shared place')
  check((bSees2?.[0] as { owner?: { username?: string } } | undefined)?.owner?.username === a.username, 'B sees who shared it')
  const { data: cSees } = await c.db.from('places').select('id').eq('id', pa!.id)
  check(cSees?.length === 0, 'C still cannot see it')
  const { error: e3 } = await b.db.rpc('share_place', { p_place: pa!.id, p_handle: c.username })
  check(!!e3, 'B cannot re-share A’s place')
  const { error: e4 } = await a.db.rpc('share_place', { p_place: pa!.id, p_handle: 'nobody-here-' + run })
  check(e4?.message.includes('No Maper account'), 'unknown handle gives a clear error')
  const { error: e5 } = await a.db.rpc('share_place', { p_place: pa!.id, p_handle: '@' + a.username })
  check(!!e5, 'cannot share with yourself')
  const { data: aShares } = await a.db.from('place_shares').select('user_id').eq('place_id', pa!.id)
  check(aShares?.length === 1 && aShares[0].user_id === b.id, 'A sees who the place is shared with')

  console.log('Lists')
  const { data: la, error: e6 } = await a.db.from('lists').insert({ name: 'Weekend' }).select().single()
  check(!e6 && la, 'A creates a list')
  await a.db.from('list_places').insert({ list_id: la!.id, place_id: pa2!.id })
  // B files A's shared place into B's own list (allowed), then shares that list with C.
  const { data: lb } = await b.db.from('lists').insert({ name: 'Ben favourites' }).select().single()
  const { error: e7 } = await b.db.from('list_places').insert([
    { list_id: lb!.id, place_id: pb!.id },
    { list_id: lb!.id, place_id: pa!.id },
  ])
  check(!e7, 'B files own + shared-with-B places into B’s list')
  const { error: e8 } = await b.db.from('list_places').insert({ list_id: lb!.id, place_id: pa2!.id })
  check(!!e8, 'B cannot file a place B cannot see')
  const { error: e9 } = await c.db.from('list_places').insert({ list_id: la!.id, place_id: pa2!.id })
  check(!!e9, 'C cannot add to A’s list')

  console.log('Sharing a list')
  const { error: e10 } = await b.db.rpc('share_list', { p_list: lb!.id, p_handle: '@' + c.username })
  check(!e10, 'B shares the list with C by @username')
  const { data: cLists } = await c.db.from('lists').select('id, name, list_places(place_id)')
  check(cLists?.length === 1 && cLists[0].id === lb!.id, 'C sees B’s list')
  const { data: cPlaces } = await c.db.from('places').select('id')
  const cIds = new Set((cPlaces ?? []).map((p) => p.id))
  check(cIds.has(pb!.id), 'C sees B’s own place through the list')
  check(!cIds.has(pa!.id), 'C does NOT see A’s place even though B filed it in the shared list')

  console.log('Unsharing')
  await b.db.from('list_shares').delete().eq('list_id', lb!.id).eq('user_id', c.id)
  const { data: cPlaces2 } = await c.db.from('places').select('id')
  const { data: cLists2 } = await c.db.from('lists').select('id')
  check((cPlaces2 ?? []).length === 0 && (cLists2 ?? []).length === 0, 'after B unshares, C sees nothing')
  // Recipient removes a share from their own map.
  await b.db.from('place_shares').delete().eq('place_id', pa!.id).eq('user_id', b.id)
  const { data: bSees3 } = await b.db.from('places').select('id').eq('id', pa!.id)
  check(bSees3?.length === 0, 'B can drop a share A gave them')
  const { data: bListNow } = await b.db.from('list_places').select('place_id').eq('list_id', lb!.id)
  check((bListNow ?? []).length === 2, 'list entry survives but the place is hidden (client ignores it)')

  console.log('Profiles')
  const { error: e11 } = await b.db.from('profiles').update({ username: a.username }).eq('id', b.id)
  check(!!e11, 'usernames are unique')
  const { data: bad } = await b.db.from('profiles').update({ display_name: 'x' }).eq('id', a.id).select()
  check((bad ?? []).length === 0, 'B cannot edit A’s profile')

  console.log('Trails')
  const path = [[14.4, 50.08], [14.42, 50.09], [14.45, 50.085]]
  const { data: ta, error: t1 } = await a.db.from('trails').insert({ name: 'Ridge walk', points: path }).select().single()
  check(!t1 && ta?.owner_id === a.id, `A saves a trail${t1 ? ': ' + t1.message : ''}`)
  const { error: t2 } = await a.db.from('trails').insert({ name: 'bad', points: [[14.4, 50.08], [999, 50]] })
  check(!!t2, 'out-of-range coordinates are rejected')
  const { error: t3 } = await a.db.from('trails').insert({ name: 'bad', points: [[14.4, 50.08], ['x', 50]] })
  check(!!t3, 'non-numeric points are rejected')
  const { error: t4 } = await a.db.from('trails').insert({ name: 'bad', points: path.slice(0, 2), closed: true })
  check(!!t4, 'a closed trail needs at least 3 points')
  const { data: tb0 } = await b.db.from('trails').select('id')
  check((tb0 ?? []).length === 0, 'B cannot see A’s trail before sharing')
  const { data: tEdit } = await b.db.from('trails').update({ name: 'pwned' }).eq('id', ta!.id).select()
  check((tEdit ?? []).length === 0, 'B cannot edit A’s trail')
  const { error: t5 } = await a.db.rpc('share_trail', { p_trail: ta!.id, p_handle: '@' + b.username })
  check(!t5, 'A shares the trail with B')
  const { data: tb1 } = await b.db.from('trails').select('id, points, owner:profiles!trails_owner_id_fkey(username)').eq('id', ta!.id)
  check(tb1?.length === 1 && (tb1[0].points as number[][]).length === 3, 'B sees the shared trail with its points')
  const { error: t6 } = await b.db.rpc('share_trail', { p_trail: ta!.id, p_handle: c.username })
  check(!!t6, 'B cannot re-share A’s trail')
  const { data: ts } = await a.db.from('trail_shares').select('user_id').eq('trail_id', ta!.id)
  check(ts?.length === 1 && ts[0].user_id === b.id, 'A sees who the trail is shared with')
  await b.db.from('trail_shares').delete().eq('trail_id', ta!.id).eq('user_id', b.id)
  const { data: tb2 } = await b.db.from('trails').select('id')
  check((tb2 ?? []).length === 0, 'B can drop a trail shared with them')
  const { data: tc } = await c.db.from('trails').insert({ name: 'C loop', points: path, closed: true }).select().single()
  check(!!tc, 'closed loop trail saves')

  console.log('Climbing spots (external_spots, read-only)')
  const ostrov = { min_lng: 14.0, min_lat: 50.77, max_lng: 14.08, max_lat: 50.81 }
  const { data: anonSpots } = await anon.from('external_spots').select('id').limit(5)
  check((anonSpots ?? []).length === 0, 'signed-out visitors see no climbing spots')
  const { data: anonRpc, error: anonRpcErr } = await anon.rpc('spots_in_bbox', { ...ostrov, zoom: 12 })
  check(!!anonRpcErr || ((anonRpc as unknown[]) ?? []).length === 0, 'signed-out visitors get nothing from spots_in_bbox')
  const { data: spot, error: s1 } = await a.db.from('external_spots').select('id, kind, name, grade_system').eq('id', 'osm:relation/4808517').maybeSingle()
  check(!s1 && spot?.kind === 'area' && spot.grade_system === 'saxon', `a signed-in user reads a spot (Ostrov, Saxon)${s1 ? ': ' + s1.message : ''}`)
  const { data: near, error: s2 } = await a.db.rpc('spots_in_bbox', { ...ostrov, zoom: 12 })
  // Rows are compact arrays: [id, kind, name, lng, lat, n, ...].
  const nearRows = (near ?? []) as [string, string, string, number, number, number][]
  check(!s2 && nearRows.length > 50 && nearRows.every((r) => r[5] === 1), `spots_in_bbox returns spots at zoom 12 (${nearRows.length})`)
  const { data: far } = await a.db.rpc('spots_in_bbox', { min_lng: 5, min_lat: 45, max_lng: 17, max_lat: 51, zoom: 5, kinds: ['ferrata'] })
  const farRows = (far ?? []) as [string, string, string, number, number, number][]
  check(farRows.some((r) => r[1] === 'cluster' && r[5] > 1) && farRows.every((r) => r[1] === 'cluster' || r[1] === 'ferrata'), 'low zoom aggregates into clusters, filtered by kind')
  const { data: alps } = await a.db.rpc('spots_in_bbox', { min_lng: 5, min_lat: 45, max_lng: 17, max_lat: 51, zoom: 9 })
  check(((alps ?? []) as unknown[]).length > 1000, `a dense box is not capped at 1000 rows (${((alps ?? []) as unknown[]).length})`)
  const { data: across, error: s3 } = await a.db.rpc('spots_in_bbox', { min_lng: 170, min_lat: -50, max_lng: -170, max_lat: -30, zoom: 9 })
  check(!s3 && Array.isArray(across), 'a box across the antimeridian is accepted')
  const { error: s4 } = await a.db.from('external_spots').insert({ id: 'osm:node/1', kind: 'crag', lng: 0, lat: 0 })
  check(!!s4, 'a signed-in user cannot insert spots')
  const { data: s5 } = await a.db.from('external_spots').update({ name: 'pwned' }).eq('id', 'osm:relation/4808517').select()
  check((s5 ?? []).length === 0, 'a signed-in user cannot update spots')
  const { data: s6 } = await a.db.from('external_spots').delete().eq('id', 'osm:relation/4808517').select()
  const { count: still } = await admin.from('external_spots').select('id', { count: 'exact', head: true }).eq('id', 'osm:relation/4808517')
  check((s6 ?? []).length === 0 && still === 1, 'a signed-in user cannot delete spots')

  console.log('Account deletion')
  const { error: e12 } = await c.db.rpc('delete_account')
  check(!e12, `C deletes their account${e12 ? ': ' + e12.message : ''}`)
  const { data: gone } = await admin.auth.admin.getUserById(c.id)
  check(!gone?.user, 'C is gone from auth.users')
  const { count } = await admin.from('places').select('id', { count: 'exact', head: true }).eq('owner_id', c.id)
  const { count: tcount } = await admin.from('trails').select('id', { count: 'exact', head: true }).eq('owner_id', c.id)
  check(count === 0 && tcount === 0, 'C’s places and trails were removed by cascade')
}

try {
  await main()
} catch (err) {
  failures++
  console.error(err)
} finally {
  for (const id of created) await admin.auth.admin.deleteUser(id).catch(() => {})
  const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).like('username', `t${run}%`)
  console.log(`\nCleaned up test users (${count ?? '?'} left).`)
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
