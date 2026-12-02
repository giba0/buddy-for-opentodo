# OpenTodo Desktop Client (Unofficial)

> This is an independent, unofficial community client created because its owner loves OpenTodo. It is not an official OpenTodo product and has no relationship with OpenTodo or its maintainers: they do not develop, maintain, operate, sponsor, or endorse this project.

## Project status

This project is an early prototype for macOS, Linux, and Windows. macOS is the current development platform; Windows, Linux/X11, and Linux/Wayland have not been validated. No public release is available.

The accepted architecture is a Tauri 2 shell that loads the configured OpenTodo HTTPS server's own web application in remote WebViews. This keeps the interface, same-origin API, account session, browser storage, and synchronization on the same origin. Remote content receives no general native IPC: the main server window gets only the documented native-notification permission, and the quick-capture window can only hide itself after save or dismissal. The server-origin window, setup flow, tray, and capture route are implemented on macOS; native notification forwarding and the global shortcut still need runtime validation. The current Rust-backed Inbox and sync code are prototypes; the sync engine had one owner-reported manual smoke test, but broad protocol conformance was not verified. The Rust sync prototype remains preserved and is not the selected active runtime.

The desktop goal includes a polished floating quick-capture window opened by a configurable global shortcut, with the main app remaining available in the system tray. The macOS shell now includes tray actions, a capture route, and a default global shortcut; runtime validation of the shortcut and capture lifecycle is still pending. Use **Test Native Notifications** in the tray menu to trigger an OS notification. The bridge and native display still need end-to-end validation. Linux, Windows, X11, and Wayland remain unvalidated.

## Product identity and licensing

This project is an unofficial third-party client created out of appreciation for OpenTodo. OpenTodo names and product references identify the service this client connects to; they do not imply ownership, affiliation, partnership, sponsorship, or endorsement. OpenTodo and its maintainers do not develop, maintain, operate, sponsor, or endorse this project. The project will not present itself as an official OpenTodo application.

The OpenTodo application served by the configured server is licensed AGPL-3.0-only; this shell currently plans to load it remotely rather than copy or bundle its source. Before distribution, finalize the shell's own code license and audit any separately bundled dependencies/assets. Detailed architecture and release planning is kept in the local `docs/` directory, which is currently excluded from Git at the owner's request and is absent from fresh clones.

## Development

Install Node.js 24 and Rust 1.94.0, then run `npm ci`. Use `npm run check` for frontend type checks, `npm run build` for the frontend build, `cargo test -p opentodo-core` for core tests, and `npm run tauri dev` to run the desktop shell. Tauri also requires its platform-specific system dependencies. The bundle identifier is provisional and must change before distribution.

All authored project artifacts are in English. Communication with the project owner is in Portuguese. User data and external protocol identifiers retain their original content.

## Project policies

- [Agent instructions](AGENTS.md)
- [Contribution policy](CONTRIBUTING.md)
- [Versioning and release policy](VERSIONING.md)
- [Changelog](CHANGELOG.md)

Do not submit this client to an app store or claim support for an unvalidated platform. Store distribution is a later, separately authorized phase.
