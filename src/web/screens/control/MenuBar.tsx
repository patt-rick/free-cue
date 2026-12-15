import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ROW_TYPES, type RowType } from '../../../shared/types'
import { useShowContext } from '../../api/socket'
import { Icon } from '../../components/Icon'
import { bridge } from '../../lib/bridge'
import type { ToastKind } from './Toasts'

export const TYPE_LABEL: Record<RowType, string> = {
  countdown: 'Countdown',
  countup: 'Count up',
  endtime: 'End time',
  stopwatch: 'Stopwatch',
  clock: 'Clock',
  text: 'Text',
  spacer: 'Spacer',
}

function Menu({ label, children, open, onOpen }: { label: string; children: ReactNode; open: boolean; onOpen: (o: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onOpen])
  return (
    <div className="fc-menu" ref={ref}>
      <button className={`fc-menu-btn${open ? ' open' : ''}`} onClick={() => onOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        {label} <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="fc-menu-pop" role="menu" onClick={() => onOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}

function Item({ onClick, disabled, hint, children }: { onClick: () => void; disabled?: boolean; hint?: string; children: ReactNode }) {
  return (
    <button role="menuitem" className="fc-menu-item" disabled={disabled} onClick={onClick}>
      <span>{children}</span>
      {hint && <kbd>{hint}</kbd>}
    </button>
  )
}

export interface MenuBarProps {
  theme: 'light' | 'dark'
  onTheme(): void
  onAddRow(t: RowType): void
  onNewTimerDialog(): void
  onPrefs(): void
  onShare(): void
  onScheduleStart(): void
  toast(text: string, kind?: ToastKind): void
}

export function MenuBar(p: MenuBarProps) {
  const { list, lists, send, status, desktop } = useShowContext()
  const [open, setOpen] = useState<string | null>(null)
  const b = bridge()
  const setter = (name: string) => (o: boolean) => setOpen(o ? name : null)

  const importList = async () => {
    if (!b) return
    if (!list) return
    const res = await b.files.importList(list.id)
    if (res.error) p.toast(res.error, 'error')
    else if (res.ok) p.toast(`Imported ${res.rows} rows into ${list.name}.`)
  }

  return (
    <header className="fc-menubar">
      <div className="fc-brand" title="FreeCue">
        <img src="./icon.svg" alt="" width={20} height={20} />
      </div>
      <Menu label="File" open={open === 'file'} onOpen={setter('file')}>
        <Item onClick={() => void send({ type: 'addList', name: `List ${lists.length + 1}` })}>New list</Item>
        {b && (
          <>
            <hr />
            <Item onClick={() => void importList()}>Import list…</Item>
            <Item onClick={() => list && void b.files.exportList(list.id)}>Export list…</Item>
            <Item onClick={() => list && void b.files.exportCsv(list.id)}>Export CSV…</Item>
          </>
        )}
      </Menu>
      <Menu label="Edit" open={open === 'edit'} onOpen={setter('edit')}>
        <Item onClick={() => void send({ type: 'undo' })} disabled={!list?.canUndo} hint="Ctrl+Z">
          Undo
        </Item>
        <Item onClick={() => void send({ type: 'redo' })} disabled={!list?.canRedo} hint="Ctrl+Y">
          Redo
        </Item>
      </Menu>
      <Menu label="New timer" open={open === 'new'} onOpen={setter('new')}>
        <Item onClick={p.onNewTimerDialog}>New timer…</Item>
        <hr />
        {ROW_TYPES.map((t, i) => (
          <Item key={t} onClick={() => p.onAddRow(t)} hint={`Alt+${i + 1}`}>
            {TYPE_LABEL[t]}
          </Item>
        ))}
      </Menu>
      <Menu label="Options" open={open === 'options'} onOpen={setter('options')}>
        <Item onClick={() => list && void send({ type: 'setAutoSchedule', on: !list.autoSchedule })}>
          <span className="fc-check">{list?.autoSchedule ? '✓' : ''}</span>Auto schedule
        </Item>
        <Item onClick={p.onScheduleStart}>Schedule start…</Item>
        <hr />
        <Item onClick={p.onPrefs}>Preferences…</Item>
      </Menu>
      <button className="fc-icon-btn" title="Undo (Ctrl+Z)" disabled={!list?.canUndo} onClick={() => void send({ type: 'undo' })}>
        <Icon name="undo" size={18} />
      </button>
      <button className="fc-icon-btn" title="Redo (Ctrl+Y)" disabled={!list?.canRedo} onClick={() => void send({ type: 'redo' })}>
        <Icon name="redo" size={18} />
      </button>
      <div className="fc-spacer" />
      <span className={`fc-conn ${status}`} title={status === 'ok' ? 'Connected' : 'Not connected'} />
      <span className="fc-listname">{list?.name ?? '…'}</span>
      {!desktop && <span className="fc-remote-tag">Remote</span>}
      <button className="fc-icon-btn" title="Share displays and control" onClick={p.onShare}>
        <Icon name="share" size={18} />
      </button>
      <button className="fc-icon-btn" title={p.theme === 'light' ? 'Dark theme' : 'Light theme'} onClick={p.onTheme}>
        <Icon name={p.theme === 'light' ? 'moon' : 'sun'} size={18} />
      </button>
    </header>
  )
}
