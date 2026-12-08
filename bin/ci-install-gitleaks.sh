#!/usr/bin/env bash
# Installs a PINNED gitleaks release for CI (spec 014 FR-011).
#
# Usage: bin/ci-install-gitleaks.sh <version> <sha256> <dest-dir> [--archive <local file>]
#
#   <version>   release number, e.g. 8.30.1 (a leading "v" is accepted)
#   <sha256>    expected sha256 of gitleaks_<version>_linux_x64.tar.gz (64 lowercase hex)
#   <dest-dir>  receives the `gitleaks` binary (created when missing)
#   --archive   use this local file instead of downloading (fixtures; the checksum still applies)
#
# The archive is checked with `sha256sum -c` BEFORE anything is extracted. A mismatch exits 1
# and extracts nothing; a usage error exits 2.

set -u

usage() { echo "usage: $0 <version> <sha256> <dest-dir> [--archive <local file>]" >&2; exit 2; }

[[ $# -ge 3 ]] || usage
VERSION="${1#v}"; EXPECTED="$2"; DEST="$3"; shift 3
ARCHIVE=""
if [[ $# -gt 0 ]]; then
  [[ "$1" == "--archive" && $# -eq 2 ]] || usage
  ARCHIVE="$2"
fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "ci-install-gitleaks: version must look like 8.30.1 (got: $VERSION)" >&2; exit 2; }
[[ "$EXPECTED" =~ ^[0-9a-f]{64}$ ]] || { echo "ci-install-gitleaks: sha256 must be 64 lowercase hex characters" >&2; exit 2; }

# gl_rm_below <root> <dir>: rm -rf of <dir>, only when it resolves (cd -P) strictly below <root>: not empty, not "/", not
# a symlink, not the root itself, not the home (HOME or the account database) nor a directory above it; ".." is resolved
# before the check. A refusal is reported on stderr and removes nothing. Bash 3.2 clean.
gl_rm_below() {
  local root="$1" p="$2" r t h
  [ -n "$p" ] && [ -e "$p" ] || return 0
  if [ -z "$root" ] || [ -L "$p" ] || [ ! -d "$p" ]; then echo "ci-install-gitleaks: refusing to remove $p" >&2; return 0; fi
  r="$(cd "$root" 2>/dev/null && pwd -P)"; t="$(cd "$p" 2>/dev/null && pwd -P)"
  if [ -z "$r" ] || [ -z "$t" ] || [ "$r" = "/" ] || [ "$t" = "/" ]; then echo "ci-install-gitleaks: refusing to remove $p" >&2; return 0; fi
  case "$t/" in "$r"/?*) ;; *) echo "ci-install-gitleaks: refusing to remove $p (not below $r)" >&2; return 0 ;; esac
  for h in "${HOME:-}" "$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"; do
    [ -n "$h" ] || continue
    h="$(cd "$h" 2>/dev/null && pwd -P)" || continue
    case "$h/" in "$t"/*) echo "ci-install-gitleaks: refusing to remove $p (home or above)" >&2; return 0 ;; esac
  done
  rm -rf "$t"
}

WORK="$(mktemp -d "${TMPDIR:-/tmp}/a1-gitleaks-install.XXXXXX")" || exit 2
[[ -n "$WORK" && -d "$WORK" ]] || exit 2
trap 'gl_rm_below "${TMPDIR:-/tmp}" "$WORK"' EXIT

if [[ -n "$ARCHIVE" ]]; then
  [[ -f "$ARCHIVE" ]] || { echo "ci-install-gitleaks: archive not found: $ARCHIVE" >&2; exit 2; }
  cp "$ARCHIVE" "$WORK/gitleaks.tar.gz"
else
  URL="https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_linux_x64.tar.gz"
  curl -fsSL --retry 3 -o "$WORK/gitleaks.tar.gz" "$URL" || { echo "ci-install-gitleaks: download failed: $URL" >&2; exit 1; }
fi

if command -v sha256sum >/dev/null 2>&1; then
  ( cd "$WORK" && printf '%s  gitleaks.tar.gz\n' "$EXPECTED" | sha256sum -c - >/dev/null 2>&1 ); ok=$?
else
  ( cd "$WORK" && printf '%s  gitleaks.tar.gz\n' "$EXPECTED" | shasum -a 256 -c - >/dev/null 2>&1 ); ok=$?
fi
if [[ $ok -ne 0 ]]; then
  echo "ci-install-gitleaks: checksum mismatch for gitleaks ${VERSION} (expected ${EXPECTED}); nothing extracted" >&2
  exit 1
fi

mkdir -p "$DEST"
tar -xzf "$WORK/gitleaks.tar.gz" -C "$DEST" gitleaks || { echo "ci-install-gitleaks: no gitleaks binary in the archive" >&2; exit 1; }
chmod +x "$DEST/gitleaks"
echo "ci-install-gitleaks: gitleaks ${VERSION} installed to ${DEST}"
