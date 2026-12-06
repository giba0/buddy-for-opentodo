# Agent Instructions

## Purpose and current state

Build an independent community OpenTodo desktop companion for macOS, Linux, and Windows with Tauri 2. A small local React/TypeScript interface provides one floating window with Quick Add, the Planner, preferences, and account setup. Rust owns native window lifecycle, the system tray, global shortcuts, secure credential access, and direct HTTPS API calls. The official OpenTodo server parses and stores tasks; the full task workspace remains in the user's browser or installed PWA, apart from the bounded views approved below. Android and iOS are a separate future phase.

The owner approved this REST-only companion direction on 2026-12-04. Companion previews start at `v0.2.0-alpha.1`; the alpha.9 and earlier tags contain the earlier full-client architecture and must not be described as the companion. The owner chose the public product name **Buddy for OpenTodo** (short form: Buddy) and its icon on 2026-12-05. The repository (`buddy-for-opentodo`), package, and executable carry the new name. On the same day they approved the identifier `io.github.giba0.buddy` (credential-store services `io.github.giba0.buddy` and `.metadata`), the MIT license for the project's own code and documentation (the icons stay under AGPL-3.0), and, after `v0.4.0-alpha.1` is published, deleting the five earlier GitHub releases while keeping their tags. Never imply official OpenTodo affiliation.

## Language

- Communicate with the project owner in Portuguese.
- Write every authored repository artifact in English: code, identifiers, comments, documentation, UI strings, errors, logs, tests, fixtures, filenames, commit messages, PRs, and release notes.
- Preserve external protocol keys and user-authored data exactly. Do not translate task content or alter upstream identifiers to satisfy the English rule.
- Use English as the initial product language. Additional localized interfaces require an explicit scope change.

## Read before working

1. Inspect the actual checkout and `git status`; preserve unrelated work.
2. Read this file, `CONTRIBUTING.md`, and `VERSIONING.md`.
3. When available, read `docs/README.md`, `docs/product-spec.md`, `docs/architecture.md`, `docs/roadmap.md`, and the relevant plan and ADRs.
4. Planning documents under `docs/` are intentionally ignored by Git for now. Never force-add them. A fresh clone will not contain them; report this gap and use tracked instructions without fabricating missing decisions.
5. Update the local backlog and relevant decision records as work progresses. Missing local docs must not make routine fixes impossible; recover the required scope from the owner when it cannot be established.

## Decision authority

- Accepted: Tauri 2; native Rust shell; local React/TypeScript/Vite companion UI; REST-only task operations; OpenTodo's official Quick Add parser; macOS, Linux, and Windows desktop targets; mobile later; English artifacts; MADR; SemVer; Conventional Commits; temporarily ignored planning documentation.
- The companion does not bundle, load, or proxy the OpenTodo web frontend. OpenTodo owns server-side task state and synchronization. The user's browser/PWA remains the full task workspace; the companion's Planner and tray panel are bounded views over the REST API, not a copy of it.
- Owner-approved on 2026-12-04: a tray panel window may show a bounded set of overdue and today's tasks and the running timer, complete them, and start or stop timers. The task list goes to that window only. This replaces the earlier native-menu list. Quick Add may show the running timer (title and time) and start or stop it through `>t` and `>s`.
- Owner-approved on 2026-12-04: a Planner page of the floating window may list today's (with overdue and completed today), upcoming, and inbox tasks, complete them, change their do date, start or stop timers, and open the task screen used by Quick Add. The list is read on demand, held in memory, sent to that window only, and released when it is dismissed. Account setup, settings, and the Planner are pages of the same floating window as Quick Add; there is no separate setup, settings, or Planner window. Anything beyond this first phase needs a new decision.
- Owner-approved on 2026-12-05: the Planner has a calendar, first by Day and Week. It reads, on demand and for the visible range only, this user's tasks, the read-only events of other calendars (`/calendar-feeds/events`), and the coming dates of repeating tasks as the server computes them (`/tasks/{id}/occurrences`); never compute recurrence in the companion. The data is held in memory, sent to that window only, and released when it is dismissed. A move is a preview until the user confirms it. Editing events, objectives, drag and drop, re-planning, a custom Plan span, and filtering by query need a new decision; the web filter must not be imitated with a second query parser.
- Owner-approved on 2026-12-05 (calendar, phase 2): change a task's estimate in quarter hours with a preview; complete, skip, or move one date of a repeating task through `/tasks/{id}/occurrences/{date}`, from its current date on, only while the series reads as shown. Skipping the current date is allowed. Offer Undo only where the API can take the change back; a series that moved on cannot. Week start and day length are settings of this computer.
- Owner-approved on 2026-12-05 (calendar, phase 3): Month; a view menu to show completed tasks and repeating dates, colour by project, label, or priority, and choose calendars; Plan (3, 7, 14, or 21 days from today, with capacity) and planning from the Inbox list by keyboard, which gives an Inbox task without a do date one and can take it away again as Undo; and a read-only Quarter of the three calendar months. The owner wants the next release only when the calendar is complete.
- Owner-approved on 2026-12-05 (calendar, finishing phase): draw tasks with `span` from their `start` date to their `due` date, and move all their days or either end by keyboard, writing `start` with `due`, with a preview and Undo; show deadline markers; and inset overlapping blocks in Week. Turning a one-day task into a range and editing the start date in the task screen need a new decision.
- Owner-approved on 2026-12-05 (sidebar, delivery 1): the Planner's sidebar lists projects, as a tree, and labels, with counts, folding, and finding by keyboard, behaving like the web. Opening one lists its open tasks, a project by section with deferred and Someday tasks under Later, a label by project, with the actions of the other lists. The calendar also has an Agenda, a week as a list that selects, opens, completes, dates, and adds, without moving; and the sidebar says what is under way or next today, for which each Planner read also asks for today's events. Anytime lists this user's open tasks with no do date, deadline, start, or time sector, by project, a long one shortened until asked for. Favourites are approved to follow once reading them through the export is measured and decided. Managing projects, labels, or sections needs a new decision.
- Owner-approved on 2026-12-06 (workspaces): with two or more workspaces the Planner shows a switcher, as the web does, listing them from `GET /workspaces` with their Inbox and Today counts, and an All workspaces choice for Today, Upcoming, and the calendar. Every list, count, and the sidebar then covers the chosen workspace; the choice is kept on this computer. The server returns every workspace together, so the companion narrows what it shows by the `workspace_id` of projects, labels, and tasks without a project. Calendar and Time tracking switched off in a workspace hide the calendar and the timer start there. Creating or managing workspaces, members, groups, invites, or moving projects needs a new decision. `POST /tasks` has no workspace field: a task added without a project goes to the default workspace's Inbox, and Quick Add says so; never invent a field to change that.
- Owner-approved on 2026-12-04: Quick Add may show one task found through search and apply quick changes to it (completion first, field editing next). Subtasks, comments, reminders, recurrence rules, deletion, and task lists stay in the browser, apart from the lists of the Planner.
- The Quick Add palette must call `POST /api/v1/quick-add/parse`; never create a second natural-language parser. Rust must parse the submitted line again and create the task through the OpenTodo REST API with an idempotency key.
- Keep the API token in the operating-system credential store. Never return it to the WebView, persist it in plaintext, log it, or put it in a URL. Require HTTPS and a full-access API token for the current REST write flow. Reject end-to-end encrypted accounts until there is a safe supported path.
- The companion has no task database, replica, outbox, or offline capture queue. Do not imply that it works offline for task creation. The OpenTodo PWA retains its own local-first and sync behavior.
- Owner-approved on 2026-12-05 (supersedes opening only in the default browser): addresses of the configured server open in its installed app when one is found, a Safari web app on macOS or an Edge app on Windows, and in the default browser otherwise, when launching fails, on Linux, or when the user chooses the browser. Detection and launch stay in Rust, match the server's host, and pass only checked identifiers. The Edge launch option is internal to Chromium; do not claim it is a stable interface. Do not claim detection of other browsers' apps.
- Owner-approved on 2026-12-04: the OpenTodo v1.13.3 source archive, the Rust synchronization prototype (`crates/storage`, `crates/sync`), and `THIRD_PARTY_NOTICES.md` were removed from the main tree. The alpha.9 source stays available in the `v0.1.0-alpha.9` tag; keep the published tags, keep releases from `v0.4.0-alpha.1` on, and do not rewrite Git history.
- Owner-approved on 2026-12-04: while it runs, the companion shows due time reminders in its own card, which must not take keyboard focus, and writes only the chosen answer (done, snooze, dismiss, timer). It keeps no reminder store. Operating-system notifications, location reminders, and delivery while the process is not running are not provided. Do not claim that external-browser notifications can be intercepted by the companion.
- Owner-approved on 2026-12-05: the companion may ask GitHub's release list for this repository, once a day while it runs and on request, to say that a newer version exists. It is the only connection besides the user's server, carries no account or task data, can be turned off, and neither downloads nor installs. Automatic updating needs a new decision. Windows and Linux draw cards with an edge and no shadow; macOS keeps its soft shadow.
- Global Quick Add is a dedicated floating Tauri window. A tray action or registered shortcut opens the requested page directly, without an intermediate screen. macOS AppKit operations run on the main thread. Windows, Linux X11, and Wayland behavior require platform-specific validation.
- Release automation builds and publishes prereleases only when an authorized SemVer tag is pushed. macOS remains the primary runtime-validation platform; Windows/Linux builds do not prove their runtime behavior.
- Proposed: minimum supported OpenTodo server version, exact native plugin set, numerical performance budgets, and signing identity. Do not silently convert a proposal into an accepted decision.
- Use sequential MADR records in `docs/`; preserve accepted history and supersede decisions explicitly. Do not reopen Tauri without new material evidence.

## Engineering boundaries

- Keep `crates/core` independent of Tauri and UI libraries. It holds the server origin and account types used by the companion.
- Keep Tauri IPC typed, narrow, and scoped by window label. Do not expose arbitrary SQL, shell execution, arbitrary filesystem access, arbitrary URLs, task lists, or host-held credentials through WebView bridges.
- Make API calls from Rust over HTTPS, disable authenticated redirects, validate identifiers and links, bound response sizes and timeouts, redact secrets, and handle errors without logging task content.
- Preserve OpenTodo's API contract. Ignore unknown response fields, use the official parser result, and do not invent task fields, timestamps, recurrence rules, or sync semantics.
- Use `Idempotency-Key` for task creation and surface partial failures for secondary actions such as labels, reminders, elapsed-time entries, and links.
- Keep the tray/process behavior explicit: hiding a window is distinct from quitting the process. Do not assume Linux X11 and Wayland global shortcuts or stacking behave identically.
- Route menu, tray, and keyboard actions through the native desktop command model. Preserve text editing, input composition, focus, and accessibility.
- Treat API text and parser responses as untrusted input. Validate task IDs before building deep links and permit only safe HTTP(S) URLs without embedded credentials.
- Avoid tight polling loops, unbounded collections, unnecessary background windows, and broad task-data IPC payloads.

## Quality and delivery

- Keep changes focused. Add tests for substantive behavior and regression risks; documentation-only edits need document validation, not application tests.
- Define reproducible format, lint, type-check, unit, integration, and packaging commands in the repository. Do not cite planned commands as currently runnable.
- Test real Tauri UI flows for UI work. Browser previews alone do not verify native integrations. If real platform validation is unavailable, state that plainly.
- Measure release builds and the full process tree for performance claims; record hardware, OS, scenarios, and sample size.
- Distinguish passed, failed, unrun, and blocked checks. Never mark a task complete without its acceptance evidence.
- Do not stage generated dependencies or build output.
- Owner rule, 2026-12-05: one pull request per context, as for an issue. Keep further work on the same context in its pull request, give another context its own, and push when the work is ready.
- Use Conventional Commits 1.0.0 and SemVer 2.0.0 as defined in the tracked policies. Do not create releases, publish store submissions, or push without authorization.
- Do not scaffold product code during a planning-only task.

## Optional graph tools

- When `/graphify` is explicitly invoked, read and apply the installed `graphify` skill before other task work. If unavailable, report it.
- If `.codegraph/` exists, prefer available CodeGraph tools for symbol lookup, context, callers, callees, and impact analysis; verify source before editing. If unavailable, use `rg` and explain the limitation when relevant.
- If `.codegraph/` is absent, offer `codegraph init -i` once per session, subject to prior user preferences. Do not initialize without consent. An empty repository has no meaningful code graph yet.
- `RTK.md` was referenced in the initial instructions but was not present in this checkout or its checked parent directories. If supplied later, read it before relevant work. Do not invent its rules or install tools based on the missing reference.
