import { InstanceBase } from '@companion-module/base'
import { io } from 'socket.io-client'
import { actionDefinitions } from './actions.js'
import { baseUrl, createApi } from './api.js'
import { configFields, resolveConfig } from './config.js'
import { FreecueFeed } from './feed.js'
import { TIME_DEPENDENT, feedbackDefinitions, timeKey } from './feedbacks.js'
import { presetDefinitions } from './presets.js'
import { apiStateFrom, statusFor } from './status.js'
import { UpgradeScripts } from './upgrades.js'
import { VARIABLE_DEFINITIONS, changedValues, computeVariables, snapshot } from './variables.js'

export { UpgradeScripts }

const TICK_MS = 250

export default class FreeCueInstance extends InstanceBase {
  constructor(internal) {
    super(internal)
    this.cfg = null
    this.api = null
    this.feed = null
    this.ticker = null
    this.lastVars = null
    this.lastTimeKey = ''
    this.socketState = { state: 'connecting' }
    this.apiState = { state: 'unknown' }
    this.apiCheckTimer = null
  }

  async init(config, _isFirstInit, secrets) {
    this.setActionDefinitions(
      actionDefinitions({
        getList: () => this.feed?.list ?? null,
        sendCommand: (env) => this.sendCommand(env),
        log: (level, msg) => this.log(level, msg),
      }),
    )
    this.setFeedbackDefinitions(feedbackDefinitions(() => this.feedbackContext()))
    this.setVariableDefinitions(VARIABLE_DEFINITIONS)
    const { structure, presets } = presetDefinitions()
    this.setPresetDefinitions(structure, presets)
    this.connect(config, secrets)
  }

  async configUpdated(config, secrets) {
    this.connect(config, secrets)
  }

  async destroy() {
    this.disconnect()
  }

  getConfigFields() {
    return configFields()
  }

  connect(config, secrets) {
    this.disconnect()
    this.cfg = resolveConfig(config, secrets)
    this.api = createApi(this.cfg)
    this.socketState = { state: 'connecting' }
    this.apiState = { state: 'unknown' }
    this.lastVars = null
    this.lastTimeKey = ''
    const feed = new FreecueFeed({ url: baseUrl(this.cfg.host, this.cfg.port), io, log: (l, m) => this.log(l, m) })
    feed.on('connection', (c) => this.onConnection(feed, c))
    feed.on('state', () => {
      if (feed !== this.feed) return
      this.refresh(true)
    })
    // Turning the API on or regenerating the key in FreeCue emits settings: re-check so the status follows.
    feed.on('settings', () => {
      if (feed !== this.feed) return
      this.scheduleApiCheck()
    })
    this.feed = feed
    this.updateStatusFromParts()
    feed.start()
    this.refresh(true)
  }

  disconnect() {
    this.stopTicker()
    if (this.apiCheckTimer) clearTimeout(this.apiCheckTimer)
    this.apiCheckTimer = null
    this.api = null
    if (this.feed) {
      this.feed.removeAllListeners()
      this.feed.stop()
      this.feed = null
    }
  }

  onConnection(feed, c) {
    if (feed !== this.feed) return
    const changed = c.state !== this.socketState.state || c.message !== this.socketState.message
    this.socketState = c
    // The ticker keeps running while disconnected: the last run is still valid for local prediction,
    // so a button keeps counting (and turns red at overtime) instead of freezing.
    if (c.state === 'ok') void this.checkApi()
    if (changed) {
      if (c.message && c.state !== 'ok') this.log(c.state === 'connecting' ? 'debug' : 'warn', `FreeCue: ${c.message}`)
      this.updateStatusFromParts()
    }
  }

  scheduleApiCheck() {
    if (this.apiCheckTimer) clearTimeout(this.apiCheckTimer)
    this.apiCheckTimer = setTimeout(() => {
      this.apiCheckTimer = null
      void this.checkApi()
    }, 500)
  }

  async checkApi() {
    const api = this.api
    if (!api) return
    if (!this.cfg.apiKey) {
      this.apiState = { state: 'nokey' }
      this.updateStatusFromParts()
      return
    }
    const res = await api.status()
    if (api !== this.api) return
    this.apiState = apiStateFrom(res)
    this.updateStatusFromParts()
  }

  updateStatusFromParts() {
    const [status, message] = statusFor(this.socketState, this.apiState)
    this.updateStatus(status, message)
  }

  async sendCommand(env) {
    if (!this.api) return
    const api = this.api
    if (!this.cfg.apiKey) {
      this.log('warn', 'No API key set: copy it from FreeCue Preferences → Integrations')
      return
    }
    const res = await api.command(env)
    if (api !== this.api) return
    if (!res.ok) this.log('warn', `${env.cmd.type}: ${res.message}`)
    const next = apiStateFrom(res)
    if (next.state !== this.apiState.state || next.message !== this.apiState.message) {
      this.apiState = next
      this.updateStatusFromParts()
    }
  }

  feedbackContext() {
    const feed = this.feed
    const list = feed?.list ?? null
    const settings = feed?.settings ?? null
    return { snap: snapshot(list, feed ? feed.serverNow() : Date.now(), settings), list, settings }
  }

  /** Recompute variables (only changed ones are sent) and feedbacks. `all` rechecks every feedback. */
  refresh(all) {
    const feed = this.feed
    const list = feed?.list ?? null
    const now = feed ? feed.serverNow() : Date.now()
    const settings = feed?.settings ?? null
    const vars = computeVariables(list, now, settings)
    const delta = changedValues(this.lastVars, vars)
    if (Object.keys(delta).length) this.setVariableValues(delta)
    this.lastVars = vars

    const snap = snapshot(list, now, settings)
    const key = timeKey(snap)
    if (all) this.checkAllFeedbacks()
    else if (key !== this.lastTimeKey) this.checkFeedbacks(...TIME_DEPENDENT)
    this.lastTimeKey = key

    if (list?.run || snap.clock) this.startTicker()
    else this.stopTicker()
  }

  startTicker() {
    if (this.ticker) return
    this.ticker = setInterval(() => this.refresh(false), TICK_MS)
  }

  stopTicker() {
    if (this.ticker) clearInterval(this.ticker)
    this.ticker = null
  }
}
