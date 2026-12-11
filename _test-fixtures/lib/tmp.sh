#!/usr/bin/env bash
# Shared temp-dir helper and DELETION GUARD for the fixture suites. Source it; do not execute it.
#
#   . "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/tmp.sh" || exit 2
#   mk_workdir WORK my-label      # sets $WORK to a fresh, real, empty directory below the suite root
#   mk_tmpfile LIST my-label      # sets $LIST to a fresh empty file below the suite root
#   a1_fx_rm_tree "$WORK/sub"     # the ONLY way a suite deletes a tree (below its own root, else exit 2)
#   a1_fx_require_guard           # destructive helpers: exit 2 unless this process owns an active guard
#   a1_fx_require_sandbox         # destructive tests: exit 2 unless A1_OUTER_SANDBOX=1
#
# Why (incident 2026-12-06): a broken `mktemp` printed /home, a test lib set T=/home and its EXIT trap ran
# `rm -rf "$T"`. This file never trusts what mktemp prints and never deletes by name pattern:
#   - the suite root is created only below the realpath of ${TMPDIR:-/tmp}; TMPDIR itself must not be
#     "/", empty, /home, /Users, /root, the REAL home or an ancestor of it. The real home comes from the account
#     database (getent passwd, macOS: dscl), never from $HOME, so a suite that fakes HOME cannot unprotect it. A
#     fake HOME below TMPDIR (what the suite runner and the outer sandbox do) is fine and stays deletable;
#   - every mk_workdir/mk_tmpfile result must resolve (realpath) strictly below the root, else exit 2;
#   - the root holds a marker file ".a1-fx-root" ("pid=<PID>", "root=<realpath>"); every deletion
#     (a1_fx_rm_tree, a1_fx_cleanup) needs the marker with the OWN pid, checked in the owning process (a1_fx_cleanup also only in its top-level shell).
#
# Older detail: macOS (BSD) `mktemp -d` WITHOUT a path template ignores $TMPDIR and writes to the per-user
# temp dir, where suites leaked ~15k dirs a day (fix suite-tmpdir-leak, 2026-10-20). Every site here passes
# an explicit "<base>/..." template, which both BSD and GNU honour.
#
# Threat model: this guards against MISTAKES (a broken mktemp, an empty variable, a wrong path), not against a
# hostile test that edits this file or its variables. The lint and review cover the second case only partly.
#
# One private root per suite process ("a1-fx-root.XXXXXX"); registration survives $(...) subshells because
# mk_workdir only creates inside it. Call mk_workdir directly when you need the variable. a1_fx_rm_tree works in the
# owning process and in its subshells ( ... ) and $(...) (the target is still checked strictly below the root); in a child
# process (bash -c, a script: other pid) it exits 2 unless the owner called a1_fx_child_env and is a live ancestor of the child. a1_fx_cleanup (the EXIT trap) works only in the top-level shell.
#
# EXIT trap: installed here only when the suite has none yet. A suite with its own EXIT trap must call
# `a1_fx_cleanup` from it (or just drop its trap).
# Bash 3.2 (macOS) and GNU compatible: no namerefs, no mapfile, no ${var,,}, no GNU-only flags.

if [[ -n "${A1_FX_ROOT:-}" && "${A1_FX_ROOT_PID:-}" == "$$" && -d "$A1_FX_ROOT" && -f "$A1_FX_ROOT/.a1-fx-root" ]]; then
  return 0 2>/dev/null || true   # already sourced in this process
fi

# a1_fx_die <message> — harness failure; exits the calling suite with 2.
a1_fx_die() { echo "FAIL  harness (tmp.sh): $*" >&2; exit 2; }

# a1_fx_ensure_passwd_home — spec 044 family D. Inside the outer hull (A1_OUTER_SANDBOX=1, set only by the hull's own --setenv) /home is a tmpfs, so the
# passwd home (node os.userInfo().homedir, NEVER $HOME) does not exist and code that resolves it fails closed (owner-store suiteRoot(), the intent
# commands' A1_HOME_SPLIT). This creates that one directory with mkdir -p in the hull's tmpfs. Everywhere else (no hull: a host, CI) it does nothing;
# Order of the checks: (1) not in the hull: return 0; (2) the passwd home EXISTS (any path, also one outside /home): return 0, nothing is created or touched; (3) it is MISSING and not an absolute
# path strictly below /home without "..", "." or "//": exit 2; (4) /home is not a tmpfs mount: return 0 and create nothing; (5) mkdir -p.
# Certainty that the directory lands in the hull's tmpfs: /home must itself be a tmpfs mount (/proc/self/mountinfo), else nothing is created (a host never has a tmpfs /home).
# The optional argument is a mountinfo-format file used instead of /proc/self/mountinfo (only the PH cases of a1-outer-sandbox pass it; the runners call without).
_a1_fx_mount_fstype() { # <mountpoint> [mountinfo file]: filesystem type of the topmost mount at that mount point, empty when none
  local f="${2:-/proc/self/mountinfo}"   # read through "<": an operand such as mp=x would be an awk assignment (and awk would read stdin), a redirection is always a file
  { awk -v mp="$1" '$5 == mp { for (i = 6; i <= NF; i++) if ($i == "-") { t = $(i + 1); break } } END { print t }' < "$f"; } 2>/dev/null
}
a1_fx_ensure_passwd_home() {
  [[ "${A1_OUTER_SANDBOX:-}" = 1 ]] || return 0
  local h; h="$(node -p 'require("os").userInfo().homedir' 2>/dev/null)" || a1_fx_die "ensure_passwd_home: cannot read the passwd home"
  [[ -e "$h" ]] && return 0
  case "$h" in /home/?*) ;; *) a1_fx_die "ensure_passwd_home: the passwd home '$h' is not below /home" ;; esac
  case "$h/" in */../*|*/./*|*//*) a1_fx_die "ensure_passwd_home: the passwd home '$h' is not a clean absolute path" ;; esac
  [[ "$(_a1_fx_mount_fstype /home "${1:-}")" = tmpfs ]] || return 0   # /home is not the hull's tmpfs: never create anything on a real disk
  mkdir -p -- "$h" || a1_fx_die "ensure_passwd_home: mkdir -p '$h' failed"
}

# _a1_fx_real_dir <dir> — prints the physical (symlink-free) absolute path of an existing directory.
_a1_fx_real_dir() { [[ -n "${1:-}" && -d "$1" ]] || return 1; (cd "$1" 2>/dev/null && pwd -P); }

# _a1_fx_canon <path> — physical absolute path of an existing or not-yet-existing path.
# A symlink as last component is NOT followed (deleting it removes only the link). Prints nothing, returns 1
# when the parent chain does not exist or the path has ".." in a part that does not exist yet.
_a1_fx_canon() {
  local p="${1:-}" d b
  [[ -n "$p" ]] || return 1
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  while [[ "$p" == */ && "$p" != "/" ]]; do p="${p%/}"; done
  if [[ -d "$p" && ! -L "$p" ]]; then _a1_fx_real_dir "$p"; return; fi
  d="${p%/*}"; b="${p##*/}"
  [[ -n "$d" ]] || d="/"
  [[ "$b" != "." && "$b" != ".." && -n "$b" ]] || return 1
  d="$(_a1_fx_real_dir "$d")" || return 1
  if [[ "$d" == "/" ]]; then printf '/%s\n' "$b"; else printf '%s/%s\n' "$d" "$b"; fi
}

# _a1_fx_passwd_home — the REAL home of the current account from the account database (never from $HOME).
# getent (Linux), dscl (macOS), `~user` expansion; only when all three fail (container with an unknown uid) HOME.
_a1_fx_passwd_home() {
  local u h=""
  u="$(id -un 2>/dev/null)" || u=""
  if command -v getent >/dev/null 2>&1; then h="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"; fi
  if [[ -z "$h" && -n "$u" ]] && command -v dscl >/dev/null 2>&1; then
    h="$(dscl . -read "/Users/$u" NFSHomeDirectory 2>/dev/null | sed -n 's/^NFSHomeDirectory:[[:space:]]*//p' | head -n 1)"
  fi
  if [[ -z "$h" && -n "$u" ]]; then h="$(eval "printf '%s' ~$u" 2>/dev/null)"; case "$h" in "~"*) h="" ;; esac; fi
  [[ -n "$h" ]] || h="${HOME:-}"
  while [[ "$h" == */ && "$h" != "/" ]]; do h="${h%/}"; done
  printf '%s' "$h"
}

# _a1_fx_real_home_or_above <canonical-path> — 0 when the path is the real home or an ancestor of it.
_a1_fx_real_home_or_above() {
  local p="${1:-}"
  [[ -n "$p" && -n "${A1_FX_REAL_HOME:-}" ]] || return 1
  case "$A1_FX_REAL_HOME/" in "$p"/*) return 0 ;; esac
  case "${A1_FX_REAL_HOME_PHYS:-}/" in "$p"/*) return 0 ;; esac
  return 1
}

# _a1_fx_forbidden_basic <canonical-path> — 0 for empty, "/" and the account parent dirs.
_a1_fx_forbidden_basic() {
  case "${1:-}" in ""|/|/home|/Users|/root) return 0 ;; esac
  return 1
}

# _a1_fx_forbidden <canonical-path> — 0 when this path may be neither a scratch base/root nor a deletion target:
# basic list, the REAL home (account database, never $HOME) or any ancestor of it. A fake $HOME is not covered on
# purpose: the suite runner and the outer sandbox put a fake HOME below TMPDIR, and it stays deletable below the root.
_a1_fx_forbidden() {
  _a1_fx_forbidden_basic "${1:-}" && return 0
  _a1_fx_real_home_or_above "$1"
}

# _a1_fx_marker_ok — 0 when the own root carries a marker with the own pid and root path.
_a1_fx_marker_ok() {
  local m="${A1_FX_ROOT:-}/.a1-fx-root" l mp="" mr=""
  [[ -n "${A1_FX_ROOT:-}" && "${A1_FX_ROOT_PID:-}" == "$$" && -f "$m" && ! -L "$m" ]] || return 1
  while IFS= read -r l || [[ -n "$l" ]]; do
    case "$l" in pid=*) mp="${l#pid=}" ;; root=*) mr="${l#root=}" ;; esac
  done < "$m"
  [[ "$mp" == "$$" && "$mr" == "$A1_FX_ROOT" ]]
}

# _a1_fx_top_level — 0 only in the top-level shell (the marker pid is the same inside a ( subshell )).
# BASHPID (bash 4+) must also equal $$; bash 3.2 has no BASHPID, there BASH_SUBSHELL alone decides.
_a1_fx_top_level() { [[ "${BASH_SUBSHELL:-0}" -eq 0 && "${BASHPID:-$$}" == "$$" ]]; }

# _a1_fx_below_root <canonical-path> [root] — 0 when the path lies strictly below the root (default: the own root).
_a1_fx_below_root() {
  local r="${2:-${A1_FX_ROOT:-}}"
  [[ -n "$r" ]] || return 1
  case "${1:-}" in "$r"/?*) return 0 ;; esac
  return 1
}

# _a1_fx_ppid <pid> — the parent pid of a process, nothing when unknown. Linux: /proc/<pid>/stat (the name field may hold
# spaces and parentheses: everything up to the LAST ") " is skipped, then state and ppid follow); elsewhere (macOS) ps.
_a1_fx_ppid() {
  local s _st pp
  if [[ -r "/proc/$1/stat" ]]; then
    s="$(cat "/proc/$1/stat" 2>/dev/null)" || return 1
    s="${s##*) }"
    read -r _st pp _ <<< "$s"
    printf '%s' "$pp"
  else
    ps -o ppid= -p "$1" 2>/dev/null | tr -d ' '
  fi
}

# _a1_fx_is_ancestor <pid> — 0 when <pid> is a live process in the parent chain of this shell (depth limit 64, stops at pid 1/0).
_a1_fx_is_ancestor() {
  local want="${1:-}" p="$$" n=0
  [[ "$want" =~ ^[0-9]+$ && "$want" -gt 1 ]] || return 1
  kill -0 "$want" 2>/dev/null || return 1
  while [[ "$n" -lt 64 ]]; do
    p="$(_a1_fx_ppid "$p")"
    [[ "$p" =~ ^[0-9]+$ ]] || return 1
    [[ "$p" -gt 1 ]] || return 1
    [[ "$p" == "$want" ]] && return 0
    n=$((n + 1))
  done
  return 1
}

# _a1_fx_inherit_ok — 0 when this process may delete below its PARENT's root (opt-in via a1_fx_child_env): the variables
# are set, the root carries a marker with exactly that pid and root, the root has the guard's shape and is not protected,
# and the marker pid is a LIVE ANCESTOR of this process. The variables alone never suffice.
_a1_fx_inherit_ok() {
  local r="${A1_FX_PARENT_ROOT:-}" pid="${A1_FX_PARENT_PID:-}" m l mp="" mr=""
  [[ -n "$r" && "$pid" =~ ^[0-9]+$ && "$pid" != "$$" ]] || return 1
  m="$r/.a1-fx-root"
  [[ -d "$r" && ! -L "$r" && -f "$m" && ! -L "$m" ]] || return 1
  while IFS= read -r l || [[ -n "$l" ]]; do
    case "$l" in pid=*) mp="${l#pid=}" ;; root=*) mr="${l#root=}" ;; esac
  done < "$m"
  [[ "$mp" == "$pid" && "$mr" == "$r" ]] || return 1
  case "$r" in */a1-fx-root.?*) ;; *) return 1 ;; esac
  [[ "$(_a1_fx_real_dir "$r")" == "$r" ]] || return 1
  if [[ -z "${A1_FX_REAL_HOME:-}" ]]; then   # a child that did not source this file: ask the account database itself
    A1_FX_REAL_HOME="$(_a1_fx_passwd_home)"; A1_FX_REAL_HOME_PHYS="$(_a1_fx_real_dir "$A1_FX_REAL_HOME")" || A1_FX_REAL_HOME_PHYS=""
  fi
  _a1_fx_forbidden "$r" && return 1
  _a1_fx_is_ancestor "$pid"
}

# a1_fx_child_env — opt-in for child processes: exports the own root and pid so that a child (bash -c, a script, node) may
# delete below THIS root. Only the owning process may call it. The child still has to prove that the pid is a live ancestor.
a1_fx_child_env() {
  _a1_fx_marker_ok || a1_fx_die "a1_fx_child_env: no active guard in this process (only the owner may hand its root to children)"
  A1_FX_PARENT_ROOT="$A1_FX_ROOT"; A1_FX_PARENT_PID="$$"
  export A1_FX_PARENT_ROOT A1_FX_PARENT_PID
}

# ---- root creation (every failure aborts the caller with exit 2, nothing is deleted)
A1_FX_REAL_HOME="$(_a1_fx_passwd_home)"
A1_FX_REAL_HOME_PHYS="$(_a1_fx_real_dir "$A1_FX_REAL_HOME")" || A1_FX_REAL_HOME_PHYS=""
[[ -n "$A1_FX_REAL_HOME" ]] || a1_fx_die "cannot determine the real home directory"
a1_fx_base="${TMPDIR:-/tmp}"
case "$a1_fx_base" in /*) ;; *) a1_fx_die "TMPDIR is not an absolute path: '$a1_fx_base'" ;; esac
[[ -d "$a1_fx_base" && -w "$a1_fx_base" ]] || a1_fx_die "TMPDIR is not a writable directory: '$a1_fx_base'"
a1_fx_base="$(_a1_fx_real_dir "$a1_fx_base")" || a1_fx_die "realpath of TMPDIR failed"
_a1_fx_forbidden "$a1_fx_base" && a1_fx_die "TMPDIR resolves to '$a1_fx_base' (empty, /, an account dir, the real home or an ancestor of it): refusing"

A1_FX_ROOT="$(mktemp -d "$a1_fx_base/a1-fx-root.XXXXXX")" || a1_fx_die "mktemp for the suite root failed"
[[ -n "$A1_FX_ROOT" && -d "$A1_FX_ROOT" && ! -L "$A1_FX_ROOT" ]] || a1_fx_die "suite root is empty, not a directory or a symlink: '$A1_FX_ROOT'"
a1_fx_raw_root="$A1_FX_ROOT"
A1_FX_ROOT="$(_a1_fx_real_dir "$A1_FX_ROOT")" || a1_fx_die "realpath of the suite root failed"
case "$A1_FX_ROOT" in
  "$a1_fx_base"/a1-fx-root.?*) ;;
  *) a1_fx_die "suite root '$a1_fx_raw_root' does not resolve directly below '$a1_fx_base'" ;;
esac
case "${A1_FX_ROOT#"$a1_fx_base"/}" in */*) a1_fx_die "suite root '$A1_FX_ROOT' is not a direct child of '$a1_fx_base'" ;; esac
_a1_fx_forbidden "$A1_FX_ROOT" && a1_fx_die "suite root '$A1_FX_ROOT' is protected (real home, an ancestor of it or an account dir)"
# A fresh root is empty and carries no marker (a hostile mktemp may hand back an existing dir): never adopt it.
[[ -z "$(ls -A "$A1_FX_ROOT" 2>/dev/null)" ]] || a1_fx_die "suite root '$A1_FX_ROOT' is not empty: refusing to adopt an existing directory"
A1_FX_ROOT_PID="$$"
( set -C; printf 'pid=%s\nroot=%s\n' "$$" "$A1_FX_ROOT" > "$A1_FX_ROOT/.a1-fx-root" ) 2>/dev/null || a1_fx_die "cannot write the root marker in '$A1_FX_ROOT' (noclobber)"
unset a1_fx_base a1_fx_raw_root

# _a1_fx_make_writable <path> — suites plant read-only and mode-000 dirs: restore permissions with find (chmod -R
# cannot enter a mode-000 dir). Every step is `|| true`: a failing chmod must never stop the rm under `set -e`.
_a1_fx_make_writable() {
  # Only a real (non-symlink) path, never across a mount point (-xdev), no link is followed (-P): a chmod through a link would
  # change a path outside the tree that is about to be deleted. Best effort: the delete itself decides.
  [[ -e "$1" && ! -L "$1" ]] || return 0
  find -P "$1" -xdev -type d -exec chmod u+rwx -- {} + 2>/dev/null || true
  find -P "$1" -xdev -type f -exec chmod u+w -- {} + 2>/dev/null || true
}

# a1_fx_rm_tree <path> — delete a tree. Allowed only when the physical path lies strictly below the own root,
# the root marker holds the own pid. Anything else: exit 2, nothing
# deleted. A path that does not exist (below the root) is a no-op. A symlink is removed as a link, never followed.
a1_fx_rm_tree() {
  local p="${1:-}" c own=0 inh=0
  # exactly one path: an unquoted glob that expands to several paths (or to none) must not delete only the first of them silently
  [[ $# -eq 1 ]] || a1_fx_die "a1_fx_rm_tree: needs exactly one path, got $# (quote the path; loop over a glob)"
  # A subshell of the owning process ( ... ), $(...) is allowed: $$ is the pid of the top-level shell there, the same as the
  # marker pid. A child process (bash -c, a script) has another $$: it is refused (exit 2) unless the owner opted in with
  # a1_fx_child_env AND the owner is a live ancestor of the child (_a1_fx_inherit_ok); then its root is accepted as well.
  _a1_fx_marker_ok && own=1
  _a1_fx_inherit_ok && inh=1
  [[ "$own" -eq 1 || "$inh" -eq 1 ]] || a1_fx_die "a1_fx_rm_tree: no active guard (root marker missing or foreign pid)"
  [[ -n "$p" ]] || a1_fx_die "a1_fx_rm_tree: empty path"
  c="$(_a1_fx_canon "$p")" || a1_fx_die "a1_fx_rm_tree: cannot resolve '$p'"
  _a1_fx_forbidden "$c" && a1_fx_die "a1_fx_rm_tree: refusing protected path '$c' (empty, /, account dir, real home or an ancestor)"
  # the marker of a root is never a target: without it the root would no longer be guarded
  [[ "$own" -eq 1 && "$c" == "$A1_FX_ROOT/.a1-fx-root" ]] && a1_fx_die "a1_fx_rm_tree: refusing the root marker '$c'"
  [[ "$inh" -eq 1 && "$c" == "$A1_FX_PARENT_ROOT/.a1-fx-root" ]] && a1_fx_die "a1_fx_rm_tree: refusing the root marker '$c'"
  if [[ "$own" -eq 1 ]] && _a1_fx_below_root "$c"; then :
  elif [[ "$inh" -eq 1 ]] && _a1_fx_below_root "$c" "$A1_FX_PARENT_ROOT"; then :
  else a1_fx_die "a1_fx_rm_tree: '$p' (-> '$c') is not strictly below the suite root '${A1_FX_ROOT:-}'"; fi
  [[ -e "$c" || -L "$c" ]] || return 0
  _a1_fx_make_writable "$c"
  rm -rf -- "$c" || true
  [[ ! -e "$c" && ! -L "$c" ]] || a1_fx_die "a1_fx_rm_tree: '$c' could not be removed"
  return 0
}

# a1_fx_cleanup — remove the suite root (EXIT trap). Same checks as a1_fx_rm_tree, but silent: a root without
# marker, with a foreign pid, or called from a subshell is left untouched (return 0, never fails the trap).
a1_fx_cleanup() {
  [[ -n "${A1_FX_ROOT:-}" && "${A1_FX_ROOT_PID:-}" == "$$" ]] || return 0
  _a1_fx_top_level || return 0
  [[ -d "$A1_FX_ROOT" && ! -L "$A1_FX_ROOT" ]] || return 0
  _a1_fx_marker_ok || return 0
  case "$A1_FX_ROOT" in */a1-fx-root.?*) ;; *) return 0 ;; esac
  [[ "$(_a1_fx_real_dir "$A1_FX_ROOT")" == "$A1_FX_ROOT" ]] || return 0
  _a1_fx_forbidden "$A1_FX_ROOT" && return 0
  _a1_fx_make_writable "$A1_FX_ROOT"
  rm -rf -- "$A1_FX_ROOT" || true
  return 0
}

# a1_fx_require_guard — exit 2 unless this process owns an active guard (sourced, marker with the own pid).
a1_fx_require_guard() {
  _a1_fx_marker_ok || a1_fx_die "a1_fx_require_guard: no active guard in this process"
  [[ -d "$A1_FX_ROOT" ]] || a1_fx_die "a1_fx_require_guard: suite root is gone"
}

# a1_fx_require_sandbox — destructive tests call it first: exit 2 unless the outer sandbox set A1_OUTER_SANDBOX=1.
a1_fx_require_sandbox() {
  [[ "${A1_OUTER_SANDBOX:-}" == "1" ]] || a1_fx_die "a1_fx_require_sandbox: A1_OUTER_SANDBOX is not 1; refusing to run a destructive test outside the outer sandbox"
}

# _a1_fx_mk_result <kind> <label> <raw> — validate what mktemp printed; prints the physical result path.
# The result must resolve strictly below the own root (never trust mktemp): else exit 2.
_a1_fx_mk_result() {
  local kind="$1" label="$2" raw="$3" c
  [[ -n "$raw" ]] || a1_fx_die "$kind $label: mktemp printed nothing"
  [[ ! -L "$raw" ]] || a1_fx_die "$kind $label: mktemp result '$raw' is a symlink"
  c="$(_a1_fx_canon "$raw")" || a1_fx_die "$kind $label: cannot resolve '$raw'"
  _a1_fx_forbidden "$c" && a1_fx_die "$kind $label: mktemp result '$c' is protected (empty, /, account dir, real home or an ancestor)"
  _a1_fx_below_root "$c" || a1_fx_die "$kind $label: mktemp result '$raw' (-> '$c') is not strictly below the suite root '$A1_FX_ROOT'"
  printf '%s\n' "$c"
}

# mk_workdir <VAR> <label> — sets VAR (printf -v, no subshell) to a fresh real dir below the suite root.
mk_workdir() {
  local __var="$1" __label="${2:-w}" __d __c
  [[ -n "$__var" ]] || a1_fx_die "mk_workdir: variable name missing"
  [[ -n "${A1_FX_ROOT:-}" && -d "$A1_FX_ROOT" ]] || a1_fx_die "mk_workdir: suite root is gone"
  __label="${__label//[^A-Za-z0-9._-]/_}"
  __d="$(mktemp -d "$A1_FX_ROOT/${__label}.XXXXXX")" || a1_fx_die "mk_workdir $__label: mktemp failed"
  __c="$(_a1_fx_mk_result mk_workdir "$__label" "$__d")" || exit 2
  [[ -d "$__c" ]] || a1_fx_die "mk_workdir $__label: no directory"
  printf -v "$__var" '%s' "$__c"
}

# mk_tmpfile <VAR> <label> — like mk_workdir, for an empty file.
mk_tmpfile() {
  local __var="$1" __label="${2:-f}" __f __c
  [[ -n "$__var" ]] || a1_fx_die "mk_tmpfile: variable name missing"
  [[ -n "${A1_FX_ROOT:-}" && -d "$A1_FX_ROOT" ]] || a1_fx_die "mk_tmpfile: suite root is gone"
  __label="${__label//[^A-Za-z0-9._-]/_}"
  __f="$(mktemp "$A1_FX_ROOT/${__label}.XXXXXX")" || a1_fx_die "mk_tmpfile $__label: mktemp failed"
  __c="$(_a1_fx_mk_result mk_tmpfile "$__label" "$__f")" || exit 2
  [[ -f "$__c" ]] || a1_fx_die "mk_tmpfile $__label: no file"
  printf -v "$__var" '%s' "$__c"
}

# Keep this checkout's gate log clean: gate CLI calls made from the repo cwd would otherwise append
# fake runs to .a1/phases/<scope>/gate-log.jsonl (fix test-gate-log-leak). Temp git repos made by suites
# have other toplevels and keep real logging. Unset when tmp.sh is not inside a git tree.
a1_fx_src_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P)" || a1_fx_src_dir=""
if [[ -n "$a1_fx_src_dir" ]]; then
  a1_fx_top="$(git -C "$a1_fx_src_dir" rev-parse --show-toplevel 2>/dev/null)" || a1_fx_top=""
  if [[ -n "$a1_fx_top" && -d "$a1_fx_top" ]]; then
    # Fixture-only, honoured solely in the tools' own checkout. Hooks and skills must never source this file.
    A1_GATE_LOG_SKIP_ROOT="$a1_fx_top"
    export A1_GATE_LOG_SKIP_ROOT
  fi
fi
unset a1_fx_src_dir a1_fx_top

# Install the EXIT trap only if the suite has none (never clobber).
if [[ -z "$(trap -p EXIT)" ]]; then
  trap 'a1_fx_cleanup' EXIT
fi
