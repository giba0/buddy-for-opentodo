# Desktop Architecture

OpenTodo Desktop is an independent Tauri 2 companion for macOS, Windows, and Linux. It provides a native floating capture surface and desktop shortcuts; the configured OpenTodo server remains the source of truth for tasks and synchronization. The full task workspace opens in the user's browser or installed PWA.

## Runtime shape

```mermaid
flowchart LR
  TRAY[System tray] --> SHELL[Rust and Tauri shell]
  HOTKEY[Global shortcuts] --> SHELL
  SHELL --> PALETTE[Local Quick Add palette]
  PALETTE --> IPC[Typed Tauri commands]
  IPC --> RUST[OpenTodo API client in Rust]
  RUST --> API[Configured OpenTodo HTTPS API]
  API --> DATA[Server task state and synchronization]
  SHELL --> BROWSER[Default browser or installed PWA]
  BROWSER --> WORKSPACE[Full OpenTodo workspace]
```

The root React/TypeScript/Vite application contains only account setup, desktop settings, and the capture palette. It is packaged as local Tauri assets. The companion does not load an OpenTodo website in its WebView, run a loopback proxy, bundle the upstream frontend, or embed the full task workspace.

Rust owns native windows, the system tray, global shortcuts, credential access, and direct HTTPS requests to the configured OpenTodo API. TypeScript handles the compact palette and settings UI. The UI never receives the stored API token after account connection.

## Quick Add and API flow

1. A tray action or registered global shortcut shows the dedicated floating capture window. Account setup, settings, and the Planner are pages of that same window.
2. The palette loads active projects and labels through authenticated `GET /api/v1/projects` and `GET /api/v1/labels` requests. Rust returns only the names, IDs, colors, and project parent IDs needed for suggestions; the bearer token and other project data stay in Rust. Typing `#` or `@` at a word boundary opens a filtered list once matching data is ready; the palette shows no loading or empty-results panel. Arrow keys, Enter, Tab, and mouse selection insert OpenTodo's token syntax. For an explicitly selected label, Rust retains its server-validated ID so labels with spaces keep their identity; all other task interpretation stays with the OpenTodo parser.
3. The palette sends the current line to `POST /api/v1/quick-add/parse`. It supplies the device's local date and time, renders the server's title and chips, and tints recognized text using the response's UTF-16 source ranges. The API currently returns a date chip whose range excludes a recognized time when both are combined; when the server also returns a due time, the palette aligns the server-produced title against the source line and tints a single unrepresented deletion only when the mapping is unambiguous. It does not interpret dates or times locally. While a new response is pending, stale chips and tints are hidden without a loading message or animation; the preview row stays fixed so the footer does not shift. The palette does not implement a competing natural-language parser.
4. On submission, Rust parses the exact submitted text again, then creates the task with the returned task fields and an `Idempotency-Key`. The capture field remains focused and read-only during the request, and the submit control keeps its normal icon without a loading indicator.
5. OpenTodo's parser returns some secondary actions separately. Rust creates new labels before assigning them, then applies reminders, elapsed-time entries, recognized links, and origin metadata through the documented API routes. If the task succeeds but an optional follow-up action fails, the palette reports a warning instead of pretending the whole operation succeeded.
6. “Add and open” opens the task URL in the default browser. An installed PWA may handle that URL according to the user's operating-system and browser settings.

The parser endpoint has a per-account request limit. Preview requests are debounced and stale responses are discarded. API requests use HTTPS, do not follow redirects, have bounded timeouts and response sizes, and redact credentials from displayed errors.

The API is the only task-write path in the companion. There is no local task database, replica, outbox, background sync loop, or offline capture queue. The OpenTodo PWA remains responsible for task viewing, full editing, notes, its own local-first storage, and its own synchronization behavior.

## Account and security boundaries

- Account setup verifies the API token with `GET /api/v1/me` and requires a full-access token.
- The companion rejects end-to-end encrypted accounts because its REST parser and direct task-write path cannot safely handle encrypted task data.
- The token is saved in the platform credential manager (macOS Keychain; Windows and Linux use the configured keyring backend). The server origin and non-secret settings are stored in the application configuration directory.
- Rust reads the token only when making API requests. Typed IPC returns account metadata but never returns the token or task lists.
- Tauri capabilities are assigned by window label. Setup, settings, and capture each receive only their required commands. There is no arbitrary shell, filesystem, SQL, or network proxy command exposed to the WebView.
- Server text and parser responses are untrusted. Task IDs and external URLs are validated before constructing a deep link or opening a browser URL.

The companion needs a network connection to preview and create tasks. The PWA may provide its own offline behavior when already installed and initialized, but the companion does not proxy captures to that local cache. API scope discovery and the minimum OpenTodo server version remain release-compatibility items.

## Windows and lifecycle

One borderless, always-on-top floating window holds Quick Add, the Planner, settings, and account setup, and is resized for each page. It opens on the account page when no account is saved, and is otherwise created when first requested. The account page keeps it open so that a token can be copied from a browser. On macOS, the native panel joins Spaces and can appear as a full-screen auxiliary panel; AppKit operations run on the main thread. Windows and Linux use the platform WebView window behavior and require separate runtime validation. Linux X11 and Wayland may differ.

Closing a companion window hides it while the tray remains active. On macOS and Windows a left click on the tray icon opens a panel with overdue and today's tasks and the running timer; its menu, which is the only tray interaction Linux reports, exposes Quick Add, Show Tasks, Open OpenTodo, Settings, and Quit. Global shortcuts are user-configurable and persisted separately. If the process exits, no local tasks or pending captures need recovery because the companion does not queue task writes.

## Current scope and known omissions

- Native reminder delivery is not included in the companion implementation. The prior native reminder bridge depended on the bundled OpenTodo frontend; it cannot intercept notifications from an external browser. A future native reminder feature must use a supported API or push integration and be designed separately.
- The companion does not currently list or edit tasks, show dashboards, capture notes, or expose the full OpenTodo keyboard/Vim map. Those remain candidates for small companion tools that open the corresponding PWA destination.
- Automatic detection of whether a server is installed as a PWA is not reliable across browsers and operating systems. The app opens a normal HTTPS URL and lets the system choose its handler.
- The Rust synchronization prototype in `crates/sync` and its domain/storage crates remains historical fallback code. It is not included in the active desktop runtime and must not be extended as part of this REST-only companion.

The repository retains an AGPL-3.0-only OpenTodo v1.13.3 source snapshot from the previous architecture. It is not compiled or packaged. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [the OpenTodo source license](upstream/opentodo/LICENSE).

## Builds and platform validation

GitHub Actions builds these targets:

| Platform | Architectures | Release packages |
| --- | --- | --- |
| macOS | Apple silicon, Intel | DMG and app archive |
| Windows | x64 | EXE and MSI |
| Linux | x64 | AppImage, DEB, and RPM |

macOS is the primary runtime-validation target. Windows and Linux build success is not runtime validation. macOS packages use ad-hoc signing and are not notarized; Windows packages are unsigned. The companion's low resource use is an objective, not a measured performance claim. Any benchmark must include the complete process tree and disclose hardware, OS, scenarios, and sample size.

## Licensing and branding

OpenTodo Desktop is an unofficial community project and is not affiliated with or endorsed by OpenTodo or its maintainers. The archived OpenTodo frontend remains under AGPL-3.0-only, but it is not a runtime dependency. The OpenTodo-derived application icon has its own notice in [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt). The project-wide license for original desktop-shell code remains undecided.
