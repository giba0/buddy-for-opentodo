# OpenTodo Desktop Client (Unofficial)

> This is an independent, unofficial community client created because its owner loves OpenTodo. It is not an official OpenTodo product and has no relationship with OpenTodo or its maintainers: they do not develop, maintain, operate, sponsor, or endorse this project.

## Project status

This project is an early prototype for macOS, Linux, and Windows. macOS is the current development platform; Windows, Linux/X11, and Linux/Wayland have not been validated. No public release is available.

The accepted architecture is a Tauri 2 shell that loads the configured OpenTodo HTTPS server's own web application in remote WebViews. This keeps the interface, same-origin API, account session, browser storage, and synchronization on the same origin. Remote content receives no general native IPC: the main server window gets only the documented native-notification permission, and the quick-capture window gets only the window lifecycle permissions needed to appear after QuickAdd is ready and hide after dismissal. The capture window is intended to show only OpenTodo's own QuickAdd dialog in Add mode, preserving the upstream parser and task-creation flow. Native reminder forwarding uses Tauri's notification plugin, but real reminder delivery and web-toast suppression remain unverified in the current build. The Rust sync prototype remains preserved and is not the selected active runtime.

The desktop goal includes a polished floating quick-capture window opened by a configurable global shortcut, with the main app remaining available in the system tray. The tray menu includes Quick Add, OpenTodo view navigation, and a local shortcut settings window. Desktop settings configure both Quick Add and a global shortcut to bring the main window forward when macOS hides its menu bar in a full-screen space. The shortcut editor captures keyboard events at the window level, persists accepted accelerators, and rejects operating-system or in-app conflicts. The tray uses the full-color OpenTodo app mark instead of treating its opaque background as a macOS template image. These native interactions still need owner confirmation in the rebuilt app. Linux, Windows, X11, and Wayland remain unvalidated.

## CI and release assets

The CI workflow runs frontend and Rust checks on macOS, Windows, and Linux. Pushing a `v*` tag that exactly matches the package, Tauri, and Cargo versions starts platform builds and creates a draft GitHub Release with the generated installers attached. The workflow currently builds macOS arm64 and x64, Windows x64, and Linux x64 packages. macOS builds use ad-hoc signing and are not notarized; Windows builds are unsigned. Review and publish draft releases manually after platform validation. No release tag has been created by this change.

## Product identity and licensing

This project is an unofficial third-party client created out of appreciation for OpenTodo. OpenTodo names and product references identify the service this client connects to; they do not imply ownership, affiliation, partnership, sponsorship, or endorsement. OpenTodo and its maintainers do not develop, maintain, operate, sponsor, or endorse this project. The project will not present itself as an official OpenTodo application.

The OpenTodo application served by the configured server is licensed AGPL-3.0-only; this shell currently plans to load it remotely rather than copy or bundle its source. Before distribution, finalize the shell's own code license and audit any separately bundled dependencies/assets. Detailed architecture and release planning is kept in the local `docs/` directory, which is currently excluded from Git at the owner's request and is absent from fresh clones.

The application icon is derived from the OpenTodo brand mark and distributed with its upstream AGPL-3.0 license notice in `src-tauri/icons/`. This identifies the connected service and does not imply affiliation or endorsement.

## Development

Install Node.js 24 and Rust 1.94.0, then run `npm ci`. Use `npm run check` for frontend type checks, `npm run build` for the frontend build, `cargo test -p opentodo-core` for core tests, and `npm run tauri dev` to run the desktop shell. Tauri also requires its platform-specific system dependencies. The bundle identifier is provisional and must change before distribution.

All authored project artifacts are in English. Communication with the project owner is in Portuguese. User data and external protocol identifiers retain their original content.

## Project policies

- [Agent instructions](AGENTS.md)
- [Contribution policy](CONTRIBUTING.md)
- [Versioning and release policy](VERSIONING.md)
- [Changelog](CHANGELOG.md)

Do not submit this client to an app store or claim support for an unvalidated platform. Store distribution is a later, separately authorized phase.
