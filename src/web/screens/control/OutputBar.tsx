import { useEffect, useState } from 'react'
import { useShowContext } from '../../api/socket'
import { bridge, type DisplayInfo, type OutputStatus } from '../../lib/bridge'
import { Modal } from './Modal'

/** What "Auto" will really do: the first non-primary screen, or this screen when there is only one (matches main's targetDisplay). */
export function autoMonitorLabel(displays: Pick<DisplayInfo, 'primary' | 'label'>[]): string {
  if (displays.length === 0) return 'Auto'
  const second = displays.find((d) => !d.primary)
  return second ? `Auto (second screen: ${second.label})` : 'Auto (this screen, no second screen connected)'
}

export function OutputBar() {
  const { list, lists, send, switchList, settings } = useShowContext()
  const b = bridge()
  const [status, setStatus] = useState<OutputStatus | null>(null)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  useEffect(() => {
    if (!b) return
    void b.outputs.status().then(setStatus)
    void b.outputs.displays().then(setDisplays)
    const off = b.outputs.onStatus(setStatus)
    const iv = window.setInterval(() => void b.outputs.displays().then(setDisplays), 5000)
    return () => {
      off()
      clearInterval(iv)
    }
  }, [b])

  if (!b || !list) return null
  const on = (kind: 'fullscreen' | 'presenter' | 'preview') => status?.[kind] === list.id
  const elsewhere = (kind: 'fullscreen' | 'presenter' | 'preview') => !!status?.[kind] && status[kind] !== list.id
  const ndiOn = !!status?.ndi.lists.includes(list.id)
  const toggle = (kind: 'fullscreen' | 'presenter' | 'preview' | 'ndi') => void b.outputs.toggle(kind, list.id)
  const autoLabel = autoMonitorLabel(displays)
  const chosen = settings?.fullscreenDisplayId ?? null
  const chosenMissing = chosen != null && displays.length > 0 && !displays.some((d) => d.id === chosen)
  const tip = (kind: 'fullscreen' | 'presenter' | 'preview', label: string) =>
    elsewhere(kind) ? `${label} is showing another list. Click to switch it to ${list.name}.` : on(kind) ? `Close ${label.toLowerCase()}` : `Open ${label.toLowerCase()}`

  return (
    <footer className="fc-outputbar">
      <div className="fc-tabs" role="tablist">
        {lists.map((l) =>
          renaming === l.id ? (
            <input
              key={l.id}
              className="fc-tab-rename"
              autoFocus
              defaultValue={l.name}
              maxLength={100}
              onBlur={(e) => {
                const name = e.target.value.trim()
                if (name && name !== l.name) void send({ type: 'renameList', listId: l.id, name })
                setRenaming(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') setRenaming(null)
              }}
            />
          ) : (
            <button
              key={l.id}
              role="tab"
              aria-selected={l.id === list.id}
              className={`fc-tab${l.id === list.id ? ' on' : ''}`}
              onClick={() => l.id !== list.id && switchList(l.id)}
              onDoubleClick={() => setRenaming(l.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                if (lists.length > 1) setRemoving(l.id)
              }}
              title="Double-click to rename, right-click to remove"
            >
              {l.name}
            </button>
          ),
        )}
        <button className="fc-tab add" title="New list" onClick={() => void send({ type: 'addList', name: `List ${lists.length + 1}` }).then((r) => r.id && switchList(r.id))}>
          +
        </button>
      </div>
      <div className="fc-outputs">
        <button className={`fc-out${on('presenter') ? ' on' : elsewhere('presenter') ? ' other' : ''}`} onClick={() => toggle('presenter')} title={tip('presenter', 'Presenter window')}>
          Presenter
        </button>
        <button className={`fc-out${on('preview') ? ' on' : elsewhere('preview') ? ' other' : ''}`} onClick={() => toggle('preview')} title={tip('preview', 'Preview')}>
          Preview
        </button>
        <button className={`fc-out${on('fullscreen') ? ' on' : elsewhere('fullscreen') ? ' other' : ''}`} onClick={() => toggle('fullscreen')} title={tip('fullscreen', 'Fullscreen')}>
          Fullscreen
        </button>
        <button
          className={`fc-out${ndiOn ? ' on' : ''}`}
          disabled={!status?.ndi.available}
          onClick={() => toggle('ndi')}
          title={status?.ndi.available ? (ndiOn ? 'Stop the NDI stream' : `Send this list as NDI source “FreeCue - ${list.name}”`) : status?.ndi.reason ?? 'NDI is unavailable'}
        >
          NDI
        </button>
        <label className="fc-monitor">
          Fullscreen monitor
          <select
            value={settings?.fullscreenDisplayId ?? ''}
            onChange={(e) => void b.outputs.setDisplay(e.target.value === '' ? null : Number(e.target.value))}
          >
            <option value="">{autoLabel}</option>
            {chosenMissing && <option value={chosen}>{`Disconnected screen (using ${displays.find((d) => !d.primary)?.label ?? 'this screen'})`}</option>}
            {displays.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {removing && (
        <Modal title="Remove list?" onClose={() => setRemoving(null)} width={380}>
          <p>
            “{lists.find((l) => l.id === removing)?.name}” and all its timers will be removed. Export it first if you may need it again.
          </p>
          <div className="fc-dialog-actions">
            <button className="fc-btn" onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button
              className="fc-btn danger"
              onClick={() => {
                const id = removing
                setRemoving(null)
                const fallback = lists.find((l) => l.id !== id)
                if (id === list.id && fallback) switchList(fallback.id)
                void send({ type: 'removeList', listId: id })
              }}
            >
              Remove
            </button>
          </div>
        </Modal>
      )}
    </footer>
  )
}
