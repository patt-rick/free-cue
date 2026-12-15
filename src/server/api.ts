import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Engine } from '../engine/engine'
import { buildReport } from '../engine/report'
import { compactState } from '../integrations/state'
import type { OutputKind } from '../integrations/tcp/map'
import { CmdEnvelopeSchema, type Command } from '../shared/protocol'
import { safeEqual } from './auth'

export interface ApiOptions {
  engine: Engine
  version: string
  onOutput?: (kind: OutputKind, listId: string) => void
}

const DO: Record<string, Command> = {
  start: { type: 'start' },
  stop: { type: 'stop' },
  pause: { type: 'pause' },
  resume: { type: 'resume' },
  restart: { type: 'restart' },
  hide: { type: 'toggleHidden' },
  clock: { type: 'toggleClock' },
  plus1: { type: 'adjust', ms: 60_000 },
  minus1: { type: 'adjust', ms: -60_000 },
  next: { type: 'moveNext', dir: 1 },
  previous: { type: 'moveNext', dir: -1 },
  faster: { type: 'adjustSpeed', delta: 5 },
  slower: { type: 'adjustSpeed', delta: -5 },
}

/** FreeCue HTTP API (v1). Off unless enabled in settings; every route needs the API key. */
export function registerApi(app: FastifyInstance, opts: ApiOptions): void {
  const { engine } = opts

  const guard = (allowQueryKey: boolean) => async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Referrer-Policy', 'no-referrer').header('Cache-Control', 'no-store')
    const api = engine.getShow().settings.api
    if (!api.enabled || !api.key) return reply.code(404).send({ error: 'not found' })
    const auth = req.headers.authorization
    let key = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined
    if (!key && allowQueryKey) key = (req.query as { key?: string })?.key
    if (!key || !safeEqual(key, api.key)) return reply.code(401).send({ error: 'unauthorised' })
  }
  const keyed = { onRequest: guard(false) }

  app.get('/api/v1/status', keyed, async () => ({
    version: opts.version,
    activeListId: engine.activeList().id,
    lists: engine.lists(),
    outputs: engine.publicSettings().outputs,
  }))

  app.get('/api/v1/state', keyed, async () => compactState(engine.activeList(), Date.now()))

  app.get<{ Params: { id: string } }>('/api/v1/lists/:id', keyed, async (req, reply) => {
    const l = engine.getList(req.params.id)
    if (!l) return reply.code(404).send({ error: 'no list' })
    return { ...engine.publicList(l.id), view: compactState(l, Date.now()) }
  })

  app.get<{ Params: { id: string } }>('/api/v1/lists/:id/log', keyed, async (req, reply) => {
    const l = engine.getList(req.params.id)
    if (!l) return reply.code(404).send({ error: 'no list' })
    return { log: l.log, report: buildReport(l.log, Date.now()) }
  })

  app.post('/api/v1/command', keyed, async (req, reply) => {
    const parsed = CmdEnvelopeSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ ok: false, error: 'invalid command' })
    const { cmd, listId } = parsed.data
    if (cmd.type === 'setSettings') return reply.code(403).send({ ok: false, error: 'forbidden' })
    const list = listId ? engine.getList(listId) : engine.activeList()
    if (!list) return reply.code(404).send({ ok: false, error: 'no list' })
    if (cmd.type === 'toggleOutput') {
      if (!opts.onOutput) return reply.code(501).send({ ok: false, error: 'outputs unavailable' })
      opts.onOutput(cmd.kind, list.id)
      return { ok: true }
    }
    const res = engine.dispatch(list.id, cmd)
    return reply.code(res.ok ? 200 : 409).send(res)
  })

  // Convenience for button devices (Stream Deck "website" actions, simple HTTP triggers).
  app.route<{ Params: { action: string }; Querystring: { list?: string; key?: string } }>({
    method: ['GET', 'POST'],
    url: '/api/v1/do/:action',
    onRequest: guard(true),
    handler: async (req, reply) => {
      const cmd = DO[req.params.action.toLowerCase()]
      if (!cmd) return reply.code(404).send({ ok: false, error: 'unknown action' })
      const list = req.query.list ? engine.getList(req.query.list) : engine.activeList()
      if (!list) return reply.code(404).send({ ok: false, error: 'no list' })
      const res = engine.dispatch(list.id, cmd)
      return reply.code(res.ok ? 200 : 409).send(res)
    },
  })
}
