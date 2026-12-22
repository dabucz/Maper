import { Icon } from './Glass'
import type { ShowOnMap as Show } from '../climbing'

type Props = { show: Show; onChange: (s: Show) => void; signedIn: boolean }

const ACCOUNT: { id: 'mine' | 'shared' | 'trails'; icon: string; label: string; title: string }[] = [
  { id: 'mine', icon: 'person_pin_circle', label: 'Mine', title: 'My places' },
  { id: 'shared', icon: 'group', label: 'Shared', title: 'Shared with me' },
  { id: 'trails', icon: 'route', label: 'Trails', title: 'Trails' },
]
const CLIMBING: { id: 'crags' | 'boulders' | 'ferratas'; icon: string; label: string; title: string }[] = [
  { id: 'crags', icon: 'filter_hdr', label: 'Crags', title: 'Crags and climbing areas' },
  { id: 'boulders', icon: 'circle', label: 'Boulders', title: 'Boulders' },
  { id: 'ferratas', icon: 'cable', label: 'Ferratas', title: 'Via ferratas' },
]

/** Layers popover → "Show on map": the account's own layers, then the climbing overlay (switch + chips, like Labels & roads). */
export function ShowOnMap({ show, onChange, signedIn }: Props) {
  const climbing = show.climbing && signedIn
  return (
    <div className="show-on-map">
      <div className="layers-head">Show on map</div>
      <div className="layer-chips show-chips" inert={!signedIn} title={signedIn ? undefined : 'Sign in to see your places and trails'}>
        {ACCOUNT.map((l) => {
          const on = show[l.id] && signedIn
          return (
            <button key={l.id} className={`chip ${on ? 'is-on' : ''}`} onClick={() => onChange({ ...show, [l.id]: !show[l.id] })} aria-pressed={on} title={l.title}>
              <Icon name={on ? 'check' : l.icon} />
              {l.label}
            </button>
          )
        })}
      </div>
      <button className={`layer-toggle climb-toggle ${signedIn ? '' : 'is-disabled'}`} onClick={() => signedIn && onChange({ ...show, climbing: !show.climbing })} aria-pressed={climbing} aria-disabled={!signedIn}>
        <Icon name="landscape" fill={climbing} />
        <span className="grow">
          Climbing
          <small>{signedIn ? 'Crags, boulders, via ferratas' : 'Sign in to see climbing spots'}</small>
        </span>
        <span className={`switch ${climbing ? 'is-on' : ''}`}>
          <span className="switch-thumb">{climbing && <Icon name="check" />}</span>
        </span>
      </button>
      <div className={`layer-collapse ${climbing ? 'is-open' : ''}`} inert={!climbing}>
        <div className="layer-collapse-inner">
          <div className="layer-chips">
            {CLIMBING.map((l) => (
              <button key={l.id} className={`chip climb-chip climb-chip--${l.id} ${show[l.id] ? 'is-on' : ''}`} onClick={() => onChange({ ...show, [l.id]: !show[l.id] })} aria-pressed={show[l.id]} title={l.title}>
                <span className="climb-chip-dot" aria-hidden="true" />
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
