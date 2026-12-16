import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/protocol'
import { bridge } from '../../lib/bridge'

/** The desktop auto-updater's state, or null in a browser (no updater there). */
export function useUpdates(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    const u = bridge()?.updates
    if (!u) return
    let live = true
    // ask on mount (a push may have come before this window existed), then follow pushes
    void u.get().then((s) => live && s && setState(s))
    const off = u.onStatus((s) => live && setState(s))
    return () => {
      live = false
      off()
    }
  }, [])
  return state
}

export function statusText(s: UpdateState): string {
  switch (s.status) {
    case 'disabled':
      return 'Updates are off in this build.'
    case 'idle':
      return s.auto ? 'FreeCue checks for updates in the background.' : 'Automatic checks are off.'
    case 'checking':
      return 'Checking for updates…'
    case 'none':
      return 'FreeCue is up to date.'
    case 'available':
      return `FreeCue ${s.version ?? ''} is available.`
    case 'downloading':
      return `Downloading FreeCue ${s.version ?? ''}… ${s.percent ?? 0}%`
    case 'ready':
      return `FreeCue ${s.version ?? ''} is ready to install.`
    case 'error':
      return `Could not check for updates: ${s.error ?? 'unknown error'}`
  }
}

/** Preferences → General: version, status, check / download / restart, and the automatic toggle. */
export function UpdateSection() {
  const s = useUpdates()
  const u = bridge()?.updates
  if (!s || !u) return null
  const busy = s.status === 'checking' || s.status === 'downloading'
  return (
    <div className="fc-pref-row" data-testid="update-section">
      <div>
        <div>Updates</div>
        <small className="fc-muted">
          FreeCue {s.current}. {statusText(s)}
        </small>
      </div>
      <div className="fc-pref-ctl">
        {s.status === 'ready' ? (
          <button className="fc-btn primary" onClick={() => void u.install()}>
            Restart to update
          </button>
        ) : s.status === 'available' ? (
          <button className="fc-btn primary" onClick={() => void u.download()}>
            Download
          </button>
        ) : (
          <button className="fc-btn" disabled={busy || s.status === 'disabled'} onClick={() => void u.check()}>
            Check now
          </button>
        )}
        <label className="fc-inline" title="Checks GitHub every few hours and downloads new versions. FreeCue never installs one until you click Restart to update.">
          <input type="checkbox" checked={s.auto} disabled={s.status === 'disabled'} onChange={(e) => void u.setAuto(e.target.checked)} aria-label="Check for updates automatically" />{' '}
          Automatically
        </label>
      </div>
    </div>
  )
}

/** A slim bar in the control window once an update has downloaded. */
export function UpdateBanner() {
  const s = useUpdates()
  const [hidden, setHidden] = useState<string | null>(null)
  const u = bridge()?.updates
  if (!s || !u || s.status !== 'ready' || hidden === s.version) return null
  return (
    <div className="fc-banner fc-update-banner" role="status">
      <span>FreeCue {s.version} is ready. It installs only when you restart.</span>
      <button className="fc-btn primary" onClick={() => void u.install()}>
        Restart to update
      </button>
      <button className="fc-btn" onClick={() => setHidden(s.version ?? '')} title="Hide until next start">
        Later
      </button>
    </div>
  )
}
