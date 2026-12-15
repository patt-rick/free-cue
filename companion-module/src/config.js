import { Regex } from '@companion-module/base'

export function configFields() {
  return [
    {
      type: 'static-text',
      id: 'info',
      width: 12,
      label: 'FreeCue',
      value:
        'In FreeCue open Preferences → Integrations, turn on the HTTP API and copy the API key here. ' +
        'The port is the one FreeCue shows for remote access (4410 unless changed).',
    },
    { type: 'textinput', id: 'host', label: 'Host', width: 8, default: '127.0.0.1', regex: Regex.HOSTNAME },
    { type: 'number', id: 'port', label: 'Port', width: 4, default: 4410, min: 1, max: 65535, asInteger: true },
    { type: 'secret-text', id: 'apiKey', label: 'API key', width: 12, default: '' },
  ]
}

/**
 * Normalised settings. Companion delivers `secret-text` fields in the secrets object; older hosts put
 * them in the config, so both are read.
 */
export function resolveConfig(config, secrets) {
  const host = String(config?.host ?? '').trim() || '127.0.0.1'
  const port = Number(config?.port)
  const apiKey = String(secrets?.apiKey ?? config?.apiKey ?? '').trim()
  return { host, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 4410, apiKey }
}
