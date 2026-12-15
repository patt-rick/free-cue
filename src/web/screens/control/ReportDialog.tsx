import { useCallback, useEffect, useState } from 'react'
import type { Report } from '../../../engine/report'
import { formatClock, formatHms } from '../../../shared/format'
import { useShowContext } from '../../api/socket'
import { bridge } from '../../lib/bridge'
import { Modal } from './Modal'

const signed = (ms: number | null) => (ms == null ? '' : `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${formatHms(Math.abs(ms))}`)

export function reportCsv(rep: Report, offsetMin: number): string {
  const t = (v: number | null) => (v == null ? '' : formatClock(v, { offsetMin, seconds: true }))
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const head = 'Cue,Name,Planned start,Actual start,Start difference,Planned duration,Actual duration,Over/under,Actual end'
  const lines = rep.rows.map((r) =>
    [r.cue, r.name, t(r.plannedStart), t(r.actualStart), signed(r.startDelta), r.plannedDuration != null ? formatHms(r.plannedDuration) : '', formatHms(r.actualDuration), signed(r.overUnder), t(r.actualEnd)]
      .map((c) => esc(String(c)))
      .join(','),
  )
  return [head, ...lines].join('\r\n') + '\r\n'
}

export function ReportDialog({ onClose }: { onClose(): void }) {
  const { list, send, fetchLog, settings } = useShowContext()
  const [rep, setRep] = useState<Report | null>(null)
  const offsetMin = settings?.serverUtcOffsetMin ?? -new Date().getTimezoneOffset()
  const load = useCallback(() => void fetchLog().then((r) => setRep(r?.report ?? null)), [fetchLog])
  useEffect(() => {
    load()
    const iv = window.setInterval(load, 2000)
    return () => clearInterval(iv)
  }, [load, list?.logSize])

  const exportCsv = () => {
    if (!rep || !list) return
    const csv = '﻿' + reportCsv(rep, offsetMin)
    const b = bridge()
    if (b?.isControl) void b.files.saveText(`${list.name} report.csv`, csv)
    else {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      a.download = `${list.name} report.csv`
      a.click()
      URL.revokeObjectURL(a.href)
    }
  }
  const tod = (v: number | null) => (v == null ? '' : formatClock(v, { offsetMin, seconds: true }))

  return (
    <Modal title="Show report" subtitle={`Planned versus actual for ${list?.name ?? ''}`} onClose={onClose} width={1000}>
      {!rep ? (
        <p className="fc-muted">Loading…</p>
      ) : rep.rows.length === 0 ? (
        <p className="fc-muted">Nothing has run yet. Start a timer and its times appear here.</p>
      ) : (
        <div className="fc-import-table report">
          <table>
            <thead>
              <tr>
                <th>Cue</th>
                <th>Name</th>
                <th>Planned start</th>
                <th>Actual start</th>
                <th>Late / early</th>
                <th>Planned</th>
                <th>Actual</th>
                <th>Over / under</th>
              </tr>
            </thead>
            <tbody>
              {rep.rows.map((r, i) => (
                <tr key={i} className={r.running ? 'running' : ''}>
                  <td>{r.cue}</td>
                  <td>{r.name}</td>
                  <td>{tod(r.plannedStart)}</td>
                  <td>{tod(r.actualStart)}</td>
                  <td className={r.startDelta != null && r.startDelta > 0 ? 'over' : 'under'}>{signed(r.startDelta)}</td>
                  <td>{r.plannedDuration != null ? formatHms(r.plannedDuration) : ''}</td>
                  <td>
                    {formatHms(r.actualDuration)}
                    {r.running ? ' (running)' : ''}
                  </td>
                  <td className={r.overUnder != null && r.overUnder > 0 ? 'over' : 'under'}>{signed(r.overUnder)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>Total</td>
                <td>{formatHms(rep.totalPlanned)}</td>
                <td>{formatHms(rep.totalActual)}</td>
                <td className={rep.totalOverUnder > 0 ? 'over' : 'under'}>{signed(rep.totalOverUnder)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <div className="fc-dialog-actions">
        <button className="fc-btn" disabled={!rep?.rows.length} onClick={() => void send({ type: 'clearLog' }).then(load)}>
          Clear log
        </button>
        <button className="fc-btn primary" disabled={!rep?.rows.length} onClick={exportCsv}>
          Export CSV
        </button>
      </div>
    </Modal>
  )
}
