import { useEffect, useState } from 'react'
import type { Command, IntegrationStatus } from '../../../shared/protocol'
import { CUE_EVENTS, type CueEventType, type OscTarget } from '../../../shared/types'
import { useShowContext } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import type { ToastKind } from './Toasts'

const EVENT_LABEL: Record<CueEventType, string> = {
  start: 'Timer starts',
  pause: 'Paused',
  resume: 'Resumed',
  stop: 'Stopped',
  alert1: 'Alert 1 reached',
  alert2: 'Alert 2 reached',
  zero: 'Reaches zero',
  overtime: 'Overtime (1 s past zero)',
}

const portOk = (v: string) => /^\d+$/.test(v) && Number(v) >= 1024 && Number(v) <= 65535

function PortInput({ value, onSave, label }: { value: number; onSave(p: number): void; label: string }) {
  const [v, setV] = useState(String(value))
  useEffect(() => setV(String(value)), [value])
  return (
    <span className="fc-inline">
      <input aria-label={label} value={v} inputMode="numeric" style={{ width: 80 }} className={portOk(v) ? '' : 'invalid'} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} />
      <button className="fc-btn" disabled={!portOk(v) || Number(v) === value} onClick={() => onSave(Number(v))}>
        Save
      </button>
    </span>
  )
}

const IP = /^(\d{1,3}\.){3}\d{1,3}$/

function AllowFrom({ value, onSave }: { value: string[]; onSave(v: string[]): void }) {
  return (
    <label className="fc-inline fc-small fc-allow">
      Only accept from
      <input
        key={value.join(',')}
        defaultValue={value.join(', ')}
        placeholder="any address"
        aria-label="Allowed addresses"
        onBlur={(e) => {
          const ips = e.target.value.split(/[\s,]+/).filter(Boolean)
          if (ips.every((ip) => IP.test(ip)) && ips.join(',') !== value.join(',')) onSave(ips)
          else if (!ips.every((ip) => IP.test(ip))) e.target.value = value.join(', ')
        }}
      />
    </label>
  )
}

function Status({ s }: { s: { running: boolean; error?: string } | undefined }) {
  if (!s) return null
  return <span className={`fc-status ${s.running ? 'on' : s.error ? 'err' : ''}`}>{s.running ? 'Running' : s.error ? `Not running: ${s.error}` : 'Off'}</span>
}

export function IntegrationsTab({ toast }: { toast(t: string, k?: ToastKind): void }) {
  const { send, desktopSettings: ds, settings } = useShowContext()
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [target, setTarget] = useState({ host: '', port: '53000' })
  const [lanIp, setLanIp] = useState<string | null>(null)
  useEffect(() => {
    void fetch('/api/share')
      .then((r) => r.json())
      .then((d: { ips: string[] }) => setLanIp(d.ips[0] ?? null))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const b = bridge()
    if (!b) return
    const load = () => void b.integrationsStatus().then(setStatus)
    load()
    const iv = window.setInterval(load, 1500)
    return () => clearInterval(iv)
  }, [])

  if (!ds) return <p className="fc-muted">Integrations are set up on the FreeCue computer.</p>
  const set = (patch: Extract<Command, { type: 'setSettings' }>['patch']) => void send({ type: 'setSettings', patch })
  const osc = ds.osc
  const tcp = ds.tcp
  const api = ds.api
  // examples should work from another machine (Stream Deck, Companion), so use the LAN address
  const host = lanIp ?? (location.hostname || '127.0.0.1')
  const base = `http://${host}:${settings?.port ?? 4410}`
  const pinNote = ds.controlPin ? ' The control PIN does not protect it.' : ''

  const addTarget = () => {
    const port = Number(target.port)
    if (!target.host.trim() || !(port > 0 && port < 65536)) return toast('Enter a host and a port for the OSC target.', 'error')
    set({ osc: { targets: [...osc.targets, { host: target.host.trim(), port, enabled: true }] } })
    setTarget({ host: '', port: '53000' })
  }
  const setTargets = (t: OscTarget[]) => set({ osc: { targets: t } })

  return (
    <div className="fc-integrations">
      <section>
        <header>
          <h4>OSC</h4>
          <Status s={status?.osc} />
        </header>
        <p className="fc-muted fc-small">
          Control FreeCue from QLab, Companion, TouchOSC and other show tools, and send cues out when timers start or reach alerts. Accepts CueTimer's /global and /timer
          addresses.
        </p>
        <div className="fc-pref-row">
          <label className="fc-inline">
            <input type="checkbox" checked={osc.enabled} onChange={(e) => set({ osc: { enabled: e.target.checked } })} /> Receive and send OSC
          </label>
          <span className="fc-inline">
            Listen on UDP <PortInput label="OSC port" value={osc.inPort} onSave={(p) => set({ osc: { inPort: p } })} />
          </span>
        </div>
        <AllowFrom value={osc.allowFrom} onSave={(v) => set({ osc: { allowFrom: v } })} />
        {osc.enabled && (
          <p className="fc-warn fc-small">
            {osc.allowFrom.length ? 'Only the listed addresses can send OSC to FreeCue.' : 'Anything on your network can send OSC to FreeCue.'}
            {pinNote}
          </p>
        )}
        <h5>Send to</h5>
        {osc.targets.map((t, i) => (
          <div key={i} className="fc-inline fc-target">
            <input type="checkbox" checked={t.enabled} aria-label="Target enabled" onChange={(e) => setTargets(osc.targets.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} />
            <code>
              {t.host}:{t.port}
            </code>
            <button className="fc-btn" onClick={() => setTargets(osc.targets.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        {osc.targets.length < 8 && (
          <div className="fc-inline fc-target">
            <input placeholder="Host, e.g. 192.168.1.20" aria-label="Target host" value={target.host} onChange={(e) => setTarget({ ...target, host: e.target.value })} />
            <input placeholder="Port" aria-label="Target port" style={{ width: 80 }} value={target.port} onChange={(e) => setTarget({ ...target, port: e.target.value.replace(/\D/g, '') })} />
            <button className="fc-btn" onClick={addTarget}>
              Add target
            </button>
          </div>
        )}
        <h5>Messages sent</h5>
        <div className="fc-osc-events">
          {CUE_EVENTS.map((ev) => (
            <div key={ev} className="fc-inline">
              <input
                type="checkbox"
                aria-label={`Send ${ev}`}
                checked={osc.events[ev].enabled}
                onChange={(e) => set({ osc: { events: { [ev]: { ...osc.events[ev], enabled: e.target.checked } } } })}
              />
              <span className="fc-osc-ev">{EVENT_LABEL[ev]}</span>
              <input
                defaultValue={osc.events[ev].address}
                aria-label={`${ev} address`}
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (/^\/[^\s#*,?[\]{}]*$/.test(v) && v !== osc.events[ev].address) set({ osc: { events: { [ev]: { ...osc.events[ev], address: v } } } })
                  else e.target.value = osc.events[ev].address
                }}
              />
            </div>
          ))}
        </div>
        <p className="fc-muted fc-small">Each message carries the list name, cue, name and seconds remaining.</p>
      </section>

      <section>
        <header>
          <h4>TCP (CueTimer compatible)</h4>
          <Status s={status?.tcp} />
        </header>
        <p className="fc-muted fc-small">Text commands such as FireNext$, Pause$ and AddMinute$, plus a JSON state line for each change.</p>
        <div className="fc-pref-row">
          <label className="fc-inline">
            <input type="checkbox" checked={tcp.enabled} onChange={(e) => set({ tcp: { enabled: e.target.checked } })} /> Accept TCP control
          </label>
          <span className="fc-inline">
            Port <PortInput label="TCP port" value={tcp.port} onSave={(p) => set({ tcp: { port: p } })} />
          </span>
        </div>
        <label className="fc-inline fc-small">
          <input type="checkbox" checked={tcp.pushState} onChange={(e) => set({ tcp: { pushState: e.target.checked } })} /> Send state to connected clients
        </label>
        <AllowFrom value={tcp.allowFrom} onSave={(v) => set({ tcp: { allowFrom: v } })} />
        {tcp.enabled && (
          <p className="fc-warn fc-small">
            {tcp.allowFrom.length ? 'Only the listed addresses can connect.' : 'Anyone on your network can control the show through this port.'}
            {pinNote}
          </p>
        )}
      </section>

      <section>
        <header>
          <h4>HTTP API</h4>
          <span className={`fc-status ${api.enabled ? 'on' : ''}`}>{api.enabled ? 'On' : 'Off'}</span>
        </header>
        <p className="fc-muted fc-small">For the Companion module, Stream Deck website buttons and scripts. Every request needs the key.</p>
        <div className="fc-pref-row">
          <label className="fc-inline">
            <input type="checkbox" checked={api.enabled} onChange={(e) => set({ api: { enabled: e.target.checked } })} /> Enable the HTTP API
          </label>
        </div>
        {api.enabled && api.key && (
          <>
            <div className="fc-inline">
              <span>Key</span>
              <code className="fc-key">{api.key}</code>
              <button className="fc-btn" onClick={() => void navigator.clipboard.writeText(api.key!).then(() => toast('Key copied.'))}>
                Copy
              </button>
              <button className="fc-btn" onClick={() => set({ api: { regenerate: true } })}>
                New key
              </button>
            </div>
            <pre className="fc-code">
              {`curl -H "Authorization: Bearer ${api.key}" ${base}/api/v1/state\n${base}/api/v1/do/start?key=${api.key}`}
            </pre>
            <p className="fc-muted fc-small">Actions for /do/: start, stop, pause, resume, restart, hide, clock, plus1, minus1, next, previous, faster, slower.</p>
          </>
        )}
      </section>
    </div>
  )
}
