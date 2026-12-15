import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Engine } from '../../src/engine/engine'
import { createSaver, loadShow, SHOW_FILE } from '../../src/engine/store'
import { newShow } from '../../src/shared/defaults'

function engineAt(t: { now: number }) {
  return new Engine({ initial: newShow(), now: () => t.now, offsetMin: () => 0 })
}

describe('Engine', () => {
  it('dispatch emits the public list with rev bumped and no undo stacks', () => {
    const t = { now: 0 }
    const e = engineAt(t)
    const seen: unknown[] = []
    e.on('list', (l) => seen.push(l))
    const res = e.dispatch(null, { type: 'addRow', rowType: 'countdown' })
    expect(res.ok).toBe(true)
    expect(res.id).toBeTruthy()
    const pub = seen[0] as Record<string, unknown>
    expect(pub.rev).toBe(1)
    expect(pub).not.toHaveProperty('undo')
    expect(pub.canUndo).toBe(true)
  })

  it('tick applies the end action once', () => {
    const t = { now: 0 }
    const e = engineAt(t)
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 1000 } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    const spy = vi.fn()
    e.on('list', spy)
    t.now = 1_100
    e.tick()
    e.tick()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(e.resolveList(null).run?.ended).toBe(true)
  })

  it('lists: add, rename, refuse removing the last', () => {
    const e = engineAt({ now: 0 })
    const firstId = e.lists()[0].id
    expect(e.dispatch(null, { type: 'removeList', listId: firstId }).error).toBe('last list')
    const added = e.dispatch(null, { type: 'addList', name: 'Stage B' })
    expect(e.lists()).toHaveLength(2)
    e.dispatch(null, { type: 'renameList', listId: added.id!, name: 'Room B' })
    expect(e.lists()[1].name).toBe('Room B')
    const removed = vi.fn()
    e.on('listRemoved', removed)
    expect(e.dispatch(null, { type: 'removeList', listId: added.id! }).ok).toBe(true)
    expect(removed).toHaveBeenCalledWith({ removedId: added.id, fallbackId: firstId })
  })

  it('unknown list id is an error', () => {
    expect(engineAt({ now: 0 }).dispatch('nope', { type: 'stop' }).error).toBe('no list')
  })
})

describe('store', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'freecue-'))

  it('round trips a show, keeping a running timer', () => {
    const dir = tmp()
    const e = engineAt({ now: 5 })
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown' }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    const saver = createSaver(dir, { delayMs: 10 })
    saver.save(e.getShow())
    saver.flush()
    const loaded = loadShow(dir)
    expect(loaded.lists[0].rows[0].id).toBe(id)
    expect(loaded.lists[0].run?.startedAt).toBe(5)
    expect(loaded.lists[0].undo).toEqual([])
  })

  it('moves a corrupt file aside and starts fresh', () => {
    const dir = tmp()
    fs.writeFileSync(path.join(dir, SHOW_FILE), '{not json')
    const show = loadShow(dir)
    expect(show.lists).toHaveLength(1)
    expect(fs.readdirSync(dir).some((f) => f.startsWith('show.corrupt-'))).toBe(true)
  })

  it('debounces saves', () => {
    const dir = tmp()
    const write = vi.spyOn(fs, 'writeFileSync')
    const saver = createSaver(dir, { delayMs: 1000 })
    const show = newShow()
    saver.save(show)
    saver.save(show)
    saver.save(show)
    saver.flush()
    expect(write.mock.calls.filter((c) => String(c[0]).endsWith('.tmp'))).toHaveLength(1)
    write.mockRestore()
  })
})
