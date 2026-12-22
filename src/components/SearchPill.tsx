import { useEffect, useMemo, useRef, useState } from 'react'
import { Glass, Icon } from './Glass'
import { distanceKm, formatDistance, type Place } from '../places'

export type Chip = { id: string; label: string; icon: string; color?: string }

type Props = {
  places: Place[]
  chips: Chip[]
  origin: () => [number, number] | null
  filter: string | null
  match: ((p: Place) => boolean) | null
  signedIn: boolean
  onFilter: (id: string | null) => void
  onPick: (p: Place) => void
}

export function SearchPill({ places, chips, origin, filter, match, signedIn, onFilter, onPick }: Props) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [center, setCenter] = useState<[number, number] | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const wrap = useRef<HTMLDivElement>(null)

  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = places.filter(
      (p) =>
        (!match || match(p)) &&
        (!s || `${p.name} ${p.category.label} ${p.notes ?? ''} ${p.owner?.username ?? ''}`.toLowerCase().includes(s)),
    )
    if (center) list.sort((a, b) => distanceKm(center, a.lngLat) - distanceKm(center, b.lngLat))
    return list
  }, [q, places, match, center])

  useEffect(() => setActive(0), [q, filter])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
      }
    }
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [])

  const show = () => {
    setCenter(origin())
    setOpen(true)
  }

  const pick = (p: Place) => {
    onPick(p)
    setQ('')
    setOpen(false)
    input.current?.blur()
  }

  return (
    <div className="search-wrap float float--tl" ref={wrap}>
      <Glass className={`search ${open ? 'is-open' : ''}`} bezel={20} refraction={44}>
        <div className="search-row">
          <span className="brand" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22">
              <defs>
                <linearGradient id="brand-g" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#7cacf8" />
                  <stop offset="1" stopColor="#0b57d0" />
                </linearGradient>
              </defs>
              <path d="M12 2.5c-3.9 0-7 3-7 6.9 0 5.1 7 12.1 7 12.1s7-7 7-12.1c0-3.9-3.1-6.9-7-6.9z" fill="url(#brand-g)" />
              <circle cx="12" cy="9.5" r="2.6" fill="#fff" fillOpacity=".92" />
            </svg>
          </span>
          <input
            ref={input}
            value={q}
            placeholder="Search your places"
            onChange={(e) => {
              setQ(e.target.value)
              if (!open) show()
            }}
            onFocus={show}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => Math.min(i + 1, results.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => Math.max(i - 1, 0))
              } else if (e.key === 'Enter' && results[active]) pick(results[active])
              else if (e.key === 'Escape') {
                setOpen(false)
                input.current?.blur()
              }
            }}
            aria-label="Search your places"
            aria-expanded={open}
            aria-controls="search-results"
            role="combobox"
          />
          {q ? (
            <button className="icon-btn sm" onClick={() => setQ('')} aria-label="Clear">
              <Icon name="close" />
            </button>
          ) : (
            <kbd className="kbd">⌘K</kbd>
          )}
        </div>

        <div className="chips" role="toolbar" aria-label="Filter by category">
          {chips.map((c) => (
            <button
              key={c.id}
              className={`chip ${filter === c.id ? 'is-on' : ''} ${c.color ? 'chip--list' : ''}`}
              style={c.color ? { ['--c' as string]: c.color } : undefined}
              onClick={() => onFilter(filter === c.id ? null : c.id)}
              aria-pressed={filter === c.id}
            >
              <Icon name={filter === c.id ? 'check' : c.icon} />
              {c.label}
            </button>
          ))}
        </div>

        {/* Results grow out of the same glass surface (no separate dropdown). */}
        <div className="search-results" aria-hidden={!open} inert={!open}>
          <div>
            <div className="search-results-inner" id="search-results" role="listbox">
              <div className="suggest-head">
                {q ? `${results.length} result${results.length === 1 ? '' : 's'}` : center ? 'Nearby' : 'Your places'}
              </div>
              {results.length === 0 && (
                <div className="suggest-empty">
                  {q ? `No places match “${q}”` : places.length ? 'Nothing here yet' : signedIn ? 'No places yet. Right-click or long-press the map to add one.' : 'No places'}
                </div>
              )}
              {results.map((p, i) => (
                <button
                  key={p.id}
                  role="option"
                  aria-selected={i === active}
                  className={`suggest-item ${i === active ? 'is-active' : ''}`}
                  style={{ ['--i' as string]: Math.min(i, 10), ['--c' as string]: p.color }}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(p)}
                >
                  <span className="suggest-icon">
                    <Icon name={p.category.icon} fill />
                  </span>
                  <span className="suggest-text">
                    <strong>{p.name}</strong>
                    <small>
                      {p.kind === 'shared' && p.owner ? `@${p.owner.username}` : p.category.label}
                      {center && ` · ${formatDistance(distanceKm(center, p.lngLat))}`}
                    </small>
                  </span>
                  <Icon name="north_west" className="suggest-go" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </Glass>
    </div>
  )
}
