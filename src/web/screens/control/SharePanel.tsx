import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { useShowContext } from '../../api/socket'
import { Modal } from './Modal'

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState('')
  const [big, setBig] = useState(false)
  useEffect(() => {
    void QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setSrc)
  }, [url])
  if (!src) return <div className="fc-qr" />
  return (
    <button className={`fc-qr${big ? ' big' : ''}`} onClick={() => setBig((b) => !b)} title={big ? 'Shrink' : 'Enlarge'}>
      <img src={src} alt={`QR code for ${url}`} />
    </button>
  )
}

function ShareCard({ title, lead, url, warn }: { title: string; lead: string; url: string; warn?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="fc-share-card">
      <p className="fc-muted">{lead}</p>
      <h4>{title}</h4>
      <div className="fc-share-url">
        <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={`${title} link`} />
        <button
          className="fc-btn"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="fc-share-row">
        <Qr url={url} />
        <div>
          <p className="fc-muted">Scan with a phone or tablet. Works on devices on the same network as this computer.</p>
          {warn && <p className="fc-warn">{warn}</p>}
          <a className="fc-btn" href={url} target="_blank" rel="noreferrer">
            Open in browser
          </a>
        </div>
      </div>
    </div>
  )
}

export function SharePanel({ onClose }: { onClose(): void }) {
  const { list, settings } = useShowContext()
  const [info, setInfo] = useState<{ ips: string[]; port: number } | null>(null)
  const [ip, setIp] = useState<string | null>(null)
  useEffect(() => {
    void fetch('/api/share')
      .then((r) => r.json())
      .then((d: { ips: string[]; port: number }) => {
        setInfo(d)
        setIp(d.ips[0] ?? null)
      })
  }, [])
  if (!list) return null
  const host = ip ? `http://${ip}:${info?.port}` : location.origin
  const display = `${host}/#/display?list=${list.id}`
  const control = `${host}/#/control?list=${list.id}`

  return (
    <Modal title="Share" subtitle={list.name} onClose={onClose} width={820}>
      {info && info.ips.length === 0 && (
        <p className="fc-warn">This computer has no network connection. Displays on other devices cannot connect until it joins a network.</p>
      )}
      {info && info.ips.length > 1 && (
        <label className="fc-field">
          <span>Network</span>
          <select value={ip ?? ''} onChange={(e) => setIp(e.target.value)}>
            {info.ips.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
      )}
      <div className="fc-share-grid">
        <ShareCard title="Display" lead="The timer, for the screen the speaker sees." url={display} />
        <ShareCard
          title="Control"
          lead="The control page, for another operator."
          url={control}
          warn={
            settings?.pinSet
              ? 'A PIN is needed to control. Set it under Preferences → Network.'
              : 'Anyone on your network with this link can run the timers and change the list. Set a PIN under Preferences → Network.'
          }
        />
      </div>
      <p className="fc-muted fc-small">
        The display link also works as a browser source in OBS or vMix. If other devices can't connect, allow FreeCue through Windows Defender
        Firewall for private networks.
      </p>
    </Modal>
  )
}
