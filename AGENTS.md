# Agent Instructions

## Purpose and current state

Build an independent community OpenTodo desktop client for macOS, Linux, and Windows with Tauri 2. Bundle a pinned, modified OpenTodo web frontend and serve it from a per-server loopback origin. Rust proxies the required API and health requests to the configured HTTPS server. The bundled frontend owns the OpenTodo interface, local-first task data, and synchronization. Rust provides the native desktop shell and integrations, including global quick capture, the system tray, notifications, and window lifecycle. Todoist is a usability benchmark for desktop conveniences, not a screen template. Android and iOS are a second phase.

The repository contains an initial application scaffold. Product features, releases and cross-platform validation remain in progress. Do not describe planned behavior as implemented. The repository directory is `open-notes-desktop`; the public product name and application identifier are undecided. Do not imply official OpenTodo affiliation.

## Language

- Communicate with the project owner in Portuguese.
- Write every authored repository artifact in English: code, identifiers, comments, documentation, UI strings, errors, logs, tests, fixtures, filenames, commit messages, PRs, and release notes.
- Preserve external protocol keys and user-authored data exactly. Do not translate task content or alter upstream identifiers to satisfy the English rule.
- Use English as the initial product language. Additional localized interfaces require an explicit scope change.

## Read before working

1. Inspect the actual checkout and `git status`; preserve unrelated work.
2. Read this file, `CONTRIBUTING.md`, and `VERSIONING.md`.
3. When available, read `docs/README.md`, `docs/product-spec.md`, `docs/architecture.md`, `docs/roadmap.md`, and the relevant plan and ADRs.
4. Planning documents under `docs/` are intentionally ignored by Git for now. Never force-add them. A fresh clone will not contain them; report this gap and use the tracked instructions without fabricating missing decisions.
5. Update the local backlog and relevant decision records as work progresses. Missing local docs must not make routine fixes impossible; recover the required scope from the owner when it cannot be established.

## Decision authority

- Accepted: Tauri 2, Rust core, three desktop platforms first, mobile second, English artifacts, MADR, SemVer, Conventional Commits, temporarily ignored documentation.
- Owner-authorized architecture: bundle the OpenTodo web frontend from release `v1.13.3`, upstream commit `3adf1696197f5f397c2428939b8702185e41f369`, with desktop-specific source changes. The configured HTTPS server supplies API access and synchronization; it does not serve the desktop UI.
- Treat the bundled frontend as a maintained source snapshot. Preserve its AGPL-3.0-only license and upstream notices, publish the corresponding modified source with each release, and disclose that this is an unofficial client. The project-wide license for original desktop-shell code remains undecided; do not claim the entire repository is AGPL-licensed.
- Updating an OpenTodo server does not update the desktop frontend. Every upstream refresh requires a pinned-source review, adaptation of desktop patches, clean-checkout build validation, and a release that identifies the new frontend version.
- Rust is responsible for Tauri composition, system tray, global shortcuts, notifications, window lifecycle, and narrowly scoped native APIs. It is not the active source of task persistence or synchronization.
- The existing Rust synchronization prototype is preserved as a fallback and historical implementation. Do not extend it or add new changes to commits while upstream synchronization is the selected runtime. Do not rewrite Git history; its existing committed source remains recoverable from prior commits.
- Global quick capture is a dedicated, polished floating window that can appear above other applications while the main app remains available in the system tray. Reuse OpenTodo's task creation and quick-add behavior; do not create a second parser or sync path.
- The capture window must mount OpenTodo's native QuickAdd in Add mode from the bundled frontend and preserve its natural-language parser. Do not add a separate parser or task-write path.
- Release automation builds and publishes prereleases when an authorized SemVer tag is pushed. macOS remains the primary runtime validation platform; a Windows or Linux build is not runtime validation.
- Proposed: exact native plugin set, numerical performance budgets, signing identity, project-wide license for original desktop-shell code, and public product name.
- Do not silently convert a proposal into an accepted decision. Resolve it with evidence and record its status and rationale. Do not reopen Tauri without new material evidence.
- Use sequential MADR records in `docs/adr/`; preserve accepted history and supersede decisions explicitly.

## Engineering boundaries

- Keep the reusable Rust domain and historical synchronization prototype independent of Tauri and UI libraries. The prototype is not the selected active sync path; do not extend it while OpenTodo's frontend client is active.
- Let the bundled OpenTodo frontend own task persistence, account state, and synchronization. Rust owns native integrations and the narrowly scoped loopback HTTP/API proxy. Keep IPC typed and limited to native features.
- Use typed, narrow IPC commands with scoped Tauri capabilities. Do not expose arbitrary SQL, shell execution, arbitrary filesystem access, or host-held credentials through WebView bridges. Preserve the upstream client's own authentication/session behavior.
- Serve local frontend windows only from the validated loopback origin. Proxy only required API/health paths to the configured HTTPS server. Restrict native capabilities to the intended window labels and commands; validate navigation and send external links to the system browser. Treat server responses, task/note content, Markdown, attachment previews, and deep links as untrusted input.
- Preserve the upstream local-first storage, outbox, conflict, account, and synchronization semantics. Do not introduce a parallel task database or replay queue in Rust.
- Keep the app resident only when the owner has chosen tray behavior; distinguish hiding a window from quitting the process. Do not assume Linux X11 and Wayland global shortcuts behave identically.
- Keep the local WebView origin stable per normalized server identity. Proxy cookies only between that local origin and its configured HTTPS server. Redact logs and never commit credentials or use production accounts for automated tests.
- Preserve upstream encryption behavior. Verify encrypted-account flows inside Tauri before claiming support; never bypass upstream safeguards for a server/account the loaded client cannot safely handle.
- Route keyboard, menu, tray, and palette actions through a shared command model. Preserve text editing, input composition, focus, and accessibility.
- Treat Linux X11 and Wayland as separate integration targets. Never claim cross-platform behavior from a macOS-only test.
- Avoid tight polling loops, unbounded collections, unnecessary background windows, and broad task-data IPC payloads. The quick-capture window must use the shared upstream client state and lifecycle.

## Quality and delivery

- Keep changes focused. Add tests for substantive behavior and regression risks; documentation-only edits need document validation, not application tests.
- Once scaffolding exists, define reproducible format, lint, type-check, unit, integration, and packaging commands in the repository. Do not cite planned commands as currently runnable.
- Test real Tauri UI flows for UI work. Browser previews alone do not verify native integrations.
- Measure release builds and the full process tree for performance claims; record hardware, OS, data size, and scenarios.
- Distinguish passed, failed, unrun, and blocked checks. Never mark a task complete without its acceptance evidence.
- Keep source and build provenance visible: the pinned upstream commit, modifications, and applicable license notices must ship with the frontend snapshot. Do not stage generated dependencies or build output.
- Use Conventional Commits 1.0.0 and SemVer 2.0.0 as defined in the tracked policies. Do not create releases, publish store submissions, or push without authorization.
- Do not scaffold product code during a planning-only task.

## Optional graph tools

- When `/graphify` is explicitly invoked, read and apply the installed `graphify` skill before other task work. If unavailable, report it.
- If `.codegraph/` exists, prefer available CodeGraph tools for symbol lookup, context, callers, callees, and impact analysis; verify source before editing. If unavailable, use `rg` and explain the limitation when relevant.
- If `.codegraph/` is absent, offer `codegraph init -i` once per session, subject to prior user preferences. Do not initialize without consent. An empty repository has no meaningful code graph yet.
- `RTK.md` was referenced in the initial instructions but was not present in this checkout or its checked parent directories. If supplied later, read it before relevant work. Do not invent its rules or install tools based on the missing reference.
