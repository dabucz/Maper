import { useEffect, useRef, useState } from 'react'
import { Glass, Icon } from './Glass'
import {
  PLACES,
  SOURCE,
  directionsUrl,
  distanceKm,
  earthUrl,
  formatCoords,
  formatDistance,
  regionFor,
  staticImage,
  type Place,
} from '../places'

const TABS = ['Overview', 'Nearby', 'About'] as const
type Tab = (typeof TABS)[number]

const d = (n: number) => ({ ['--d' as string]: n })

export function PlacePanel({
  place,
  onClose,
  onPick,
  onToast,
}: {
  place: Place | null
  onClose: () => void
  onPick: (p: Place) => void
  onToast: (m: string) => void
}) {
  // Keep the last place rendered so the exit animation has content.
  const [shown, setShown] = useState<Place | null>(place)
  const [tab, setTab] = useState<Tab>('Overview')
  const [saved, setSaved] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem('maper.saved') ?? '[]')))
  const [heroLoaded, setHeroLoaded] = useState(false)
  const [region, setRegion] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const open = !!place

  useEffect(() => {
    if (!place) return
    if (place.id !== shown?.id) setHeroLoaded(false)
    setShown(place)
    setTab('Overview')
    setRegion(null)
    scroller.current?.scrollTo({ top: 0, behavior: 'smooth' })
    let live = true
    regionFor(place).then((r) => live && setRegion(r))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place])

  useEffect(() => localStorage.setItem('maper.saved', JSON.stringify([...saved])), [saved])

  const p = shown
  if (!p) return <Glass className="panel" aria-hidden inert />

  const isSaved = saved.has(p.id)
  const nearby = PLACES.filter((o) => o.id !== p.id)
    .map((o) => ({ place: o, km: distanceKm(p.lngLat, o.lngLat) }))
    .sort((a, b) => a.km - b.km)

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      onToast(`${label} copied`)
    } catch {
      onToast('Couldn’t copy')
    }
  }

  return (
    <Glass
      className={`panel ${open ? 'is-open' : ''}`}
      style={{ ['--accent' as string]: p.color }}
      bezel={26}
      refraction={60}
      blur={14}
      role="dialog"
      aria-label={p.name}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="panel-scroll" ref={scroller}>
        <div className="hero r" style={d(0)}>
          <img
            key={p.id}
            src={staticImage(p, { zoom: 14.2, bearing: p.camera.heading, pitch: 55 })}
            alt=""
            className={heroLoaded ? 'is-loaded' : ''}
            onLoad={() => setHeroLoaded(true)}
          />
          <div className="hero-shade" />
          <div className="hero-top">
            <button className="icon-btn glassy" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          </div>
          <span className="hero-badge">
            <Icon name={p.category.icon} fill /> {p.category.label}
          </span>
        </div>

        <header className="head">
          <h1 className="r" style={d(1)}>{p.name}</h1>
          <div className="meta muted r" style={d(2)}>
            <span className="dot" style={{ background: p.color }} />
            {region ?? <span className="skeleton" />}
          </div>
          <div className="meta muted r" style={d(3)}>
            {p.elevation != null && (
              <>
                <Icon name="elevation" className="inline" /> {p.elevation.toLocaleString()} m ·{' '}
              </>
            )}
            {nearby[0] && (
              <>
                {formatDistance(nearby[0].km)} to {nearby[0].place.name}
              </>
            )}
          </div>
        </header>

        <div className="actions r" style={d(4)}>
          <a className="action primary" href={directionsUrl(p)} target="_blank" rel="noreferrer">
            <span className="action-icon"><Icon name="directions" fill /></span>
            Directions
          </a>
          <a className="action" href={earthUrl(p)} target="_blank" rel="noreferrer">
            <span className="action-icon"><Icon name="public" /></span>
            Earth
          </a>
          <button
            className={`action ${isSaved ? 'is-saved' : ''}`}
            onClick={() => {
              setSaved((s) => {
                const n = new Set(s)
                if (n.has(p.id)) n.delete(p.id)
                else n.add(p.id)
                return n
              })
              onToast(isSaved ? 'Removed from saved' : 'Saved')
            }}
          >
            <span className="action-icon"><Icon name="bookmark" fill={isSaved} /></span>
            {isSaved ? 'Saved' : 'Save'}
          </button>
          <button className="action" onClick={() => copy(`${location.origin}/?place=${p.id}`, 'Link')}>
            <span className="action-icon"><Icon name="share" /></span>
            Share
          </button>
        </div>

        <nav className="tabs r" style={{ ...d(5), ['--t' as string]: TABS.indexOf(tab) }}>
          {TABS.map((t) => (
            <button key={t} className={`tab ${t === tab ? 'is-on' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
          <span className="tab-ink" />
        </nav>

        <div className="tab-body" key={tab}>
          {tab === 'Overview' && (
            <>
              <ul className="info">
                <li className="r clickable" style={d(6)} onClick={() => copy(`${p.lngLat[1]}, ${p.lngLat[0]}`, 'Coordinates')}>
                  <Icon name="my_location" />
                  <span className="grow">{formatCoords(p.lngLat)}</span>
                  <Icon name="content_copy" className="trail" />
                </li>
                {region && (
                  <li className="r" style={d(7)}>
                    <Icon name="location_on" />
                    <span>{region}</span>
                  </li>
                )}
                {p.elevation != null && (
                  <li className="r" style={d(8)}>
                    <Icon name="elevation" />
                    <span>{p.elevation.toLocaleString()} m above sea level</span>
                  </li>
                )}
                {p.google?.cid && (
                  <li className="r" style={d(9)}>
                    <Icon name="map" />
                    <a className="link" href={`https://maps.google.com/?cid=${p.google.cid}`} target="_blank" rel="noreferrer">
                      View on Google Maps
                    </a>
                  </li>
                )}
              </ul>

              <section className="r" style={d(10)}>
                <h2>Views</h2>
                <div className="photos">
                  {[
                    { style: 'mapbox/satellite-v9', zoom: 15.5, bearing: 0, pitch: 0 },
                    { style: 'mapbox/satellite-streets-v12', zoom: 12.5, bearing: 40, pitch: 50 },
                    { style: 'mapbox/outdoors-v12', zoom: 11, bearing: 0, pitch: 0 },
                  ].map((o, i) => (
                    <img key={`${p.id}-${i}`} src={staticImage(p, { ...o, w: 300, h: 300 })} alt="" loading="lazy" />
                  ))}
                </div>
              </section>
            </>
          )}

          {tab === 'Nearby' && (
            <ul className="nearby">
              {nearby.map(({ place: o, km }, i) => (
                <li key={o.id} className="r" style={d(i)}>
                  <button onClick={() => onPick(o)} style={{ ['--c' as string]: o.color }}>
                    <span className="suggest-icon">
                      <Icon name={o.category.icon} fill />
                    </span>
                    <span className="suggest-text">
                      <strong>{o.name}</strong>
                      <small>{o.category.label}</small>
                    </span>
                    <span className="nearby-km">{formatDistance(km)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {tab === 'About' && (
            <section>
              <ul className="info">
                <li className="r" style={d(0)}>
                  <Icon name="travel_explore" />
                  <span>
                    Imported from Google Earth
                    <br />
                    <a className="link" href={SOURCE.url} target="_blank" rel="noreferrer">
                      {SOURCE.title}
                    </a>
                  </span>
                </li>
                <li className="r" style={d(1)}>
                  <Icon name="videocam" />
                  <span>
                    Saved view: {formatDistance(p.camera.range / 1000)} away, heading {Math.round(((p.camera.heading % 360) + 360) % 360)}°
                    {p.camera.tilt > 1 && `, tilt ${Math.round(p.camera.tilt)}°`}
                  </span>
                </li>
                <li className="r" style={d(2)}>
                  <Icon name="palette" />
                  <span className="grow">Pin colour</span>
                  <span className="swatch" style={{ background: p.color }} />
                </li>
              </ul>
            </section>
          )}
        </div>
        <div className="panel-foot">Maper</div>
      </div>
    </Glass>
  )
}
