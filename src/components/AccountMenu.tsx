import { useEffect, useState, type FormEvent } from 'react'
import { Glass, Icon } from './Glass'
import type { Account } from '../account'
import type { Dialog } from '../App'
import { formatDistance } from '../places'
import { trailKm } from '../trails'

type Props = {
  account: Account
  open: boolean
  onToast: (m: string) => void
  onFilter: (f: string) => void
  onDialog: (d: Dialog) => void
  /** Open a trail's card and fly to it. */
  onTrail: (id: string) => void
}

export function AccountMenu({ account, open, onToast, onFilter, onDialog, onTrail }: Props) {
  return (
    <Glass className={`layers account-menu ${open ? 'is-open' : ''}`} bezel={20} refraction={40} inert={!open} aria-label="Account">
      {!account.enabled ? (
        <p className="menu-note">Accounts aren’t configured in this build (no Supabase keys).</p>
      ) : !account.authReady ? (
        <div className="menu-loading"><Icon name="progress_activity" className="spin" /></div>
      ) : account.signedIn ? (
        <SignedIn account={account} open={open} onToast={onToast} onFilter={onFilter} onDialog={onDialog} onTrail={onTrail} />
      ) : (
        <SignInForm account={account} onToast={onToast} />
      )}
    </Glass>
  )
}

function SignInForm({ account, onToast }: { account: Account; onToast: (m: string) => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const err = mode === 'in' ? await account.signIn(email, password) : await account.signUp(email, password, username)
    setBusy(false)
    if (err) setError(err)
    else onToast(mode === 'in' ? 'Signed in' : 'Welcome to Maper')
  }

  return (
    <form className="auth" onSubmit={submit}>
      <div className="layers-head">Your Maper</div>
      <p className="menu-note">Sign in to keep your own places and lists, and to share them with friends.</p>
      <div className="seg-tabs" style={{ ['--i' as string]: mode === 'in' ? 0 : 1 }}>
        <span className="seg-tabs-thumb" aria-hidden="true" />
        <button type="button" className={mode === 'in' ? 'is-on' : ''} onClick={() => setMode('in')}>Sign in</button>
        <button type="button" className={mode === 'up' ? 'is-on' : ''} onClick={() => setMode('up')}>Create account</button>
      </div>
      <label className="field">
        <Icon name="mail" />
        <input type="email" required autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      {mode === 'up' && (
        <label className="field">
          <Icon name="alternate_email" />
          <input
            required
            minLength={3}
            maxLength={24}
            pattern="@?[A-Za-z0-9_.]{3,24}"
            title="3–24 letters, digits, _ or ."
            autoComplete="username"
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
      )}
      <label className="field">
        <Icon name="key" />
        <input
          type="password"
          required
          minLength={mode === 'up' ? 8 : undefined}
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          placeholder={mode === 'up' ? 'Password (8+ characters)' : 'Password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn--filled btn--wide" disabled={busy}>
        {busy ? <Icon name="progress_activity" className="spin" /> : mode === 'in' ? 'Sign in' : 'Create account'}
      </button>
    </form>
  )
}

function SignedIn({ account, open, onToast, onFilter, onDialog, onTrail }: Props) {
  const { profile, places, lists } = account
  const [editing, setEditing] = useState(false)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [newList, setNewList] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) {
      setEditing(false)
      setNewList(null)
      setConfirmDelete(false)
    }
  }, [open])

  if (!profile) return <div className="menu-loading"><Icon name="progress_activity" className="spin" /></div>

  const mine = places.filter((p) => p.kind === 'mine').length
  const shared = places.length - mine

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    const err = await account.updateProfile({ username, display_name: displayName })
    if (err) onToast(err.includes('duplicate') ? 'That username is taken' : err.includes('check') ? 'Usernames are 3–24 letters, digits, _ or .' : err)
    else {
      setEditing(false)
      onToast('Profile saved')
    }
  }

  const createList = async (e: FormEvent) => {
    e.preventDefault()
    if (!newList?.trim()) return
    const { error } = await account.createList(newList)
    if (error) onToast(error)
    else setNewList(null)
  }

  return (
    <div className="account">
      <div className="profile">
        <span className="avatar is-signed-in avatar--lg"><span className="avatar-initial">{(profile.display_name || profile.username).slice(0, 1).toUpperCase()}</span></span>
        <span className="profile-text">
          <strong>{profile.display_name || `@${profile.username}`}</strong>
          <small>{profile.display_name ? `@${profile.username} · ` : ''}{account.email}</small>
        </span>
        <button
          className={`icon-btn sm ${editing ? 'is-on' : ''}`}
          aria-label="Edit profile"
          onClick={() => {
            setUsername(profile.username)
            setDisplayName(profile.display_name ?? '')
            setEditing((v) => !v)
          }}
        >
          <Icon name="edit" />
        </button>
      </div>

      {editing && (
        <form className="inline-form" onSubmit={saveProfile}>
          <label className="field">
            <Icon name="badge" />
            <input placeholder="Display name" maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="field">
            <Icon name="alternate_email" />
            <input required placeholder="Username" pattern="@?[A-Za-z0-9_.]{3,24}" value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <button className="btn btn--filled btn--wide">Save profile</button>
        </form>
      )}

      <div className="stats">
        <button onClick={() => onFilter('mine')}>
          <strong>{mine}</strong> <span>your places</span>
        </button>
        <button onClick={() => onFilter('shared')} disabled={!shared}>
          <strong>{shared}</strong> <span>shared with you</span>
        </button>
      </div>

      {mine === 0 && (
        <div className="empty-card">
          <Icon name="add_location_alt" />
          <p>
            <strong>Add your first place</strong>
            <br />
            Right-click the map (long-press on a phone) to drop a pin.
          </p>
        </div>
      )}

      <div className="menu-section">
        <div className="layers-head row">
          <span>Lists</span>
          <button className="text-btn" onClick={() => setNewList((v) => (v === null ? '' : null))}>
            <Icon name={newList === null ? 'add' : 'close'} /> {newList === null ? 'New list' : 'Cancel'}
          </button>
        </div>
        {newList !== null && (
          <form className="inline-form row" onSubmit={createList}>
            <label className="field grow">
              <Icon name="bookmark" />
              <input autoFocus maxLength={60} placeholder="List name" value={newList} onChange={(e) => setNewList(e.target.value)} />
            </label>
            <button className="btn btn--filled">Create</button>
          </form>
        )}
        {lists.length === 0 && newList === null && <p className="menu-note">Group places into lists like “Climbing” or “Summer trip”, and share a whole list at once.</p>}
        <ul className="list-rows">
          {lists.map((l) => {
            const n = l.placeIds.filter((id) => places.some((p) => p.id === id)).length
            const people = account.listShares[l.id]?.length ?? 0
            return (
              <li key={l.id}>
                <button className="list-row" style={{ ['--c' as string]: l.color }} onClick={() => onFilter(`list:${l.id}`)}>
                  <span className="suggest-icon"><Icon name={l.mine ? l.icon : 'folder_shared'} fill /></span>
                  <span className="suggest-text">
                    <strong>{l.name}</strong>
                    <small>
                      {n} place{n === 1 ? '' : 's'}
                      {l.mine ? (people ? ` · shared with ${people}` : '') : ` · from @${l.owner.username}`}
                    </small>
                  </span>
                </button>
                <button className="icon-btn sm" aria-label={`${l.name} settings`} onClick={() => onDialog({ type: 'list', listId: l.id })}>
                  <Icon name={l.mine ? 'person_add' : 'more_horiz'} />
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="menu-section">
        <div className="layers-head">Trails</div>
        {account.trails.length === 0 && <p className="menu-note">Draw a route with the ruler (bottom right), then save it as a trail.</p>}
        <ul className="list-rows">
          {account.trails.map((t) => {
            const people = account.trailShares[t.id]?.length ?? 0
            return (
              <li key={t.id}>
                <button className="list-row" style={{ ['--c' as string]: t.color }} onClick={() => onTrail(t.id)}>
                  <span className="suggest-icon"><Icon name={t.mine ? (t.closed ? 'cycle' : 'route') : 'group'} /></span>
                  <span className="suggest-text">
                    <strong>{t.name}</strong>
                    <small>
                      {formatDistance(trailKm(t))}
                      {t.closed ? ' loop' : ''}
                      {t.mine ? (people ? ` · shared with ${people}` : '') : ` · from @${t.owner.username}`}
                    </small>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="menu-foot">
        <button className="text-btn" onClick={() => account.signOut().then(() => onToast('Signed out'))}>
          <Icon name="logout" /> Sign out
        </button>
        <button
          className={`text-btn danger ${confirmDelete ? 'is-armed' : ''}`}
          onClick={async () => {
            if (!confirmDelete) return setConfirmDelete(true)
            const err = await account.deleteAccount()
            onToast(err ?? 'Account deleted')
          }}
        >
          <Icon name="delete_forever" /> {confirmDelete ? 'Click again: delete everything' : 'Delete account'}
        </button>
      </div>
    </div>
  )
}
