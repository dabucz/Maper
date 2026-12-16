import { useEffect, useRef, useState } from 'react'
import { Glass, Icon } from './Glass'
import { staticImage, type Place } from '../places'

const TABS = ['Overview', 'Reviews', 'About'] as const
type Tab = (typeof TABS)[number]

function Stars({ value }: { value: number }) {
  return (
    <span className="stars" aria-label={`${value} out of 5`}>
      {[0, 1, 2, 3, 4].map((i) => {
        const f = Math.max(0, Math.min(1, value - i))
        return (
          <span key={i} className="star">
            <Icon name="star" fill />
            <span className="star-fill" style={{ width: `${f * 100}%` }}>
              <Icon name="star" fill />
            </span>
          </span>
        )
      })}
    </span>
  )
}

const REVIEWS = [
  { name: 'Maya R.', when: '2 weeks ago', rating: 5, text: 'Best sunset spot in the city. Watch the seaplanes take off while the lake turns orange.' },
  { name: 'Jonas K.', when: '1 month ago', rating: 5, text: 'Great for a morning walk, the historic ships are a fun bonus. Kayak rentals right next door.' },
  { name: 'Priya S.', when: '3 months ago', rating: 4, text: 'Lovely and well kept. Gets busy on summer weekends, so come early.' },
]

export function PlacePanel({
  place,
  onClose,
  onToast,
}: {
  place: Place | null
  onClose: () => void
  onToast: (m: string) => void
}) {
  // Keep the last place rendered so the exit animation has content.
  const [shown, setShown] = useState<Place | null>(place)
  const [tab, setTab] = useState<Tab>('Overview')
  const [saved, setSaved] = useState(false)
  const [heroLoaded, setHeroLoaded] = useState(false)
  const [hoursOpen, setHoursOpen] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const open = !!place

  useEffect(() => {
    if (place) {
      if (place.id !== shown?.id) setHeroLoaded(false)
      setShown(place)
      setTab('Overview')
      setHoursOpen(false)
      scroller.current?.scrollTo({ top: 0 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place])

  const p = shown
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long' })

  const share = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/?place=${p?.id}`)
      onToast('Link copied to clipboard')
    } catch {
      onToast('Couldn’t copy link')
    }
  }

  return (
    <Glass
      className={`panel ${open ? 'is-open' : ''}`}
      bezel={26}
      refraction={60}
      blur={14}
      role="dialog"
      aria-label={p?.name}
      aria-hidden={!open}
      inert={!open}
    >
      {p && (
        <div className="panel-scroll" ref={scroller}>
          <div className="hero r" style={{ ['--d' as string]: 0 }}>
            <img
              key={p.id}
              src={staticImage(p, { bearing: -30 })}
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
              <Icon name="photo_camera" /> 24 photos
            </span>
          </div>

          <header className="head">
            <h1 className="r" style={{ ['--d' as string]: 1 }}>{p.name}</h1>
            <div className="meta r" style={{ ['--d' as string]: 2 }}>
              <strong>{p.rating.toFixed(1)}</strong>
              <Stars value={p.rating} />
              <span className="muted">({p.reviews.toLocaleString()})</span>
            </div>
            <div className="meta muted r" style={{ ['--d' as string]: 3 }}>
              {p.priceOrType} · <Icon name={p.icon} className="inline" /> {p.neighborhood}
            </div>
            <div className="meta r" style={{ ['--d' as string]: 4 }}>
              <span className={p.status.open ? 'open' : 'closed'}>{p.status.open ? 'Open' : 'Closed'}</span>
              <span className="muted">· {p.status.label}</span>
            </div>
          </header>

          <div className="actions r" style={{ ['--d' as string]: 5 }}>
            <button className="action primary" onClick={() => onToast('Directions are coming soon')}>
              <span className="action-icon"><Icon name="directions" fill /></span>
              Directions
            </button>
            <button className="action" onClick={() => onToast('Navigation is coming soon')}>
              <span className="action-icon"><Icon name="navigation" /></span>
              Start
            </button>
            <button
              className={`action ${saved ? 'is-saved' : ''}`}
              onClick={() => {
                setSaved((s) => !s)
                onToast(saved ? 'Removed from saved' : 'Saved to your list')
              }}
            >
              <span className="action-icon"><Icon name="bookmark" fill={saved} /></span>
              {saved ? 'Saved' : 'Save'}
            </button>
            <button className="action" onClick={share}>
              <span className="action-icon"><Icon name="share" /></span>
              Share
            </button>
          </div>

          <nav className="tabs r" style={{ ['--d' as string]: 6, ['--t' as string]: TABS.indexOf(tab) }}>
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
                  <li className="r" style={{ ['--d' as string]: 7 }}>
                    <Icon name="location_on" />
                    <span>{p.address}</span>
                  </li>
                  <li className="r clickable" style={{ ['--d' as string]: 8 }} onClick={() => setHoursOpen((v) => !v)}>
                    <Icon name="schedule" />
                    <span className="grow">
                      <span className={p.status.open ? 'open' : 'closed'}>{p.status.open ? 'Open' : 'Closed'}</span> · {p.status.label}
                      <div className={`hours ${hoursOpen ? 'is-open' : ''}`}>
                        <div>
                          {p.hours.map((h) => (
                            <div key={h.day} className={`hours-row ${h.day === today ? 'is-today' : ''}`}>
                              <span>{h.day}</span>
                              <span>{h.time}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </span>
                    <Icon name="expand_more" className={`chev ${hoursOpen ? 'is-up' : ''}`} />
                  </li>
                  <li className="r" style={{ ['--d' as string]: 9 }}>
                    <Icon name="public" />
                    <span className="link">{p.website}</span>
                  </li>
                  <li className="r" style={{ ['--d' as string]: 10 }}>
                    <Icon name="call" />
                    <span>{p.phone}</span>
                  </li>
                  <li className="r" style={{ ['--d' as string]: 11 }}>
                    <Icon name="pin_drop" />
                    <span>{p.plusCode}</span>
                  </li>
                </ul>

                <section className="r" style={{ ['--d' as string]: 12 }}>
                  <h2>Photos</h2>
                  <div className="photos">
                    {[
                      { style: 'mapbox/satellite-v9', zoom: 17, bearing: 40, pitch: 0 },
                      { style: 'mapbox/standard', zoom: 16.6, bearing: -60, pitch: 60 },
                      { style: 'mapbox/satellite-streets-v12', zoom: 15.4, bearing: 120, pitch: 50 },
                    ].map((o, i) => (
                      <img key={i} src={staticImage(p, { ...o, w: 300, h: 300 })} alt="" loading="lazy" />
                    ))}
                  </div>
                </section>
              </>
            )}

            {tab === 'Reviews' && (
              <section className="reviews">
                <div className="score r" style={{ ['--d' as string]: 0 }}>
                  <span className="score-big">{p.rating.toFixed(1)}</span>
                  <span>
                    <Stars value={p.rating} />
                    <small className="muted">{p.reviews.toLocaleString()} reviews</small>
                  </span>
                </div>
                {REVIEWS.map((r, i) => (
                  <article className="review r" key={r.name} style={{ ['--d' as string]: i + 1 }}>
                    <div className="review-head">
                      <span className="review-avatar">{r.name[0]}</span>
                      <span>
                        <strong>{r.name}</strong>
                        <small className="muted">{r.when}</small>
                      </span>
                    </div>
                    <Stars value={r.rating} />
                    <p>{r.text}</p>
                  </article>
                ))}
              </section>
            )}

            {tab === 'About' && (
              <section>
                <p className="about r" style={{ ['--d' as string]: 0 }}>{p.description}</p>
                <h2 className="r" style={{ ['--d' as string]: 1 }}>Highlights</h2>
                <div className="tags">
                  {p.highlights.map((h, i) => (
                    <span className="tag r" key={h} style={{ ['--d' as string]: i + 2 }}>
                      <Icon name="check_circle" fill /> {h}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </div>
          <div className="panel-foot">Sample data · Maper preview</div>
        </div>
      )}
    </Glass>
  )
}
