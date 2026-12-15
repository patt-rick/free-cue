import type { ReactNode } from 'react'
import { formatClock, formatTimer } from '../../../shared/format'
import { isPaused } from '../../../shared/timing'
import { useNow } from '../../api/clock'
import { useShowContext } from '../../api/socket'
import { Icon, type IconName } from '../../components/Icon'
import { activeView, timerText } from '../../lib/view'

function Big({
  icon,
  label,
  onClick,
  disabled,
  tone = 'plain',
  active,
  title,
}: {
  icon: IconName
  label: string
  onClick(): void
  disabled?: boolean
  tone?: 'red' | 'blue' | 'grey' | 'green' | 'plain' | 'dark'
  active?: boolean
  title?: string
}) {
  return (
    <button className={`fc-big tone-${tone}${active ? ' active' : ''}`} onClick={onClick} disabled={disabled} title={title ?? label}>
      <span className="fc-big-icon">
        <Icon name={icon} size={24} />
      </span>
      <span className="fc-big-label">{label}</span>
    </button>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="fc-group">
      <h2>{title}</h2>
      <div className="fc-group-body">{children}</div>
    </section>
  )
}

export function TimerTile() {
  const { list, settings } = useShowContext()
  const now = useNow()
  const { row, view } = activeView(list, now)
  const style = list?.style
  const running = !!list?.run
  const state = running ? view.state : 'idle'
  const bg = style && running && state !== 'normal' && state !== 'paused' ? style.colors[state].bg : '#000'
  const offsetMin = settings?.serverUtcOffsetMin ?? -new Date().getTimezoneOffset()
  const endsLabel = (() => {
    if (!running || !list?.run) return null
    if (list.run.ended) return 'Ended'
    if (view.endsAt == null) return isPaused(list.run) ? 'Paused' : null
    return `${view.endsAt < now ? 'Ended' : 'Ends'} ${formatClock(view.endsAt, { offsetMin, seconds: true })}`
  })()

  return (
    <div className="fc-tile-wrap">
      <div className={`fc-tile state-${state}`} style={{ background: bg }} data-testid="timer-tile">
        <div className="fc-tile-name">
          <span>{row?.name || (row ? ' ' : 'No timer')}</span>
          {running && (list?.run?.speed ?? 100) !== 100 && <span className="fc-tile-speed">{list!.run!.speed}%</span>}
        </div>
        <div className="fc-tile-digits">
          {style
            ? running
              ? timerText(row, view, { ...style, hideLeadingZeros: false, alwaysShowHours: true })
              : formatTimer(row?.type === 'countdown' ? row.durationMs : 0, { hideLeadingZeros: false, alwaysShowHours: true })
            : '00:00:00'}
        </div>
        <div className="fc-tile-bar">
          <div style={{ width: `${(1 - view.progress) * 100}%` }} />
        </div>
      </div>
      <div className="fc-tile-side">
        <div className="fc-tile-ends">{endsLabel ?? ' '}</div>
        <div className="fc-tile-clock">
          <Icon name="clock" size={16} /> {formatClock(now, { offsetMin, seconds: true })}
        </div>
      </div>
    </div>
  )
}

export function CommandBar({
  selected,
  messageOpen,
  onToggleMessage,
  disabled,
}: {
  selected: string[]
  messageOpen: boolean
  onToggleMessage(): void
  disabled: boolean
}) {
  const { list, send } = useShowContext()
  const run = list?.run ?? null
  const paused = isPaused(run)
  const hasRunnable = !!list?.rows.some((r) => r.type !== 'text' && r.type !== 'spacer')
  const canStart = !disabled && (paused || !!list?.nextRowId || (!run && hasRunnable))
  const selRow = list?.rows.find((r) => r.id === selected[selected.length - 1])
  const runRow = list?.rows.find((r) => r.id === run?.rowId)
  const speedOk = !!run && !run.ended && !!runRow && (runRow.type === 'countdown' || runRow.type === 'countup' || runRow.type === 'stopwatch')
  const canSetNext = !disabled && !!selRow && selRow.type !== 'text' && selRow.type !== 'spacer' && selRow.id !== list?.nextRowId

  return (
    <div className="fc-commandbar">
      <Group title="Controls">
        <Big icon="play" label="Start" tone="red" disabled={!canStart} onClick={() => void send(paused ? { type: 'resume' } : { type: 'start' })} title="Start the cued timer (Space)" />
        <Big icon="stop" label="Stop" tone="grey" disabled={disabled || !run} onClick={() => void send({ type: 'stop' })} title="Stop and cue the next timer (Ctrl+Enter)" />
        <Big
          icon={paused ? 'play' : 'pause'}
          label={paused ? 'Resume' : 'Pause'}
          tone="blue"
          active={paused}
          disabled={disabled || !run || !!run.ended}
          onClick={() => void send(paused ? { type: 'resume' } : { type: 'pause' })}
          title="Pause or resume (Shift+Space)"
        />
        <Big icon="restart" label="Restart" tone="blue" disabled={disabled || (!run && !list?.nextRowId)} onClick={() => void send({ type: 'restart' })} title="Restart the timer (Alt+R)" />
        <Big icon="next" label="Set next" tone="green" disabled={!canSetNext} onClick={() => selRow && void send({ type: 'setNext', rowId: selRow.id })} title="Cue the selected row" />
      </Group>
      <TimerTile />
      <Group title="Change duration">
        <Big icon="plus" label="1 min" tone="blue" disabled={disabled || !run} onClick={() => void send({ type: 'adjust', ms: 60_000 })} title="Add one minute" />
        <Big icon="minus" label="1 min" tone="blue" disabled={disabled || !run} onClick={() => void send({ type: 'adjust', ms: -60_000 })} title="Remove one minute" />
      </Group>
      <Group title="Speed">
        <Big icon="minus" label="5%" tone="grey" disabled={disabled || !speedOk} onClick={() => void send({ type: 'adjustSpeed', delta: -5 })} title="Run slower" />
        <div className="fc-speed-readout" title="Speed of the running timer">
          {run ? `${run.speed ?? 100}%` : '100%'}
        </div>
        <Big icon="plus" label="5%" tone="grey" disabled={disabled || !speedOk} onClick={() => void send({ type: 'adjustSpeed', delta: 5 })} title="Run faster" />
      </Group>
      <Group title="Display">
        <Big icon="hide" label="Hide" tone="dark" active={!!list?.hidden} disabled={disabled} onClick={() => void send({ type: 'toggleHidden' })} title="Black out the outputs (Ctrl+B)" />
        <Big icon="clock" label="Clock" tone="plain" active={!!list?.clockMode} disabled={disabled} onClick={() => void send({ type: 'toggleClock' })} title="Show the time of day instead of the timer" />
      </Group>
      <Group title="Message">
        <Big icon="edit" label="Edit" tone="plain" active={messageOpen} onClick={onToggleMessage} title="Write a message for the presenter" />
        <Big
          icon="message"
          label="Show"
          tone="plain"
          active={!!list?.message.visible}
          disabled={disabled || !list?.message.text.trim()}
          onClick={() => list && void send({ type: 'showMessage', visible: !list.message.visible })}
          title={list?.message.visible ? 'Hide the message' : 'Show the message on the outputs'}
        />
      </Group>
    </div>
  )
}
