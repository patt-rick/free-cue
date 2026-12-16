import { useMemo, useState, type DragEvent, type MouseEvent } from 'react'
import { formatClock, formatHms, formatShort, parseDuration, parseTimeOfDay } from '../../../shared/format'
import { planSchedule } from '../../../shared/schedule'
import { computeTimer } from '../../../shared/timing'
import { END_ACTIONS, ROW_TYPES, type EndAction, type Row, type RowType } from '../../../shared/types'
import { useNow } from '../../api/clock'
import { useShowContext } from '../../api/socket'
import { Icon } from '../../components/Icon'
import { ContextMenu, type ContextMenuState } from './ContextMenu'
import { TYPE_LABEL } from './MenuBar'

export type Col = 'cue' | 'name' | 'start' | 'duration' | 'end' | 'counter' | 'type' | 'alert1' | 'alert2' | 'endAction' | 'speed'

export const COLUMNS: { key: Col; label: string; width: string }[] = [
  { key: 'cue', label: 'Cue', width: '70px' },
  { key: 'name', label: 'Name', width: 'minmax(160px, 2.2fr)' },
  { key: 'start', label: 'Start', width: 'minmax(84px, 1fr)' },
  { key: 'duration', label: 'Duration', width: 'minmax(90px, 1fr)' },
  { key: 'end', label: 'End', width: 'minmax(84px, 1fr)' },
  { key: 'counter', label: 'Counter', width: 'minmax(90px, 1fr)' },
  { key: 'type', label: 'Type', width: 'minmax(104px, 1fr)' },
  { key: 'alert1', label: 'Alert 1', width: 'minmax(72px, 0.8fr)' },
  { key: 'alert2', label: 'Alert 2', width: 'minmax(72px, 0.8fr)' },
  { key: 'endAction', label: 'End action', width: 'minmax(104px, 1fr)' },
  { key: 'speed', label: 'Speed', width: 'minmax(64px, 0.6fr)' },
]

export const END_ACTION_LABEL: Record<EndAction, string> = {
  hold: 'Hold',
  overtime: 'Overtime',
  repeat: 'Repeat',
  startNext: 'Start next',
  stop: 'Stop',
}

/** Whether a column applies to a row type (N/A cells are hatched and not editable). */
export function applies(type: RowType, col: Col): boolean {
  if (col === 'cue' || col === 'name' || col === 'type') return true
  if (col === 'speed') return type === 'countdown' || type === 'countup' || type === 'stopwatch'
  if (type === 'spacer') return false
  if (type === 'text') return col === 'start'
  if (type === 'stopwatch' || type === 'clock') return col === 'start' || col === 'counter' || (type === 'stopwatch' && col === 'end')
  if (type === 'endtime') return col !== 'duration'
  return true // countdown, countup
}

const editable = (type: RowType, col: Col) =>
  applies(type, col) &&
  (col === 'cue' ||
    col === 'name' ||
    col === 'type' ||
    col === 'duration' ||
    col === 'alert1' ||
    col === 'alert2' ||
    col === 'endAction' ||
    col === 'speed' ||
    (col === 'start' && type !== 'text') ||
    (col === 'end' && type === 'endtime'))

interface Editing {
  rowId: string
  col: Col
}

export function CueGrid({
  selected,
  setSelected,
  onEdit,
  onAddRow,
}: {
  selected: string[]
  setSelected(ids: string[]): void
  onEdit(id: string): void
  onAddRow(t: RowType): void
}) {
  const { list, send, settings } = useShowContext()
  const now = useNow(250)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropIdx, setDropIdx] = useState<number | null>(null)
  const offsetMin = settings?.serverUtcOffsetMin ?? -new Date().getTimezoneOffset()

  const minuteNow = Math.floor(now / 60_000) * 60_000
  const plan = useMemo(
    () => (list?.autoSchedule ? planSchedule(list.rows, list.scheduleStart, minuteNow, offsetMin) : {}),
    [list?.autoSchedule, list?.rows, list?.scheduleStart, minuteNow, offsetMin],
  )

  if (!list) return <div className="fc-grid-wrap" />

  const rows = list.rows
  const run = list.run
  const tod = (t: number) => formatClock(t, { offsetMin, seconds: true })

  const select = (e: MouseEvent, id: string) => {
    if (e.altKey) {
      void send({ type: 'setNext', rowId: id })
      return
    }
    if (e.ctrlKey || e.metaKey) setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
    else if (e.shiftKey && selected.length) {
      const a = rows.findIndex((r) => r.id === selected[selected.length - 1])
      const b = rows.findIndex((r) => r.id === id)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      setSelected(rows.slice(lo, hi + 1).map((r) => r.id))
    } else setSelected([id])
  }

  const cellText = (r: Row, col: Col): string => {
    const isRun = run?.rowId === r.id
    const v = isRun ? computeTimer(r, run, now) : null
    switch (col) {
      case 'cue':
        return r.cue
      case 'name':
        return r.name
      case 'type':
        return TYPE_LABEL[r.type]
      case 'duration':
        return r.type === 'countdown' || r.type === 'countup' ? formatHms(r.durationMs) : ''
      case 'alert1':
        return r.alert1Ms != null ? formatShort(r.alert1Ms) : ''
      case 'alert2':
        return r.alert2Ms != null ? formatShort(r.alert2Ms) : ''
      case 'endAction':
        return END_ACTION_LABEL[r.endAction]
      case 'speed':
        return `${r.speed ?? 100}%`
      case 'start':
        if (isRun && run) return tod(run.startedAt)
        if (r.forceStart && r.startTime) return `⏰ ${r.startTime}`
        return plan[r.id] ? tod(plan[r.id]!.start) : ''
      case 'end':
        if (r.type === 'endtime') return r.endTime ?? ''
        if (isRun && v?.endsAt != null) return tod(v.endsAt)
        return plan[r.id] && r.type !== 'text' ? tod(plan[r.id]!.end) : ''
      case 'counter':
        if (!v) return ''
        return formatHms(r.type === 'countdown' || r.type === 'endtime' ? Math.ceil(v.displayMs / 1000) * 1000 : v.displayMs)
    }
  }

  const commit = (r: Row, col: Col, raw: string): boolean => {
    const patch: Partial<Row> = {}
    const text = raw.trim()
    switch (col) {
      case 'cue':
        patch.cue = raw.slice(0, 32)
        break
      case 'name':
        patch.name = raw.slice(0, 200)
        break
      case 'duration': {
        const ms = parseDuration(text)
        if (ms == null || ms <= 0) return false
        patch.durationMs = ms
        break
      }
      case 'alert1':
      case 'alert2': {
        const ms = text === '' ? null : parseDuration(text.includes(':') || /[hms]$/i.test(text) ? text : `0:${text}`)
        if (text !== '' && ms == null) return false
        patch[col === 'alert1' ? 'alert1Ms' : 'alert2Ms'] = ms
        break
      }
      case 'end': {
        const t = parseTimeOfDay(text)
        if (!t) return false
        patch.endTime = t
        break
      }
      case 'start': {
        // a time here makes the row start itself; empty turns that off
        const clean = text.replace(/^⏰\s*/, '')
        if (clean === '') {
          patch.forceStart = false
          patch.startTime = null
          break
        }
        const t = parseTimeOfDay(clean)
        if (!t) return false
        patch.forceStart = true
        patch.startTime = t
        break
      }
      case 'speed': {
        const n = Number(text.replace('%', ''))
        if (!Number.isInteger(n) || n < 10 || n > 150) return false
        patch.speed = n
        break
      }
      default:
        return false
    }
    void send({ type: 'updateRow', id: r.id, patch })
    return true
  }

  const onDragStart = (e: DragEvent, id: string) => {
    setDragId(id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }
  const onDrop = () => {
    if (dragId != null && dropIdx != null) {
      const from = rows.findIndex((r) => r.id === dragId)
      const to = dropIdx > from ? dropIdx - 1 : dropIdx
      if (from !== to) void send({ type: 'moveRow', id: dragId, toIndex: to })
    }
    setDragId(null)
    setDropIdx(null)
  }

  const template = `28px 30px ${COLUMNS.map((c) => c.width).join(' ')}`

  return (
    <div className="fc-grid-wrap" onDragOver={(e) => dragId && e.preventDefault()} onDrop={onDrop}>
      <div className="fc-grid" role="grid" aria-rowcount={rows.length} style={{ gridTemplateColumns: template }}>
        <div className="fc-grid-head" role="row">
          <div />
          <div />
          {COLUMNS.map((c) => (
            <div key={c.key} role="columnheader" className={`col-${c.key}`}>
              {c.label}
            </div>
          ))}
        </div>
        {rows.map((r, idx) => {
          const running = run?.rowId === r.id
          const cued = list.nextRowId === r.id
          const cls = [
            'fc-row',
            running ? 'running' : '',
            running && run?.pausedAt != null && !run.ended ? 'paused' : '',
            cued ? 'cued' : '',
            selected.includes(r.id) ? 'selected' : '',
            r.type === 'text' ? 'heading' : '',
            dropIdx === idx ? 'drop-before' : '',
          ].join(' ')
          return (
            <div
              key={r.id}
              role="row"
              className={cls}
              data-row-id={r.id}
              onMouseDown={(e) => e.button === 0 && select(e, r.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                if (!selected.includes(r.id)) setSelected([r.id])
                setMenu({ x: e.clientX, y: e.clientY, rowId: r.id })
              }}
              onDragOver={(e) => {
                if (!dragId) return
                e.preventDefault()
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                setDropIdx(e.clientY < rect.top + rect.height / 2 ? idx : idx + 1)
              }}
            >
              <div className="fc-cell handle" draggable onDragStart={(e) => onDragStart(e, r.id)} onDragEnd={() => setDragId(null)} title="Drag to reorder">
                <Icon name="grip" size={16} />
              </div>
              <div className="fc-cell pencil">
                <button className="fc-cell-btn" title="Edit timer (F2)" onClick={() => onEdit(r.id)}>
                  <Icon name="pencil" size={15} />
                </button>
              </div>
              {COLUMNS.map((c) => {
                const na = !applies(r.type, c.key)
                const isEditing = editing?.rowId === r.id && editing.col === c.key
                const text = na ? '' : cellText(r, c.key)
                return (
                  <div
                    key={c.key}
                    role="gridcell"
                    className={`fc-cell col-${c.key}${na ? ' na' : ''}`}
                    data-col={c.key}
                    onDoubleClick={() => editable(r.type, c.key) && setEditing({ rowId: r.id, col: c.key })}
                  >
                    {isEditing ? (
                      <CellEditor
                        row={r}
                        col={c.key}
                        initial={
                          c.key === 'end' ? r.endTime?.slice(0, 5) ?? '' : c.key === 'start' ? (r.forceStart ? r.startTime ?? '' : '') : c.key === 'speed' ? String(r.speed ?? 100) : text
                        }
                        onCommit={(v) => commit(r, c.key, v)}
                        onSelect={(patch) => void send({ type: 'updateRow', id: r.id, patch })}
                        onDone={() => setEditing(null)}
                      />
                    ) : (
                      <>
                        <span className="fc-cell-text">{text}</span>
                        {c.key === 'name' && r.type === 'countdown' && r.autoMessagePct != null && (
                          <span className="fc-automsg-badge" title={`Shows "${r.autoMessage}" at ${r.autoMessagePct}%`}>
                            💬 {r.autoMessagePct}%
                          </span>
                        )}
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
        {rows.length > 0 && (
          <div
            className={`fc-row fc-row-tail${dropIdx === rows.length ? ' drop-before' : ''}`}
            onDragOver={(e) => {
              if (!dragId) return
              e.preventDefault()
              setDropIdx(rows.length)
            }}
          />
        )}
      </div>
      {rows.length === 0 ? (
        <button className="fc-empty" onClick={() => onAddRow('countdown')}>
          <span className="fc-empty-plus">+</span>
          <strong>Click here to add a timer</strong>
          <small>Adds a countdown (Alt+1). For other types or more options use New timer → New timer…</small>
        </button>
      ) : (
        <button className="fc-add-round" title="Add a countdown" onClick={() => onAddRow('countdown')}>
          <Icon name="plus" size={18} />
        </button>
      )}
      {menu && (
        <ContextMenu
          state={menu}
          onClose={() => setMenu(null)}
          onEdit={onEdit}
          onAddRow={onAddRow}
          selected={selected}
          setSelected={setSelected}
        />
      )}
    </div>
  )
}

function CellEditor({
  row,
  col,
  initial,
  onCommit,
  onSelect,
  onDone,
}: {
  row: Row
  col: Col
  initial: string
  onCommit(v: string): boolean
  onSelect(patch: Partial<Row>): void
  onDone(): void
}) {
  const [value, setValue] = useState(initial)
  const [invalid, setInvalid] = useState(false)

  if (col === 'type' || col === 'endAction') {
    const options = col === 'type' ? ROW_TYPES : END_ACTIONS
    return (
      <select
        autoFocus
        className="fc-cell-input"
        value={col === 'type' ? row.type : row.endAction}
        onChange={(e) => {
          onSelect(col === 'type' ? { type: e.target.value as RowType } : { endAction: e.target.value as EndAction })
          onDone()
        }}
        onBlur={onDone}
        onKeyDown={(e) => e.key === 'Escape' && onDone()}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {col === 'type' ? TYPE_LABEL[o as RowType] : END_ACTION_LABEL[o as EndAction]}
          </option>
        ))}
      </select>
    )
  }

  const finish = () => {
    if (value === initial) return onDone()
    if (onCommit(value)) onDone()
    else setInvalid(true)
  }

  return (
    <input
      autoFocus
      className={`fc-cell-input${invalid ? ' invalid' : ''}`}
      value={value}
      aria-label={col}
      aria-invalid={invalid}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setValue(e.target.value)
        setInvalid(false)
      }}
      onBlur={() => {
        // leaving the cell saves a valid value and discards an invalid one
        if (value !== initial) onCommit(value)
        onDone()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          finish()
        } else if (e.key === 'Escape') onDone()
      }}
    />
  )
}
