# Changelog

This changelog records user-visible changes. Releases follow [Semantic Versioning](VERSIONING.md).

## [Unreleased]

No unreleased changes yet.

## [0.1.0-alpha.9] - 2026-12-03

This preview bundles OpenTodo's web client at v1.13.3 and connects it to the configured OpenTodo server through a local Rust proxy. It also contains desktop-specific changes to support native capture and notifications.

### Added

- Bundle the pinned OpenTodo frontend source and build it with the desktop application.
- Use a server-specific loopback origin for the bundled interface and proxy its API and health requests to the configured HTTPS server.
- Open OpenTodo's native Quick Add composer in a dedicated floating capture window, preserving its natural-language parsing and local-first task creation.
- Forward due reminders through the native notification bridge before rendering the OpenTodo web reminder card.
- Include macOS Apple silicon and Intel, Windows x64, and Linux x64 package builds in the release workflow.

### Fixed

- Configure macOS Quick Add panel operations on the AppKit main thread to avoid the startup crash.
- Serve precompressed frontend assets with the correct response headers.
- Keep the native reminder card suppressed only when the operating system accepts the native notification request; retain the OpenTodo card if native dispatch fails.
- Avoid sending a second browser notification when the native desktop bridge is available.

### Upgrade notes

- This build uses a different, server-specific WebView origin from earlier desktop previews. Users may need to sign in again.
- Unsynchronized local changes from earlier builds are not migrated automatically. Keep the previous application data intact until the server has received all pending changes.

### Validation status

- macOS is the primary runtime validation platform. Native reminder routing was reported working by the project owner; the project did not independently verify every reminder action.
- Windows and Linux package builds are provided for community testing. A successful CI build is not runtime validation.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned.

## [0.1.0-alpha.3] - 2026-12-03

This preview includes desktop lifecycle and shortcut reliability fixes.

### Fixed

- Allow global shortcuts to be changed repeatedly and restore the previous shortcut if registration or persistence fails.
- Complete the server handoff by focusing the OpenTodo window and destroying the local setup window.
- Destroy the local setup window on startup when a server is already configured.

## [0.1.0-alpha.2] - 2026-12-03

This early preview introduced the desktop shell and native desktop conveniences. It was not a claim of full OpenTodo feature parity.

### Added

- Desktop windows for connecting to an OpenTodo server and using its web client.
- Global Quick Add using OpenTodo's natural-language task entry.
- System tray and configurable global shortcuts for Quick Add and showing the main window.
- Forwarding of OpenTodo notifications to native desktop notifications.
- CI-built packages for macOS Apple silicon and Intel, Windows x64, and Linux x64.

### Known limitations

- macOS was the primary runtime validation platform; Windows and Linux packages had not yet been runtime-validated.
- macOS packages used ad-hoc signing and were not notarized. Windows packages were unsigned.
