# Versioning and Releases

## Standard and public contract

Use [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). The public contract includes documented deep links, supported configuration and export formats, published integration interfaces, persisted-data compatibility, and the declared OpenTodo server compatibility range. Internal Rust types and internal IPC are not public APIs unless explicitly published.

User-visible feature removals and shortcut incompatibilities must be called out in release notes, even when no machine interface changes.

## Initial development

The first implemented development version is planned as `0.1.0-alpha.1`; no version has been released or tagged. Before `1.0.0`, increment MINOR for incompatible contract changes and meaningful feature milestones, and PATCH for compatible fixes. Always describe breaking changes and migrations explicitly during `0.x`; zero-major status does not justify data loss.

After `1.0.0`:

| Change | Increment |
| --- | --- |
| Incompatible public contract | MAJOR |
| Backward-compatible feature or deprecation | MINOR |
| Backward-compatible bug fix | PATCH |

Use prereleases such as `0.1.0-alpha.1`, `0.1.0-beta.1`, and `1.0.0-rc.1`. Build metadata does not change precedence. Never overwrite an existing version or tag.

## Version authority

At scaffolding, use the root Cargo workspace package version as the canonical product version. Internal crates inherit it. Validate synchronization with the Tauri bundle version and frontend package metadata during CI. Decide and test platform-specific version conversion before packaging: store build numbers and platform version restrictions do not directly accept every SemVer string. Maintain monotonic store build numbers separately from the public product version.

Database schema versions, upstream API versions, and sync checkpoints are independent of the product version. Document supported upgrade paths, backup/recovery behavior, and whether downgrade is safe. Never imply that an executable rollback reverses a database migration.

## Release procedure

1. Review compatibility and select the version from the actual changes.
2. Update canonical and mirrored versions; validate their agreement.
3. Update `CHANGELOG.md` with user-visible changes, migration notes, and known platform limitations.
4. Pass the release checklist, migration tests, security checks, and supported-platform packaging/smoke tests.
5. Produce signed artifacts, checksums, and provenance using protected release credentials.
6. Create an immutable `vX.Y.Z` tag, including prerelease suffix when applicable, only in an authorized release task.
7. Publish the release and signed updater metadata; test installation and update from the previous supported version.

Use Conventional Commit history as input, but review the resulting notes and version. Release automation is planned and not configured. Do not schedule dates before the milestone exit criteria are achievable.
