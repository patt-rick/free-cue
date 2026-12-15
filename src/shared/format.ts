const pad = (n: number): string => String(n).padStart(2, '0')

export interface TimerFormat {
  alwaysShowHours?: boolean
  hideLeadingZeros?: boolean
  /** round a positive value up to the whole second (countdowns) instead of down (elapsed) */
  roundUp?: boolean
  /** prefix negative values with "+" */
  overtimePlus?: boolean
}

export function formatTimer(ms: number, opts: TimerFormat = {}): string {
  const { alwaysShowHours = false, hideLeadingZeros = true, roundUp = false, overtimePlus = true } = opts
  const neg = ms < 0
  const abs = Math.abs(ms)
  // Positive countdown rounds up so 59.9 s shows 1:00; overtime counts up, so it rounds down.
  const totalS = !neg && roundUp ? Math.ceil(abs / 1000) : Math.floor(abs / 1000)
  const h = Math.floor(totalS / 3600)
  const m = Math.floor((totalS % 3600) / 60)
  const s = totalS % 60
  let out: string
  if (h > 0 || alwaysShowHours) out = `${hideLeadingZeros ? h : pad(h)}:${pad(m)}:${pad(s)}`
  else out = `${hideLeadingZeros ? m : pad(m)}:${pad(s)}`
  return neg && totalS > 0 ? (overtimePlus ? '+' : '-') + out : out
}

/** Always hh:mm:ss, used in the grid. Negative values get a "+" (overtime). */
export function formatHms(ms: number): string {
  const neg = ms < 0
  const t = Math.floor(Math.abs(ms) / 1000)
  const out = `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`
  return neg && t > 0 ? '+' + out : out
}

/** mm:ss, or h:mm:ss when ≥ 1 h. For alert cells. */
export function formatShort(ms: number): string {
  const t = Math.round(ms / 1000)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(t % 60)}` : `${pad(m)}:${pad(t % 60)}`
}

export interface ClockFormat {
  h24?: boolean
  seconds?: boolean
  /** venue offset from UTC, minutes */
  offsetMin: number
}

export function formatClock(epoch: number, { h24 = true, seconds = false, offsetMin }: ClockFormat): string {
  const d = new Date(epoch + offsetMin * 60_000)
  let h = d.getUTCHours()
  const m = d.getUTCMinutes()
  const s = d.getUTCSeconds()
  const secs = seconds ? `:${pad(s)}` : ''
  if (h24) return `${pad(h)}:${pad(m)}${secs}`
  const ampm = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${pad(m)}${secs} ${ampm}`
}

/**
 * Parse a user-typed duration. Accepts "1:30" (m:ss), "1:02:03" (h:mm:ss), "90" (minutes),
 * "1h", "10m", "45s", "1h30m". Returns ms or null.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase()
  if (!t) return null
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60_000)
  const units = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(t)
  if (units && (units[1] || units[2] || units[3])) {
    return ((Number(units[1] ?? 0) * 60 + Number(units[2] ?? 0)) * 60 + Number(units[3] ?? 0)) * 1000
  }
  const parts = t.split(':')
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null
  const nums = parts.map(Number)
  if (parts.length === 2) {
    const [m, s] = nums
    if (s > 59) return null
    return (m * 60 + s) * 1000
  }
  const [h, m, s] = nums
  if (m > 59 || s > 59) return null
  return ((h * 60 + m) * 60 + s) * 1000
}

/** "14:30" or "14:30:15" or "2:30 pm" → "HH:MM:SS", or null. */
export function parseTimeOfDay(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim())
  if (!m) return null
  let h = Number(m[1])
  const mi = Number(m[2])
  const s = Number(m[3] ?? 0)
  const ap = m[4]?.toLowerCase()
  if (ap) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (ap === 'pm' ? 12 : 0)
  }
  if (h > 23 || mi > 59 || s > 59) return null
  return `${pad(h)}:${pad(mi)}:${pad(s)}`
}
