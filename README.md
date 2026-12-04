# OpenTodo Desktop

OpenTodo Desktop is an independent community companion for people who love OpenTodo. It keeps a native Quick Add palette, global shortcut, and system tray available while the full task workspace remains in the OpenTodo PWA.

> **Unofficial community project.** OpenTodo Desktop is not made, maintained, sponsored, or endorsed by OpenTodo or its maintainers, and is not affiliated with them. We built it because we love OpenTodo.

## Project status

The current companion preview is `v0.3.0-alpha.1`. The earlier `v0.1.0-alpha.9` installers contain the previous full-client architecture and do not include the companion described here.

macOS is the primary runtime-validation platform. Windows and Linux remain targets, but a successful CI build does not prove runtime behavior on those systems. Linux X11 and Wayland also have separate window-manager behavior.

## What the companion does

- Opens a small floating Quick Add window from a configurable global shortcut or the system tray.
- Sends the text to OpenTodo's official Quick Add parser, so dates, projects, labels, priorities, estimates, recurrence, and other supported syntax are interpreted by the server.
- Creates the task through the OpenTodo HTTP API and can open that task in the configured OpenTodo address.
- Captures a Markdown note from the same window: type `>n`, write a title, and press `Shift+Enter` for the body. Type `>t` to start a timer: pick a matching task, or add the line as a new one (search results also start it with ⌘T or Ctrl+T), and `>s` to stop the running timer. Type `>f` to search tasks by title or description; the list is fetched when search opens and kept only in memory. A found task can be read, edited (title, description, date, priority, labels, project, deadline, files, links), completed, or reopened there, or opened in the browser; reminders, repetition, subtasks, and deletion stay in the browser. A panel under the tray icon lists overdue and today's tasks, updated every five minutes unless changed in Settings; tasks can be completed or timed there, and the running timer is shown beside the icon (in its tooltip on Windows). Projects and labels come from the suggestion list, and pasted, dropped, or chosen files are attached. Tasks take a description with `Shift+Enter`, have date, priority, project, and label buttons, accept attachments the same way, and a pin keeps the window open while you work in other windows.
- Keeps the API token in the operating system credential store.
- Opens the full OpenTodo workspace in the user's default browser.

The companion can be used from the keyboard with the keys of the OpenTodo web app, such as `g` then `t` for Today, `j` and `k` to move, `c` to complete, `1`–`4` for priority, and `s` to schedule; press `?` in the Planner or on a task for the list.

A Planner, opened from the tray or with `>p` in the same floating window that holds Quick Add and settings, lists today's, upcoming, and inbox tasks, where they can be completed, rescheduled, timed, and opened; overdue tasks can be moved to today at once, except repeating ones. The list is read when needed and kept only in memory.

The companion is not a desktop copy of the OpenTodo task interface. It does not currently store task data, synchronize a local task database, or queue captures while offline. The OpenTodo PWA remains the full workspace and owns its own offline and synchronization behavior. While it runs, the companion shows due time reminders in its own card, with Done, Start timer, snooze, and Dismiss; it does not use operating-system notifications, deliver location reminders, or remind you while it is closed.

## Requirements

- An OpenTodo server reachable over HTTPS with `GET /api/v1/me`, `POST /api/v1/quick-add/parse`, and `POST /api/v1/tasks`.
- A full-access API token. Create it from OpenTodo's **Settings → Integrations → API tokens** screen.
- An internet connection to preview and create tasks. The companion does not keep an offline task queue.

End-to-end encrypted accounts are not supported by this companion. Use the OpenTodo PWA for those accounts.

Opening a task launches its OpenTodo URL in the default browser. If the operating system or browser has the PWA installed and configured to handle that URL, it may open there; the companion does not detect or guarantee PWA installation.

**Upgrade from alpha.9:** the previous build stored the complete OpenTodo web client and its local-first data in a WebView profile. This companion does not import that profile or recover unsynchronized changes. Before replacing or removing the old build, confirm its pending changes reached the server and keep the old application data until then.

## Download

Published installers are available from [GitHub Releases](https://github.com/giba0/open-todo-desktop/releases). The `0.3.0-alpha.1` release includes these assets:

| Target | Release assets |
| --- | --- |
| macOS Apple silicon and Intel | DMG and app archive |
| Windows x64 | EXE and MSI |
| Linux x64 | AppImage, DEB, and RPM |

macOS packages currently use ad-hoc signing and are not notarized. Windows packages are unsigned.

## Development

```sh
npm ci
npm run tauri -- dev
```

Useful checks:

```sh
npm run check
npm run build
cargo fmt --all -- --check
cargo check --workspace
```

See [Contributing](CONTRIBUTING.md) and [Desktop Architecture](ARCHITECTURE.md) for engineering and platform details.

## Source and notices

This repository still contains the OpenTodo v1.13.3 source snapshot used by the earlier alpha.9 architecture. It is retained as a historical source archive and is not compiled, loaded, or packaged by the companion. Its AGPL-3.0-only license and upstream notices remain with it; see [Third-party notices](THIRD_PARTY_NOTICES.md).

The OpenTodo-derived application icon has a separate notice in [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt). A project-wide license for original desktop-shell code has not yet been selected. Do not infer one from the archived frontend license.

## Contributing

Ideas, bug reports, and contributions are welcome. Include the operating system, app version, and steps to reproduce an issue. Remove API tokens and personal task content from screenshots and logs before sharing them.

- [Contribution guide](CONTRIBUTING.md)
- [Desktop architecture and platform notes](ARCHITECTURE.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)
- [Releases](https://github.com/giba0/open-todo-desktop/releases)
