import { useEffect, useState } from 'react'
import { useShowContext } from '../../api/socket'
import { Icon } from '../../components/Icon'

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
