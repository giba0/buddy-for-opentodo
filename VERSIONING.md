# Versioning and Releases

## Standard and public contract

Use [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). The public contract includes documented deep links, supported configuration and export formats, published integration interfaces, persisted-data compatibility, and the declared OpenTodo server compatibility range. Internal Rust types and internal IPC are not public APIs unless explicitly published.

User-visible feature removals and shortcut incompatibilities must be called out in release notes, even when no machine interface changes.

## Initial development

The first development tag was `v0.1.0-alpha.1`; the first public preview is `v0.1.0-alpha.2`. The project remains before `1.0.0`. Increment MINOR for incompatible contract changes and meaningful feature milestones, and PATCH for compatible fixes. Always describe breaking changes and migrations explicitly during `0.x`; zero-major status does not justify data loss.

After `1.0.0`:

| Change | Increment |
| --- | --- |
| Incompatible public contract | MAJOR |
| Backward-compatible feature or deprecation | MINOR |
| Backward-compatible bug fix | PATCH |

Use prereleases such as `0.1.0-alpha.1`, `0.1.0-beta.1`, and `1.0.0-rc.1`. Build metadata does not change precedence. Never overwrite an existing version or tag.

## Version authority

Use the root Cargo workspace package version as the canonical product version. Internal crates inherit it. Validate synchronization with the Tauri bundle version and companion package metadata during CI. Decide and test platform-specific version conversion before packaging: store build numbers and platform version restrictions do not directly accept every SemVer string. Maintain monotonic store build numbers separately from the public product version.

Upstream API versions are independent of the product version. Document supported upgrade paths, backup/recovery behavior, and whether downgrade is safe. Never imply that an executable rollback reverses a database migration.

## Planning and schedule

- Releases go out on **Wednesdays**, as a rule. A week with nothing worth releasing has no release. Choose another day only when you can still react to a problem in the two days after it.
- Each version has a **milestone** named after it, such as `0.10.0`. Put on it the pull requests and issues meant for that version, and keep the next version's milestone for what waits.
- A release is whatever `main` holds when it is tagged. Merge only what belongs to the current milestone; other pull requests stay open until it is released.
- Monday and Tuesday are for testing what was merged and preparing the changelog and **What's new**. Close the milestone once the release is marked latest, and move anything unfinished to the next one.
- A **hotfix** can be released on any day as the next PATCH version. Tag it from `main` when `main` holds nothing unfinished. Otherwise branch from the released tag, apply only the fix, tag it there, and bring the fix back to `main`.

### Maintainer steps on GitHub

**Create a milestone.** Open [New milestone](https://github.com/giba0/buddy-for-opentodo/milestones/new), write the version in **Title** (`0.11.0`), and choose **Create milestone**. A due date and description are optional.

**Put a pull request or issue on it.** Open it and choose **Milestone** in the right column.

**Merge a pull request.** Review it and try the change. Once the checks of macOS, Windows, and Linux are green, choose **Merge pull request**, then **Confirm merge**. While checks still run you can choose **Enable auto-merge** instead, and it merges by itself when they pass. Merge only what is on the current milestone.

**A check is red.** Open its **Details** and read the end of the log. For a download or network failure, choose **Re-run jobs → Re-run failed jobs**, which is available once the whole run has finished. For a compile, lint, or test error, do not merge: the change needs a fix.

**After merging.** Look at the checks of `main` under **Actions**. If they fail, fix or revert that change before merging anything else.

**Release.** Follow the procedure below, then open [Milestones](https://github.com/giba0/buddy-for-opentodo/milestones), close the released one, and move anything left on it to the next.

## Release procedure

1. Review compatibility and select the version from the actual changes.
2. Update canonical and mirrored versions; validate their agreement.
3. Update `CHANGELOG.md` with user-visible changes, migration notes, and known platform limitations. For a release with visible changes, also update the **What's new** screen: its text in `src/components/WhatsNew.tsx`, its clips with `tools/screenshots/whats-new.mjs`, and `EDITION` in `src-tauri/src/whats_new.rs`. Leave `EDITION` alone to show nothing.
4. Pass CI and run platform smoke tests for supported platforms; report any platform that has only been build-validated.
5. Ensure the companion source and applicable dependency/icon notices are present in the tagged source tree. Produce signed artifacts, checksums, and provenance when the required signing and release credentials are configured. State clearly when builds are unsigned or unnotarized.
6. **Check that What's new goes with the release** before tagging: its pages describe this version, `EDITION` names its `major.minor`, every clip shows the current interface, and a copy of the previous version that updates sees it once. Say so in the release report, or say that this release deliberately announces nothing.
7. Create an immutable `vX.Y.Z` tag, including prerelease suffix when applicable, only in an authorized release task.
8. The release workflow publishes the assets from that tag as a prerelease. Verify the full build matrix and the expected assets; test installation and upgrades before claiming update support. For upgrades from alpha.9, disclose that the companion does not import unsynchronized WebView data from the earlier full-client build.

After the assets of the newest version are verified, publish its release notes from `CHANGELOG.md` and mark that release as the latest one, which clears its prerelease flag. Until then it is not offered to installed copies by the in-app update. From `0.8.0` versions carry no `-alpha` suffix; the project stays before `1.0.0`, and the notes say which platforms were only build-validated.

The in-app update reads `latest.json` from the release marked latest, so installed copies are offered a version only after that step. Before it, check that `latest.json` names that version and has an entry for macOS (Apple silicon and Intel), Windows, and Linux.

Use Conventional Commit history as input, but review the resulting notes and version. GitHub Actions builds the packages when a matching `v*` tag is pushed. A successful package build is not runtime validation; confirm the platform validation status before publishing a stable release.
