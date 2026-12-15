import { useMemo, useState } from 'react'
import { formatHms } from '../../../shared/format'
import { useShowContext } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import { FIELD_LABEL, detectHeader, guessField, mapRows, parseDelimited, type Field, type MapOptions } from '../../lib/import/parse'
import { TYPE_LABEL } from './MenuBar'
import { Modal } from './Modal'
import type { ToastKind } from './Toasts'

const FIELDS = Object.keys(FIELD_LABEL) as Field[]
const CHUNK = 200
const MAX_ROWS = 2000

async function readFile(file: File): Promise<unknown[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser')
    return (await readSheet(file)) as unknown[][]
  }
  return parseDelimited(await file.text())
}

export function ImportDialog({
  initialText,
  onClose,
  toast,
}: {
  initialText?: string
  onClose(): void
  toast(t: string, k?: ToastKind): void
}) {
  const { list, send } = useShowContext()
  const [data, setData] = useState<unknown[][] | null>(() => (initialText ? parseDelimited(initialText) : null))
  const [hasHeader, setHasHeader] = useState(() => (initialText ? detectHeader(parseDelimited(initialText)) : true))
  const [fields, setFields] = useState<Field[]>(() => {
    if (!initialText) return []
    const rows = parseDelimited(initialText)
    return detectHeader(rows) ? rows[0].map(guessField) : []
  })
  const [opts, setOpts] = useState<MapOptions>({ colonAs: 'ms', startTimes: 'force' })
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)

  const load = (rows: unknown[][]) => {
    const header = detectHeader(rows.map((r) => r.map((c) => String(c ?? ''))))
    setHasHeader(header)
    const width = Math.max(0, ...rows.map((r) => r.length))
    setFields(header ? rows[0].map((c) => guessField(String(c ?? ''))) : Array.from({ length: width }, (_, i) => defaultField(i, width)))
    setData(rows)
  }

  const body = useMemo(() => (data ? (hasHeader ? data.slice(1) : data) : []), [data, hasHeader])
  const width = useMemo(() => Math.max(0, ...(data ?? []).map((r) => r.length)), [data])
  const result = useMemo(() => mapRows(body, fields, opts), [body, fields, opts])

  const doImport = async () => {
    if (!result.rows.length || !list) return
    const total = (mode === 'replace' ? 0 : list.rows.length) + result.rows.length
    if (total > MAX_ROWS) {
      toast(`A list can hold ${MAX_ROWS} rows; this import would make ${total}.`, 'error')
      return
    }
    setBusy(true)
    const importId = `imp-${Date.now()}`
    let ok = true
    let sent = 0
    for (let i = 0; i < result.rows.length; i += CHUNK) {
      const res = await send({ type: 'appendRows', rows: result.rows.slice(i, i + CHUNK), replace: mode === 'replace', importId })
      if (!res.ok) {
        ok = false
        // all chunks of one import are a single undo step: take back the part that went in
        if (sent > 0) await send({ type: 'undo' })
        toast(`Import stopped: ${res.error ?? 'unknown error'}. Nothing was changed.`, 'error')
        break
      }
      sent++
    }
    if (ok && opts.startTimes === 'plan' && result.scheduleStart) {
      await send({ type: 'setScheduleStart', time: result.scheduleStart })
      await send({ type: 'setAutoSchedule', on: true })
    }
    setBusy(false)
    if (ok) {
      toast(`Imported ${result.rows.length} rows into ${list.name}.`)
      onClose()
    }
  }

  const importJson = async () => {
    const b = bridge()
    if (!b || !list) return
    const res = await b.files.importList(list.id)
    if (res.error) toast(res.error, 'error')
    else if (res.ok) {
      toast(`Imported ${res.rows} rows into ${list.name}.`)
      onClose()
    }
  }

  if (!data) {
    return (
      <Modal title="Import timers" subtitle="Bring in a running order from a spreadsheet or a file. You check the result before anything changes." onClose={onClose} width={720}>
        <div className="fc-import-cards">
          <div className="fc-import-card">
            <h4>Paste from a spreadsheet</h4>
            <p className="fc-muted">Copy cells in Excel, Google Sheets or Numbers and paste them here.</p>
            <textarea
              aria-label="Pasted cells"
              rows={6}
              value={paste}
              placeholder={'Cue\tName\tDuration\nQ1\tWelcome\t5:00'}
              onChange={(e) => setPaste(e.target.value)}
              onPaste={(e) => {
                const t = e.clipboardData.getData('text/plain')
                if (t) {
                  e.preventDefault()
                  load(parseDelimited(t))
                }
              }}
            />
            <button className="fc-btn" disabled={!paste.trim()} onClick={() => load(parseDelimited(paste))}>
              Continue
            </button>
          </div>
          <div className="fc-import-card">
            <h4>Open a file</h4>
            <p className="fc-muted">Excel (.xlsx), CSV or tab-separated text.</p>
            <input
              type="file"
              accept=".xlsx,.csv,.tsv,.txt"
              aria-label="Spreadsheet file"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                try {
                  load(await readFile(f))
                } catch (err) {
                  toast(`Could not read ${f.name}: ${(err as Error).message}`, 'error')
                }
              }}
            />
            {bridge()?.isControl && (
              <>
                <hr />
                <h4>FreeCue list</h4>
                <p className="fc-muted">A .freecue.json export replaces this list, including its style.</p>
                <button className="fc-btn" onClick={() => void importJson()}>
                  Open FreeCue list…
                </button>
              </>
            )}
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="Import timers" subtitle={`${body.length} rows found. Check the columns, then import.`} onClose={onClose} width={1000}>
      <div className="fc-import-opts">
        <label className="fc-inline">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> First row is headings
        </label>
        <label className="fc-inline">
          Read 4:30 as
          <select value={opts.colonAs} onChange={(e) => setOpts({ ...opts, colonAs: e.target.value as MapOptions['colonAs'] })}>
            <option value="ms">4 min 30 s</option>
            <option value="hm">4 h 30 min</option>
          </select>
        </label>
        <label className="fc-inline">
          Start times
          <select value={opts.startTimes} onChange={(e) => setOpts({ ...opts, startTimes: e.target.value as MapOptions['startTimes'] })}>
            <option value="force">start each row automatically</option>
            <option value="plan">plan only (auto schedule)</option>
          </select>
        </label>
        <div className="fc-seg" role="group" aria-label="Import mode">
          <button className={mode === 'append' ? 'on' : ''} onClick={() => setMode('append')}>
            Add to list
          </button>
          <button className={mode === 'replace' ? 'on' : ''} onClick={() => setMode('replace')}>
            Replace list
          </button>
        </div>
      </div>
      <div className="fc-import-table">
        <table>
          <thead>
            <tr>
              {Array.from({ length: width }, (_, i) => (
                <th key={i}>
                  <select
                    aria-label={`Column ${i + 1}`}
                    value={fields[i] ?? 'ignore'}
                    onChange={(e) => setFields((fs) => Object.assign([...fs], { [i]: e.target.value as Field }))}
                  >
                    {FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {FIELD_LABEL[f]}
                      </option>
                    ))}
                  </select>
                  {hasHeader && <div className="fc-muted fc-small">{String(data[0]?.[i] ?? '')}</div>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.slice(0, 8).map((r, i) => (
              <tr key={i}>
                {Array.from({ length: width }, (_, j) => (
                  <td key={j}>{r[j] instanceof Date ? (r[j] as Date).toISOString().slice(11, 19) : String(r[j] ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4 className="fc-import-h">Result</h4>
      <div className="fc-import-table result">
        <table>
          <thead>
            <tr>
              <th>Cue</th>
              <th>Name</th>
              <th>Type</th>
              <th>Duration</th>
              <th>Start / end</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.slice(0, 20).map((r, i) => (
              <tr key={i}>
                <td>{r.cue}</td>
                <td>{r.name}</td>
                <td>{TYPE_LABEL[r.type]}</td>
                <td>{r.durationMs ? formatHms(r.durationMs) : ''}</td>
                <td>{r.forceStart ? `⏰ ${r.startTime}` : r.endTime ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {result.rows.length > 20 && <p className="fc-muted fc-small">…and {result.rows.length - 20} more</p>}
      </div>
      {result.errors.length > 0 && (
        <div className="fc-warn fc-small">
          {result.errors.slice(0, 6).map((e, i) => (
            <div key={i}>
              Row {e.line}: {e.message}
            </div>
          ))}
          {result.errors.length > 6 && <div>…and {result.errors.length - 6} more</div>}
        </div>
      )}
      <div className="fc-dialog-actions">
        <button className="fc-btn" onClick={() => setData(null)}>
          Back
        </button>
        <button className="fc-btn primary" disabled={busy || result.rows.length === 0} onClick={() => void doImport()}>
          {busy ? 'Importing…' : `${mode === 'replace' ? 'Replace with' : 'Import'} ${result.rows.length} rows`}
        </button>
      </div>
    </Modal>
  )
}

/** Without headings: guess a typical layout (cue, name, duration, …). */
function defaultField(i: number, width: number): Field {
  if (width === 1) return 'name'
  if (width === 2) return i === 0 ? 'name' : 'duration'
  return (['cue', 'name', 'duration', 'notes'] as Field[])[i] ?? 'ignore'
}
