// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../src/shared/protocol'
import { UpdateBanner, UpdateSection, statusText } from '../../src/web/screens/control/Updates'

function fakeBridge(initial: UpdateState) {
  let push: ((s: UpdateState) => void) | null = null
  const updates = {
    get: vi.fn(async () => initial),
    check: vi.fn(async () => {}),
    download: vi.fn(async () => {}),
    install: vi.fn(async () => true),
    setAuto: vi.fn(async () => {}),
    onStatus: (cb: (s: UpdateState) => void) => {
      push = cb
      return () => {
        push = null
      }
    },
  }
  ;(window as unknown as { freecue: unknown }).freecue = { updates }
  return { updates, push: (s: UpdateState) => act(() => push?.(s)) }
}

afterEach(() => {
  delete (window as unknown as { freecue?: unknown }).freecue
})

const base: UpdateState = { current: '0.2.2', status: 'idle', auto: true }

describe('updates UI', () => {
  it('renders nothing in a browser (no bridge)', () => {
    const { container } = render(<UpdateBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('the banner appears once an update is ready, and restarts only on click', async () => {
    const b = fakeBridge(base)
    render(<UpdateBanner />)
    await act(async () => {})
    expect(screen.queryByText(/ready/)).toBeNull()
    b.push({ ...base, status: 'ready', version: '0.3.0' })
    expect(screen.getByText(/FreeCue 0.3.0 is ready/)).toBeTruthy()
    expect(b.updates.install).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    expect(b.updates.install).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(screen.queryByText(/ready/)).toBeNull()
  })

  it('preferences: check now, and the automatic toggle', async () => {
    const b = fakeBridge(base)
    render(<UpdateSection />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
    expect(b.updates.check).toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Check for updates automatically'))
    expect(b.updates.setAuto).toHaveBeenCalledWith(false)
    b.push({ ...base, auto: false, status: 'available', version: '0.3.0' })
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(b.updates.download).toHaveBeenCalled()
  })

  it('status text covers each state', () => {
    expect(statusText({ ...base, status: 'downloading', version: '0.3.0', percent: 40 })).toBe('Downloading FreeCue 0.3.0… 40%')
    expect(statusText({ ...base, status: 'error', error: 'No internet connection' })).toContain('No internet connection')
  })
})
