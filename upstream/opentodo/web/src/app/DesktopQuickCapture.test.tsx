// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from '../lib/db'
import { resetDeviceId } from '../lib/ops'
import { key, render, type, waitFor } from '../ui/test-utils'
import { DesktopCaptureGate, DesktopQuickCapture } from './DesktopQuickCapture'

let index = 0
const hide = vi.fn(async () => {})
const invoke = vi.fn(async (_command: string, _args?: Record<string, unknown>) => undefined)
beforeEach(async () => {
  useDatabase(`desktop-capture-${index++}`)
  resetDeviceId()
  await db.meta.put({ key: 'userId', value: 'desktop-test-user' })
  Object.assign(window, { __TAURI__: { core: { invoke }, window: { getCurrentWindow: () => ({ hide }) } } })
  hide.mockClear()
  invoke.mockClear()
})
afterEach(() => { delete (window as Window & { __TAURI__?: unknown }).__TAURI__ })

describe('desktop quick capture', () => {
  it('reports readiness to the native host after mounting', async () => {
    const mounted = await render(<DesktopQuickCapture userId="desktop-test-user" />)
    await waitFor(() => invoke.mock.calls.some(([command]) => command === 'capture_window_ready'))
    await mounted.unmount()
  })

  it('closes the capture gate on Escape without adding a global key listener', async () => {
    const mounted = await render(<DesktopCaptureGate message="Sign in in the main window." />)
    const gate = document.querySelector<HTMLElement>('.desktop-quick-capture-gate')!
    await key(gate, 'Escape')
    expect(hide).toHaveBeenCalledTimes(1)
    await mounted.unmount()
  })

  it('closes on Escape without reopening the composer', async () => {
    const mounted = await render(<DesktopQuickCapture userId="desktop-test-user" />)
    const input = document.querySelector<HTMLTextAreaElement>('[data-bar-add] textarea')!
    await key(input, 'Escape')
    expect(hide).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('[data-bar-add]')).toHaveLength(1)
    await mounted.unmount()
  })

  it('creates a parsed task in the upstream local store before closing', async () => {
    const mounted = await render(<DesktopQuickCapture userId="desktop-test-user" />)
    const input = document.querySelector<HTMLTextAreaElement>('[data-bar-add] textarea')!
    await type(input, 'Buy milk p1 +30m')
    await act(async () => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await waitFor(() => hide.mock.calls.length === 1)
    const tasks = await db.tasks.toArray()
    expect(tasks).toHaveLength(1)
    expect(tasks[0].title).toBe('Buy milk')
    expect(tasks[0].priority).toBe(1)
    expect(tasks[0].estimate_minutes).toBe(30)
    expect((await db.outbox.toArray()).length).toBeGreaterThan(0)
    await mounted.unmount()
  })

  it('opens the newly created task in the main window on Shift+Enter', async () => {
    const mounted = await render(<DesktopQuickCapture userId="desktop-test-user" />)
    const input = document.querySelector<HTMLTextAreaElement>('[data-bar-add] textarea')!
    await type(input, 'Review desktop capture')
    await key(input, 'Enter', { shiftKey: true })
    await waitFor(() => invoke.mock.calls.some(([command]) => command === 'open_task_in_main'))
    const opened = invoke.mock.calls.find(([command]) => command === 'open_task_in_main')
    expect(opened?.[1]).toEqual({ taskId: expect.any(String) })
    await waitFor(() => hide.mock.calls.length === 1)
    expect((await db.tasks.toArray())[0]?.title).toBe('Review desktop capture')
    await mounted.unmount()
  })
})
