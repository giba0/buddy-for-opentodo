# Changelog

User-visible changes are recorded here. Releases follow [Semantic Versioning](VERSIONING.md). Nothing in this unreleased prototype is a public release or a claim of feature parity.

## [Unreleased]

### Added

- Tauri 2 desktop shell with server health check and account-token verification; macOS stores the credential in Keychain.
- Experimental Rust-backed Inbox capture, task display/edit, completion/reopen, and recoverable Trash/restore for standalone personal Inbox tasks.
- Experimental Rust sync prototype with durable local operations and a bounded background worker; one owner-reported manual smoke test is not full interoperability verification.

### Changed

- Development direction now targets the configured OpenTodo HTTPS server in unprivileged Tauri WebViews, with Rust/Tauri reserved for native desktop integration. The migration is planned and not yet implemented.
- Product identity is documented as an independent, unofficial community client with no OpenTodo affiliation or endorsement.

### Planned

- A polished global quick-capture window shown above other applications by a configurable shortcut, while the main app remains available in the system tray.
