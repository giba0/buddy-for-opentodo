# OpenTodo Desktop Client

Planning-stage independent desktop client for OpenTodo, built around Tauri 2 and Rust. The repository name is provisional; public branding is not decided.

The intended experience combines OpenTodo web feature parity and Vim navigation with global task capture, native notifications, system tray integration, and offline operation on macOS, Linux, and Windows. Android and iOS follow in a second phase.

A preliminary Tauri shell with a React/TypeScript/Vite renderer is present. The app can check an HTTPS OpenTodo server, validate a bearer token against the account endpoint, save it to the macOS Keychain, and restore the verified account after restart. Loading tasks and synchronization are not implemented yet.

## Development

Install Node.js 24 and Rust 1.94.0, then run `npm ci`. Use `npm run check` for frontend type checks, `npm run build` for the frontend build, `cargo test -p opentodo-core` for core tests, and `npm run tauri dev` to run the desktop shell. Tauri also requires its platform-specific system dependencies. The bundle identifier is provisional and must change before distribution.

## Project policies

- [Agent instructions](AGENTS.md)
- [Contribution policy](CONTRIBUTING.md)
- [Versioning and release policy](VERSIONING.md)
- [Changelog](CHANGELOG.md)

All authored project artifacts are in English. Communication with the project owner is in Portuguese. User data and external protocol identifiers retain their original content.

Detailed planning lives in `docs/`, temporarily excluded from version control at the owner's request. It will not be available in a fresh clone. Tracked policies remain the baseline until the documentation is published.

## Distribution

Licensing, public name, reverse-domain identifier, signing identities, and store accounts must be resolved before public distribution. This repository does not claim affiliation with OpenTodo or Todoist.
