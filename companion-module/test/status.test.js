import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InstanceStatus } from '@companion-module/base'
import { apiStateFrom, statusFor } from '../src/status.js'
import { classifyResponse } from '../src/api.js'

const ok = { state: 'ok' }

test('socket state wins over the API state', () => {
  assert.deepEqual(statusFor({ state: 'connecting' }, ok), [InstanceStatus.Connecting, null])
  assert.deepEqual(statusFor({ state: 'disconnected', message: 'transport close' }, ok), [InstanceStatus.Disconnected, 'transport close'])
  assert.deepEqual(statusFor({ state: 'error', message: 'ECONNREFUSED' }, { state: 'auth' }), [InstanceStatus.ConnectionFailure, 'ECONNREFUSED'])
})

test('once connected, the API state decides', () => {
  const s = { state: 'ok' }
  assert.equal(statusFor(s, ok)[0], InstanceStatus.Ok)
  assert.equal(statusFor(s, { state: 'unknown' })[0], InstanceStatus.Ok)
  assert.equal(statusFor(s, { state: 'nokey' })[0], InstanceStatus.BadConfig)
  assert.equal(statusFor(s, { state: 'auth' })[0], InstanceStatus.AuthenticationFailure)
  assert.equal(statusFor(s, { state: 'disabled', message: 'off' })[0], InstanceStatus.BadConfig)
  assert.equal(statusFor(s, { state: 'origin', message: 'host' })[0], InstanceStatus.BadConfig)
  assert.equal(statusFor(s, { state: 'network', message: 'timeout' })[0], InstanceStatus.UnknownWarning)
})

test('any answer other than 401, API-off 404 or origin 403 proves the API works', () => {
  const st = (status, body) => apiStateFrom({ ...classifyResponse(status, body), status }).state
  assert.equal(st(200, { ok: true }), 'ok')
  assert.equal(st(409, { ok: false, error: 'end of list' }), 'ok')
  assert.equal(st(501, { ok: false, error: 'outputs unavailable' }), 'ok')
  assert.equal(st(401, { error: 'unauthorised' }), 'auth')
  assert.equal(st(404, { error: 'not found' }), 'disabled')
  assert.equal(st(403, { error: 'origin' }), 'origin')
  assert.equal(apiStateFrom({ ok: false, reason: 'network', message: 'x' }).state, 'network')
})
