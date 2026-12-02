# Contributing

## Workflow

Work from a focused branch such as `feat/offline-task-capture` or `fix/sync-checkpoint`. Inspect the checkout before editing. Keep unrelated work intact. `main` is the intended integration branch; protection and CI are not configured yet.

Before implementation, identify the requirement, dependencies, acceptance criteria, and applicable ADRs. Keep proposals separate from accepted decisions. Use a short implementation plan for each substantial subsystem once its dependencies are resolved.

All authored artifacts, commit messages, PR titles, and descriptions must be in English. See `AGENTS.md` for the language boundary.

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

After scaffolding, CI must validate formatting, lint, frontend types, Rust/frontend tests, protocol fixtures, and platform builds as appropriate. These checks are planned, not installed. Do not invent successful test runs.

Never commit secrets, customer data, generated build output, or ignored planning documents. Commit lockfiles once dependency manifests exist. Public code reuse requires a license and attribution review of the exact source revision.

## Completion

A task is done when acceptance criteria have evidence, relevant checks pass, user-facing behavior is documented, and remaining gaps are recorded. A plan or scaffold does not complete a functional feature. Signing, publishing, and releasing require an authorized release task.
