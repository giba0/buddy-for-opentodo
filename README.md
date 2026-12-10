<div align="center">

<img src="src-tauri/icons/128x128.png" alt="" width="84">

# Buddy for OpenTodo

**Your keyboard-first desktop companion for OpenTodo.**<br>
Capture a task from any app, plan your day, and get back to work.

[![CI](https://github.com/giba0/buddy-for-opentodo/actions/workflows/ci.yml/badge.svg)](https://github.com/giba0/buddy-for-opentodo/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/giba0/buddy-for-opentodo?label=release)](https://github.com/giba0/buddy-for-opentodo/releases/latest)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-informational)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-green)](LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-GitHub-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/giba0)
[![Buy me a coffee](https://img.shields.io/badge/buy%20me%20a-coffee-ffdd00)](https://buymeacoffee.com/giba)

[Website](https://giba0.github.io/buddy-for-opentodo/) · [Download](https://github.com/giba0/buddy-for-opentodo/releases/latest) · [User guide](https://giba0.github.io/buddy-for-opentodo/guide/) · [Keyboard](guide/keyboard.md) · [Troubleshooting](guide/troubleshooting.md) · [Discussions](https://github.com/giba0/buddy-for-opentodo/discussions)

<img src="guide/images/today.png" alt="The Planner showing overdue and today's tasks with a running timer" width="860">

</div>

> **Unofficial community project.** Buddy is not made, maintained, sponsored, or endorsed by [OpenTodo](https://open-todo.app/) or its maintainers, and is not affiliated with them. We built it because we love OpenTodo.

## Why a companion

[OpenTodo](https://open-todo.app/) is where your tasks live. This app keeps the small, frequent moves one shortcut away, so you do not have to switch to a browser tab for them. The full workspace stays in your OpenTodo web app or PWA.

| | |
| --- | --- |
| ⚡ **Capture from anywhere** | A global shortcut opens Quick Add over whatever you are doing: one for a task, whose dates, projects, labels, and priorities OpenTodo's own parser reads, one for a note with files, and one that adds a line to a daily note all day long. |
| 🗓️ **Plan the day** | Today, Upcoming, Anytime, Inbox, Habits, a calendar, projects, labels, and workspaces, in a floating panel or its own window: complete, reschedule, prioritise, reorder, and time tasks. |
| ✅ **A whole task screen** | Subtasks, comments with mentions and reactions, reminders, repeating, assignee, start date, time spent, history, and a Trash with Undo. |
| ⌨️ **Same keys as the web app** | `g t`, `j`, `k`, `c`, `1`–`4`, `s` and friends work here too. Press `?` to see them. The mouse works too: drag tasks across the calendar. |
| 📝 **Notes and drawings** | Read and write your OpenTodo notes in Markdown, open the day's note from a small calendar, and draw with Excalidraw inside a note. |
| 🌗 **Light or dark** | Follows your system's appearance, and shows times in 12 or 24 hours as your OpenTodo account does, when your server sends that choice. |
| 🔒 **Light and private** | No task database and no copy of your workspace. The API token stays in your operating system's credential store. |

## See it in action

### Add a task in plain words

<img src="guide/images/capture.gif" alt="Typing a task in Quick Add; date, project, label, and priority are recognised as you type" width="760">

### Work through the Planner without the mouse

<img src="guide/images/planner.gif" alt="Moving through the Planner with the keyboard, completing a task, and switching views" width="860">

### Move, prioritise, and schedule

<img src="guide/images/edit.gif" alt="Setting priority, project, and date from the keyboard" width="860">

### Light or dark

<img src="guide/images/week-dark.png" alt="The week calendar in the dark appearance" width="860">

### Find anything

<img src="guide/images/find.gif" alt="Searching tasks from Quick Add" width="760">

## More screens

| Task | Tray panel | Reminder |
| :---: | :---: | :---: |
| <img src="guide/images/task.png" alt="The task screen with a Markdown description and properties" width="420"> | <img src="guide/images/tray.png" alt="The tray panel with a running timer and today's tasks" width="200"> | <img src="guide/images/reminder.png" alt="A reminder card with Done, Start timer, and snooze" width="220"> |

## Get started

1. **Download** the installer for your system from the [latest release](https://github.com/giba0/buddy-for-opentodo/releases/latest).

   | System | File |
   | --- | --- |
   | macOS, Apple silicon | `…_aarch64.dmg` |
   | macOS, Intel | `…_x64.dmg` |
   | Windows x64 | `…_x64-setup.exe` or `…_x64_en-US.msi` |
   | Linux x64 | `…_amd64.AppImage`, `…_amd64.deb`, or `….x86_64.rpm` |

   The builds are not signed by a certificate authority yet, so macOS and Windows warn on first launch, and macOS may warn again after an update. [Installing](guide/getting-started.md#why-macos-warns-and-how-to-open-the-app) explains why and what to do.

2. **Create an API token** in OpenTodo under **Settings → Integrations → API tokens**, with full access.
3. **Connect**: enter your server address and the token.
4. Press **⌘⇧Space** on macOS or **Ctrl+Shift+Space** on Windows and Linux, and type your first task.

## What you need

- An OpenTodo server reachable over HTTPS. Plain HTTP is accepted only on your own network (`localhost`, a private address, or a `.local` name), after a warning.
- A full-access API token.
- An internet connection. Nothing is queued while you are offline.

End-to-end encrypted accounts are not supported. Use the OpenTodo PWA for those.

## Companion or web app?

| In the companion | In OpenTodo (browser or PWA) |
| --- | --- |
| Quick Add, notes, and attachments | Everything, including offline use and sync |
| Notes: read, edit, draw, link with `[[`, search, history; daily notes that exist | Creating daily notes |
| Today, Upcoming, Anytime, and Inbox | Custom views and the full filter |
| Projects, labels, and sections: browse, create, rename, colour, archive a project, move and reorder tasks, sections, and labels | Deleting and reordering projects; workspaces and members |
| Habits: today's progress, checking in, correcting recent days | Creating habits and their statistics |
| Calendar by day, week, month, quarter, and Plan; Agenda; moving and resizing with the keyboard or the mouse | Editing events and objectives |
| Search and edit one task, with its subtasks, reminders, repeat rule, assignee, start date, time entries, comments, mentions, and reactions; the Trash, with Undo | Custom repetition rules, bulk editing |
| Timers, reminders while the companion runs, and a list of your OpenTodo notifications | Notifications on your devices |

## Project status

`v0.10.0`. Still before 1.0, so details may change between versions.

| Platform | Status |
| --- | --- |
| macOS | Tested by the project owner |
| Windows | Tested by the project owner |
| Linux | Built and checked by CI, not yet confirmed on real machines; behaviour may differ between X11 and Wayland |

[Reports from Windows and Linux](https://github.com/giba0/buddy-for-opentodo/issues/new/choose) are especially welcome.

## Roadmap

The [public roadmap](https://github.com/users/giba0/projects/2) shows what is released, being built, and being considered. React with 👍 on the issue of what you want most. Nothing under consideration is a promise.

## Support the project

Buddy is free and open source. If it helps your day, you can [buy me a coffee](https://buymeacoffee.com/giba) or [sponsor Buddy monthly on GitHub](https://github.com/sponsors/giba0). Both support Buddy's author, not OpenTodo. To support OpenTodo itself, which Buddy depends on, [sponsor its author](https://github.com/sponsors/pixari) or [buy them a coffee](https://buymeacoffee.com/pixari).

## Documentation

| For people using the app | For people building it |
| --- | --- |
| [Getting started](guide/getting-started.md) | [Contributing](CONTRIBUTING.md) |
| [Quick Add and notes](guide/quick-add.md) | [Architecture](ARCHITECTURE.md) |
| [Planner and tasks](guide/planner.md) | [Versioning](VERSIONING.md) |
| [Keyboard](guide/keyboard.md) | [Changelog](CHANGELOG.md) |
| [Timers, reminders, and tray](guide/timers-reminders-tray.md) | [Security policy](SECURITY.md) |
| [Settings and privacy](guide/settings-and-privacy.md) | [Code of conduct](CODE_OF_CONDUCT.md) |
| [Troubleshooting](guide/troubleshooting.md) | [Support](SUPPORT.md) |

All screenshots and recordings use invented data and are generated by [`tools/screenshots`](tools/screenshots).

## Development

```sh
npm ci
npm run tauri -- dev
```

Built with [Tauri 2](https://tauri.app), Rust, React, and TypeScript. See [Contributing](CONTRIBUTING.md) for the checks to run.

## Licence and notices

Buddy's own code and documentation are released under the [MIT licence](LICENSE). Drawings use [Excalidraw](https://github.com/excalidraw/excalidraw), under [its MIT licence](licenses/excalidraw.txt).

The application and menu bar icons are modified versions of the OpenTodo mark and are **not** covered by it: they stay under AGPL-3.0, with [their own notice](src-tauri/icons/LICENSE-OpenTodo.txt). Earlier previews (`v0.1.0-alpha.9` and before) bundled the OpenTodo web client; that source, under AGPL-3.0-only with its notices, remains in the [`v0.1.0-alpha.9` tag](https://github.com/giba0/buddy-for-opentodo/tree/v0.1.0-alpha.9). Buddy does not contain it.
