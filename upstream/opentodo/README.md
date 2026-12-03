# Bundled OpenTodo frontend source

This directory contains the OpenTodo web frontend from upstream release `v1.13.3`, commit `3adf1696197f5f397c2428939b8702185e41f369`, with desktop integration changes maintained in this repository.

Source: <https://github.com/OpenTodoApp/OpenTodo/tree/3adf1696197f5f397c2428939b8702185e41f369/web>

The upstream code is licensed under AGPL-3.0-only; see `LICENSE`. The desktop build compiles this source and packages its generated web assets. The configured server provides API access and synchronization; it does not serve the desktop interface.

Desktop-specific changes are maintained in this copy and include:

- `web/src/app/DesktopQuickCapture.tsx` and `web/src/app/DesktopQuickCapture.test.tsx`: an isolated entry point that mounts OpenTodo's native Quick Add component, uses its natural-language parsing, and persists tasks through the normal local-first creation path.
- `web/src/app/App.tsx`: route and desktop-shell integration.
- `web/src/app/ReminderToasts.tsx`, `web/src/lib/shell.ts`, and related tests: native reminder delivery through the narrow Tauri bridge.
- `web/src/app/PullToSync.tsx`, `web/src/app/PullToSync.test.tsx`, and `web/src/app/pullToSync.test.ts`: desktop-specific pull behavior.
- `web/src/app/AboutSection.tsx` and `web/src/app/welcomeDialog.test.tsx`: desktop-only source, upstream license, and unofficial-client notices on Settings → About.
- `web/src/index.css`: compact native Quick Add presentation.
- The upstream `pullToSync.ts` module was renamed to `pullGesture.ts` to avoid a TypeScript case collision with `PullToSync.tsx` on case-insensitive macOS filesystems.

The `web/src/generated/` files are build inputs, not disposable build output. They are committed with this snapshot so a clean checkout can type-check and package the app. Dependencies and generated web distribution output are excluded from Git.

To update this snapshot, compare a new upstream commit with this source tree, preserve all upstream license notices, adapt the desktop integration, and run the frontend and desktop validation. Updating the OpenTodo server does not update the bundled frontend.
