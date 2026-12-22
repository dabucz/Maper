import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Glass, Icon } from './Glass'
import type { Account } from '../account'
import type { AddAt } from './MapView'
import type { Owner, Place } from '../places'
import { CATEGORIES, PIN_COLORS, categoryFor, formatCoords } from '../places'

/** Keeps the last non-null value so a closing dialog still has content during its exit animation. */
export function useLast<T>(value: T | null | undefined): T | null {
  const last = useRef<T | null>(null)
  if (value != null) last.current = value
  return last.current
}

export function Dialog({ open, title, icon, onClose, children }: { open: boolean; title: ReactNode; icon?: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className={`dialog-scrim ${open ? 'is-open' : ''}`} onPointerDown={(e) => e.target === e.currentTarget && onClose()} inert={!open}>
      <Glass className="dialog" bezel={24} refraction={50} blur={18} role="dialog" aria-modal="true" aria-hidden={!open}>
        <header className="dialog-head">
          {icon && <Icon name={icon} className="dialog-icon" />}
          <h2>{title}</h2>
          <button className="icon-btn sm" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
      </Glass>
    </div>
  )
}

export const friendly = (err: string) =>
  err.includes('violates check constraint') ? 'Some of that isn’t valid (check the name and length).' : err

// ───────────────────────── Add / edit a place ─────────────────────────

type EditorDialog = { type: 'editPlace'; place?: Place; at?: AddAt }

export function PlaceEditor({
  open,
  dialog,
  account,
  onClose,
  onToast,
  onSaved,
  onDeleted,
}: {
  open: boolean
  dialog: EditorDialog | null
  account: Account
  onClose: () => void
  onToast: (m: string) => void
  onSaved: (id: string) => void
  onDeleted: () => void
}) {
  const d = useLast(dialog)
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [color, setColor] = useState(PIN_COLORS[5])
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open || !dialog) return
    const p = dialog.place
    setName(p?.name ?? '')
    setNotes(p?.notes ?? '')
    setColor(p?.color ?? PIN_COLORS[5])
    setCategoryId(p?.categoryId ?? null)
    setConfirmDelete(false)
    const t = window.setTimeout(() => nameInput.current?.focus(), 120)
    return () => window.clearTimeout(t)
  }, [open, dialog])

  if (!d) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>
  const editing = d.place
  const lngLat = editing?.lngLat ?? d.at!.lngLat
  const elevation = editing ? editing.elevation : d.at!.elevation
  const auto = categoryFor(name)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    const { id, error } = await account.savePlace(
      { name, notes, color, categoryId, lngLat, elevation, camera: editing?.camera ?? d.at!.camera, sourceId: editing?.sourceId },
      editing?.id,
    )
    setBusy(false)
    if (error) return onToast(friendly(error))
    onToast(editing ? 'Place updated' : 'Place added')
    onSaved(id!)
  }

  return (
    <Dialog open={open} title={editing ? 'Edit place' : 'New place'} icon={editing ? 'edit_location_alt' : 'add_location_alt'} onClose={onClose}>
      <form className="editor" onSubmit={submit}>
        <p className="muted small">
          <Icon name="my_location" className="inline" /> {formatCoords(lngLat)}
          {elevation != null && ` · ${elevation.toLocaleString()} m`}
        </p>
        <label className="field">
          <Icon name="label" />
          <input ref={nameInput} required maxLength={120} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field field--area">
          <Icon name="notes" />
          <textarea maxLength={4000} rows={3} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>

        <div className="field-label">Pin colour</div>
        <div className="swatches" role="radiogroup" aria-label="Pin colour">
          {PIN_COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} className={`swatch-btn ${color === c ? 'is-on' : ''}`} style={{ background: c }} onClick={() => setColor(c)}>
              {color === c && <Icon name="check" />}
            </button>
          ))}
        </div>

        <div className="field-label">Category</div>
        <div className="chips chips--wrap">
          <button type="button" className={`chip ${categoryId === null ? 'is-on' : ''}`} onClick={() => setCategoryId(null)}>
            <Icon name={categoryId === null ? 'check' : 'auto_awesome'} /> Auto · {auto.label}
          </button>
          {CATEGORIES.map((c) => (
            <button type="button" key={c.id} className={`chip ${categoryId === c.id ? 'is-on' : ''}`} onClick={() => setCategoryId(c.id)}>
              <Icon name={categoryId === c.id ? 'check' : c.icon} /> {c.label}
            </button>
          ))}
        </div>

        <div className="dialog-actions">
          {editing && (
            <button
              type="button"
              className={`text-btn danger ${confirmDelete ? 'is-armed' : ''}`}
              onClick={async () => {
                if (!confirmDelete) return setConfirmDelete(true)
                const err = await account.deletePlace(editing.id)
                if (err) return onToast(err)
                onToast('Place deleted')
                onDeleted()
              }}
            >
              <Icon name="delete" /> {confirmDelete ? 'Click again to delete' : 'Delete'}
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn btn--text" onClick={onClose}>Cancel</button>
          <button className="btn btn--filled" disabled={busy || !name.trim()}>
            {busy ? <Icon name="progress_activity" className="spin" /> : editing ? 'Save' : 'Add place'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// ───────────────────────── Sharing ─────────────────────────

/** "Share with" input plus the people it's already shared with, each with an unshare button. */
export function ShareWith({ people, onShare, onUnshare, what }: { people: Owner[]; onShare: (handle: string) => Promise<string | null>; onUnshare: (u: Owner) => void; what: string }) {
  const [handle, setHandle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!handle.trim()) return
    setBusy(true)
    setError(null)
    const err = await onShare(handle)
    setBusy(false)
    if (err) setError(err)
    else setHandle('')
  }

  return (
    <>
      <form className="inline-form row" onSubmit={submit}>
        <label className="field grow">
          <Icon name="person_add" />
          <input placeholder="Email or @username" value={handle} onChange={(e) => setHandle(e.target.value)} autoComplete="off" />
        </label>
        <button className="btn btn--filled" disabled={busy || !handle.trim()}>
          {busy ? <Icon name="progress_activity" className="spin" /> : 'Share'}
        </button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="field-label">{people.length ? `Shared with ${people.length}` : `Only you can see this ${what}`}</div>
      <ul className="people">
        {people.map((u) => (
          <li key={u.id}>
            <span className="avatar is-signed-in avatar--sm"><span className="avatar-initial">{(u.display_name || u.username).slice(0, 1).toUpperCase()}</span></span>
            <span className="suggest-text">
              <strong>{u.display_name || `@${u.username}`}</strong>
              {u.display_name && <small>@{u.username}</small>}
            </span>
            <button className="text-btn danger" onClick={() => onUnshare(u)}>
              Unshare
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function SharePlaceDialog({ open, placeId, account, onClose, onToast }: { open: boolean; placeId: string | null; account: Account; onClose: () => void; onToast: (m: string) => void }) {
  const id = useLast(placeId)
  const p = account.places.find((x) => x.id === id)
  if (!p) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>

  const link = `${location.origin}/?place=${p.id}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      onToast('Link copied')
    } catch {
      onToast('Couldn’t copy')
    }
  }

  return (
    <Dialog open={open} title={<>Share “{p.name}”</>} icon="share" onClose={onClose}>
      <button className="list-row link-row" onClick={copy}>
        <span className="suggest-icon"><Icon name="link" /></span>
        <span className="suggest-text">
          <strong>Copy link</strong>
          <small>{p.kind === 'mine' ? 'Opens for you and the people below' : 'Opens for anyone the owner shared it with'}</small>
        </span>
        <Icon name="content_copy" className="trail" />
      </button>
      {p.kind === 'mine' ? (
        <ShareWith
          what="place"
          people={account.placeShares[p.id] ?? []}
          onShare={async (h) => {
            const err = await account.sharePlace(p.id, h)
            if (!err) onToast(`Shared with ${h.trim()}`)
            return err
          }}
          onUnshare={async (u) => onToast((await account.unsharePlace(p.id, u.id)) ?? `Stopped sharing with @${u.username}`)}
        />
      ) : (
        <>
          <p className="menu-note">
            <strong className="handle">@{p.owner?.username}</strong> shared this place with you. You can file it in your lists, but only they can share it further.
          </p>
          <div className="dialog-actions">
            <button
              className="btn btn--tonal danger"
              onClick={async () => {
                const err = await account.unsharePlace(p.id, account.userId!)
                onToast(err ?? 'Removed from your map')
                if (!err) onClose()
              }}
            >
              <Icon name="visibility_off" /> Remove from my map
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

// ───────────────────────── Lists ─────────────────────────

export function ListPicker({ open, placeId, account, onClose, onToast }: { open: boolean; placeId: string | null; account: Account; onClose: () => void; onToast: (m: string) => void }) {
  const id = useLast(placeId)
  const [name, setName] = useState('')
  const p = account.places.find((x) => x.id === id)
  if (!p) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>
  const mine = account.lists.filter((l) => l.mine)

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const { id: listId, error } = await account.createList(name)
    if (error) return onToast(friendly(error))
    setName('')
    const err = await account.setInList(listId!, p.id, true)
    if (err) onToast(err)
  }

  return (
    <Dialog open={open} title={<>Save “{p.name}” to…</>} icon="bookmark_add" onClose={onClose}>
      {mine.length > 0 && <div className="field-label">Your lists</div>}
      <ul className="checks">
        {mine.map((l) => {
          const on = l.placeIds.includes(p.id)
          return (
            <li key={l.id}>
              <button
                className="list-row"
                style={{ ['--c' as string]: l.color }}
                aria-pressed={on}
                onClick={async () => {
                  const err = await account.setInList(l.id, p.id, !on)
                  if (err) onToast(err)
                }}
              >
                <span className="suggest-icon"><Icon name={l.icon} fill /></span>
                <span className="suggest-text"><strong>{l.name}</strong></span>
                <span className={`checkbox ${on ? 'is-on' : ''}`}>{on && <Icon name="check" />}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {mine.length === 0 && <p className="menu-note">No lists yet. Create one:</p>}
      <div className={mine.length ? 'picker-new' : undefined}>
        {mine.length > 0 && <div className="field-label">New list</div>}
        <form className="inline-form row" onSubmit={create}>
          <label className="field grow">
            <Icon name="add" />
            <input maxLength={60} placeholder="List name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn btn--filled" disabled={!name.trim()}>Create</button>
        </form>
      </div>
    </Dialog>
  )
}

export function ListDialog({
  open,
  listId,
  account,
  onClose,
  onToast,
  onShow,
}: {
  open: boolean
  listId: string | null
  account: Account
  onClose: () => void
  onToast: (m: string) => void
  onShow: (id: string) => void
}) {
  const id = useLast(listId)
  const l = account.lists.find((x) => x.id === id)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (open && l) {
      setName(l.name)
      setConfirmDelete(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, l?.id])

  if (!l) return <Dialog open={false} title="" onClose={onClose}>{null}</Dialog>
  const count = l.placeIds.filter((pid) => account.places.some((p) => p.id === pid)).length

  const rename = async () => {
    if (!name.trim() || name.trim() === l.name) return
    const err = await account.renameList(l.id, name)
    onToast(err ? friendly(err) : 'List renamed')
  }

  return (
    <Dialog open={open} title={l.name} icon={l.mine ? l.icon : 'folder_shared'} onClose={onClose}>
      {l.mine ? (
        <>
          <form
            className="inline-form row"
            onSubmit={(e) => {
              e.preventDefault()
              rename()
            }}
          >
            <label className="field grow">
              <Icon name="edit" />
              <input maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} aria-label="List name" />
            </label>
          </form>
          <button className="list-row link-row" onClick={() => onShow(l.id)}>
            <span className="suggest-icon"><Icon name="map" /></span>
            <span className="suggest-text">
              <strong>Show on map</strong>
              <small>{count} place{count === 1 ? '' : 's'}</small>
            </span>
            <Icon name="chevron_right" className="trail" />
          </button>
          <div className="field-label">Share the whole list</div>
          <ShareWith
            what="list"
            people={account.listShares[l.id] ?? []}
            onShare={async (h) => {
              const err = await account.shareList(l.id, h)
              if (!err) onToast(`Shared with ${h.trim()}`)
              return err
            }}
            onUnshare={async (u) => onToast((await account.unshareList(l.id, u.id)) ?? `Stopped sharing with @${u.username}`)}
          />
          <p className="menu-note small">People you share a list with see your places in it. Places others shared with you stay private to you.</p>
          <div className="dialog-actions">
            <button
              className={`text-btn danger ${confirmDelete ? 'is-armed' : ''}`}
              onClick={async () => {
                if (!confirmDelete) return setConfirmDelete(true)
                const err = await account.deleteList(l.id)
                onToast(err ?? 'List deleted (its places are kept)')
                if (!err) onClose()
              }}
            >
              <Icon name="delete" /> {confirmDelete ? 'Click again to delete the list' : 'Delete list'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="menu-note">
            <strong className="handle">@{l.owner.username}</strong> shared this list with you ({count} place{count === 1 ? '' : 's'}).
          </p>
          <div className="dialog-actions">
            <button
              className="btn btn--tonal danger"
              onClick={async () => {
                const err = await account.unshareList(l.id, account.userId!)
                onToast(err ?? 'List removed from your map')
                if (!err) onClose()
              }}
            >
              <Icon name="visibility_off" /> Remove from my map
            </button>
            <span className="grow" />
            <button className="btn btn--filled" onClick={() => onShow(l.id)}>
              <Icon name="map" /> Show on map
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}
