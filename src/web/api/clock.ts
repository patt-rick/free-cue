import { useEffect, useState } from 'react'

export interface ClockSample {
  t0: number
  t1: number
  server: number
}

/** Offset (server - local) from ping samples: keep the lowest-RTT samples, take their median offset. */
export function estimateOffset(samples: ClockSample[]): number {
  if (samples.length === 0) return 0
  const best = [...samples].sort((a, b) => a.t1 - a.t0 - (b.t1 - b.t0)).slice(0, 3)
  const offsets = best.map((s) => s.server - (s.t0 + s.t1) / 2).sort((a, b) => a - b)
  return offsets[Math.floor(offsets.length / 2)]
}

let offset = 0

export function setClockOffset(ms: number): void {
  offset = ms
}

export function serverNow(): number {
  return Date.now() + offset
}

export async function syncClock(ping: (t0: number) => Promise<number>, count = 5): Promise<number> {
  const samples: ClockSample[] = []
  for (let i = 0; i < count; i++) {
    const t0 = Date.now()
    try {
      const server = await ping(t0)
      samples.push({ t0, t1: Date.now(), server })
    } catch {
      /* skip */
    }
  }
  if (samples.length) offset = estimateOffset(samples)
  return offset
}

/** Server-clock "now", refreshed every animation frame (throttled to ~20 fps). */
export function useNow(intervalMs = 50): number {
  const [now, setNow] = useState(serverNow)
  useEffect(() => {
    let raf = 0
    let last = 0
    const loop = (t: number) => {
      if (t - last >= intervalMs) {
        last = t
        setNow(serverNow())
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // keep ticking even when rAF is throttled (hidden windows, offscreen rendering)
    const iv = setInterval(() => setNow(serverNow()), 250)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(iv)
    }
  }, [intervalMs])
  return now
}
