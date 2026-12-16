import { useEffect, useMemo, useRef, useState } from 'react'
import { Glass, Icon } from './Glass'
import type { Place } from '../places'

const CHIPS = [
  { label: 'Restaurants', icon: 'restaurant' },
  { label: 'Coffee', icon: 'local_cafe' },
  { label: 'Parks', icon: 'park' },
  { label: 'Hotels', icon: 'hotel' },
  { label: 'Gas', icon: 'local_gas_station' },
]

export function SearchPill({ places, onPick }: { places: Place[]; onPick: (p: Place) => void }) {
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const [chip, setChip] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const results = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return places
    return places.filter((p) => `${p.name} ${p.category} ${p.neighborhood}`.toLowerCase().includes(s))
  }, [q, places])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pick = (p: Place) => {
    onPick(p)
    setQ('')
    input.current?.blur()
  }

  const showResults = focused

  return (
    <div className="search-wrap float float--tl">
      <Glass className="search" bezel={20} refraction={44}>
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
            placeholder="Search Maper"
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 120)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) pick(results[0])
              if (e.key === 'Escape') input.current?.blur()
            }}
            aria-label="Search Maper"
          />
          {q ? (
            <button className="icon-btn sm" onClick={() => setQ('')} aria-label="Clear">
              <Icon name="close" />
            </button>
          ) : (
            <kbd className="kbd">⌘K</kbd>
          )}
        </div>
        <div className="chips" role="toolbar" aria-label="Categories">
          {CHIPS.map((c) => (
            <button
              key={c.label}
              className={`chip ${chip === c.label ? 'is-on' : ''}`}
              onClick={() => setChip((v) => (v === c.label ? null : c.label))}
            >
              <Icon name={chip === c.label ? 'check' : c.icon} />
              {c.label}
            </button>
          ))}
        </div>
      </Glass>

      <Glass className={`suggest ${showResults ? 'is-open' : ''}`} bezel={18} refraction={36}>
        <div className="suggest-head">{q ? 'Results' : 'Nearby'}</div>
        {results.length === 0 && <div className="suggest-empty">No places match “{q}”</div>}
        {results.map((p, i) => (
          <button key={p.id} className="suggest-item" style={{ ['--i' as string]: i }} onMouseDown={() => pick(p)}>
            <span className="suggest-icon">
              <Icon name={p.icon} fill />
            </span>
            <span className="suggest-text">
              <strong>{p.name}</strong>
              <small>
                {p.category} · {p.neighborhood}
              </small>
            </span>
            <Icon name="north_west" className="suggest-go" />
          </button>
        ))}
      </Glass>
    </div>
  )
}
