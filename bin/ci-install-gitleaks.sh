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

# The deletion guard (spec 046): the removal below goes through the shell twin, found by the real location of this script.
# A missing twin ends the run with exit 2 before anything is created.
GL_RMG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." 2>/dev/null && pwd -P)/_shared/bin/rm-guard.sh"
[[ -f "$GL_RMG" ]] || { echo "ci-install-gitleaks: the deletion guard $GL_RMG is missing; refusing to run" >&2; exit 2; }
# shellcheck disable=SC1090
. "$GL_RMG" || exit 2

# gl_rm_below <root> <dir> <name-pattern>: rm -rf of <dir>, only when ALL hold: <dir> resolves (cd -P) strictly below <root>; its
# name matches <name-pattern> (a case pattern, e.g. a1-affected-*); it is no symlink; neither <root> nor <dir> is empty, "/",
# /home, /Users, /root, the account home (getent, macOS dscl; HOME only when both give nothing) or a directory above it; ".." is resolved
# before the check. A refusal prints one line on stderr and removes nothing. Bash 3.2 clean.
gl_rm_below() {
  local root="$1" p="$2" pat="$3" r t h h1 h2
  [ -n "$p" ] && [ -e "$p" ] || return 0
  if [ -z "$root" ] || [ -z "$pat" ] || [ -L "$p" ] || [ ! -d "$p" ]; then echo "ci-install-gitleaks: refusing to remove $p" >&2; return 0; fi
  r="$(cd "$root" 2>/dev/null && pwd -P)"; t="$(cd "$p" 2>/dev/null && pwd -P)"
  if [ -z "$r" ] || [ -z "$t" ]; then echo "ci-install-gitleaks: refusing to remove $p" >&2; return 0; fi
  case "$r" in /|/home|/Users|/root) echo "ci-install-gitleaks: refusing to remove $p (root $r is protected)" >&2; return 0 ;; esac
  case "$t" in /|/home|/Users|/root) echo "ci-install-gitleaks: refusing to remove $p (protected path)" >&2; return 0 ;; esac
  case "${t##*/}" in $pat) ;; *) echo "ci-install-gitleaks: refusing to remove $p (name does not match $pat)" >&2; return 0 ;; esac
  case "$t/" in "$r"/?*) ;; *) echo "ci-install-gitleaks: refusing to remove $p (not below $r)" >&2; return 0 ;; esac
  h1="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"
  h2="$(dscl . -read "/Users/$(id -un)" NFSHomeDirectory 2>/dev/null | sed -n 's/^NFSHomeDirectory:[[:space:]]*//p' | head -n 1)"
  [ -n "$h1$h2" ] || h1="${HOME:-}"   # only when the account database gives nothing; a fake HOME below a temp dir is fine
  for h in "$h1" "$h2"; do
    [ -n "$h" ] || continue
    h="$(cd "$h" 2>/dev/null && pwd -P)" || continue
    case "$h/" in "$t"/*|"$r"/*) echo "ci-install-gitleaks: refusing to remove $p (home or above, or under a protected root)" >&2; return 0 ;; esac
  done
  a1_rm_guard_tree "$t" "$r"
}

WORK="$(mktemp -d "${TMPDIR:-/tmp}/a1-gitleaks-install.XXXXXX")" || exit 2
[[ -n "$WORK" && -d "$WORK" ]] || exit 2
trap 'gl_rm_below "${TMPDIR:-/tmp}" "$WORK" "a1-gitleaks-install.*"' EXIT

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
