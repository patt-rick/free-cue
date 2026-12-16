import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VARIABLE_DEFINITIONS, changedValues, computeVariables, formatHms } from '../src/variables.js'
import { FEEDBACKS, outputOn } from '../src/feedbacks.js'
import { snapshot } from '../src/variables.js'
import * as fx from './fixtures.js'

const base = { next_cue: '2', next_name: 'Keynote', list_name: 'Main show', message: 'Wrap up', auto_message: '', screen_message: '', speed: 100 }

test('idle list: shows the cued row, nothing running', () => {
  assert.deepEqual(computeVariables(fx.idle(), fx.NOW), {
    display: '10:00',
    remaining: '',
    elapsed: '',
    state: 'idle',
    phase: 'idle',
    cue: '',
    name: '',
    next_cue: '1',
    next_name: 'Welcome',
    list_name: 'Main show',
    message: 'Wrap up',
    auto_message: '',
    screen_message: '',
    speed: 100,
  })
})

test('running list', () => {
  assert.deepEqual(computeVariables(fx.running(), fx.NOW), {
    ...base,
    display: '7:00',
    remaining: '0:07:00',
    elapsed: '0:03:00',
    state: 'normal',
    phase: 'running',
    cue: '1',
    name: 'Welcome',
  })
})

test('alert 1 list', () => {
  assert.deepEqual(computeVariables(fx.alert1(), fx.NOW), {
    ...base,
    display: '1:30',
    remaining: '0:01:30',
    elapsed: '0:08:30',
    state: 'alert1',
    phase: 'running',
    cue: '1',
    name: 'Welcome',
  })
})

test('alert 2 list', () => {
  const v = computeVariables(fx.alert2(), fx.NOW)
  assert.equal(v.display, '0:30')
  assert.equal(v.remaining, '0:00:30')
  assert.equal(v.state, 'alert2')
})

test('overtime list', () => {
  assert.deepEqual(computeVariables(fx.overtime(), fx.NOW), {
    ...base,
    display: '+1:05',
    remaining: '-0:01:05',
    elapsed: '0:11:05',
    state: 'overtime',
    phase: 'running',
    cue: '1',
    name: 'Welcome',
  })
})

test('paused list freezes the counter', () => {
  const l = fx.paused()
  const a = computeVariables(l, fx.NOW)
  const b = computeVariables(l, fx.NOW + 30_000)
  assert.equal(a.display, '6:00')
  assert.equal(a.state, 'paused')
  assert.equal(a.phase, 'paused')
  assert.deepEqual(a, b)
})

test('time moves the values on (the 250 ms ticker uses this)', () => {
  const l = fx.running()
  assert.equal(computeVariables(l, fx.NOW + 400).display, '7:00', 'countdown rounds up')
  assert.equal(computeVariables(l, fx.NOW + 1_000).display, '6:59')
  assert.equal(computeVariables(l, fx.NOW + 5 * 60_000 + 30_000).state, 'alert1')
})

test('speed, adjust and hidden come from the run and list', () => {
  const l = fx.list({ run: fx.run('r1', 0, { speed: 110, adjustMs: -60_000 }), hidden: true })
  const v = computeVariables(l, fx.NOW)
  assert.equal(v.speed, 110)
  assert.equal(v.display, '11:00', '+1 min adjust')
})

test('no list yet: empty values', () => {
  const v = computeVariables(null, fx.NOW)
  assert.equal(v.display, '')
  assert.equal(v.state, 'idle')
})

test('every computed variable is defined', () => {
  assert.deepEqual(Object.keys(computeVariables(fx.running(), fx.NOW)).sort(), Object.keys(VARIABLE_DEFINITIONS).sort())
})

test('formatHms', () => {
  assert.equal(formatHms(3_725_000), '1:02:05')
  assert.equal(formatHms(59_100, true), '0:01:00')
  assert.equal(formatHms(59_900), '0:00:59')
  assert.equal(formatHms(-400), '0:00:00')
  assert.equal(formatHms(null), '')
})

test('changedValues only returns differences', () => {
  assert.deepEqual(changedValues({ a: 1, b: 'x' }, { a: 1, b: 'y' }), { b: 'y' })
  assert.deepEqual(changedValues(null, { a: 1 }), { a: 1 })
})

// Feedbacks use the same snapshot.
function fb(id, list, options = {}, settings = null) {
  return FEEDBACKS[id].evaluate(options, { snap: snapshot(list, fx.NOW), list, settings })
}

test('feedbacks follow the timer state', () => {
  assert.equal(fb('running', fx.running()), true)
  assert.equal(fb('running', fx.idle()), false)
  assert.equal(fb('paused', fx.paused()), true)
  assert.equal(fb('alert1', fx.alert1()), true)
  assert.equal(fb('alert2', fx.alert2()), true)
  assert.equal(fb('alert1', fx.alert2()), false)
  assert.equal(fb('overtime', fx.overtime()), true)
  assert.equal(fb('state_is', fx.alert1(), { state: 'alert1' }), true)
  assert.equal(fb('state_is', fx.idle(), { state: 'idle' }), true)
  assert.equal(fb('state_is', fx.overtime(), { state: 'normal' }), false)
  assert.equal(fb('hidden', fx.list({ hidden: true })), true)
  assert.equal(fb('message_visible', fx.list({ message: { text: 'a', visible: true, mode: 'bar' } })), true)
  assert.equal(fb('message_visible', fx.idle()), false)
})

test('output feedback reads PublicSettings.outputs', () => {
  const settings = { outputs: { fullscreen: 'L1', presenter: null, preview: null, ndi: ['L1'] } }
  assert.equal(fb('output_on', fx.idle(), { kind: 'fullscreen' }, settings), true)
  assert.equal(fb('output_on', fx.idle(), { kind: 'presenter' }, settings), false)
  assert.equal(fb('output_on', fx.idle(), { kind: 'ndi' }, settings), true)
  assert.equal(outputOn({ outputs: { ndi: [] } }, 'ndi'), false)
  assert.equal(outputOn(null, 'fullscreen'), false)
})

// NOW is 18:00:00 UTC.
const SETTINGS_UTC1 = { serverUtcOffsetMin: 60, outputs: {} }

test('clock mode shows the venue time of day, like the display', () => {
  const v = computeVariables(fx.list({ clockMode: true }), fx.NOW, SETTINGS_UTC1)
  assert.equal(v.display, '19:00')
  assert.equal(computeVariables(fx.list({ clockMode: true }), fx.NOW + 61_000, SETTINGS_UTC1).display, '19:01')
})

test('a cued or running clock row shows the time of day, 12 h when the style says so', () => {
  const rows = [fx.row({ id: 'c1', cue: 'C', name: 'Clock', type: 'clock', durationMs: 0 })]
  const cued = fx.list({ rows, nextRowId: 'c1', style: { hideLeadingZeros: true, alwaysShowHours: false, clock24h: false } })
  assert.equal(computeVariables(cued, fx.NOW, SETTINGS_UTC1).display, '7:00 PM')
  const running = fx.list({ rows, nextRowId: null, run: fx.run('c1', 5_000) })
  const v = computeVariables(running, fx.NOW, SETTINGS_UTC1)
  assert.equal(v.display, '19:00')
  assert.equal(v.phase, 'running')
  assert.equal(v.remaining, '')
  assert.equal(snapshot(cued, fx.NOW).clock, true, 'clock snapshots keep the ticker running')
})

test('stopwatch and count-up rows count up', () => {
  const rows = [fx.row({ id: 's1', type: 'stopwatch', alert1Ms: null, alert2Ms: null }), fx.row({ id: 'u1', type: 'countup', durationMs: 60_000, alert1Ms: null, alert2Ms: null })]
  const sw = computeVariables(fx.list({ rows, run: fx.run('s1', 75_400) }), fx.NOW)
  assert.deepEqual([sw.display, sw.remaining, sw.elapsed, sw.state], ['1:15', '', '0:01:15', 'normal'])
  const up = computeVariables(fx.list({ rows, run: fx.run('u1', 90_000) }), fx.NOW)
  assert.deepEqual([up.display, up.remaining, up.state], ['1:30', '-0:00:30', 'overtime'])
})

test('an ended (held) run shows 0:00 in the alert2 colour state', () => {
  const l = fx.list({ rows: [fx.row({ endAction: 'hold' })], run: fx.run('r1', 12 * 60_000, { ended: true, pausedAt: fx.NOW - 2 * 60_000 }) })
  const v = computeVariables(l, fx.NOW)
  assert.deepEqual([v.display, v.state, v.phase], ['0:00', 'alert2', 'ended'])
})

test('auto message: appears once the running countdown reaches its percent', () => {
  // r1 is 10 min; 50% = 5 min in
  const rows = [fx.row({ autoMessage: 'Please wrap up', autoMessagePct: 50 })]
  const before = fx.list({ rows, run: fx.run('r1', 4 * 60_000) })
  const after = fx.list({ rows, run: fx.run('r1', 5 * 60_000) })
  assert.equal(computeVariables(before, fx.NOW).auto_message, '')
  assert.equal(computeVariables(after, fx.NOW).auto_message, 'Please wrap up')
  assert.equal(computeVariables(after, fx.NOW).screen_message, 'Please wrap up')
  assert.equal(FEEDBACKS.auto_message_visible.evaluate({}, { snap: snapshot(before, fx.NOW) }), false)
  assert.equal(FEEDBACKS.auto_message_visible.evaluate({}, { snap: snapshot(after, fx.NOW) }), true)
})

test('auto message: a cued row does not show it, and a visible manual message wins on screen', () => {
  const rows = [fx.row({ autoMessage: 'Please wrap up', autoMessagePct: 50 })]
  assert.equal(computeVariables(fx.list({ rows }), fx.NOW).auto_message, '')
  const manual = fx.list({ rows, run: fx.run('r1', 6 * 60_000), message: { text: 'Mic check', visible: true, mode: 'bar' } })
  const v = computeVariables(manual, fx.NOW)
  assert.equal(v.auto_message, 'Please wrap up')
  assert.equal(v.screen_message, 'Mic check')
})

test('screen message is empty when the outputs hide messages', () => {
  const rows = [fx.row({ autoMessage: 'Please wrap up', autoMessagePct: 50 })]
  const l = fx.list({ rows, run: fx.run('r1', 6 * 60_000), style: { hideLeadingZeros: true, alwaysShowHours: false, show: { message: false } } })
  assert.equal(computeVariables(l, fx.NOW).screen_message, '')
})
