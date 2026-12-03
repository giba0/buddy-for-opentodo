# Contributing

## Workflow

Work from a focused branch such as `feat/quick-capture-polish` or `fix/tray-menu`. Inspect the checkout before editing. Keep unrelated work intact. `main` is the integration branch. GitHub Actions CI is configured; branch protection may not be enabled.

Before implementation, identify the requirement, dependencies, acceptance criteria, and applicable ADRs. Keep proposals separate from accepted decisions. Use a short implementation plan for each substantial subsystem once its dependencies are resolved.

All authored artifacts, commit messages, PR titles, and descriptions must be in English. See `AGENTS.md` for the language boundary.

## Local development

Install both locked frontend dependency trees from a clean checkout, then start the native Tauri app:

```sh
npm ci
npm ci --prefix upstream/opentodo/web
npm run tauri -- dev
```

The upstream web package has its own lockfile and is not installed by the root `npm ci`.

The OpenTodo frontend source is pinned in `upstream/opentodo/`. Keep its upstream license and notices with the source. Never commit `node_modules`, generated build output, credentials, or personal task data. The `web/src/generated/` files are part of the build input and must remain available to a clean checkout; do not ignore or remove them unless the required upstream generation steps are added to CI.

## Commits

Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footers]
```

Use `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `style`, or `revert`. Suggested scopes: `core`, `sync`, `storage`, `auth`, `ui`, `keyboard`, `desktop`, `mobile`, and `release`.

Examples:

```text
feat(desktop): add global task capture
fix(sync): preserve pending operations after token expiration
docs(architecture): record the Tauri decision
feat(core)!: change the public task link format

BREAKING CHANGE: Existing task links require migration to the new format.
```

Use an imperative, specific English description. Mark incompatible public-contract changes with `!` or a `BREAKING CHANGE:` footer. Commit types alone do not authorize releases. Version selection follows `VERSIONING.md`.

## Review and verification

A PR describes the problem, resulting behavior, validation, compatibility effects, and known limitations. Include screenshots or interaction evidence for visible UI changes. Name each tested OS; identify unavailable platform checks.

GitHub Actions runs frontend checks and builds, Rust formatting, Clippy, workspace tests, and Tauri compilation on macOS, Windows, and Linux. Tagged releases build platform installers; see [Desktop Architecture](ARCHITECTURE.md) for the matrix and validation limits. A passing package build does not prove runtime behavior on that operating system. Report the exact checks you ran and their results.

Never commit secrets, customer data, generated build output, or ignored planning documents. Commit lockfiles once dependency manifests exist. Public code reuse requires a license and attribution review of the exact source revision.

## Completion

A task is done when acceptance criteria have evidence, relevant checks pass, user-facing behavior is documented, and remaining gaps are recorded. A plan or scaffold does not complete a functional feature. Signing, publishing, and releasing require an authorized release task.
