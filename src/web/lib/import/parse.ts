import { parseDuration, parseTimeOfDay } from '../../../shared/format'
import type { EndAction, RowFields, RowType } from '../../../shared/types'

const MAX_MS = 99 * 3_600_000

/** RFC 4180-ish CSV/TSV parser with delimiter detection among comma, semicolon and tab. */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const counts = { '\t': 0, ',': 0, ';': 0 }
  let inQ = false
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ
    else if (!inQ && ch in counts) counts[ch as keyof typeof counts]++
  }
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ',') as string

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  inQ = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQ) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else inQ = false
      } else cell += ch
    } else if (ch === '"' && cell === '') inQ = true
    else if (ch === delim) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

export type Field = 'cue' | 'name' | 'type' | 'duration' | 'startTime' | 'endTime' | 'alert1' | 'alert2' | 'endAction' | 'speed' | 'notes' | 'ignore'

export const FIELD_LABEL: Record<Field, string> = {
  cue: 'Cue',
  name: 'Name',
  type: 'Type',
  duration: 'Duration',
  startTime: 'Start time',
  endTime: 'End time',
  alert1: 'Alert 1',
  alert2: 'Alert 2',
  endAction: 'End action',
  speed: 'Speed %',
  notes: 'Notes',
  ignore: '— ignore —',
}

const SYNONYMS: [Field, RegExp][] = [
  ['cue', /^(cue|id|#|no\.?|number|item|q)$/],
  ['name', /^(name|title|session|segment|item name|description|speaker|what|topic)$/],
  ['type', /^(type|kind|timer type|row type)$/],
  ['duration', /^(duration|length|dur|time allowed|minutes|mins|runtime|run time|planned)$/],
  ['startTime', /^(start|start time|starts|begin|from|time)$/],
  ['endTime', /^(end|end time|ends|until|to|finish)$/],
  ['alert1', /^(alert ?1|warning|wrap ?up|yellow|orange)$/],
  ['alert2', /^(alert ?2|final warning|red)$/],
  ['endAction', /^(end action|at zero|action|on end)$/],
  ['speed', /^(speed|speed ?%|rate)$/],
  ['notes', /^(notes?|comments?|remarks?)$/],
]

export function guessField(header: string): Field {
  const h = header.trim().toLowerCase()
  for (const [f, re] of SYNONYMS) if (re.test(h)) return f
  return 'ignore'
}

/** Does the first row look like headers (mostly words that map to known fields)? */
export function detectHeader(rows: string[][]): boolean {
  const first = rows[0] ?? []
  const known = first.filter((c) => guessField(c) !== 'ignore').length
  return known >= Math.max(1, Math.ceil(first.filter((c) => c.trim()).length / 3))
}

export function typeFrom(text: string): RowType | null {
  const t = text.trim().toLowerCase()
  if (!t) return null
  if (/^(countdown|count down|timer|cd)$/.test(t)) return 'countdown'
  if (/^(count ?up|cu|elapsed)$/.test(t)) return 'countup'
  if (/^(end|end ?time|until|deadline)$/.test(t)) return 'endtime'
  if (/^(stopwatch|stop ?watch)$/.test(t)) return 'stopwatch'
  if (/^(clock|time of day)$/.test(t)) return 'clock'
  if (/^(text|heading|header|section|title|note)$/.test(t)) return 'text'
  if (/^(spacer|break|gap|blank)$/.test(t)) return 'spacer'
  return null
}

export function endActionFrom(text: string): EndAction | null {
  const t = text.trim().toLowerCase().replace(/[\s_-]/g, '')
  const map: Record<string, EndAction> = { hold: 'hold', overtime: 'overtime', repeat: 'repeat', loop: 'repeat', startnext: 'startNext', next: 'startNext', stop: 'stop' }
  return map[t] ?? null
}

export interface MapOptions {
  /** how to read a bare "4:30": minutes:seconds (default) or hours:minutes */
  colonAs: 'ms' | 'hm'
  /** start times: force-start each row, or use the first as the schedule start */
  startTimes: 'force' | 'plan'
}

export interface Mapped {
  rows: (Partial<RowFields> & { type: RowType })[]
  errors: { line: number; message: string }[]
  scheduleStart: string | null
}

/** Cell value (string, number of minutes, Excel day fraction or Date) → milliseconds. */
export function durationCell(v: unknown, colonAs: 'ms' | 'hm'): number | null {
  if (v instanceof Date) return ((v.getUTCHours() * 60 + v.getUTCMinutes()) * 60 + v.getUTCSeconds()) * 1000
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) return null
    return v < 1 ? Math.round(v * 86_400_000) : Math.round(v * 60_000)
  }
  const s = String(v ?? '').trim()
  if (!s) return null
  if (colonAs === 'hm' && /^\d{1,2}:\d{2}$/.test(s)) return parseDuration(`${s}:00`)
  return parseDuration(s)
}

/** Cell value → "HH:MM:SS" time of day. */
export function timeCell(v: unknown): string | null {
  if (v instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(v.getUTCHours())}:${p(v.getUTCMinutes())}:${p(v.getUTCSeconds())}`
  }
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const total = Math.round(v * 86_400)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(Math.floor(total / 3600) % 24)}:${p(Math.floor((total % 3600) / 60))}:${p(total % 60)}`
  }
  return parseTimeOfDay(String(v ?? ''))
}

/** Map table rows (without the header) to FreeCue row fields using a column → field mapping. */
export function mapRows(data: unknown[][], fields: Field[], opts: MapOptions): Mapped {
  const rows: Mapped['rows'] = []
  const errors: Mapped['errors'] = []
  let scheduleStart: string | null = null
  data.forEach((cells, i) => {
    const get = (f: Field) => {
      const idx = fields.indexOf(f)
      return idx >= 0 ? cells[idx] : undefined
    }
    const str = (f: Field) => String(get(f) ?? '').trim()
    const line = i + 1
    if (cells.every((c) => String(c ?? '').trim() === '')) return
    let durationMs = get('duration') !== undefined ? durationCell(get('duration'), opts.colonAs) : null
    if (str('duration') && durationMs == null) errors.push({ line, message: `Duration "${str('duration')}" is not a time` })
    if (durationMs != null && durationMs > MAX_MS) {
      errors.push({ line, message: `Duration "${str('duration')}" is longer than 99 hours` })
      durationMs = null
    }
    const endTime = str('endTime') || get('endTime') instanceof Date ? timeCell(get('endTime')) : null
    let type = typeFrom(str('type'))
    if (!type) {
      if (endTime && !durationMs) type = 'endtime'
      else if (durationMs) type = 'countdown'
      else if (str('name') || str('cue')) type = 'text'
      else return
    }
    const row: Mapped['rows'][number] = { type, cue: str('cue').slice(0, 32), name: str('name').slice(0, 200), notes: str('notes').slice(0, 2000) }
    if ((type === 'countdown' || type === 'countup') && durationMs) row.durationMs = durationMs
    if (type === 'endtime') {
      if (!endTime) errors.push({ line, message: 'End time row needs a time of day' })
      else row.endTime = endTime
    }
    const a1 = str('alert1') ? durationCell(get('alert1'), 'ms') : null
    const a2 = str('alert2') ? durationCell(get('alert2'), 'ms') : null
    if (a1 != null && a1 <= MAX_MS) row.alert1Ms = a1
    if (a2 != null && a2 <= MAX_MS) row.alert2Ms = a2
    const ea = endActionFrom(str('endAction'))
    if (ea) row.endAction = ea
    const sp = Number(str('speed').replace('%', ''))
    if (str('speed') && Number.isFinite(sp) && sp >= 10 && sp <= 150) row.speed = Math.round(sp)
    const st = str('startTime') || get('startTime') instanceof Date ? timeCell(get('startTime')) : null
    if (str('startTime') && !st) errors.push({ line, message: `Start time "${str('startTime')}" is not a time of day` })
    if (st && type !== 'text' && type !== 'spacer') {
      if (opts.startTimes === 'force') {
        row.forceStart = true
        row.startTime = st
      } else if (!scheduleStart) scheduleStart = st
    }
    rows.push(row)
  })
  return { rows, errors, scheduleStart }
}
