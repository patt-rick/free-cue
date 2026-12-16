import { useEffect, useState, type CSSProperties } from 'react'
import { unlockAudio, useSoundCues } from '../../lib/sound'
import { formatClock } from '../../../shared/format'
import { defaultStyle } from '../../../shared/defaults'
import type { PublicSettings } from '../../../shared/protocol'
import type { PublicList } from '../../../shared/types'
import { useNow } from '../../api/clock'
import { useShow, type ConnStatus } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import { activeView, autoMessageOf, timerText } from '../../lib/view'
import './display.css'

export interface DisplayViewProps {
  list: PublicList | null
  settings: PublicSettings | null
  status: ConnStatus
  now: number
  output: string | null
}

const FONT_STACK: Record<string, string> = {
  Inter: "'Inter Variable', Inter, system-ui, sans-serif",
  'System mono': "ui-monospace, 'Cascadia Mono', Consolas, monospace",
}

export function fontFamily(name: string): string {
  return FONT_STACK[name] ?? `'${name}', system-ui, sans-serif`
}

/** Pure renderer, used by the display route, the preferences preview and tests. */
export function DisplayView({ list, settings, status, now, output }: DisplayViewProps) {
  const style = list?.style ?? defaultStyle()
  const offsetMin = settings?.serverUtcOffsetMin ?? -new Date().getTimezoneOffset()
  const active = activeView(list, now)
  const { row, view, cuedOnly } = active
  const state = row ? view.state : 'idle'
  const colors = style.colors[state]
  const transparent = output === 'ndi' && style.ndiAlpha
  const clockText = formatClock(now, { h24: style.clock24h, seconds: style.clockSeconds, offsetMin })
  const message = list?.message
  const manualMessage = !!message && message.visible && message.text.trim() !== ''
  // a message the operator shows wins over the row's automatic one
  const messageText = manualMessage ? message!.text : autoMessageOf(active)
  const showMessage = messageText != null && style.show.message
  const fullMessage = showMessage && manualMessage && message!.mode === 'full'
  const messageScale = (style.size.message ?? 100) / 100

  const rootStyle: CSSProperties = {
    background: transparent ? 'transparent' : colors.bg,
    color: colors.fg,
    fontFamily: fontFamily(style.font),
    fontWeight: style.bold ? 700 : 400,
  }

  if (list?.hidden) {
    return <div className="fc-display" data-output={output ?? undefined} data-state="hidden" style={{ background: transparent ? 'transparent' : '#000' }} />
  }

  const clockMode = !!list?.clockMode || row?.type === 'clock'
  const digits = clockMode ? formatClock(now, { h24: style.clock24h, seconds: false, offsetMin }) : timerText(row, view, style)
  const used = view.progress
  const showProgress = style.show.progress && !clockMode && row != null && (row.type === 'countdown' || row.type === 'countup' || row.type === 'endtime')

  return (
    <div className="fc-display" data-output={output ?? undefined} data-state={clockMode ? 'clock' : state} style={rootStyle}>
      {style.background && !transparent && (
        <div className="fc-bg" style={{ backgroundImage: `url(${style.background})`, opacity: style.backgroundOpacity / 100 }} />
      )}
      <div className="fc-top">
        {style.show.clock && !clockMode && (
          <div className="fc-clock" style={{ fontSize: `calc(5.2vmin * ${style.size.clock / 100})` }}>
            {clockText}
          </div>
        )}
        {showMessage && !fullMessage && (
          <div className="fc-message" data-testid="message" style={{ fontSize: `calc(5vmin * ${messageScale})` }}>
            {messageText}
          </div>
        )}
        {style.show.logo && style.logo && <img className="fc-logo" src={style.logo} alt="" />}
      </div>
      <div className="fc-center">
        {fullMessage ? (
          <div className="fc-fullmessage" data-testid="message" style={{ fontSize: `calc(9vmin * ${messageScale})` }}>
            {messageText}
          </div>
        ) : (
          <>
            <div
              className="fc-digits"
              data-testid="digits"
              style={{ fontSize: `calc(min(${digits.length > 5 ? 17 : 24}vw, 52vh) * ${style.size.digits / 100})` }}
            >
              {digits}
            </div>
            {style.show.name && row?.name && !clockMode && (
              <div className={`fc-name${cuedOnly ? ' fc-cued' : ''}`} style={{ fontSize: `calc(6.5vmin * ${style.size.name / 100})` }}>
                {row.name}
              </div>
            )}
          </>
        )}
      </div>
      {showProgress && (
        <div className="fc-progress">
          {/* only the time left is drawn; the used part shows the page behind it */}
          <div
            className="fc-progress-left"
            style={{
              width: `${(1 - used) * 100}%`,
              [style.progressDirection === 'ltr' ? 'right' : 'left']: 0,
            }}
          />
        </div>
      )}
      {status === 'offline' && <div className="fc-offline" title="Connection lost — still counting" />}
    </div>
  )
}

export function Display({ listId, output }: { listId: string | null; output: string | null }) {
  const show = useShow({ listId, role: 'display' })
  const now = useNow(output === 'ndi' ? 33 : 50)

  useEffect(() => {
    document.title = `${show.list?.name ?? 'FreeCue'} · display`
    document.documentElement.classList.toggle('fc-transparent', output === 'ndi' && !!show.list?.style.ndiAlpha)
  }, [show.list?.name, show.list?.style.ndiAlpha, output])

  useEffect(() => {
    if (output !== 'fullscreen') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void bridge()?.outputs.closeSelf()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [output])

  // Browser displays play sound cues (the desktop app plays them once, in its control window).
  const soundOff = /[?&]sound=off(&|$)/.test(location.hash)
  const playsSound = !bridge() && !soundOff && output !== 'ndi' && output !== 'preview'
  const { blocked } = useSoundCues(playsSound && show.status === 'ok', show.onEvent, show.list?.style.sounds)
  const [unlocked, setUnlocked] = useState(false)

  return (
    <>
      <DisplayView list={show.list} settings={show.settings} status={show.status} now={now} output={output} />
      {blocked && !unlocked && (
        <button className="fc-sound-chip" onClick={() => void unlockAudio().then(() => setUnlocked(true))} title="This browser needs a tap before it can play sounds">
          🔇 Tap for sound
        </button>
      )}
    </>
  )
}
