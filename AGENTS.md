# Agent Instructions

## Purpose and current state

Build an independent OpenTodo desktop client for macOS, Linux, and Windows with Tauri 2 and a Rust core. The desktop must reproduce the OpenTodo web interface and interaction model faithfully, not only its feature set. Use the pinned web revision as the visual and behavioral source of truth; preserve its information architecture, screen layouts, visual design, task rows, menus, dialogs, empty states, and keyboard/Vim workflows. Add fast global capture, system tray integration, native notifications, and reliable offline synchronization. Adapt only for native window/OS chrome and the requested desktop integrations; record and review every unavoidable interface difference. Do not substitute a Todoist-inspired redesign. Android and iOS are a second phase.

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
- Owner-confirmed product requirement: the OpenTodo web interface itself is the desktop UI baseline, including visual and interaction parity. The initial local server/source baseline is v1.11.0. Todoist is a usability benchmark only.
- Accepted: use the upstream OpenTodo React/TypeScript interface strategy inside Tauri, bundled locally with Vite, to maximize UI and interaction fidelity. This supersedes ADR 0004's initial SvelteKit scaffold choice; it does not establish a performance advantage or complete interface parity.
- The pinned OpenTodo v1.11.0 source is licensed AGPL-3.0-only. Before copying or adapting upstream source or assets, record the desktop distribution license strategy and third-party notices. The upstream web client owns IndexedDB persistence and TypeScript synchronization; do not silently transfer those responsibilities from the accepted Rust boundary.
- Proposed: SQLite implementation, HTTP/runtime libraries, exact module layout, numerical performance budgets, release automation, signing identity, and public branding.
- Do not silently convert a proposal into an accepted decision. Resolve it with evidence and record its status and rationale. Do not reopen Tauri without new material evidence.
- Use sequential MADR records in `docs/adr/`; preserve accepted history and supersede decisions explicitly.

## Engineering boundaries

- Keep the reusable Rust domain and synchronization logic independent of Tauri and UI libraries.
- Let Rust own persistence, synchronization, credentials, and native integrations. Keep the frontend focused on presentation, interaction, and bounded view state.
- Use typed, narrow IPC commands with scoped Tauri capabilities. Do not expose arbitrary SQL, shell execution, arbitrary filesystem access, or credentials to the WebView.
- Bundle the application interface locally. Treat server content, Markdown, attachment previews, and deep links as untrusted input.
- Use the pinned OpenTodo web UI as the reference for visual structure and interaction. Compare corresponding screens at matched viewport sizes and inventory visible differences; no screen has parity status until reviewed against that reference.
- Persist each local mutation and its queued operation atomically before reporting success. Persist incoming changes and their checkpoint atomically.
- Follow the upstream sync specification and conformance fixtures; do not invent conflict semantics or treat REST CRUD as a substitute for full synchronization.
- Isolate data by normalized server identity and account identity. Never replay one account's pending work with another account's credentials.
- Never discard unsent work on authentication failure, timeout, or process exit. Make destructive sign-out choices explicit.
- Store secrets in a platform credential store. Redact logs. Never commit credentials or use production accounts for automated tests.
- Do not claim encrypted-account support before interoperability tests pass. Until then, detect and block incompatible accounts before content writes.
- Route keyboard, menu, tray, and palette actions through a shared command model. Preserve text editing, input composition, focus, and accessibility.
- Treat Linux X11 and Wayland as separate integration targets. Never claim cross-platform behavior from a macOS-only test.
- Avoid tight polling loops, unbounded collections, full-dataset IPC payloads, and unnecessary background windows. Receiving remote changes while idle is required; use the verified server mechanism or bounded adaptive polling with lifecycle-aware backoff.

## Quality and delivery

- Keep changes focused. Add tests for substantive behavior and regression risks; documentation-only edits need document validation, not application tests.
- Once scaffolding exists, define reproducible format, lint, type-check, unit, integration, and packaging commands in the repository. Do not cite planned commands as currently runnable.
- Test real Tauri UI flows for UI work. Browser previews alone do not verify native integrations.
- Measure release builds and the full process tree for performance claims; record hardware, OS, data size, and scenarios.
- Distinguish passed, failed, unrun, and blocked checks. Never mark a task complete without its acceptance evidence.
- Use Conventional Commits 1.0.0 and SemVer 2.0.0 as defined in the tracked policies. Do not create releases, publish store submissions, or push without authorization.
- Do not scaffold product code during a planning-only task.

## Optional graph tools

- When `/graphify` is explicitly invoked, read and apply the installed `graphify` skill before other task work. If unavailable, report it.
- If `.codegraph/` exists, prefer available CodeGraph tools for symbol lookup, context, callers, callees, and impact analysis; verify source before editing. If unavailable, use `rg` and explain the limitation when relevant.
- If `.codegraph/` is absent, offer `codegraph init -i` once per session, subject to prior user preferences. Do not initialize without consent. An empty repository has no meaningful code graph yet.
- `RTK.md` was referenced in the initial instructions but was not present in this checkout or its checked parent directories. If supplied later, read it before relevant work. Do not invent its rules or install tools based on the missing reference.
