#!/bin/sh
# Signs local macOS builds with a stable identity, so that the keychain keeps
# "Always Allow" from one build to the next. See CONTRIBUTING.md.
set -eu

IDENTIFIER=io.github.giba0.buddy
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

identity() {
  value="${BUDDY_SIGNING_IDENTITY:-$(git -C "$(dirname "$SELF")" config --get buddy.signingIdentity || true)}"
  if [ -z "$value" ]; then
    echo "No signing identity. Set one with: git config buddy.signingIdentity <SHA-1 from 'security find-identity -v -p codesigning'>" >&2
    exit 1
  fi
  printf '%s' "$value"
}

runner_variable() {
  host="$(rustc -vV | sed -n 's/^host: //p' | tr 'a-z-' 'A-Z_')"
  printf 'CARGO_TARGET_%s_RUNNER' "$host"
}

case "${1:-}" in
  dev)
    shift
    identity >/dev/null
    exec env "$(runner_variable)=$SELF run" npm run tauri dev -- "$@"
    ;;
  run)
    # Cargo calls this with the freshly built executable and its arguments.
    shift
    chosen="$(identity)"
    codesign --force --sign "$chosen" --identifier "$IDENTIFIER" "$1"
    exec "$@"
    ;;
  build)
    shift
    chosen="$(identity)"
    # Update artifacts need the release key, which only the release workflow holds.
    APPLE_SIGNING_IDENTITY="$chosen" exec npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}' "$@"
    ;;
  app)
    # Re-signs an installed copy, for example one downloaded from a release.
    bundle="${2:-/Applications/Buddy for OpenTodo.app}"
    chosen="$(identity)"
    codesign --force --options runtime --sign "$chosen" "$bundle"
    codesign --verify --strict "$bundle"
    echo "Signed $bundle. Quit and reopen the app."
    ;;
  *)
    echo "Usage: $0 dev | build [tauri options] | app [path to .app]" >&2
    exit 2
    ;;
esac
