// Connection status, from the socket feed's state and the HTTP API's last known state. Pure.
// Returns [InstanceStatus, message | null].
import { InstanceStatus } from '@companion-module/base'

/** The API state implied by a response from api.command()/api.status(). */
export function apiStateFrom(res) {
  if (res.ok) return { state: 'ok' }
  if (res.reason === 'auth' || res.reason === 'disabled' || res.reason === 'network' || res.reason === 'origin') {
    return { state: res.reason, message: res.message }
  }
  // Any other HTTP answer (409 rejected, 403 forbidden, 501) proves the API is on and the key is good.
  return { state: 'ok' }
}

export function statusFor(socket, api) {
  if (socket.state === 'connecting') return [InstanceStatus.Connecting, socket.message ?? null]
  if (socket.state === 'disconnected') return [InstanceStatus.Disconnected, socket.message ?? null]
  if (socket.state === 'error') return [InstanceStatus.ConnectionFailure, socket.message ?? null]
  switch (api.state) {
    case 'ok':
    case 'unknown':
      return [InstanceStatus.Ok, null]
    case 'nokey':
      return [InstanceStatus.BadConfig, 'No API key: the timer is shown but buttons cannot control FreeCue']
    case 'auth':
      return [InstanceStatus.AuthenticationFailure, 'API key rejected: copy it again from FreeCue']
    case 'disabled':
    case 'origin':
      return [InstanceStatus.BadConfig, api.message ?? null]
    default:
      return [InstanceStatus.UnknownWarning, api.message ?? 'HTTP API not reachable']
  }
}
