# Changelog

This changelog records user-visible changes. Releases follow [Semantic Versioning](VERSIONING.md).

## [Unreleased]

No unreleased changes yet.

## [0.1.0-alpha.4] - 2026-12-03

This preview replaces Windows WebView notifications with native desktop notifications and uses the OpenTodo Desktop application identity for macOS notifications.

### Fixed

- Intercept Windows WebView2 notifications and forward them through the native notification plugin.
- Bind macOS native notifications to the configured OpenTodo Desktop application identity, including development runs.

## [0.1.0-alpha.3] - 2026-12-03

This preview includes desktop lifecycle and shortcut reliability fixes.

### Fixed

- Allow global shortcuts to be changed repeatedly and restore the previous shortcut if registration or persistence fails.
- Complete the server handoff by focusing the OpenTodo window and destroying the local setup window.
- Destroy the local setup window on startup when a server is already configured.

## [0.1.0-alpha.2] - 2026-12-03

This early preview introduces the desktop shell and native desktop conveniences. It is not a claim of full OpenTodo feature parity.

### Added

- Desktop windows for connecting to an OpenTodo server and using its web client.
- Global Quick Add using OpenTodo's natural-language task entry.
- System tray and configurable global shortcuts for Quick Add and showing the main window.
- Forwarding of OpenTodo notifications to native desktop notifications.
- CI-built packages for macOS Apple silicon and Intel, Windows x64, and Linux x64.

### Known limitations

- macOS is the primary runtime validation platform; Windows and Linux packages have not yet been runtime-validated by the project owner.
- macOS packages use ad-hoc signing and are not notarized. Windows packages are unsigned.
- Server-version compatibility and complete feature parity have not been established.
