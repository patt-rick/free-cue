// Sample PublicList objects shaped like FreeCue's `list:state` payload (src/shared/types.ts).

export const NOW = Date.UTC(2026, 11, 15, 18, 0, 0)

export function row(over = {}) {
  return {
    id: 'r1',
    cue: '1',
    name: 'Welcome',
    type: 'countdown',
    durationMs: 10 * 60_000,
    endTime: null,
    alert1Ms: 2 * 60_000,
    alert2Ms: 60_000,
    endAction: 'overtime',
    notes: '',
    speed: 100,
    forceStart: false,
    startTime: null,
    autoMessage: '',
    autoMessagePct: null,
    ...over,
  }
}

export function list(over = {}) {
  return {
    id: 'L1',
    name: 'Main show',
    rows: [row(), row({ id: 'r2', cue: '2', name: 'Keynote', durationMs: 30 * 60_000 }), row({ id: 'r3', cue: 'A3', name: 'Q&A' })],
    autoSchedule: false,
    scheduleStart: null,
    nextRowId: 'r1',
    run: null,
    message: { text: 'Wrap up', visible: false, mode: 'bar' },
    hidden: false,
    clockMode: false,
    style: { hideLeadingZeros: true, alwaysShowHours: false },
    rev: 1,
    canUndo: false,
    canRedo: false,
    logSize: 0,
    messagePresets: [],
    messageHistory: [],
    ...over,
  }
}

/** A run of row `rowId` that started `elapsedMs` of real time before NOW. */
export function run(rowId, elapsedMs, over = {}) {
  return { rowId, startedAt: NOW - elapsedMs, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0, ...over }
}

export const idle = () => list()
/** r1 (10 min) running for 3 min: 7:00 left, normal. */
export const running = () => list({ run: run('r1', 3 * 60_000), nextRowId: 'r2' })
/** r1 running for 8 min 30 s: 1:30 left, under alert1 (2 min) but over alert2 (1 min). */
export const alert1 = () => list({ run: run('r1', 8.5 * 60_000), nextRowId: 'r2' })
/** r1 running for 9 min 30 s: 0:30 left, under alert2. */
export const alert2 = () => list({ run: run('r1', 9.5 * 60_000), nextRowId: 'r2' })
/** r1 running for 11 min 5 s: 1:05 over. */
export const overtime = () => list({ run: run('r1', 11 * 60_000 + 5_000), nextRowId: 'r2' })
/** r1 paused after 4 min. */
export const paused = () =>
  list({ run: run('r1', 6 * 60_000, { pausedAt: NOW - 2 * 60_000 }), nextRowId: 'r2' })
