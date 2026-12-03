# Desktop Architecture

OpenTodo Desktop is an independent Tauri 2 application. Its Rust host owns native windows, global shortcuts, the tray, and a loopback web server. The task interface is a bundled OpenTodo frontend snapshot, not a remote page or a second desktop-only task implementation.

## Bundled OpenTodo frontend

The repository includes the OpenTodo web source from release `v1.13.3`, upstream commit [`3adf1696197f5f397c2428939b8702185e41f369`](https://github.com/OpenTodoApp/OpenTodo/tree/3adf1696197f5f397c2428939b8702185e41f369). The source is in `upstream/opentodo/` and its license and notices must remain with it. Desktop-specific changes are made in this copy and are visible in this repository's history.

The frontend is pinned in the desktop repository. Updating the OpenTodo server does not replace these files or automatically update the desktop interface. To take an upstream frontend update, refresh the snapshot, review upstream changes, reapply or adapt the desktop-specific changes, and run the desktop validation before shipping. The upstream frontend currently uses AGPL-3.0-only; see [`upstream/opentodo/LICENSE`](upstream/opentodo/LICENSE).

The desktop build runs the upstream frontend build and then packages its generated web assets as a Tauri resource. In development, the Rust host serves the generated assets from the checkout. The root Vite application is retained for first-run server setup and desktop settings.

## Local web origin and server access

After server setup, the main window and Quick Add use a stable, server-specific `http://127.0.0.1:<port>` origin. Rust serves the bundled frontend there and proxies its `/api` and `/healthz` requests to the configured HTTPS server. The proxy binds to loopback, checks the local `Host` and browser `Origin`, keeps upstream credentials in the WebView cookie store, and rewrites cookie domains and same-server redirects for the local origin. It removes the cookie `Secure` attribute only on the loopback response because WebKit does not accept secure cookies from HTTP loopback origins on every supported macOS version; the Rust proxy still sends those cookies only to the configured HTTPS server. `HttpOnly`, `SameSite`, path, expiry, and other cookie attributes are preserved.

Each server origin gets a distinct local port. This keeps browser storage, cookies, IndexedDB, and the upstream local-first task queue isolated by server. The new origin has a separate WebView storage profile from older desktop builds that loaded the HTTPS server directly; this implementation does not migrate unsent local work from that older profile. Those previous app data files are left untouched.

Tauri grants the bundled main window only native notification permissions. The Quick Add window receives only the capture commands and window-hiding permission it needs. These remote-origin capabilities are registered at runtime for the exact loopback origin; there is no wildcard permission for arbitrary HTTPS sites.

## Quick Add

Quick Add is a dedicated, hidden-until-ready native window. A tray action or global shortcut reveals that window without navigating or showing the main application window. macOS uses a floating panel configured to join Spaces and support full-screen auxiliary use. Windows and Linux use a separate always-on-top, taskbar-hidden window; Linux X11 and Wayland compositors may apply different focus and stacking rules.

The capture screen mounts OpenTodo's upstream `AddPanel` and natural-language parser. Task creation uses OpenTodo's existing local-first operations and outbox, so capture does not implement a second parser or task API. The main window remains responsible for regular account sync. Capture waits for the main window's sign-in and account state; encrypted accounts must be unlocked in the main window first.

## Notifications

The desktop host forwards supported OpenTodo notifications to the operating system where a native integration is available. Reminder scheduling and task data remain owned by OpenTodo. Native delivery, actions, and full-screen behavior depend on each operating system and require runtime validation on that platform.

## Synchronization and legacy code

The active desktop interface uses the synchronization implementation bundled with the OpenTodo frontend. Rust-backed storage and synchronization code from an earlier prototype remains in the repository as historical fallback code; it is not the selected active synchronization path and must not be presented as complete or interoperable.

## Build and platform status

GitHub Actions runs frontend and Rust checks on macOS, Windows, and Linux. Tagged releases build these packages:

From a clean checkout, install the root and bundled frontend dependency trees separately with `npm ci` and `npm ci --prefix upstream/opentodo/web`. Run the desktop app with `npm run tauri -- dev`.

| Platform | Architectures | Release packages |
| --- | --- | --- |
| macOS | Apple silicon, Intel | DMG and app archive |
| Windows | x64 | EXE and MSI |
| Linux | x64 | AppImage, DEB, and RPM |

macOS is the primary runtime validation target. A successful CI build confirms compilation and packaging, not native runtime behavior. Windows and Linux require separate runtime validation; Linux X11 and Wayland are separate targets. macOS packages use ad-hoc signing and are not notarized; Windows packages are unsigned.

## Version conversion for Windows installers

The public app version follows SemVer. Windows MSI requires a four-part numeric version, so the release workflow maps prerelease channels to a numeric build component: alpha `0–19999`, beta `20000–39999`, release candidate `40000–59999`, and stable `65535`. A prerelease sequence must be between 1 and 19999. The public SemVer version remains unchanged in app metadata and release tags.

## Licensing and branding

OpenTodo Desktop is an unofficial community project and is not affiliated with or endorsed by OpenTodo or its maintainers. The bundled frontend is AGPL-3.0-only. The OpenTodo-derived application icon has its own license notice in [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt). This repository does not yet publish a project-wide license for the desktop shell.
