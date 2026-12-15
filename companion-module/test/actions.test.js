import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS, actionDefinitions, buildAction, findRowByCue } from '../src/actions.js'
import { baseUrl, classifyResponse, createApi } from '../src/api.js'
import * as fx from './fixtures.js'

const CFG = { host: '10.0.0.5', port: 4410, apiKey: 'k3y' }

/** A fake fetch that records calls and answers with `status` and `body`. */
function fakeFetch(status = 200, body = { ok: true }) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    return { status, json: async () => body }
  }
  fn.calls = calls
  return fn
}

/** Run an action through its Companion callback, as Companion would, and return the HTTP calls made. */
async function run(actionId, options, list, fetchImpl = fakeFetch()) {
  const api = createApi(CFG, { fetch: fetchImpl })
  const logs = []
  const defs = actionDefinitions({
    getList: () => list,
    sendCommand: (env) => api.command(env),
    log: (level, msg) => logs.push({ level, msg }),
  })
  await defs[actionId].callback({ options, actionId, id: 'a', controlId: 'c', surfaceId: undefined })
  return { calls: fetchImpl.calls, logs }
}

function bodyOf(call) {
  return JSON.parse(call.init.body)
}

// actionId, options, list, expected request body
const CASES = [
  ['start', {}, fx.idle(), { cmd: { type: 'start' } }],
  ['stop', {}, fx.running(), { cmd: { type: 'stop' } }],
  ['pause_resume', {}, fx.running(), { listId: 'L1', cmd: { type: 'pause' } }],
  ['pause_resume', {}, fx.paused(), { listId: 'L1', cmd: { type: 'resume' } }],
  ['restart', {}, fx.running(), { cmd: { type: 'restart' } }],
  ['plus_1min', {}, fx.running(), { cmd: { type: 'adjust', ms: 60_000 } }],
  ['minus_1min', {}, fx.running(), { cmd: { type: 'adjust', ms: -60_000 } }],
  ['adjust_minutes', { minutes: 5 }, fx.running(), { cmd: { type: 'adjust', ms: 300_000 } }],
  ['adjust_minutes', { minutes: -2.5 }, fx.running(), { cmd: { type: 'adjust', ms: -150_000 } }],
  ['speed_up', {}, fx.running(), { cmd: { type: 'adjustSpeed', delta: 5 } }],
  ['speed_down', {}, fx.running(), { cmd: { type: 'adjustSpeed', delta: -5 } }],
  ['hide_toggle', {}, fx.idle(), { cmd: { type: 'toggleHidden' } }],
  ['clock_toggle', {}, fx.idle(), { cmd: { type: 'toggleClock' } }],
  ['message_visibility', { mode: 'show' }, fx.idle(), { cmd: { type: 'showMessage', visible: true } }],
  ['message_visibility', { mode: 'hide' }, fx.idle(), { cmd: { type: 'showMessage', visible: false } }],
  ['message_visibility', { mode: 'toggle' }, fx.idle(), { listId: 'L1', cmd: { type: 'showMessage', visible: true } }],
  [
    'message_visibility',
    { mode: 'toggle' },
    fx.list({ message: { text: 'x', visible: true, mode: 'bar' } }),
    { listId: 'L1', cmd: { type: 'showMessage', visible: false } },
  ],
  ['message_text', { text: '  Five minutes  ' }, fx.idle(), { cmd: { type: 'showMessageText', text: 'Five minutes' } }],
  ['start_cue', { cue: '2' }, fx.idle(), { listId: 'L1', cmd: { type: 'start', rowId: 'r2' } }],
  ['start_cue', { cue: 'A3' }, fx.idle(), { listId: 'L1', cmd: { type: 'start', rowId: 'r3' } }],
  ['start_cue', { cue: 'r2' }, fx.idle(), { listId: 'L1', cmd: { type: 'start', rowId: 'r2' } }],
  ['next_cue_set', { cue: 'A3' }, fx.idle(), { listId: 'L1', cmd: { type: 'setNext', rowId: 'r3' } }],
  ['next', {}, fx.idle(), { cmd: { type: 'moveNext', dir: 1 } }],
  ['previous', {}, fx.idle(), { cmd: { type: 'moveNext', dir: -1 } }],
  ['output_toggle', { kind: 'fullscreen' }, fx.idle(), { cmd: { type: 'toggleOutput', kind: 'fullscreen' } }],
  ['output_toggle', { kind: 'presenter' }, fx.idle(), { cmd: { type: 'toggleOutput', kind: 'presenter' } }],
  ['output_toggle', { kind: 'preview' }, fx.idle(), { cmd: { type: 'toggleOutput', kind: 'preview' } }],
  ['output_toggle', { kind: 'ndi' }, fx.idle(), { cmd: { type: 'toggleOutput', kind: 'ndi' } }],
]

for (const [id, options, list, expected] of CASES) {
  test(`${id} ${JSON.stringify(options)} → POST /api/v1/command ${JSON.stringify(expected)}`, async () => {
    const { calls, logs } = await run(id, options, list)
    assert.equal(calls.length, 1, `one request (logs: ${JSON.stringify(logs)})`)
    const [call] = calls
    assert.equal(call.url, 'http://10.0.0.5:4410/api/v1/command')
    assert.equal(call.init.method, 'POST')
    assert.equal(call.init.headers.Authorization, 'Bearer k3y')
    assert.equal(call.init.headers['Content-Type'], 'application/json')
    assert.ok(call.init.signal instanceof AbortSignal, 'request has a timeout signal')
    assert.deepEqual(bodyOf(call), expected)
  })
}

test('every action is covered by a request case', () => {
  const covered = new Set(CASES.map((c) => c[0]))
  assert.deepEqual([...Object.keys(ACTIONS)].filter((id) => !covered.has(id)), [])
})

test('every action definition has a name and an options array', () => {
  const defs = actionDefinitions({ getList: () => null, sendCommand: async () => {}, log: () => {} })
  for (const [id, d] of Object.entries(defs)) {
    assert.equal(typeof d.name, 'string', id)
    assert.ok(Array.isArray(d.options), id)
    assert.equal(typeof d.callback, 'function', id)
  }
})

// Cases where nothing should be sent.
const SKIPS = [
  ['pause_resume', {}, fx.idle()],
  ['pause_resume', {}, null],
  ['message_visibility', { mode: 'toggle' }, null],
  ['message_text', { text: '   ' }, fx.idle()],
  ['start_cue', { cue: '99' }, fx.idle()],
  ['start_cue', { cue: '' }, fx.idle()],
  ['start_cue', { cue: '1' }, null],
  ['next_cue_set', { cue: 'nope' }, fx.idle()],
  ['adjust_minutes', { minutes: 0 }, fx.idle()],
  ['adjust_minutes', { minutes: 'abc' }, fx.idle()],
  ['output_toggle', { kind: 'projector' }, fx.idle()],
]

for (const [id, options, list] of SKIPS) {
  test(`${id} ${JSON.stringify(options)} with ${list ? 'list' : 'no state'} sends nothing and logs a warning`, async () => {
    const { calls, logs } = await run(id, options, list)
    assert.equal(calls.length, 0)
    assert.equal(logs.length, 1)
    assert.equal(logs[0].level, 'warn')
  })
}

test('message text is cut to FreeCue’s 500-character limit', () => {
  const env = buildAction('message_text', { text: 'x'.repeat(600) }, fx.idle())
  assert.equal(env.cmd.text.length, 500)
})

test('findRowByCue prefers the cue label over a row id', () => {
  const l = fx.list({ rows: [fx.row({ id: 'r9', cue: 'r1' }), fx.row({ id: 'r1', cue: '5' })] })
  assert.equal(findRowByCue(l, 'r1'), 'r9')
  assert.equal(findRowByCue(l, '5'), 'r1')
  assert.equal(findRowByCue(l, ' 5 '), 'r1')
})

test('api: status request and error classification', async () => {
  const f = fakeFetch(401, { error: 'unauthorised' })
  const res = await createApi(CFG, { fetch: f }).status()
  assert.equal(f.calls[0].url, 'http://10.0.0.5:4410/api/v1/status')
  assert.equal(f.calls[0].init.method, 'GET')
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer k3y')
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'auth')
  assert.equal(classifyResponse(404, { error: 'not found' }).reason, 'disabled')
  assert.equal(classifyResponse(409, { ok: false, error: 'nothing to start' }).message, 'nothing to start')
  assert.equal(classifyResponse(200, { ok: true }).ok, true)
})

test('api: a network failure is reported, not thrown', async () => {
  const res = await createApi(CFG, {
    fetch: async () => {
      throw new Error('ECONNREFUSED')
    },
  }).command({ cmd: { type: 'start' } })
  assert.deepEqual([res.ok, res.reason], [false, 'network'])
})

test('baseUrl defaults and brackets IPv6', () => {
  assert.equal(baseUrl('', undefined), 'http://127.0.0.1:4410')
  assert.equal(baseUrl('::1', 4411), 'http://[::1]:4411')
  assert.equal(baseUrl('studio.local', '4410'), 'http://studio.local:4410')
})
