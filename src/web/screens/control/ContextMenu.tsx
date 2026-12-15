import { useEffect, useRef } from 'react'
import { ROW_TYPES, type RowType } from '../../../shared/types'
import { useShowContext } from '../../api/socket'
import { TYPE_LABEL } from './MenuBar'

export interface ContextMenuState {
  x: number
  y: number
  rowId: string
}

export function ContextMenu({
  state,
  onClose,
  onEdit,
  onAddRow,
  selected,
  setSelected,
}: {
  state: ContextMenuState
  onClose(): void
  onEdit(id: string): void
  onAddRow(t: RowType): void
  selected: string[]
  setSelected(ids: string[]): void
}) {
  const { list, send } = useShowContext()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  if (!list) return null
  const idx = list.rows.findIndex((r) => r.id === state.rowId)
  const row = list.rows[idx]
  if (!row) return null
  const runnable = row.type !== 'text' && row.type !== 'spacer'
  const ids = selected.includes(row.id) ? selected : [row.id]
  const act = (fn: () => void) => () => {
    fn()
    onClose()
  }
  const x = Math.min(state.x, window.innerWidth - 230)
  const y = Math.min(state.y, window.innerHeight - 430)

  return (
    <div ref={ref} className="fc-menu-pop fc-context" style={{ left: x, top: Math.max(8, y) }} role="menu">
      <button className="fc-menu-item" onClick={act(() => onEdit(row.id))}>
        <span>Edit…</span>
        <kbd>F2</kbd>
      </button>
      <button className="fc-menu-item" onClick={act(() => void send({ type: 'duplicateRow', id: row.id }).then((r) => r.id && setSelected([r.id])))}>
        <span>Duplicate</span>
      </button>
      <button className="fc-menu-item" onClick={act(() => void send({ type: 'deleteRows', ids }))}>
        <span>{ids.length > 1 ? `Delete ${ids.length} rows` : 'Delete row'}</span>
        <kbd>Del</kbd>
      </button>
      <hr />
      <button className="fc-menu-item" disabled={idx === 0} onClick={act(() => void send({ type: 'moveRow', id: row.id, toIndex: idx - 1 }))}>
        <span>Move up</span>
      </button>
      <button className="fc-menu-item" disabled={idx === list.rows.length - 1} onClick={act(() => void send({ type: 'moveRow', id: row.id, toIndex: idx + 1 }))}>
        <span>Move down</span>
      </button>
      <hr />
      <button className="fc-menu-item" disabled={!runnable} onClick={act(() => void send({ type: 'setNext', rowId: row.id }))}>
        <span>Set as next</span>
        <kbd>Alt+Click</kbd>
      </button>
      <button className="fc-menu-item" disabled={!runnable} onClick={act(() => void send({ type: 'start', rowId: row.id }))}>
        <span>Start now</span>
      </button>
      <hr />
      {ROW_TYPES.map((t, i) => (
        <button key={t} className="fc-menu-item" onClick={act(() => onAddRow(t))}>
          <span>New {TYPE_LABEL[t].toLowerCase()}</span>
          <kbd>Alt+{i + 1}</kbd>
        </button>
      ))}
    </div>
  )
}
