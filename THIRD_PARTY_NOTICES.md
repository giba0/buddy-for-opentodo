# Third-Party Notices

## OpenTodo frontend source archive

The repository retains the OpenTodo web source from release [v1.13.3](https://github.com/OpenTodoApp/OpenTodo/tree/3adf1696197f5f397c2428939b8702185e41f369), commit `3adf1696197f5f397c2428939b8702185e41f369`, from the previous desktop architecture.

- The archived source is in [`upstream/opentodo/web/`](upstream/opentodo/web/).
- Desktop-specific changes to that historical copy are described in [`upstream/opentodo/README.md`](upstream/opentodo/README.md).
- Its AGPL-3.0-only license remains included at [`upstream/opentodo/LICENSE`](upstream/opentodo/LICENSE).
- This source archive is not a dependency of the current companion. It is not compiled, loaded in a WebView, or included in binary packages.
- The upstream project is [OpenTodo](https://github.com/OpenTodoApp/OpenTodo). OpenTodo Desktop is an independent, unofficial community companion and is not affiliated with or endorsed by OpenTodo or its maintainers.

The AGPL license for the archived frontend does not apply to the separately authored desktop shell. A project-wide license for original desktop-shell code has not yet been selected.

## OpenTodo-derived application icon

The application icon has a separate license notice at [`src-tauri/icons/LICENSE-OpenTodo.txt`](src-tauri/icons/LICENSE-OpenTodo.txt).

## Other dependencies

Runtime and build dependencies are pinned by [`package-lock.json`](package-lock.json) and [`Cargo.lock`](Cargo.lock). The archived frontend has a separate lockfile at [`upstream/opentodo/web/package-lock.json`](upstream/opentodo/web/package-lock.json); the companion does not install or build that dependency tree. A complete machine-generated dependency-license inventory has not yet been published.
