import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AddPanel } from './palette/BarParts'
import { addFromBar, addManyFromBar } from './palette/addFromBar'
import { t } from '../lib/i18n'

type DesktopWindow = Window & {
  __TAURI__?: {
    core?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> }
    window?: { getCurrentWindow: () => { hide: () => Promise<void> } }
  }
}

function nativeInvoke(command: string, args?: Record<string, unknown>): Promise<unknown> | undefined {
  return (window as DesktopWindow).__TAURI__?.core?.invoke(command, args)
}

function closeCapture() {
  const api = (window as DesktopWindow).__TAURI__?.window
  if (api) void api.getCurrentWindow().hide()
}

/** Small gate shown in the dedicated capture window when the account needs the main app. */
export function DesktopCaptureGate({ message }: { message: string }) {
  const gate = useRef<HTMLElement>(null)
  const closeOnEscape = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      event.preventDefault()
      closeCapture()
    }
  }

  useEffect(() => {
    document.documentElement.dataset.desktopQuickCapture = 'true'
    gate.current?.focus()
    void nativeInvoke('capture_window_ready')?.catch(() => undefined)
    return () => {
      delete document.documentElement.dataset.desktopQuickCapture
    }
  }, [])

  return (
    <main ref={gate} className="desktop-quick-capture-gate" role="status" tabIndex={-1} onKeyDown={closeOnEscape}>
      <p className="text-body text-default">{message}</p>
      <button
        type="button"
        className="rounded-control bg-accent px-3 py-2 text-body font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-focus"
        onClick={() => { void nativeInvoke('show_main_window_from_capture')?.catch(() => undefined) }}
      >
        {t('Open OpenTodo')}
      </button>
      <button
        type="button"
        className="rounded-control px-3 py-2 text-body text-muted hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
        onClick={closeCapture}
      >
        {t('Close')}
      </button>
    </main>
  )
}

/** Standalone desktop capture using the upstream composer and local-first writes. */
export function DesktopQuickCapture({ userId }: { userId: string }) {
  const [session, setSession] = useState(0)

  useEffect(() => {
    document.documentElement.dataset.desktopQuickCapture = 'true'
    const focus = () => requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('[data-bar-add] textarea')?.focus()
    })
    const activate = () => {
      setSession((value) => value + 1)
      focus()
    }
    window.addEventListener('focus', focus)
    window.addEventListener('opentodo-desktop-activate-capture', activate)
    focus()
    // Rust reveals this native window only after its content has mounted and is ready.
    void nativeInvoke('capture_window_ready')?.catch(() => undefined)
    return () => {
      delete document.documentElement.dataset.desktopQuickCapture
      window.removeEventListener('focus', focus)
      window.removeEventListener('opentodo-desktop-activate-capture', activate)
    }
  }, [])

  return (
    <main
      className="desktop-quick-capture"
      aria-label={t('Add a task')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.preventDefault()
          closeCapture()
        }
      }}
    >
      <AddPanel
        key={session}
        onAdd={async (input) => { await addFromBar(input, { view: 'inbox' }, userId); closeCapture() }}
        onAddMany={async (inputs) => { await addManyFromBar(inputs, { view: 'inbox' }, userId); closeCapture() }}
        onAddAndOpen={async (input) => {
          const taskId = await addFromBar(input, { view: 'inbox' }, userId)
          try {
            await nativeInvoke('open_task_in_main', { taskId })
          } finally {
            closeCapture()
          }
        }}
        escape={{ label: t('Close'), run: closeCapture }}
      />
    </main>
  )
}
