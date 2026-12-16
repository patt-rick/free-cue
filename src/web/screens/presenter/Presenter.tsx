import { useEffect, useState } from 'react'
import type { CmdResult, Command } from '../../../shared/protocol'
import { isPaused } from '../../../shared/timing'
import type { PublicList } from '../../../shared/types'
import { useNow } from '../../api/clock'
import { useShow } from '../../api/socket'
import { Icon } from '../../components/Icon'
import { DisplayView } from '../display/Display'
import './presenter.css'

export const PRESETS = [10, 20, 30, 40, 50]

/** Set the duration of the running (or cued) countdown and start it; create a countdown if there is none. */
export async function runPreset(
  list: PublicList,
  minutes: number,
  send: (c: Command) => Promise<CmdResult>,
): Promise<void> {
  const durationMs = minutes * 60_000
  const byId = (id: string | null | undefined) => list.rows.find((r) => r.id === id)
  const running = byId(list.run?.rowId)
  const cued = byId(list.nextRowId)
  const target =
    running && (running.type === 'countdown' || running.type === 'countup')
      ? running
      : cued && (cued.type === 'countdown' || cued.type === 'countup')
        ? cued
        : null
  let id = target?.id
  if (id) await send({ type: 'updateRow', id, patch: { durationMs } })
  else {
    const res = await send({ type: 'addRow', rowType: 'countdown', afterId: list.run?.rowId ?? null, fields: { durationMs, name: `${minutes} min` } })
    id = res.id
  }
  if (id) await send({ type: 'start', rowId: id })
}

export function Presenter({ listId }: { listId: string | null }) {
  const show = useShow({ listId, role: 'presenter' })
  const now = useNow()
  const { list, send } = show

  useEffect(() => {
    document.title = 'FreeCue · presenter'
  }, [])

  // Desktop presenter window: hover comes from the main process (drag regions get no mouse events).
  const [over, setOver] = useState(false)
  useEffect(() => window.freecue?.onPresenterHover?.(setOver), [])

  const run = list?.run ?? null
  const paused = isPaused(run)
  const pin = show.status === 'pin' || show.status === 'locked'

  return (
    <div className={`fc-presenter${over ? ' hovering' : ''}`}>
      <div className="fc-pr-face">
        {pin ? (
          <div className="fc-pr-note">Open FreeCue on the operator computer to use the presenter window.</div>
        ) : (
          <DisplayView list={list} settings={show.settings} status={show.status} now={now} output="presenter" />
        )}
      </div>
      {/* Keep the controls AFTER the face. Electron builds the window's drag area by walking
          -webkit-app-region boxes in DOM order (drag adds, no-drag subtracts); a drag face
          coming later would re-add the buttons under the overlay and swallow their clicks. */}
      <div className="fc-pr-controls">
        <div className="fc-pr-drag" title="Drag to move" />
        <div className="fc-pr-presets">
          {PRESETS.map((m) => (
            <button key={m} disabled={!list} onClick={() => list && void runPreset(list, m, send)} title={`Start a ${m} minute countdown`}>
              {m}
            </button>
          ))}
        </div>
        <div className="fc-pr-buttons">
          <button
            className="start"
            disabled={!list}
            onClick={() => void send(paused ? { type: 'resume' } : { type: 'start' })}
            title="Start"
          >
            <Icon name="play" />
          </button>
          <button disabled={!run} onClick={() => void send({ type: 'stop' })} title="Stop">
            <Icon name="stop" />
          </button>
          <button
            disabled={!run || !!run.ended}
            className={paused ? 'active' : ''}
            onClick={() => void send(paused ? { type: 'resume' } : { type: 'pause' })}
            title={paused ? 'Resume' : 'Pause'}
          >
            <Icon name={paused ? 'play' : 'pause'} />
          </button>
          <button disabled={!run} onClick={() => void send({ type: 'adjust', ms: 60_000 })} title="Add 1 minute">
            +1
          </button>
          <button disabled={!run} onClick={() => void send({ type: 'adjust', ms: -60_000 })} title="Remove 1 minute">
            −1
          </button>
        </div>
      </div>
    </div>
  )
}
