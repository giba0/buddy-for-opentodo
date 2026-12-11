# Contributing

Thank you for helping. Bug reports, platform reports from Windows and Linux, documentation fixes, and code are all welcome. Please read the [code of conduct](CODE_OF_CONDUCT.md). For anything larger than a small fix, open an issue first.

The project's own code and documentation are under the [MIT licence](LICENSE); contributions are accepted under the same licence. The icons are the exception and stay under AGPL-3.0.

## Workflow

Work from a focused branch such as `feat/quick-capture-polish` or `fix/tray-menu`. Inspect the checkout before editing. Keep unrelated work intact. `main` is the integration branch. Changes reach it through a pull request. A pull request covers one context, as an issue would: further work on the same context goes into the same pull request, and another context gets its own. Commit locally as often as useful, and push when the work is ready, since every push to an open pull request runs the checks again. `main` accepts a pull request only when it is up to date and GitHub Actions passes on macOS, Windows, and Linux.

A pull request merges once the checks of macOS, Windows, and Linux pass; it does not have to be brought up to date with `main` first. The maintainer can choose **Enable auto-merge** so that it merges by itself. `main` is checked again after each merge: if it fails there, revert or fix the change that broke it before merging anything else.

Before implementation, identify the requirement, dependencies, acceptance criteria, and applicable ADRs. Keep proposals separate from accepted decisions. Use a short implementation plan for each substantial subsystem once its dependencies are resolved.

All authored artifacts, commit messages, PR titles, and descriptions must be in English. See `AGENTS.md` for the language boundary.

## Issues and the roadmap

Bugs and suggestions arrive through the issue forms; questions belong in [Discussions](https://github.com/giba0/buddy-for-opentodo/discussions). The maintainer reads each issue before it goes anywhere:

| The issue is | What happens |
| --- | --- |
| A bug | It stays off the roadmap. It gets the milestone of the version that will fix it, or of a hotfix |
| A question | Answered, then closed |
| A duplicate | Closed as a duplicate, with a link to the original, where the thumbs-up belongs |
| An idea that does not fit Buddy | Thanked, explained, and closed as not planned |
| An idea that fits | It joins the [public roadmap](https://github.com/users/giba0/projects/2) |

An idea on the roadmap moves like this:

1. **Under consideration:** give it the `roadmap` label, add it to the project, and tell its author. This is not a promise.
2. **Next:** it was chosen for a version; give it that milestone.
3. **In progress:** work has started, and its pull request is still open.
4. **In test:** the pull request is merged into `main`. The maintainer tries the build as a user will receive it before the version is published.
5. **Released:** the version is published. Close the issue then, not before.

A card moves forward when its pull request does, so keep the board in step: **In progress** when the pull request opens, **In test** when it merges, **Released** with the release. A fix for a bug that is not on the roadmap has no card.

A pull request for a roadmap item says `Refs #123`, not `Closes #123`, which would close the issue when the code reaches `main`, before anyone can use it. The maintainer's own items use the **Roadmap item** form.

When the version is published, every pull request that delivered a roadmap item is edited to say `Closes #123`, which links it to its issue: the card then shows the merged pull request, and anyone can follow an item from its idea to the code. The pull request is merged by then, so nothing closes by this. Do it through the API, because `gh pr edit` fails on this repository's old project cards:

```sh
gh api repos/giba0/buddy-for-opentodo/pulls/123 -X PATCH -f body="$(gh api repos/giba0/buddy-for-opentodo/pulls/123 --jq .body)

Closes #45"
```

A bug fix can say `Closes` from the start, since a bug is not on the roadmap. An item delivered in part is split: close the issue with a comment on what shipped, and open a new one, on the roadmap, for what is left.

### When the OpenTodo API is in the way

If an idea needs an endpoint that is missing or awkward, open an issue on the [OpenTodo repository](https://github.com/OpenTodoApp/OpenTodo) and say it comes from Buddy; its maintainer asked for this. Share only what the request needs, never account, server, or task data. If an idea keeps coming up for both Buddy and OpenTodo itself, the maintainer and the owner talk before either builds it, so the work is not duplicated. Say so on the roadmap issue. In issues, pull requests, comments, and commit messages, write `OT#123` for issue 123 of the OpenTodo repository; the repository turns it into a link (a custom autolink reference). It does not work inside files such as this one, which need the full link.

## Local development

You need Node.js 24 (the version CI uses), the Rust toolchain named in `rust-toolchain.toml`, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

Install the companion's locked frontend dependency tree from a clean checkout, then start the native Tauri app:

```sh
npm ci
npm run tauri -- dev
```

Never commit `node_modules`, generated build output, credentials, API tokens, or personal task data. The earlier full-client source remains in the `v0.1.0-alpha.9` tag.

### Signing local builds on macOS

An unsigned or ad-hoc build gets a new identity every time it is compiled, so the keychain asks for access again after each change, even after **Always Allow**. Signing local builds with your own certificate (a free **Apple Development** one is enough) keeps the identity stable. Choose it once; it stays in your local Git configuration and is never committed:

```sh
security find-identity -v -p codesigning
git config buddy.signingIdentity <SHA-1 of your certificate>
```

Then:

```sh
tools/macos/sign.sh dev      # like `npm run tauri dev`, signing each build
tools/macos/sign.sh build    # a signed application bundle
tools/macos/sign.sh app      # re-sign the copy in /Applications, after installing one
```

The keychain asks once more for the new identity; choose **Always Allow**. A development certificate is for your own computer and does not make a build distributable.

Release builds also produce signed update packages, which need the project's private key. `sign.sh` turns them off; for a plain local build, do the same:

```sh
npm run tauri -- build --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

Checks to run before a pull request:

```sh
npm run check
npm test
npm run build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

## Interface components

Buddy looks like one app because the same choice looks and behaves the same everywhere. Before adding a control, find it below and use it; extend a component with a prop rather than writing a similar one. All paths are under `src/components/`.

| Need | Use | Seen in |
| --- | --- | --- |
| Pick a project, label, date, or priority from icon buttons | `QuickToolbar` (`only` narrows the buttons) | Quick Add, a note |
| A list of choices with a colour dot, a name, and a path | `Choices`, or `FilterChoices` when it is searched by typing (both in `QuickToolbar.tsx`), inside `.toolbar-popover` | Quick Add, the task screen, the note filter |
| Projects and labels as list entries, with their paths | `suggestionsForToken` (`captureSuggestions.ts`) | Quick Add |
| A chosen value | A `.capture-chip` pill: `data-hue="slate"` for `#project`, `"cyan"` for `@label` | Quick Add, a note |
| A date or time | `DateMenu` | Quick Add, the task screen, the Planner |
| Completions while typing a line | `SuggestionList` | Quick Add, the note composer |
| One of a few settings | `Choice`, never a native `<select>`, which cannot be clicked in the floating panel over a full-screen app | Settings |
| Close an open menu on Escape or a click elsewhere | `useDismiss` | Notes |
| A task's subtasks, with a line to add one | `SubtaskList` | The task screen |
| A task's reminders, with a menu to add or change one | `ReminderList` | The task screen |
| A task's comment thread, with add, reply, edit, and delete | `CommentList` | The task screen |
| A task's history, opened on request | `HistoryList` | The task screen |
| A task's time entries, with edit and delete | `TimeLog` | The task screen |
| The notification bell and its list | `NotificationBell` | The Planner's sidebar |
| Markdown, read or written | `MarkdownEditor`, loaded through `LazyMarkdownEditor` | Notes, descriptions |
| A choice that writes Markdown | Add it to `COMMANDS` (`markdownCommands.ts`) and `ICONS` (`commandIcons.ts`) and to a group in `formattingLayout.ts`; the bar and the `/` menu follow | Notes |
| Colours | The tokens in `src/styles.css` (`--surface`, `--border`, `--text`, `--muted`, `--faint`, `--accent`, `--danger`) and `data-hue`, so that dark mode works | Everywhere |

How screens behave:

- Creating something opens it with the cursor where the user types first. No form in between.
- A toolbar stays on one line and moves what does not fit under **More**.
- A change that can be taken back happens at once and offers **Undo**; ask first when it cannot, and before deleting a note.
- Escape closes the innermost thing open, never more.
- Look at the screen narrow and wide, light and dark, beside the existing screens before calling it ready.

## Documentation and pictures

User documentation lives in `README.md` and `guide/`. The pictures and recordings are generated from the built interface with invented data, on macOS, with `ffmpeg` for the recordings:

```sh
npm run build
python3 tools/screenshots/capture.py              # everything
python3 tools/screenshots/capture.py today tray   # only some
```

The scenes and the invented data are in `tools/screenshots/mock.js`. Never publish a picture that contains real tasks, names, server addresses, or tokens.

The guide is also published as pages of the website, with a menu, an "on this page" list, and previous/next links. `site/build.py` renders `guide/*.md` (headings, lists, tables, images, links) with no dependency beyond Python; run `python3 site/build.py` and open `_site/guide/index.html` to see them. Write the guide as before: a new page goes in `PAGES` in `site/build.py` and in `guide/README.md`, and links between pages stay `page.md#section`.

## Commits

Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footers]
```

Use `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `style`, or `revert`. Suggested scopes: `core`, `auth`, `ui`, `keyboard`, `desktop`, `mobile`, and `release`.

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

GitHub Actions runs companion frontend checks and builds, Rust formatting, Clippy, workspace tests, and Tauri compilation on macOS, Windows, and Linux. Tagged releases build platform installers; see [Desktop Architecture](ARCHITECTURE.md) for the matrix and validation limits. A passing package build does not prove runtime behavior on that operating system. Report the exact checks you ran and their results.

Never commit secrets, customer data, generated build output, or ignored planning documents. Commit lockfiles once dependency manifests exist. Public code reuse requires a license and attribution review of the exact source revision. Do not copy upstream UI source into the active companion without a separate license and architecture review.

## Completion

A task is done when acceptance criteria have evidence, relevant checks pass, user-facing behavior is documented, and remaining gaps are recorded. A plan or scaffold does not complete a functional feature. Signing, publishing, and releasing require an authorized release task.
