import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { SHOWCASE, categoryFor, type Camera, type Owner, type Place } from './places'

export type List = {
  id: string
  name: string
  color: string
  icon: string
  mine: boolean
  owner: Owner
  placeIds: string[]
}

export type PlaceInput = {
  name: string
  notes: string | null
  lngLat: [number, number]
  elevation: number | null
  color: string
  categoryId: string | null
  camera: Camera
  sourceId?: string | null
}

type PlaceRow = {
  id: string
  owner_id: string
  name: string
  notes: string | null
  lng: number
  lat: number
  elevation: number | null
  color: string
  category: string | null
  camera: Camera | null
  source_id: string | null
  owner: Owner
}

type Data = {
  profile: Owner
  places: Place[]
  lists: List[]
  /** Who each of my places / lists is shared with. */
  placeShares: Record<string, Owner[]>
  listShares: Record<string, Owner[]>
}

/** Every mutation resolves to an error message, or null on success. */
export type Result = Promise<string | null>

const OWNER = 'id, username, display_name'

function toPlace(r: PlaceRow, me: string): Place {
  const lngLat: [number, number] = [r.lng, r.lat]
  return {
    id: r.id,
    name: r.name,
    lngLat,
    elevation: r.elevation,
    color: r.color,
    categoryId: r.category,
    category: categoryFor(r.name, r.category),
    camera: r.camera ?? { lngLat, range: 1500, heading: 0, tilt: 0 },
    kind: r.owner_id === me ? 'mine' : 'shared',
    notes: r.notes,
    owner: r.owner,
    sourceId: r.source_id,
  }
}

function toRow(p: PlaceInput) {
  return {
    name: p.name.trim(),
    notes: p.notes?.trim() || null,
    lng: p.lngLat[0],
    lat: p.lngLat[1],
    elevation: p.elevation,
    color: p.color,
    category: p.categoryId,
    camera: p.camera,
    source_id: p.sourceId ?? null,
  }
}

function groupShares(rows: { key: string; user: Owner }[]) {
  const out: Record<string, Owner[]> = {}
  for (const r of rows) (out[r.key] ??= []).push(r.user)
  return out
}

const msg = (e: { message: string } | null) => (e ? e.message : null)

export function useAccount() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [data, setData] = useState<Data | null>(null)
  const userId = session?.user.id ?? null
  const loadSeq = useRef(0)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setAuthReady(true)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const refresh = useCallback(async () => {
    if (!supabase || !userId) return
    const seq = ++loadSeq.current
    const [profile, places, lists, pShares, lShares] = await Promise.all([
      supabase.from('profiles').select(OWNER).eq('id', userId).single(),
      // places ↔ profiles is also linked through place_shares, so name the owner FK explicitly.
      supabase.from('places').select(`*, owner:profiles!places_owner_id_fkey(${OWNER})`).order('created_at'),
      supabase.from('lists').select(`id, name, color, icon, owner_id, owner:profiles!lists_owner_id_fkey(${OWNER}), list_places(place_id)`).order('created_at'),
      supabase.from('place_shares').select(`place_id, user:profiles(${OWNER})`).order('created_at'),
      supabase.from('list_shares').select(`list_id, user:profiles(${OWNER})`).order('created_at'),
    ])
    if (seq !== loadSeq.current) return
    const err = profile.error ?? places.error ?? lists.error ?? pShares.error ?? lShares.error
    if (err) {
      console.error('Loading account data failed', err)
      return
    }
    setData({
      profile: profile.data as Owner,
      places: (places.data as unknown as PlaceRow[]).map((r) => toPlace(r, userId)),
      lists: (lists.data as unknown as (Omit<List, 'mine' | 'placeIds'> & { owner_id: string; list_places: { place_id: string }[] })[]).map((l) => ({
        id: l.id,
        name: l.name,
        color: l.color,
        icon: l.icon,
        owner: l.owner,
        mine: l.owner_id === userId,
        placeIds: l.list_places.map((x) => x.place_id),
      })),
      // Rows shared *to* me come back too; only keep the ones listing other people.
      placeShares: groupShares((pShares.data as unknown as { place_id: string; user: Owner }[]).filter((r) => r.user.id !== userId).map((r) => ({ key: r.place_id, user: r.user }))),
      listShares: groupShares((lShares.data as unknown as { list_id: string; user: Owner }[]).filter((r) => r.user.id !== userId).map((r) => ({ key: r.list_id, user: r.user }))),
    })
  }, [userId])

  useEffect(() => {
    setData(null)
    if (!userId) return
    refresh()
    // Pick up places other people shared while this tab was in the background.
    const onFocus = () => document.visibilityState === 'visible' && refresh()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [userId, refresh])

  /** Run a mutation, then reload on success. */
  const act = useCallback(
    async (fn: () => PromiseLike<{ error: { message: string } | null }>): Result => {
      const { error } = await fn()
      if (!error) await refresh()
      return msg(error)
    },
    [refresh],
  )

  const api = useMemo(() => {
    const db = supabase!
    return {
      signIn: async (email: string, password: string): Result => msg((await db.auth.signInWithPassword({ email: email.trim(), password })).error),
      signUp: async (email: string, password: string, username: string): Result => {
        const { data, error } = await db.auth.signUp({ email: email.trim(), password, options: { data: { username: username.trim().replace(/^@/, '') } } })
        if (error) return error.message
        return data.session ? null : 'Check your inbox to confirm your email, then sign in.'
      },
      signOut: async () => {
        await db.auth.signOut()
      },
      updateProfile: (p: { username: string; display_name: string | null }) =>
        act(() => db.from('profiles').update({ username: p.username.trim().toLowerCase().replace(/^@/, ''), display_name: p.display_name?.trim() || null }).eq('id', userId!)),
      deleteAccount: async (): Result => {
        const { error } = await db.rpc('delete_account')
        if (!error) await db.auth.signOut()
        return msg(error)
      },

      /** Creates (no id) or updates a place; resolves to the new place id on success. */
      savePlace: async (p: PlaceInput, id?: string): Promise<{ id?: string; error: string | null }> => {
        const q = id ? db.from('places').update(toRow(p)).eq('id', id).select('id').single() : db.from('places').insert(toRow(p)).select('id').single()
        const { data, error } = await q
        if (error) return { error: error.message }
        await refresh()
        return { id: data.id as string, error: null }
      },
      deletePlace: (id: string) => act(() => db.from('places').delete().eq('id', id)),

      createList: async (name: string, color?: string): Promise<{ id?: string; error: string | null }> => {
        const { data, error } = await db.from('lists').insert({ name: name.trim(), ...(color ? { color } : {}) }).select('id').single()
        if (error) return { error: error.message }
        await refresh()
        return { id: data.id as string, error: null }
      },
      renameList: (id: string, name: string) => act(() => db.from('lists').update({ name: name.trim() }).eq('id', id)),
      deleteList: (id: string) => act(() => db.from('lists').delete().eq('id', id)),
      setInList: (listId: string, placeId: string, on: boolean) =>
        act(() =>
          on
            ? db.from('list_places').upsert({ list_id: listId, place_id: placeId }, { ignoreDuplicates: true })
            : db.from('list_places').delete().eq('list_id', listId).eq('place_id', placeId),
        ),

      sharePlace: (placeId: string, handle: string) => act(() => db.rpc('share_place', { p_place: placeId, p_handle: handle })),
      shareList: (listId: string, handle: string) => act(() => db.rpc('share_list', { p_list: listId, p_handle: handle })),
      /** Owner takes a share back, or (with your own id) you drop something shared with you. */
      unsharePlace: (placeId: string, user: string) => act(() => db.from('place_shares').delete().eq('place_id', placeId).eq('user_id', user)),
      unshareList: (listId: string, user: string) => act(() => db.from('list_shares').delete().eq('list_id', listId).eq('user_id', user)),
    }
  }, [act, refresh, userId])

  const signedIn = !!userId
  return {
    enabled: !!supabase,
    authReady,
    signedIn,
    userId,
    email: session?.user.email ?? null,
    /** True once we know what to show: signed out, or signed in with data loaded. */
    ready: authReady && (!signedIn || data !== null),
    profile: data?.profile ?? null,
    places: signedIn ? (data?.places ?? []) : SHOWCASE,
    lists: data?.lists ?? [],
    placeShares: data?.placeShares ?? {},
    listShares: data?.listShares ?? {},
    refresh,
    ...api,
  }
}

export type Account = ReturnType<typeof useAccount>
