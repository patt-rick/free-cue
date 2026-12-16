import { useState, type ReactNode } from 'react'
import type { StylePatch } from '../../../shared/protocol'
import type { DisplayStyle, TimerState } from '../../../shared/types'
import { useShowContext } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import { Modal } from './Modal'
import { IntegrationsTab } from './IntegrationsTab'
import { UpdateSection } from './Updates'
import { SOUND_IDS, type SoundId } from '../../../shared/types'
import { SOUND_LABEL, playSound, unlockAudio } from '../../lib/sound'
import type { ToastKind } from './Toasts'

type Tab = 'general' | 'colours' | 'layout' | 'images' | 'network' | 'output' | 'sounds' | 'integrations'

const STATES: { key: TimerState; label: string }[] = [
  { key: 'normal', label: 'Running' },
  { key: 'idle', label: 'Idle (not started)' },
  { key: 'paused', label: 'Paused' },
  { key: 'alert1', label: 'Alert 1' },
  { key: 'alert2', label: 'Alert 2' },
  { key: 'overtime', label: 'Overtime' },
]

export const FONTS = ['Inter', 'Verdana', 'Arial', 'Arial Black', 'Tahoma', 'Trebuchet MS', 'Impact', 'Georgia', 'Courier New', 'System mono']

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="fc-pref-row">
      <div>
        <div>{label}</div>
        {hint && <small className="fc-muted">{hint}</small>}
      </div>
      <div className="fc-pref-ctl">{children}</div>
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }) {
  return <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
}

export async function uploadAsset(file: File): Promise<{ url?: string; error?: string }> {
  const headers: Record<string, string> = { 'content-type': file.type || 'application/octet-stream' }
  const token = bridge()?.token
  if (token) headers['x-freecue-token'] = token
  const pin = sessionStorage.getItem('freecue.pin')
  if (pin) headers['x-freecue-pin'] = pin
  const res = await fetch('/api/assets', { method: 'POST', headers, body: file })
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
  if (!res.ok) return { error: body.error ?? `Upload failed (${res.status})` }
  return body
}

export function Preferences({ onClose, toast }: { onClose(): void; toast(t: string, k?: ToastKind): void }) {
  const { list, send, settings, desktop } = useShowContext()
  const [tab, setTab] = useState<Tab>('colours')
  const [pin, setPin] = useState('')
  if (!list) return null
  const s = list.style
  const patch = (p: StylePatch) => void send({ type: 'setStyle', patch: p })

  const pickImage = (key: 'logo' | 'background') => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return
      if (f.size > 10 * 1024 * 1024) return toast('Images must be 10 MB or smaller.', 'error')
      const res = await uploadAsset(f)
      if (res.error) return toast(res.error === 'forbidden' ? 'Only the FreeCue computer can upload images.' : res.error, 'error')
      patch(key === 'logo' ? { logo: res.url!, show: { logo: true } } : { background: res.url! })
    }
    input.click()
  }

  const preview = ['colours', 'layout', 'images', 'output'].includes(tab)

  return (
    <Modal title="Preferences" subtitle={`Display style for ${list.name}`} onClose={onClose} width={preview ? 1040 : tab === 'integrations' ? 880 : 640}>
      <div className="fc-prefs">
        <nav className="fc-prefs-tabs">
          {(
            [
              ['colours', 'Colours'],
              ['layout', 'Layout'],
              ['images', 'Images'],
              ['general', 'Clock & numbers'],
              ['output', 'Outputs'],
              ['sounds', 'Sounds'],
              ['network', 'Network'],
              ...(desktop ? [['integrations', 'Integrations']] : []),
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="fc-prefs-body">
          {tab === 'colours' && (
            <div className="fc-colour-grid">
              <div className="fc-muted">State</div>
              <div className="fc-muted">Background</div>
              <div className="fc-muted">Digits</div>
              {STATES.map((st) => (
                <ColourRow key={st.key} label={st.label} value={s.colors[st.key]} onChange={(v) => patch({ colors: { [st.key]: v } })} />
              ))}
              <button
                className="fc-btn"
                onClick={() =>
                  patch({
                    colors: {
                      idle: { bg: '#000000', fg: '#8a8a8a' },
                      normal: { bg: '#000000', fg: '#ffffff' },
                      alert1: { bg: '#FF8C00', fg: '#ffffff' },
                      alert2: { bg: '#E8240C', fg: '#ffffff' },
                      overtime: { bg: '#E8240C', fg: '#ffffff' },
                      paused: { bg: '#000000', fg: '#8a8a8a' },
                    },
                  })
                }
              >
                Reset colours
              </button>
            </div>
          )}
          {tab === 'layout' && (
            <>
              <Row label="Font">
                <select value={s.font} onChange={(e) => patch({ font: e.target.value })}>
                  {FONTS.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
                <label className="fc-inline">
                  <Toggle checked={s.bold} onChange={(v) => patch({ bold: v })} label="Bold" /> Bold
                </label>
              </Row>
              <Slider label="Timer size" value={s.size.digits} onChange={(v) => patch({ size: { digits: v } })} />
              <Slider label="Name size" value={s.size.name} onChange={(v) => patch({ size: { name: v } })} />
              <Slider label="Clock size" value={s.size.clock} onChange={(v) => patch({ size: { clock: v } })} />
              <Slider label="Message size" value={s.size.message ?? 100} max={300} onChange={(v) => patch({ size: { message: v } })} />
              <Row label="Show">
                <div className="fc-checks">
                  {(['clock', 'name', 'progress', 'message', 'logo'] as (keyof DisplayStyle['show'])[]).map((k) => (
                    <label key={k} className="fc-inline">
                      <Toggle checked={s.show[k]} onChange={(v) => patch({ show: { [k]: v } })} label={k} /> {k === 'progress' ? 'progress bar' : k}
                    </label>
                  ))}
                </div>
              </Row>
              <Row label="Progress bar" hint="Which side the used part grows from">
                <select value={s.progressDirection} onChange={(e) => patch({ progressDirection: e.target.value as 'ltr' | 'rtl' })}>
                  <option value="ltr">Left to right</option>
                  <option value="rtl">Right to left</option>
                </select>
              </Row>
            </>
          )}
          {tab === 'images' && (
            <>
              <Row label="Logo" hint="PNG with transparency works best, up to 10 MB">
                {s.logo && <img src={s.logo} alt="" className="fc-thumb" />}
                <button className="fc-btn" onClick={() => pickImage('logo')}>
                  Choose…
                </button>
                {s.logo && (
                  <button className="fc-btn" onClick={() => patch({ logo: null, show: { logo: false } })}>
                    Remove
                  </button>
                )}
              </Row>
              <Row label="Background image" hint="1920 × 1080 suits most screens">
                {s.background && <img src={s.background} alt="" className="fc-thumb" />}
                <button className="fc-btn" onClick={() => pickImage('background')}>
                  Choose…
                </button>
                {s.background && (
                  <button className="fc-btn" onClick={() => patch({ background: null })}>
                    Remove
                  </button>
                )}
              </Row>
              <Slider label="Background opacity" value={s.backgroundOpacity} min={0} max={100} onChange={(v) => patch({ backgroundOpacity: v })} />
            </>
          )}
          {tab === 'general' && (
            <>
              <Row label="24-hour clock">
                <Toggle checked={s.clock24h} onChange={(v) => patch({ clock24h: v })} label="24-hour clock" />
              </Row>
              <Row label="Clock shows seconds">
                <Toggle checked={s.clockSeconds} onChange={(v) => patch({ clockSeconds: v })} label="Clock seconds" />
              </Row>
              <Row label="Always show hours" hint="0:05:00 instead of 5:00">
                <Toggle checked={s.alwaysShowHours} onChange={(v) => patch({ alwaysShowHours: v })} label="Always show hours" />
              </Row>
              <Row label="Hide leading zeros" hint="5:00 instead of 05:00">
                <Toggle checked={s.hideLeadingZeros} onChange={(v) => patch({ hideLeadingZeros: v })} label="Hide leading zeros" />
              </Row>
              <UpdateSection />
            </>
          )}
          {tab === 'sounds' && (
            <>
              <p className="fc-muted fc-small">Sounds play on this computer and on browser displays (add ?sound=off to a display link to mute it).</p>
              {(
                [
                  ['start', 'Timer starts'],
                  ['alert1', 'Alert 1'],
                  ['alert2', 'Alert 2'],
                  ['end', 'Reaches zero'],
                ] as ['start' | 'alert1' | 'alert2' | 'end', string][]
              ).map(([k, label]) => (
                <Row key={k} label={label}>
                  <select value={s.sounds[k] ?? ''} aria-label={`${label} sound`} onChange={(e) => patch({ sounds: { [k]: (e.target.value || null) as SoundId | null } })}>
                    <option value="">No sound</option>
                    {SOUND_IDS.map((id) => (
                      <option key={id} value={id}>
                        {SOUND_LABEL[id]}
                      </option>
                    ))}
                  </select>
                  <button
                    className="fc-btn"
                    disabled={!s.sounds[k]}
                    title="Play"
                    onClick={() => void unlockAudio().then(() => s.sounds[k] && playSound(s.sounds[k]!, s.sounds.volume))}
                  >
                    ▶
                  </button>
                </Row>
              ))}
              <Slider label="Volume" value={s.sounds.volume} min={0} max={100} onChange={(v) => patch({ sounds: { volume: v } })} />
            </>
          )}
          {tab === 'integrations' && <IntegrationsTab toast={toast} />}
          {tab === 'output' && (
            <Row label="Transparent NDI background" hint="Sends alpha so the timer can be keyed over video">
              <Toggle checked={s.ndiAlpha} onChange={(v) => patch({ ndiAlpha: v })} label="NDI alpha" />
            </Row>
          )}
          {tab === 'network' && (
            <>
              <Row
                label="Port"
                hint={
                  settings && settings.port !== settings.configuredPort
                    ? `In use: ${settings.port} (${settings.configuredPort} was busy). Changes apply after restarting FreeCue.`
                    : 'Other devices connect on this port. Changes apply after restarting FreeCue.'
                }
              >
                {desktop ? (
                  <PortField current={settings?.configuredPort ?? 4410} onSave={(port) => void send({ type: 'setSettings', patch: { port } }).then(() => toast(`FreeCue will use port ${port} after a restart.`))} />
                ) : (
                  <code>{settings?.port}</code>
                )}
              </Row>
              <Row label="Control PIN" hint={settings?.pinSet ? 'Set. Other devices need it to control the show.' : 'Not set. Anyone on the network with the control link can control the show.'}>
                {desktop ? (
                  <>
                    <input
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="4 digits"
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                      style={{ width: 90 }}
                      aria-label="New PIN"
                    />
                    <button
                      className="fc-btn"
                      disabled={pin.length !== 4}
                      onClick={() => void send({ type: 'setSettings', patch: { controlPin: pin } }).then(() => toast('PIN set. Remote controllers must reconnect with it.'))}
                    >
                      Set PIN
                    </button>
                    {settings?.pinSet && (
                      <button className="fc-btn" onClick={() => void send({ type: 'setSettings', patch: { controlPin: null } })}>
                        Remove
                      </button>
                    )}
                  </>
                ) : (
                  <span className="fc-muted">Change it on the FreeCue computer.</span>
                )}
              </Row>
            </>
          )}
        </div>
        {preview && (
          <div className="fc-prefs-preview">
            <iframe title="Display preview" src={`#/display?list=${list.id}&output=preview`} />
            <a className="fc-small" href={`#/display?list=${list.id}`} target="_blank" rel="noreferrer">
              Open display in a new tab
            </a>
          </div>
        )}
      </div>
    </Modal>
  )
}

function PortField({ current, onSave }: { current: number; onSave(p: number): void }) {
  const [v, setV] = useState(String(current))
  const n = Number(v)
  const valid = Number.isInteger(n) && n >= 1024 && n <= 65535
  return (
    <>
      <input value={v} inputMode="numeric" onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} style={{ width: 90 }} className={valid ? '' : 'invalid'} aria-label="Port" />
      <button className="fc-btn" disabled={!valid || n === current} onClick={() => onSave(n)}>
        Save
      </button>
    </>
  )
}

function ColourRow({ label, value, onChange }: { label: string; value: { bg: string; fg: string }; onChange(v: { bg?: string; fg?: string }): void }) {
  return (
    <>
      <div>{label}</div>
      <input type="color" value={value.bg} onChange={(e) => onChange({ bg: e.target.value })} aria-label={`${label} background`} />
      <input type="color" value={value.fg} onChange={(e) => onChange({ fg: e.target.value })} aria-label={`${label} digits`} />
    </>
  )
}

function Slider({ label, value, onChange, min = 50, max = 150 }: { label: string; value: number; onChange(v: number): void; min?: number; max?: number }) {
  const [local, setLocal] = useState(value)
  return (
    <Row label={label}>
      <input
        type="range"
        min={min}
        max={max}
        value={local}
        onChange={(e) => setLocal(Number(e.target.value))}
        onPointerUp={() => onChange(local)}
        onKeyUp={() => onChange(local)}
        aria-label={label}
      />
      <span className="fc-num">{local}%</span>
    </Row>
  )
}
