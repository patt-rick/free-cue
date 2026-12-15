import { useEffect, useRef, useState } from 'react'
import { useShowContext } from '../../api/socket'
import { Icon } from '../../components/Icon'

function PresetsMenu({ text, onPick }: { text: string; onPick(t: string): void }) {
  const { list, send } = useShowContext()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', off)
    return () => window.removeEventListener('mousedown', off)
  }, [open])
  if (!list) return null
  const show = (t: string) => {
    onPick(t)
    void send({ type: 'showMessageText', text: t })
    setOpen(false)
  }
  const canSave = text.trim() !== '' && !list.messagePresets.includes(text.trim())
  return (
    <div className="fc-menu" ref={ref}>
      <button className={`fc-btn${open ? ' live-soft' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        Presets ▾
      </button>
      {open && (
        <div className="fc-menu-pop fc-presets" role="menu">
          <div className="fc-menu-label">Presets</div>
          {list.messagePresets.length === 0 && <div className="fc-menu-empty">No presets yet</div>}
          {list.messagePresets.map((p, i) => (
            <div key={p} className="fc-preset-row">
              <button role="menuitem" className="fc-menu-item" onClick={() => show(p)} title="Show this message">
                <span>{p}</span>
              </button>
              <button className="fc-icon-btn" title="Remove preset" onClick={() => void send({ type: 'removeMessagePreset', index: i })}>
                ×
              </button>
            </div>
          ))}
          <button className="fc-menu-item" disabled={!canSave} onClick={() => void send({ type: 'addMessagePreset', text: text.trim() })}>
            <span>+ Save current message as preset</span>
          </button>
          {list.messageHistory.length > 0 && (
            <>
              <hr />
              <div className="fc-menu-label">Recent</div>
              {list.messageHistory.map((h) => (
                <button key={h} role="menuitem" className="fc-menu-item" onClick={() => show(h)}>
                  <span>{h}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function MessageBar({ onClose }: { onClose(): void }) {
  const { list, send } = useShowContext()
  const [text, setText] = useState(list?.message.text ?? '')
  const serverText = list?.message.text ?? ''
  useEffect(() => setText(serverText), [serverText])
  if (!list) return null
  const msg = list.message

  const commit = async (show?: boolean) => {
    if (text !== msg.text) await send({ type: 'setMessage', text })
    if (show !== undefined) await send({ type: 'showMessage', visible: show })
  }

  return (
    <div className="fc-messagebar">
      <span className="fc-messagebar-label">Message</span>
      <div className="fc-messagebar-input">
        <textarea
          aria-label="Message"
          placeholder="Type a message for the presenter…"
          rows={1}
          value={text}
          maxLength={500}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void commit().then(onClose)
            } else if (e.key === 'Escape') {
              setText(msg.text)
              onClose()
            }
          }}
        />
        <small>Enter to save and close · Shift+Enter for a new line</small>
      </div>
      <button className={`fc-btn${msg.visible ? ' live' : ''}`} onClick={() => void commit(!msg.visible)} disabled={!text.trim() && !msg.visible}>
        {msg.visible ? 'Hide' : 'Show'}
      </button>
      <button
        className="fc-btn"
        onClick={() => {
          setText('')
          void send({ type: 'setMessage', text: '' })
          void send({ type: 'showMessage', visible: false })
        }}
      >
        Clear
      </button>
      <PresetsMenu text={text} onPick={(t) => setText(t)} />
      <div className="fc-seg" role="group" aria-label="Message placement">
        <button className={msg.mode === 'bar' ? 'on' : ''} onClick={() => void send({ type: 'setMessageMode', mode: 'bar' })}>
          Top bar
        </button>
        <button className={msg.mode === 'full' ? 'on' : ''} onClick={() => void send({ type: 'setMessageMode', mode: 'full' })}>
          Full screen
        </button>
      </div>
      <button className="fc-icon-btn" title="Close" onClick={onClose}>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}
