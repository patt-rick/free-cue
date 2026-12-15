import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Command } from '../../../shared/protocol'
import type { RowType } from '../../../shared/types'
import { useShow, ShowContext } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import { CommandBar } from './CommandBar'
import { CueGrid } from './CueGrid'
import { MenuBar } from './MenuBar'
import { MessageBar } from './MessageBar'
import { OutputBar } from './OutputBar'
import { PinPrompt } from './PinPrompt'
import { Preferences } from './Preferences'
import { RowDialog, type RowDialogState } from './RowDialog'
import { ScheduleStartDialog } from './ScheduleStartDialog'
import { SharePanel } from './SharePanel'
import { Toasts, useToasts } from './Toasts'
import { useShortcuts } from './useShortcuts'
import './control.css'

export function Control({ initialListId }: { initialListId: string | null }) {
  const show = useShow({ listId: initialListId, role: 'control' })
  const { list, status } = show
  const toasts = useToasts()
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('freecue.theme') as 'dark') ?? 'light')
  const [selected, setSelected] = useState<string[]>([])
  const [messageOpen, setMessageOpen] = useState(false)
  const [dialog, setDialog] = useState<RowDialogState | null>(null)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)

  useEffect(() => {
    localStorage.setItem('freecue.theme', theme)
  }, [theme])

  useEffect(() => {
    document.title = list ? `${list.name} · FreeCue` : 'FreeCue'
    if (list && !location.hash.includes(`list=${list.id}`)) history.replaceState(null, '', `#/control?list=${list.id}`)
  }, [list])

  // drop selections that no longer exist
  useEffect(() => {
    if (!list) return
    setSelected((sel) => sel.filter((id) => list.rows.some((r) => r.id === id)))
  }, [list])

  useEffect(() => {
    const onWarn = (e: Event) => toasts.push((e as CustomEvent<string>).detail, 'warn')
    window.addEventListener('freecue:warning', onWarn)
    return () => window.removeEventListener('freecue:warning', onWarn)
  }, [toasts])

  const send = useCallback(
    async (cmd: Command, listId?: string | null) => {
      const res = await show.send(cmd, listId)
      if (!res.ok && res.error) toasts.push(humanError(res.error), 'error')
      return res
    },
    [show, toasts],
  )

  const api = useMemo(() => ({ ...show, send }), [show, send])

  const addRow = useCallback(
    async (type: RowType) => {
      const after = selected[selected.length - 1] ?? list?.rows[list.rows.length - 1]?.id ?? null
      const res = await send({ type: 'addRow', rowType: type, afterId: after })
      if (res.id) setSelected([res.id])
    },
    [list, selected, send],
  )

  useShortcuts({
    enabled: status === 'ok' && !dialog && !prefsOpen && !scheduleOpen,
    list,
    selected,
    setSelected,
    send,
    addRow,
    editRow: (id) => setDialog({ mode: 'edit', rowId: id }),
  })

  if (status === 'pin' || status === 'locked') return <PinPrompt locked={status === 'locked'} onSubmit={show.submitPin} />

  const offline = status === 'offline' || status === 'connecting'

  return (
    <ShowContext.Provider value={api}>
      <div className={`fc-control theme-${theme}`}>
        <MenuBar
          theme={theme}
          onTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          onAddRow={addRow}
          onNewTimerDialog={() => setDialog({ mode: 'new', afterId: selected[selected.length - 1] ?? null })}
          onPrefs={() => setPrefsOpen(true)}
          onShare={() => setShareOpen(true)}
          onScheduleStart={() => setScheduleOpen(true)}
          toast={toasts.push}
        />
        {offline && <div className="fc-banner">{status === 'connecting' ? 'Connecting…' : 'Reconnecting… Controls are paused until the connection is back.'}</div>}
        <CommandBar
          selected={selected}
          messageOpen={messageOpen}
          onToggleMessage={() => setMessageOpen((o) => !o)}
          disabled={offline}
        />
        {messageOpen && <MessageBar onClose={() => setMessageOpen(false)} />}
        <CueGrid
          selected={selected}
          setSelected={setSelected}
          onEdit={(id) => setDialog({ mode: 'edit', rowId: id })}
          onNew={(afterId) => setDialog({ mode: 'new', afterId })}
          onAddRow={addRow}
        />
        {bridge()?.isControl && <OutputBar />}
        {dialog && <RowDialog state={dialog} onClose={() => setDialog(null)} onCreated={(ids) => setSelected(ids.slice(-1))} />}
        {prefsOpen && <Preferences onClose={() => setPrefsOpen(false)} toast={toasts.push} />}
        {shareOpen && <SharePanel onClose={() => setShareOpen(false)} />}
        {scheduleOpen && <ScheduleStartDialog onClose={() => setScheduleOpen(false)} />}
        <Toasts items={toasts.items} onDismiss={toasts.dismiss} />
      </div>
    </ShowContext.Provider>
  )
}

export function humanError(code: string): string {
  const map: Record<string, string> = {
    'no row': 'That row no longer exists.',
    'not runnable': 'Text and spacer rows cannot run.',
    'end of list': 'There is no next timer. Pick a row and press Set Next, or Stop.',
    'not running': 'No timer is running.',
    'not paused': 'The timer is not paused.',
    'nothing to undo': 'Nothing to undo.',
    'nothing to redo': 'Nothing to redo.',
    'last list': 'You need at least one list.',
    offline: 'Not connected to FreeCue.',
    timeout: 'FreeCue did not answer in time.',
    forbidden: 'This device is not allowed to do that.',
    'invalid command': 'That change is not valid.',
  }
  return map[code] ?? code
}
