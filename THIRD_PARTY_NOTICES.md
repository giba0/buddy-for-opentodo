# Third-Party Notices

## OpenTodo web frontend

This desktop application bundles and modifies the OpenTodo web frontend from release [v1.13.3](https://github.com/OpenTodoApp/OpenTodo/tree/3adf1696197f5f397c2428939b8702185e41f369), commit `3adf1696197f5f397c2428939b8702185e41f369`.

- The upstream source is in [`upstream/opentodo/web/`](upstream/opentodo/web/).
- Desktop-specific modifications are described in [`upstream/opentodo/README.md`](upstream/opentodo/README.md).
- The upstream license is AGPL-3.0-only and is included at [`upstream/opentodo/LICENSE`](upstream/opentodo/LICENSE).
- The corresponding modified frontend source is available in this repository at the same release tag as the desktop binary.
- The upstream project is [OpenTodo](https://github.com/OpenTodoApp/OpenTodo). OpenTodo Desktop is an independent, unofficial client and is not affiliated with or endorsed by OpenTodo or its maintainers.

The original desktop-shell code in this repository does not yet have a project-wide license. No license for that code is implied by the license of the bundled frontend.

## OpenTodo-derived application icon

The application icon has a separate license notice at [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt).

## Other dependencies

Runtime and build dependencies are pinned by the root and upstream lockfiles: [`package-lock.json`](package-lock.json), [`Cargo.lock`](Cargo.lock), and [`upstream/opentodo/web/package-lock.json`](upstream/opentodo/web/package-lock.json). A complete machine-generated dependency-license inventory has not yet been published.
