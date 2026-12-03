# OpenTodo Desktop

[![Continuous integration](https://github.com/giba0/open-todo-desktop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/giba0/open-todo-desktop/actions/workflows/ci.yml)
[![Latest preview](https://img.shields.io/github/v/release/giba0/open-todo-desktop?include_prereleases&label=latest%20preview)](https://github.com/giba0/open-todo-desktop/releases)

An independent desktop companion for OpenTodo, made by community members because we love the project.

> **Unofficial community project.** OpenTodo Desktop is not made, maintained, sponsored, or endorsed by OpenTodo or its maintainers, and is not affiliated with them.

## Download

Download the latest preview from [GitHub Releases](https://github.com/giba0/open-todo-desktop/releases).

| Platform | Available packages |
| --- | --- |
| macOS Apple silicon | DMG and app archive |
| macOS Intel | DMG and app archive |
| Windows x64 | EXE and MSI |
| Linux x64 | AppImage, DEB, and RPM |

This is an early preview. macOS is the primary runtime validation platform. Windows and Linux packages are built by CI, but have not yet been runtime-validated by the project owner. macOS downloads use ad-hoc signing and are not notarized; Windows downloads are unsigned.

**Storage notice for users upgrading from earlier desktop previews:** the bundled frontend uses a new, server-specific WebView origin and profile. You may need to sign in again. Unsynchronized local changes from earlier builds are not migrated automatically. Keep the previous app data intact until you have confirmed your changes reached your OpenTodo server.

## Features

- The OpenTodo web client and its existing synchronization implementation.
- A dedicated Quick Add window with a global shortcut and OpenTodo's natural-language parser.
- System tray and menu-bar access.
- Native desktop reminders.
- OpenTodo workflows and keyboard shortcuts, including Vim conventions.

The desktop app bundles a pinned OpenTodo frontend snapshot. Updating your server does not automatically update the desktop interface; desktop releases update it separately. The configured server provides API access and synchronization. This project does not claim complete feature parity or official support from OpenTodo.

## Source and notices

The bundled frontend is based on OpenTodo `v1.13.3`, commit [`3adf1696197f5f397c2428939b8702185e41f369`](https://github.com/OpenTodoApp/OpenTodo/tree/3adf1696197f5f397c2428939b8702185e41f369), and is licensed under AGPL-3.0-only. The corresponding source snapshot and desktop changes are included in [`upstream/opentodo/`](upstream/opentodo/); see its [license](upstream/opentodo/LICENSE) and [source notes](upstream/opentodo/README.md).

The original desktop-shell code does not yet have a project-wide license. See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled frontend and icon notices. OpenTodo's name and visual identity identify the service this client connects to; they do not imply a partnership or endorsement. The OpenTodo-derived application icon has a separate notice in [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt).

## Contributing

Ideas, bug reports, and contributions are welcome. Please include your operating system, app version, and steps to reproduce an issue. Remove API tokens and personal task content from screenshots and logs before sharing them.

- [Contribution guide](CONTRIBUTING.md)
- [Desktop architecture and platform notes](ARCHITECTURE.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)
- [Releases](https://github.com/giba0/open-todo-desktop/releases)
