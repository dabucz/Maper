// Imports climbing spots (areas, crags, boulders, via ferratas) from the openclimbing.org SQLite export
// (OpenStreetMap data, ODbL) into public.external_spots.
//   bun run import:climbing                 download the current export (GET only) and import it
//   bun run import:climbing --file x.sqlite use a local export instead
//   bun run import:climbing --dry-run       transform and log counts, write nothing
// Needs VITE_SUPABASE_URL and SUPABASE_SECRET_KEY (service role, local only) from .env.local.
// Be a polite consumer: run it at most weekly, and never POST to /export (that makes their server rebuild it).
import { Database } from 'bun:sqlite'
import { createClient } from '@supabase/supabase-js'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const UA = 'maper-climbing-import/1.0'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const fileArg = args.includes('--file') ? args[args.indexOf('--file') + 1] : null
const cacheDir = join(tmpdir(), 'maper-climbing')
mkdirSync(cacheDir, { recursive: true })

type Tags = Record<string, string>
type Row = {
  type: string
  lon: number
  lat: number
  osmType: string
  osmId: number
  name: string | null
  nameRaw: string | null
  routeCount: number | null
  line: string | null
  gradeTxt: string | null
  gradeId: number | null
  parentId: number | null
  materials: string | null
  climbingTypes: string | null
  tags: string | null
  members: string | null
  countryCode: string | null
  lengthMin: number | null
  lengthMax: number | null
}
type Spot = {
  id: string
  kind: 'area' | 'crag' | 'boulder' | 'ferrata'
  name: string | null
  name_alt: string | null
  lng: number
  lat: number
  country: string | null
  parent_id: string | null
  route_count: number | null
  grade_system: string | null
  grade_min: string | null
  grade_max: string | null
  ferrata_scale: string | null
  rock: string | null
  length_min: number | null
  length_max: number | null
  website: string | null
  wikidata: string | null
  image: string | null
  tags: Tags
  sections: { id: string; name: string | null; scale: string | null }[] | null
  updated_at?: string
}

// ───────────────────────── Download ─────────────────────────

async function exportFile(): Promise<string> {
  if (fileArg) return fileArg
  const meta = await fetch('https://openclimbing.org/api/climbing-tiles/export', { headers: { 'User-Agent': UA } })
  if (!meta.ok) throw new Error(`export metadata: HTTP ${meta.status}`)
  const { fileName, size } = (await meta.json()) as { fileName: string; size: number }
  if (!/^openclimbing_[\w-]+\.sqlite$/.test(fileName)) throw new Error(`unexpected export file name ${fileName}`)
  const path = join(cacheDir, fileName)
  if (existsSync(path) && Bun.file(path).size === size) {
    console.log(`Using cached ${path}`)
    return path
  }
  console.log(`Downloading ${fileName} (${(size / 1e6).toFixed(1)} MB)…`)
  const res = await fetch(`https://openclimbing.org/download/${fileName}`, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`download: HTTP ${res.status}`)
  await Bun.write(path, res)
  return path
}

// ───────────────────────── Helpers ─────────────────────────

const parseTags = (s: string | null): Tags => {
  try {
    return s ? (JSON.parse(s) as Tags) : {}
  } catch {
    return {}
  }
}
const nameOf = (r: Row, t: Tags) => r.name || r.nameRaw || t.name || null
const osmId = (type: string, id: number) => `osm:${type}/${id}`

function altName(t: Tags, name: string | null) {
  for (const k of ['name:de', 'alt_name', 'name:en', 'name:cs', 'official_name']) if (t[k] && t[k] !== name) return t[k]
  return null
}

function commonsFile(t: Tags): string | null {
  const v = t.wikimedia_commons || t.image || ''
  if (/^File:/i.test(v)) return v.split(';')[0].trim()
  const m = v.match(/commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/i)
  return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null
}

function website(t: Tags) {
  const w = t.website || t.url || t['contact:website'] || null
  return w && !/openclimbing\.org/.test(w) ? w : null
}

function metres(a: [number, number], b: [number, number]) {
  const rad = Math.PI / 180
  const dLat = (b[1] - a[1]) * rad
  const dLng = (b[0] - a[0]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

const lineLength = (l: [number, number][]) => l.slice(1).reduce((s, p, i) => s + metres(l[i], p), 0)

// ───────────────────────── Via ferrata scale ─────────────────────────
// OSM via_ferrata_scale 0–6 ↔ A–F (Hüsler): 1 = A … 6 = F, 0 = easier than A. "3+" is the upper end of C.

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

function scaleValue(part: string): number | null {
  const s = part.trim().toLowerCase().replace(/^k/, '')
  let m = s.match(/^([0-6])(?:[.,]5)?([+-])?$/)
  if (m) return Number(m[1]) + (/[.,]5/.test(s) ? 0.5 : 0) + (m[2] === '+' ? 0.25 : m[2] === '-' ? -0.25 : 0)
  m = s.match(/^([a-f])([+-])?$/)
  if (m) return LETTERS.indexOf(m[1].toUpperCase()) + 1 + (m[2] === '+' ? 0.25 : m[2] === '-' ? -0.25 : 0)
  return null
}

/** The hardest value in a raw tag ("2-3", "C/D", "k3/4" → its upper end), or null if it isn't a scale. */
function parseScale(raw: string | undefined): number | null {
  if (!raw) return null
  const first = raw.split(';')[0].trim().toLowerCase().replace(/^k/, '')
  const parts = first.includes('/') ? first.split('/') : /^[0-6a-f]-[0-6a-f]$/.test(first) ? first.split('-') : [first]
  const vals = parts.map(scaleValue)
  if (!vals.length || vals.length > 2 || vals.some((v) => v === null)) return null
  const [lo, hi] = [Math.min(...(vals as number[])), Math.max(...(vals as number[]))]
  // "C/D", "2-3": between two neighbouring grades.
  return hi - lo === 1 ? lo + 0.5 : hi
}

function scaleLabel(v: number): string {
  if (v < 0.75) return 'Easy'
  const base = Math.round(v * 4) / 4
  const whole = Math.floor(base)
  const frac = base - whole
  if (frac === 0.5) return `${LETTERS[whole - 1]}/${LETTERS[Math.min(whole, 5)]}`
  if (frac === 0.25) return `${LETTERS[whole - 1]}+`
  if (frac === 0.75) return `${LETTERS[Math.min(whole, 5)]}−`
  return LETTERS[whole - 1]
}

// ───────────────────────── Elevation (ferrata start = lower end) ─────────────────────────

const elevCachePath = join(cacheDir, 'elevation-cache.json')
const elevCache: Record<string, number> = existsSync(elevCachePath) ? JSON.parse(readFileSync(elevCachePath, 'utf8')) : {}
const ekey = (p: [number, number]) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`

/** Terrain elevation for points (Open-Meteo, Copernicus DEM), cached between runs. Missing on failure. */
async function elevations(points: [number, number][]) {
  const todo = [...new Map(points.filter((p) => !(ekey(p) in elevCache)).map((p) => [ekey(p), p])).values()]
  // Open-Meteo's free tier counts every coordinate (about 600 a minute), so go 100 at a time every ~11 s.
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100)
    const lat = chunk.map((p) => p[1].toFixed(5)).join(',')
    const lng = chunk.map((p) => p[0].toFixed(5)).join(',')
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`, { headers: { 'User-Agent': UA } })
        if (res.status === 429 && attempt < 3) {
          await Bun.sleep(30000 * (attempt + 1))
          continue
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const { elevation } = (await res.json()) as { elevation: number[] }
        chunk.forEach((p, j) => Number.isFinite(elevation[j]) && (elevCache[ekey(p)] = elevation[j]))
      } catch (e) {
        console.warn(`  elevation lookup failed (${(e as Error).message}); falling back for ${chunk.length} points`)
      }
      break
    }
    process.stdout.write(`\r  elevation ${Math.min(i + 100, todo.length)}/${todo.length}`)
    writeFileSync(elevCachePath, JSON.stringify(elevCache))
    if (i + 100 < todo.length) await Bun.sleep(11000)
  }
  if (todo.length) process.stdout.write('\n')
  writeFileSync(elevCachePath, JSON.stringify(elevCache))
}

// ───────────────────────── Main ─────────────────────────

async function main() {
  const path = await exportFile()
  const db = new Database(path, { readonly: true })
  const rows = db
    .query(
      `select type, lon, lat, osmType, osmId, name, nameRaw, routeCount, line, gradeTxt, gradeId, parentId, materials,
              climbingTypes, tags, members, countryCode, lengthMin, lengthMax
       from climbing_features where type in ('area', 'crag', 'route', 'ferrata')`,
    )
    .all() as Row[]
  db.close()
  console.log(`Read ${rows.length} features from ${path}`)

  const runStart = new Date().toISOString()
  const spots = new Map<string, Spot>()
  const stats: Record<string, number> = {}
  const bump = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n)

  // Relations by OSM id, to resolve parents (the export's parentId is always a relation id).
  const relations = new Map<number, { row: Row; tags: Tags }>()
  for (const r of rows) if (r.osmType === 'relation' && (r.type === 'area' || r.type === 'crag')) relations.set(r.osmId, { row: r, tags: parseTags(r.tags) })

  // ── Grades and route counts from routes, rolled up to every ancestor ──
  type Agg = { count: number; systems: Map<string, { n: number; min: [number, string]; max: [number, string] }> }
  const agg = new Map<number, Agg>()
  for (const r of rows) {
    if (r.type !== 'route' || r.parentId == null) continue
    const t = parseTags(r.tags)
    let system: string | null = null
    for (const [k, v] of Object.entries(t)) {
      const m = k.match(/^climbing:grade:([a-z_]+)$/)
      if (m && (system === null || v === r.gradeTxt)) system = m[1]
    }
    const seen = new Set<number>()
    for (let p: number | null = r.parentId; p != null && !seen.has(p); p = relations.get(p)?.row.parentId ?? null) {
      seen.add(p)
      const a = agg.get(p) ?? { count: 0, systems: new Map() }
      a.count++
      if (system && r.gradeTxt && r.gradeId != null) {
        const s = a.systems.get(system) ?? { n: 0, min: [r.gradeId, r.gradeTxt], max: [r.gradeId, r.gradeTxt] }
        s.n++
        if (r.gradeId < s.min[0]) s.min = [r.gradeId, r.gradeTxt]
        if (r.gradeId > s.max[0]) s.max = [r.gradeId, r.gradeTxt]
        a.systems.set(system, s)
      }
      agg.set(p, a)
    }
  }

  function grades(r: Row, t: Tags) {
    const a = r.osmType === 'relation' ? agg.get(r.osmId) : undefined
    const best = a && [...a.systems.entries()].sort((x, y) => y[1].n - x[1].n)[0]
    // Grades tagged on the spot itself ("climbing:grade:saxon:min=II" on a sandstone tower) win when complete.
    const own = new Map<string, { min?: string; max?: string; one?: string }>()
    for (const [k, v] of Object.entries(t)) {
      const m = k.match(/^climbing:grade:([a-z_]+)(?::(min|max))?$/)
      if (!m || !v) continue
      const o = own.get(m[1]) ?? {}
      o[(m[2] as 'min' | 'max') ?? 'one'] = v
      own.set(m[1], o)
    }
    const complete = [...own.entries()].find(([, o]) => o.min && o.max)
    if (complete) return { grade_system: complete[0], grade_min: complete[1].min!, grade_max: complete[1].max! }
    if (best) return { grade_system: best[0], grade_min: best[1].min[1], grade_max: best[1].max[1] }
    const any = [...own.entries()][0]
    if (any) return { grade_system: any[0], grade_min: any[1].min ?? any[1].one ?? null, grade_max: any[1].max ?? (any[1].min ? null : any[1].one) ?? null }
    return { grade_system: null, grade_min: null, grade_max: null }
  }

  // ── Areas, crags, boulders ──
  for (const r of rows) {
    if (r.type !== 'area' && r.type !== 'crag') continue
    const t = parseTags(r.tags)
    if (/^route/.test(t.climbing ?? '')) {
      bump('skipped: route-like crag')
      continue
    }
    // A tower node that is also mapped as a crag relation of the same name: keep the relation only.
    const parent = r.parentId != null ? relations.get(r.parentId) : undefined
    if (r.osmType !== 'relation' && parent && parent.row.type === 'crag' && parent.row.nameRaw && parent.row.nameRaw === r.nameRaw) {
      bump('skipped: duplicate of parent crag relation')
      continue
    }
    let kind: Spot['kind']
    if (r.type === 'area' || t.climbing === 'area') kind = 'area'
    else if (t.climbing === 'boulder' || r.climbingTypes === 'boulder') kind = 'boulder'
    else kind = 'crag'
    // Czech/Saxon sandstone towers are natural=peak + sport=climbing with no climbing=*; they are crags.
    if (t.natural === 'peak' && !t.climbing) bump('sandstone towers (natural=peak, no climbing=*)')
    const name = nameOf(r, t)
    const a = r.osmType === 'relation' ? agg.get(r.osmId) : undefined
    const tagged = Number.parseInt(t['climbing:routes'] ?? '', 10)
    const id = osmId(r.osmType, r.osmId)
    if (spots.has(id)) continue
    spots.set(id, {
      id,
      kind,
      name,
      name_alt: altName(t, name),
      lng: r.lon,
      lat: r.lat,
      country: r.countryCode,
      parent_id: r.parentId != null ? osmId('relation', r.parentId) : null,
      // The export's recursive routeCount (what openclimbing shows; it counts a summit-only tower as 1).
      route_count: Number.isFinite(tagged) ? tagged : r.osmType === 'relation' ? (r.routeCount ?? a?.count ?? null) : r.routeCount && r.routeCount > 1 ? r.routeCount : null,
      ...grades(r, t),
      ferrata_scale: null,
      rock: t['climbing:rock'] || r.materials || null,
      length_min: r.lengthMin,
      length_max: r.lengthMax,
      website: website(t),
      wikidata: t.wikidata || null,
      image: commonsFile(t),
      tags: t,
      sections: null,
    })
  }

  // ── Via ferratas: merge segments into one spot ──
  type Seg = { row: Row; tags: Tags; line: [number, number][]; name: string | null; scale: number | null; oneway: boolean; descent: boolean }
  const segs = new Map<number, Seg>()
  const ferrataRels: { row: Row; tags: Tags; members: number[] }[] = []
  const startNodes: { p: [number, number]; row: Row; tags: Tags }[] = []
  const DESCENT = /\b(abstieg|descent|sestup|discesa|descente|descenso|abstiegs\w*)\b/i
  for (const r of rows) {
    if (r.type !== 'ferrata') continue
    const t = parseTags(r.tags)
    if (r.osmType === 'way') {
      let line: [number, number][] = []
      try {
        line = r.line ? JSON.parse(r.line) : []
      } catch {}
      if (line.length < 2) line = [[r.lon, r.lat], [r.lon, r.lat]]
      const name = nameOf(r, t)
      segs.set(r.osmId, { row: r, tags: t, line, name, scale: parseScale(t.via_ferrata_scale), oneway: t.oneway === 'yes', descent: DESCENT.test(name ?? '') })
    } else if (r.osmType === 'relation') {
      if (t.route !== 'via_ferrata' && t.type !== 'via_ferrata') continue // hiking routes etc. that only pass a ferrata
      const members = (JSON.parse(r.members || '[]') as { type: string; ref: number }[]).filter((m) => m.type === 'way').map((m) => m.ref)
      ferrataRels.push({ row: r, tags: t, members })
    } else if (t.via_ferrata !== 'end') startNodes.push({ p: [r.lon, r.lat], row: r, tags: t })
  }
  bump('ferrata segments (ways)', segs.size)

  // Spatial hash of segment vertices, for "touches" and "near" lookups.
  const CELL = 0.002
  const grid = new Map<string, { id: number; p: [number, number] }[]>()
  const gk = (p: [number, number]) => `${Math.floor(p[0] / CELL)}:${Math.floor(p[1] / CELL)}`
  for (const [id, s] of segs) for (const p of s.line) {
    const k = gk(p)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k)!.push({ id, p })
  }
  function near(p: [number, number], within: number) {
    const out = new Set<number>()
    const cx = Math.floor(p[0] / CELL)
    const cy = Math.floor(p[1] / CELL)
    const r = Math.ceil(within / 100000 / CELL) + 1
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++)
      for (const v of grid.get(`${x}:${y}`) ?? []) if (!out.has(v.id) && metres(p, v.p) <= within) out.add(v.id)
    return out
  }

  // Union-find over segments.
  const parentOf = new Map<number, number>()
  const find = (x: number): number => {
    let r = x
    while (parentOf.get(r) !== r) r = parentOf.get(r)!
    parentOf.set(x, r)
    return r
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parentOf.set(Math.max(ra, rb), Math.min(ra, rb))
  }
  for (const id of segs.keys()) parentOf.set(id, id)

  // 1. route=via_ferrata relations group their member ways.
  const relOf = new Map<number, (typeof ferrataRels)[number]>()
  for (const rel of ferrataRels) {
    const inDump = rel.members.filter((m) => segs.has(m) && !relOf.has(m))
    inDump.forEach((m) => relOf.set(m, rel))
    for (const m of inDump.slice(1)) union(inDump[0], m)
  }
  // 2. Same-named ways (ignoring "– Abstieg" and ": section" suffixes) within 1.5 km.
  const nameKey = (n: string) =>
    n
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\(.*?\)/g, ' ')
      .split(':')[0]
      .replace(DESCENT, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const byKey = new Map<string, number[]>()
  for (const [id, s] of segs) if (s.name && !relOf.has(id)) {
    const k = nameKey(s.name)
    if (!k) continue
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k)!.push(id)
  }
  for (const ids of byKey.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = segs.get(ids[i])!.line
    const b = segs.get(ids[j])!.line
    const ends = [a[0], a[a.length - 1], a[Math.floor(a.length / 2)]]
    const others = [b[0], b[b.length - 1], b[Math.floor(b.length / 2)]]
    if (ends.some((p) => others.some((q) => metres(p, q) < 1500))) union(ids[i], ids[j])
  }
  // 3. Unnamed ways join the ferrata they touch (an endpoint within 20 m of its line); among themselves first.
  const named = (id: number) => !!segs.get(id)!.name || relOf.has(id)
  const unnamed = [...segs.keys()].filter((id) => !named(id))
  for (const id of unnamed) {
    const l = segs.get(id)!.line
    for (const p of [l[0], l[l.length - 1]]) for (const o of near(p, 20)) if (o !== id && !named(o)) union(id, o)
  }
  const unnamedComps = new Map<number, number[]>()
  for (const id of unnamed) {
    const r = find(id)
    if (!unnamedComps.has(r)) unnamedComps.set(r, [])
    unnamedComps.get(r)!.push(id)
  }
  for (const ids of unnamedComps.values()) {
    const touches = new Map<number, number>()
    for (const id of ids) {
      const l = segs.get(id)!.line
      for (const p of [l[0], l[l.length - 1]]) for (const o of near(p, 20)) if (named(o)) touches.set(find(o), (touches.get(find(o)) ?? 0) + 1)
    }
    const target = [...touches.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    if (target != null) union(ids[0], target)
  }

  const groups = new Map<number, Seg[]>()
  for (const [id, s] of segs) {
    const r = find(id)
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r)!.push(s)
  }

  // Start point: a via_ferrata=start node nearby; else the free end of the way(s) walked one way; else the lowest free end.
  type Plan = { segs: Seg[]; rel?: (typeof ferrataRels)[number]; candidates: [number, number][]; fallback: [number, number]; start?: [number, number] }
  const plans: Plan[] = []
  let droppedTiny = 0
  for (const g of groups.values()) {
    const rel = g.map((s) => relOf.get(s.row.osmId)).find(Boolean)
    const total = g.reduce((s, x) => s + lineLength(x.line), 0)
    if (!rel && !g.some((s) => s.name) && total < 150) {
      droppedTiny++
      continue
    }
    const ids = new Set(g.map((s) => s.row.osmId))
    const isFree = (p: [number, number], self: number) => ![...near(p, 15)].some((o) => o !== self && ids.has(o))
    const climb = g.filter((s) => !s.descent)
    const pool = climb.length ? climb : g
    const oneway = pool.filter((s) => s.oneway).map((s) => s.line[0]).filter((p, i) => isFree(p, pool.filter((s) => s.oneway)[i].row.osmId))
    const free = pool.flatMap((s) => [s.line[0], s.line[s.line.length - 1]].filter((p) => isFree(p, s.row.osmId)))
    const longest = [...pool].sort((a, b) => lineLength(b.line) - lineLength(a.line))[0].line
    const plan: Plan = { segs: g, rel, candidates: oneway.length ? oneway : free.slice(0, 12), fallback: longest[Math.floor(longest.length / 2)] }
    const startNode = startNodes.find((n) => n.tags.via_ferrata === 'start' && [...near(n.p, 300)].some((o) => ids.has(o)))
    if (startNode) plan.start = startNode.p
    else if (plan.candidates.length === 1) plan.start = plan.candidates[0]
    else if (!plan.candidates.length) plan.start = longest[0]
    plans.push(plan)
  }
  const needElev = plans.filter((p) => !p.start).flatMap((p) => p.candidates)
  console.log(`Ferratas: ${segs.size} segments → ${plans.length} spots; looking up elevation for ${needElev.length} candidate start points…`)
  await elevations(needElev)
  let elevFallbacks = 0
  for (const p of plans) {
    if (p.start) continue
    const known = p.candidates.filter((c) => ekey(c) in elevCache)
    if (known.length) p.start = known.sort((a, b) => elevCache[ekey(a)] - elevCache[ekey(b)])[0]
    else {
      p.start = p.candidates.length && p.segs.some((s) => s.oneway) ? p.candidates[0] : p.fallback
      elevFallbacks++
    }
  }

  const mode = <T,>(xs: (T | null | undefined)[]) => {
    const c = new Map<T, number>()
    for (const x of xs) if (x != null) c.set(x, (c.get(x) ?? 0) + 1)
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }
  const usedNodes = new Set<Row>()
  for (const p of plans) {
    const g = p.segs
    const relTags = p.rel?.tags ?? {}
    const graded = g.filter((s) => s.scale != null)
    const relScale = parseScale(relTags.via_ferrata_scale)
    const values = [...graded.map((s) => s.scale!), ...(relScale != null ? [relScale] : [])]
    const hardest = graded.sort((a, b) => b.scale! - a.scale!)[0]
    const lead = [...g].sort((a, b) => (b.name ? 1 : 0) - (a.name ? 1 : 0) || lineLength(b.line) - lineLength(a.line))[0]
    const relName = p.rel ? nameOf(p.rel.row, relTags) : null
    // A group of "Name: section" ways is called "Name".
    const groupName = relName ?? (lead.name && g.filter((s) => s.name).length > 1 && lead.name.includes(':') ? lead.name.split(':')[0].trim() : lead.name)
    const mainTags = p.rel ? relTags : lead.tags
    const id = p.rel ? osmId('relation', p.rel.row.osmId) : osmId('way', Math.min(...g.map((s) => s.row.osmId)))
    const startNode = startNodes.find((n) => n.p === p.start)
    if (startNode) usedNodes.add(startNode.row)
    const total = Math.round(g.reduce((s, x) => s + lineLength(x.line), 0))
    spots.set(id, {
      id,
      kind: 'ferrata',
      name: groupName,
      name_alt: altName(mainTags, groupName),
      lng: p.start![0],
      lat: p.start![1],
      country: mode(g.map((s) => s.row.countryCode)) ?? p.rel?.row.countryCode ?? null,
      parent_id: (() => {
        const pid = mode(g.map((s) => s.row.parentId)) ?? p.rel?.row.parentId
        return pid != null ? osmId('relation', pid) : null
      })(),
      route_count: null,
      grade_system: values.length ? 'via_ferrata' : null,
      grade_min: values.length ? scaleLabel(Math.min(...values)) : null,
      grade_max: values.length ? scaleLabel(Math.max(...values)) : null,
      ferrata_scale: (relScale != null && (!hardest || relScale > hardest.scale!) ? relTags.via_ferrata_scale : hardest?.tags.via_ferrata_scale) ?? null,
      rock: null,
      length_min: null,
      length_max: total || null,
      website: website(mainTags) ?? g.map((s) => website(s.tags)).find(Boolean) ?? null,
      wikidata: mainTags.wikidata ?? g.map((s) => s.tags.wikidata).find(Boolean) ?? null,
      image: commonsFile(mainTags) ?? g.map((s) => commonsFile(s.tags)).find(Boolean) ?? null,
      tags: mainTags,
      sections:
        g.length > 1
          ? g.slice(0, 60).map((s) => ({ id: osmId('way', s.row.osmId), name: s.name, scale: s.tags.via_ferrata_scale ?? null }))
          : null,
    })
  }
  // Ferrata relations whose ways aren't in the export, and lone start nodes far from any mapped way.
  for (const rel of ferrataRels) {
    const id = osmId('relation', rel.row.osmId)
    if (spots.has(id) || rel.members.some((m) => segs.has(m))) continue
    const v = parseScale(rel.tags.via_ferrata_scale)
    const name = nameOf(rel.row, rel.tags)
    spots.set(id, {
      id, kind: 'ferrata', name, name_alt: altName(rel.tags, name), lng: rel.row.lon, lat: rel.row.lat, country: rel.row.countryCode,
      parent_id: rel.row.parentId != null ? osmId('relation', rel.row.parentId) : null, route_count: null,
      grade_system: v != null ? 'via_ferrata' : null, grade_min: v != null ? scaleLabel(v) : null, grade_max: v != null ? scaleLabel(v) : null,
      ferrata_scale: rel.tags.via_ferrata_scale ?? null, rock: null, length_min: null, length_max: null, website: website(rel.tags),
      wikidata: rel.tags.wikidata ?? null, image: commonsFile(rel.tags), tags: rel.tags, sections: null,
    })
    bump('ferrata relations without mapped ways')
  }
  for (const n of startNodes) {
    if (usedNodes.has(n.row) || near(n.p, 500).size) continue
    const id = osmId('node', n.row.osmId)
    const name = nameOf(n.row, n.tags) ?? (/ferrata|klettersteig/i.test(n.tags.description ?? '') ? n.tags.description : null)
    const v = parseScale(n.tags.via_ferrata_scale)
    spots.set(id, {
      id, kind: 'ferrata', name, name_alt: null, lng: n.p[0], lat: n.p[1], country: n.row.countryCode,
      parent_id: n.row.parentId != null ? osmId('relation', n.row.parentId) : null, route_count: null,
      grade_system: v != null ? 'via_ferrata' : null, grade_min: v != null ? scaleLabel(v) : null, grade_max: v != null ? scaleLabel(v) : null,
      ferrata_scale: n.tags.via_ferrata_scale ?? null, rock: null, length_min: null, length_max: null, website: website(n.tags),
      wikidata: n.tags.wikidata ?? null, image: commonsFile(n.tags), tags: n.tags, sections: null,
    })
    bump('ferrata start nodes without mapped ways')
  }
  bump('ferrata: unnamed scraps under 150 m dropped', droppedTiny)
  bump('ferrata: start point fell back to midpoint/first oneway end', elevFallbacks)

  // ── Report ──
  const all = [...spots.values()]
  const byKind: Record<string, number> = {}
  for (const s of all) byKind[s.kind] = (byKind[s.kind] ?? 0) + 1
  console.log('\nSpots by kind:', byKind, `total ${all.length}`)
  console.log('Notes:', stats)
  const checks: [string, (s: Spot) => boolean][] = [
    ['Tisá (Tiské stěny)', (s) => s.id === 'osm:relation/4801081'],
    ['Ostrov', (s) => s.id === 'osm:relation/4808517'],
    ['Kapucínské skály', (s) => s.id === 'osm:relation/14301282'],
    ['Děčín Pastýřská stěna', (s) => s.id === 'osm:relation/10601614'],
    ['Johann-Klettersteig (Dachstein)', (s) => s.kind === 'ferrata' && /Johann/.test(s.name ?? '') && s.lat > 47.4 && s.lat < 47.56],
    ['Anna Klettersteig (Dachstein)', (s) => s.kind === 'ferrata' && /^Anna/.test(s.name ?? '') && s.lat > 47.4 && s.lat < 47.56],
  ]
  for (const [label, f] of checks) {
    const s = all.find(f)
    console.log(`  ${s ? '✓' : '✗'} ${label}${s ? `: ${s.name} [${s.kind}] ${s.grade_system ?? ''} ${s.grade_min ?? ''}–${s.grade_max ?? ''} routes=${s.route_count ?? '-'}` : ''}`)
  }
  const dach = all.filter((s) => s.kind === 'ferrata' && s.lat > 47.4 && s.lat < 47.56 && s.lng > 13.5 && s.lng < 13.8)
  console.log(`  Dachstein bbox ferratas: ${dach.length}`)
  if (dryRun) {
    writeFileSync(join(cacheDir, 'spots.json'), JSON.stringify(all))
    return console.log(`\nDry run: nothing written (spots in ${join(cacheDir, 'spots.json')}).`)
  }

  // ── Write ──
  const url = process.env.VITE_SUPABASE_URL
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!url || !secret) throw new Error('Missing VITE_SUPABASE_URL / SUPABASE_SECRET_KEY (see .env.example)')
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  const { count: before } = await admin.from('external_spots').select('id', { count: 'exact', head: true })
  if (before && all.length < before * 0.5) throw new Error(`Only ${all.length} spots vs ${before} in the table; refusing to import (broken export?)`)
  for (let i = 0; i < all.length; i += 1000) {
    const batch = all.slice(i, i + 1000).map((s) => ({ ...s, updated_at: runStart }))
    const { error } = await admin.from('external_spots').upsert(batch, { onConflict: 'id' })
    if (error) throw new Error(`upsert batch ${i / 1000}: ${error.message}`)
    process.stdout.write(`\rUpserted ${Math.min(i + 1000, all.length)}/${all.length}`)
  }
  const { count: removed, error: delErr } = await admin.from('external_spots').delete({ count: 'exact' }).lt('updated_at', runStart)
  if (delErr) throw new Error(`delete vanished: ${delErr.message}`)
  const { count: after } = await admin.from('external_spots').select('id', { count: 'exact', head: true })
  console.log(`\nDone: ${all.length} upserted, ${removed ?? 0} vanished upstream and removed, ${after} in the table (was ${before ?? 0}).`)
}

await main()
