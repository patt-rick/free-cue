// HTTP client for FreeCue's API v1 (src/server/api.ts in the app).
// Pure apart from the injected `fetch`, so tests can record every request.

export const DEFAULT_TIMEOUT_MS = 3000

/** Base URL for a host and port. IPv6 literals get brackets. */
export function baseUrl(host, port) {
  const h = String(host ?? '').trim() || '127.0.0.1'
  const bracketed = h.includes(':') && !h.startsWith('[') ? `[${h}]` : h
  return `http://${bracketed}:${Number(port) || 4410}`
}

/** The request for a command envelope. Kept separate from sending so it can be asserted on directly. */
export function commandRequest(cfg, envelope) {
  const body = { cmd: envelope.cmd }
  if (envelope.listId) body.listId = envelope.listId
  return {
    url: `${baseUrl(cfg.host, cfg.port)}/api/v1/command`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey ?? ''}` },
      body: JSON.stringify(body),
    },
  }
}

export function statusRequest(cfg) {
  return {
    url: `${baseUrl(cfg.host, cfg.port)}/api/v1/status`,
    init: { method: 'GET', headers: { Authorization: `Bearer ${cfg.apiKey ?? ''}` } },
  }
}

/** Map an HTTP status from FreeCue to a short reason the module can show. */
export function classifyResponse(status, body) {
  if (status >= 200 && status < 300) return { ok: true }
  if (status === 401) return { ok: false, reason: 'auth', message: 'API key rejected' }
  if (status === 404 && body && body.error === 'not found') {
    return { ok: false, reason: 'disabled', message: 'HTTP API is off in FreeCue (Preferences → Integrations)' }
  }
  if (status === 403 && body && body.error === 'origin') {
    return {
      ok: false,
      reason: 'origin',
      message: 'FreeCue refused the host name: use its IP address, 127.0.0.1 or its computer name',
    }
  }
  if (status === 403) return { ok: false, reason: 'forbidden', message: (body && body.error) || 'forbidden' }
  return { ok: false, reason: 'rejected', message: (body && body.error) || `HTTP ${status}` }
}

/**
 * @param {{ host: string, port: number, apiKey: string }} cfg
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [deps]
 */
export function createApi(cfg, deps = {}) {
  const doFetch = deps.fetch ?? globalThis.fetch
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function send({ url, init }) {
    let res
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    } catch (err) {
      return { ok: false, reason: 'network', message: err?.message ?? String(err) }
    }
    let body = null
    try {
      body = await res.json()
    } catch {
      // empty or non-JSON body
    }
    const c = classifyResponse(res.status, body)
    return { ...c, status: res.status, body }
  }

  return {
    /** POST /api/v1/command with `{ listId?, cmd }`. */
    command: (envelope) => send(commandRequest(cfg, envelope)),
    /** GET /api/v1/status: checks reachability and the key. */
    status: () => send(statusRequest(cfg)),
  }
}
