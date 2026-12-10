#!/usr/bin/env bash
# outer-sandbox.sh <worktree> -- <command...>
#
# Runs <command> inside bwrap (read-only root, tmpfs over /home, /tmp and /run, cleared environment) under a
# systemd user scope. Linux only (bwrap, systemd-run, GNU coreutils). Spec 037, FR-015..FR-025.
#
# The script owns one private run dir (mode 700, directly below its base dir) and removes it on every way out
# (normal end, failure, time-cap kill, SIGINT/SIGTERM/SIGHUP) with a guarded removal in the style of ai-harness
# testlib/safe-tmp.sh t_rm_tree. A removal the guard refuses is reported and never forced.
#
# Sourcing this file defines the functions only (the tests call osbx_rm_run_dir directly); it runs main
# only when executed.
#
# Options between the worktree and the `--`: --ro-path <dir> (repeatable), a read-only bind (spec 043 FR-008); --config-ref <commit>, the
# commit that .a1/verify.json (key outer_sandbox: network, tmp_prefixes) is read from instead of the merge-base (spec 043 FR-009..FR-011).
#
# Exit codes: the command's own status; 97 setup failure; 99 no usable sandbox; 96 cleanup refused (the
# leftover run dir is named on stderr); 95 the git state of the worktree is not trustworthy (a pointer file, gitlink or
# nested .git entry changed during the run, or a directory cannot be scanned; the path is named on stderr); 128+N when the
# script itself got signal N.

OSBX_MARKER=.a1-outer-run   # lives in <run dir>/meta, which is never bound into the sandbox
OSBX_META=meta
OSBX_EXIT_CLEANUP=96
OSBX_EXIT_SETUP=97
OSBX_EXIT_NOSANDBOX=99
OSBX_EXIT_INTEGRITY=95
OSBX_KILL_GRACE_SECS=10
OSBX_RESOLVE_DIR=/run/systemd/resolve   # DNS stub of systemd-resolved; bound only while the network is on (spec 043 FR-012)
OSBX_NET=off     # "on" only when the trusted config or A1_OUTER_NETWORK=1 asked for it (osbx_net_decide)
OSBX_CONFIG_REF=""    # --config-ref: the commit the config is read from (empty: the merge-base of HEAD and the default branch)
OSBX_CFG_NET=off      # outer_sandbox.network of the trusted config
OSBX_CFG_PREFIXES=()  # outer_sandbox.tmp_prefixes of the trusted config (shape checked, not yet the file system)
OSBX_PFX_DIRS=()      # "<per-run dir>|<dev:inode>|<prefix>" of every per-run prefix dir this process created: the only ones it may remove
OSBX_TMPDIR=""        # TMPDIR inside the sandbox when a prefix is declared (below the first one); empty: <run dir>/tmp
OSBX_C=""             # the canonical path osbx_rm_pre checked

OSBX_BASE=""     # canonical base dir (set by osbx_main, read by the removal guard)
OSBX_RUN=""      # the run dir this process created and must remove
OSBX_CHILD=""    # pid of the running sandbox
OSBX_KILLER=""   # pid of the grace-period killer after a signal
OSBX_SIG=""      # number of the signal that reached this script
OSBX_PENDING=""  # number of a signal that arrived while the start was deferred (run dir creation .. sandbox start)

osbx_err() { echo "outer-sandbox: $*" >&2; }
osbx_canon() { realpath -m -- "$1" 2>/dev/null; }
osbx_passwd_home() { getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6; }

# 0 when $1 (canonical) is HOME (the environment's or the passwd entry's) or an ancestor of it.
osbx_home_or_above() {
  local p=$1 h
  for h in "${HOME:-}" "$(osbx_passwd_home)"; do
    [ -n "$h" ] || continue
    h=$(osbx_canon "$h"); [ -n "$h" ] || continue
    case "$h/" in "$p/"*) return 0;; esac
  done
  return 1
}

# 0 when $1 (canonical) is a system directory by name.
osbx_system_dir() {
  case "$1" in
    ""|/|/bin|/boot|/dev|/etc|/home|/lib|/lib32|/lib64|/media|/mnt|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|/var/tmp|/var/lib|/var/log) return 0;;
  esac
  return 1
}

# 0 when the directory $1 (a HOME) must be hidden by a tmpfs inside the sandbox: it exists, is absolute, is not a
# system directory and does not lie below a directory that is hidden anyway (/home, /tmp, /var/tmp, /run).
osbx_hide_home() {
  local h=$1
  case "$h" in /*) ;; *) return 1;; esac
  [ -d "$h" ] || return 1
  osbx_system_dir "$h" && return 1
  case "$h/" in /home/*|/tmp/*|/run/*) return 1;; esac
  if osbx_tmpfs_vartmp; then case "$h/" in /var/tmp/*) return 1;; esac; fi   # below /var/tmp only hidden when that tmpfs is made
  return 0
}

# 0 when /var/tmp is a real directory, so that a tmpfs can be laid over it.
osbx_tmpfs_vartmp() { [ -d /var/tmp ] && [ ! -L /var/tmp ]; }

# 0 when $1 (canonical) must never be removed or used as a base; the reason is left in OSBX_WHY.
osbx_forbidden() {
  OSBX_WHY=""
  if osbx_system_dir "$1"; then OSBX_WHY="protected path"; return 0; fi
  if osbx_home_or_above "$1"; then OSBX_WHY="protected path (HOME or an ancestor of HOME)"; return 0; fi
  return 1
}

osbx_refuse() { osbx_err "refusing to remove '$1': $2"; return 1; }

# osbx_rm_pre PATH: the checks both removals share: absolute, not a symlink, canonical, not protected. Sets OSBX_C to the canonical path.
osbx_rm_pre() {
  local p=${1:-} c
  [ -n "$p" ] || { osbx_refuse "" "empty path"; return 1; }
  case "$p" in /*) ;; *) osbx_refuse "$p" "not an absolute path"; return 1;; esac
  if [ -L "$p" ]; then osbx_refuse "$p" "it is a symlink"; return 1; fi
  c=$(osbx_canon "$p")
  [ -n "$c" ] || { osbx_refuse "$p" "cannot resolve it"; return 1; }
  if osbx_forbidden "$c"; then osbx_refuse "$p" "$OSBX_WHY"; return 1; fi
  [ "$c" = "$p" ] || { osbx_refuse "$p" "not canonical (resolves to '$c')"; return 1; }
  OSBX_C=$c
}

# osbx_wipe DIR: the one recursive removal of this script (DIR passed the guards of its caller). The sandboxed command may have made
# read-only or mode-000 dirs: restore access first, one chmod per directory before find reads it (never follows symlinks).
osbx_wipe() {
  find "$1" -type d -exec chmod u+rwx {} \; 2>/dev/null || true
  rm -rf --one-file-system -- "$1" || { osbx_err "removal of '$1' failed"; return 1; }
  [ ! -e "$1" ] || { osbx_err "'$1' is still there after removal"; return 1; }
  return 0
}

# osbx_rm_run_dir PATH: removes PATH only if it is a run dir this script could have made: absolute, not a
# symlink, canonical, not protected, directly below $OSBX_BASE, named run.XXXXXX, owned by the caller and
# carrying the marker file. Anything else: reason on stderr, return 1, nothing removed.
osbx_rm_run_dir() {
  local p=${1:-} c name parent
  osbx_rm_pre "$p" || return 1; c=$OSBX_C
  [ -n "$OSBX_BASE" ] || { osbx_refuse "$p" "no base dir is set"; return 1; }
  if osbx_forbidden "$OSBX_BASE"; then osbx_refuse "$p" "the base dir '$OSBX_BASE' is a $OSBX_WHY"; return 1; fi
  parent=${c%/*}; name=${c##*/}
  [ "$parent" = "$OSBX_BASE" ] || { osbx_refuse "$p" "not directly below the base dir '$OSBX_BASE'"; return 1; }
  case "$name" in
    run.??????) case "${name#run.}" in *[!A-Za-z0-9]*) osbx_refuse "$p" "name is not a run dir name"; return 1;; esac;;
    *) osbx_refuse "$p" "name is not a run dir name (run.XXXXXX)"; return 1;;
  esac
  [ -e "$c" ] || return 0
  [ -d "$c" ] || { osbx_refuse "$p" "not a directory"; return 1; }
  [ -f "$c/$OSBX_META/$OSBX_MARKER" ] || { osbx_refuse "$p" "no marker file ($OSBX_META/$OSBX_MARKER) in it"; return 1; }
  [ "$(stat -c %u -- "$c" 2>/dev/null)" = "$(id -u)" ] || { osbx_refuse "$p" "not owned by this user"; return 1; }
  osbx_wipe "$c"
}

# osbx_rm_prefix_dir DIR: the guarded removal of a per-run prefix dir (spec 043 FR-009): DIR must be one this process created (registered with
# its device and inode), absolute, no symlink anywhere in the path, canonical, not protected, directly below its registered prefix, named
# a1-outer-<runid>, still the same directory and owned by the caller. Anything else: reason on stderr, return 1, nothing removed.
osbx_rm_prefix_dir() {
  local d=${1:-} e rec="" ino pfx c
  for e in ${OSBX_PFX_DIRS[@]+"${OSBX_PFX_DIRS[@]}"}; do [ "${e%%|*}" = "$d" ] && rec=$e; done
  [ -n "$rec" ] || { osbx_refuse "$d" "not a per-run dir this process created"; return 1; }
  ino=${rec#*|}; pfx=${ino#*|}; ino=${ino%%|*}
  osbx_rm_pre "$d" || return 1; c=$OSBX_C
  [ "${c%/*}" = "$pfx" ] || { osbx_refuse "$d" "not directly below its prefix '$pfx'"; return 1; }
  case "${c##*/}" in a1-outer-??????) ;; *) osbx_refuse "$d" "name is not a1-outer-<runid>"; return 1;; esac
  [ -e "$c" ] || return 0
  [ -d "$c" ] || { osbx_refuse "$d" "not a directory"; return 1; }
  [ "$(stat -c %d:%i -- "$c" 2>/dev/null)" = "$ino" ] || { osbx_refuse "$d" "not the directory this run created (device and inode differ)"; return 1; }
  [ "$(stat -c %u -- "$c" 2>/dev/null)" = "$(id -u)" ] || { osbx_refuse "$d" "not owned by this user"; return 1; }
  osbx_wipe "$c"
}

# osbx_pointer_files WT GITDIR: the git pointer files that sandboxed code must not change, one per line.
# They decide WHICH git dir and config a later `git status` outside the sandbox uses (core.fsmonitor there
# is code execution): <wt>/.git when it is a file (linked worktree, submodule), and in a linked worktree
# <gitdir>/commondir, <gitdir>/gitdir and <gitdir>/config.worktree (listed even when absent: a creation counts).
osbx_pointer_files() {
  local wt=$1 gitdir=$2 common=$3
  [ -f "$wt/.git" ] && printf '%s\n' "$wt/.git"
  if [ "$gitdir" != "$common" ]; then
    printf '%s\n' "$gitdir/commondir" "$gitdir/gitdir" "$gitdir/config.worktree"
  fi
  return 0
}

# osbx_q TEXT: TEXT escaped by printf %q, so a file name with a newline or other control characters is ONE printable line in
# fingerprints and messages.
osbx_q() { printf '%q' "$1"; }

# osbx_clean TEXT: TEXT with every byte outside printable ASCII replaced by '?' (for text that is not ours, e.g. find's stderr).
osbx_clean() { printf '%s' "$1" | LC_ALL=C tr -c '[:print:]' '?'; }

# osbx_fp1 PATH: one fingerprint line by lstat: "<sha256> <path>" (regular file), "LINK <target> <path>" (symlink, dangling
# or not: never followed), "OTHER <path>" (directory, device ...) or "ABSENT <path>". Paths and targets are %q-escaped.
osbx_fp1() {
  local q; q=$(osbx_q "$1")
  if [ -L "$1" ]; then printf 'LINK %s %s\n' "$(osbx_q "$(readlink -- "$1")")" "$q"
  elif [ -f "$1" ]; then printf '%s %s\n' "$(sha256sum -- "$1" | cut -d' ' -f1)" "$q"
  elif [ -e "$1" ]; then printf 'OTHER %s\n' "$q"
  else printf 'ABSENT %s\n' "$q"; fi
}

# The environment every host-side git call runs under (spec 043 FR-007; the sec043 clean-filter class): no global or system config, no
# system attributes, no replace objects, no lazy fetch from a promisor remote, no optional locks, no prompt. Inherited GIT_* variables are
# removed first (a GIT_DIR from the caller would redirect git).
OSBX_GIT_PINS=(GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ATTR_NOSYSTEM=1 GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1 GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0)
OSBX_ATTR=""     # id of the empty tree (set by osbx_main before the first call that needs it): attributes are read from it, never from the worktree
OSBX_COMMON=""   # the common git dir, canonical, taken before the start (the pin for GIT_COMMON_DIR)

# osbx_git_run [NAME=value ...] -- GIT-ARGS...: git under the pinned environment, with the option pins (no optional locks, no fsmonitor,
# attributes from the empty tree). The NAME=value words (before the `--`) are added to the environment (the git dir pins).
osbx_git_run() {
  local env_args=() v
  for v in $(compgen -e | grep '^GIT_'); do env_args+=(-u "$v"); done
  while [ $# -gt 0 ] && [ "$1" != -- ]; do env_args+=("$1"); shift; done
  [ $# -gt 0 ] && shift
  env ${env_args[@]+"${env_args[@]}"} "${OSBX_GIT_PINS[@]}" git --no-optional-locks -c core.fsmonitor= ${OSBX_ATTR:+"--attr-source=$OSBX_ATTR"} "$@"
}

# osbx_git_in WT GITDIR ARGS...: host git on the worktree with the git dir, common dir and work tree pinned from the state taken before the
# start (the .git pointer file is never followed, so a payload-written gitdir cannot be reached).
osbx_git_in() {
  local wt=$1 gd=$2; shift 2
  osbx_git_run GIT_DIR="$gd" GIT_COMMON_DIR="$OSBX_COMMON" GIT_WORK_TREE="$wt" -- "$@"
}

# osbx_gl_type PATH: lstat type of PATH with spaces as underscores ("directory", "regular_file", "symbolic_link"), or ABSENT.
# Looked up by NAME: a directory without read permission can still be named.
osbx_gl_type() { local t; t=$(stat -c %F -- "$1" 2>/dev/null) || t=ABSENT; printf '%s' "${t// /_}"; }

# osbx_gitlink_list WT GITDIR OUTFILE: writes the paths of the gitlinks (mode 160000 entries of the index, from git, not from the
# file system) NUL-separated to OUTFILE. Returns git's status.
osbx_gitlink_list() {
  local rec rc
  osbx_git_in "$1" "$2" ls-files -s -z >"$3.raw" 2>/dev/null; rc=$?
  : >"$3"
  while IFS= read -r -d '' rec; do
    case "$rec" in 160000\ *) printf '%s\0' "${rec#*$'\t'}" >>"$3";; esac
  done <"$3.raw"
  return $rc
}

# osbx_git_entry_fp E: fingerprint lines of one .git entry E: lstat type; for a directory also the listing and the hashes of
# its config, config.worktree, HEAD, commondir and gitdir. No recursion, nothing of it is executed.
osbx_git_entry_fp() {
  local e=$1 f
  if [ -d "$e" ] && [ ! -L "$e" ]; then
    printf 'DIR %s %s\n' "$(osbx_q "$e")" "$(LC_ALL=C ls -A -b -- "$e" 2>/dev/null | tr '\n' ' ')"
    for f in config config.worktree HEAD commondir gitdir; do osbx_fp1 "$e/$f"; done
  else
    osbx_fp1 "$e"
  fi
}

# osbx_finderr_lines ERRFILE RC: one FINDERR line per stderr line of find (cleaned), FINDFAIL when find failed.
osbx_finderr_lines() {
  local l
  while IFS= read -r l; do printf 'FINDERR %s\n' "$(osbx_clean "$l")"; done <"$1"
  [ "$2" -eq 0 ] || printf 'FINDFAIL rc=%s\n' "$2"
}

# osbx_unreadable_dirs WT: UNREADABLE lines for every directory below (and including) WT that the caller cannot list or enter
# (access(2) based: -readable, -executable). Such a directory hides what is inside it from a later scan.
osbx_unreadable_dirs() {
  local d
  while IFS= read -r -d '' d; do printf 'UNREADABLE %s\n' "$(osbx_q "$d")"; done \
    < <(LC_ALL=C find "$1" -type d \( ! -readable -o ! -executable \) -print0 2>/dev/null)
}

# osbx_nested_fp_raw WT GITDIR: what a later host `git status` over this worktree would descend into besides the worktree's own
# .git. (1) every gitlink of the index (mode 160000), its type by name and its <path>/.git entry by name (works on a directory
# that cannot be listed); (2) every .git entry below WT found by find (NUL-separated); (3) every unreadable or untraversable
# directory; (4) what find or git reported on stderr. The OSBX_RUN meta dir holds the work files (never bound into the sandbox).
osbx_nested_fp_raw() {
  local wt=$1 gd=$2 m="$OSBX_RUN/$OSBX_META" p e frc
  osbx_gitlink_list "$wt" "$gd" "$m/gitlinks.list" || printf 'INSPECT_FAILED git ls-files\n'
  while IFS= read -r -d '' p; do
    printf 'GITLINK %s %s\n' "$(osbx_q "$p")" "$(osbx_gl_type "$wt/$p")"
    osbx_git_entry_fp "$wt/$p/.git"
  done <"$m/gitlinks.list"
  LC_ALL=C find "$wt" -name .git -prune -print0 >"$m/nested.list" 2>"$m/nested.err"; frc=$?
  while IFS= read -r -d '' e; do
    [ "$e" = "$wt/.git" ] || osbx_git_entry_fp "$e"
  done <"$m/nested.list"
  [ "$frc" -eq 0 ] && [ ! -s "$m/nested.err" ] || osbx_finderr_lines "$m/nested.err" "$frc"
  osbx_unreadable_dirs "$wt"
}

# osbx_nested_fp WT GITDIR: the lines of osbx_nested_fp_raw in a fixed byte order (find and git list in directory order).
osbx_nested_fp() { osbx_nested_fp_raw "$@" | LC_ALL=C sort -u; }

# osbx_bad_lines FP: the lines of a fingerprint that mean the worktree cannot be trusted whatever the baseline was.
osbx_bad_lines() { printf '%s\n' "$1" | grep -E '^(UNREADABLE|FINDERR|FINDFAIL|INSPECT_FAILED) '; return 0; }

# osbx_say LINE: one message line for one fingerprint line (the line is already %q-escaped or cleaned).
osbx_say() {
  case "$1" in
    UNREADABLE\ *) osbx_err "INTEGRITY: unreadable or untraversable directory ${1#UNREADABLE } (what it holds is hidden from the scan; a nested repository there could make git run code outside the sandbox)";;
    FINDERR\ *)    osbx_err "INTEGRITY: find reported: ${1#FINDERR }";;
    FINDFAIL\ *|INSPECT_FAILED\ *) osbx_err "INTEGRITY: the worktree could not be inspected completely: ${1#* }";;
    *)             osbx_err "INTEGRITY: nested git state changed by the sandboxed command: $1 (a gitlink or nested .git entry could make git run code outside the sandbox)";;
  esac
}

# osbx_check_nested BEFORE WT GITDIR: 0 when the nested fingerprint is unchanged and nothing in it is untrustworthy; else names
# every entry that is new, gone or different (and every untrustworthy one) on stderr and returns 1.
osbx_check_nested() {
  local before=$1 wt=$2 gd=$3 after l
  after=$(osbx_nested_fp "$wt" "$gd")
  [ "$after" = "$before" ] && [ -z "$(osbx_bad_lines "$after")" ] && return 0
  { printf '%s\n' "$after" | grep -vxFf <(printf '%s\n' "$before"); printf '%s\n' "$before" | grep -vxFf <(printf '%s\n' "$after"); osbx_bad_lines "$after"; } | LC_ALL=C sort -u | while IFS= read -r l; do
    [ -n "$l" ] && osbx_say "$l"
  done
  return 1
}

# osbx_nested_precheck BEFORE: 0 when the baseline taken before the start holds nothing untrustworthy (no unreadable directory,
# no find or git error); else names each such line and returns 1: the baseline of a tree that cannot be scanned proves nothing.
osbx_nested_precheck() {
  local l bad; bad=$(osbx_bad_lines "$1")
  [ -n "$bad" ] || return 0
  while IFS= read -r l; do osbx_say "$l"; done <<<"$bad"
  return 1
}

# osbx_check_pointers BEFORE FILE...: 0 when every file still has its fingerprint from BEFORE; else names each
# changed file on stderr and returns 1.
osbx_check_pointers() {
  local before=$1 f bad=0; shift
  for f in "$@"; do
    if ! printf '%s\n' "$before" | grep -qxF -- "$(osbx_fp1 "$f")"; then
      osbx_err "INTEGRITY: $(osbx_q "$f") was changed by the sandboxed command (a git pointer file; it could make git run code outside the sandbox)"
      bad=1
    fi
  done
  return $bad
}

OSBX_EXCLUDE_PATTERN='.a1/phases/*/gate-log.jsonl'

# osbx_ensure_exclude COMMON: appends the gate-log pattern to <common>/info/exclude (outside the sandbox, before it
# starts: inside, the common .git is read-only). Idempotent, touches nothing else; a failure is a note, not an abort.
osbx_ensure_exclude() {
  local file=$1/info/exclude
  if [ -f "$file" ] && grep -qxF -- "$OSBX_EXCLUDE_PATTERN" "$file" 2>/dev/null; then return 0; fi
  {
    mkdir -p -- "$1/info"
    if [ -s "$file" ] && [ -n "$(tail -c1 -- "$file")" ]; then printf '\n' >> "$file"; fi
    printf '%s\n' "$OSBX_EXCLUDE_PATTERN" >> "$file"
  } 2>/dev/null || osbx_err "note: could not add '$OSBX_EXCLUDE_PATTERN' to '$file'; gate lines are still written, the pattern is missing (git status may show the log)"
  return 0
}

osbx_help() {
  cat <<'HELP'
Usage: outer-sandbox.sh <worktree> [--ro-path <dir>]... [--config-ref <commit>] -- <command...>
       outer-sandbox.sh --help

--ro-path <dir> (repeatable) binds the existing, canonical, absolute directory <dir> READ-ONLY into the sandbox, after the tmpfs and the
worktree bind. The 043 runner passes the wrapper export ({wrapper_dir}) this way: the payload can neither patch the running wrapper nor
replace it. A path that is relative, missing, "/", or not canonical (a symlink or ".." in it) ends with exit 97 naming it.

Config and tmp prefixes (spec 043 FR-009..FR-011): the key outer_sandbox {required, tmp_prefixes, network} of .a1/verify.json is read from a git
object: the merge-base commit of HEAD and the default branch (origin/main, main, master), or the commit named by --config-ref <commit>; NEVER from
the worktree files (a change in the branch does not change its own run). No ref, no file or an unresolvable --config-ref: the defaults (network off,
no prefixes). An invalid shape is exit 97. For each tmp prefix (absolute, canonical) the script creates <prefix>/a1-outer-<runid> (mode 700), hides
the prefix by a tmpfs, binds ONLY that dir back writable, keeps the rest of the prefix read-only and removes the dir afterwards with the guarded
removal. TMPDIR is <first prefix>/a1-outer-<runid>/tmp (the other prefixes get a per-run dir of their own, bound the same way); without a prefix it is
<run dir>/tmp. A prefix that is not absolute or canonical, has '..' or a symlink in its path, is /, a system directory, /var/tmp, HOME or above or
below it, overlaps the worktree, a git dir, the base dir or another prefix, belongs to another user, is group or world writable, or is missing
without an existing parent that you own (parents are never created) ends with exit 97 naming it: there is no fallback to <run dir>/tmp. A missing
prefix is created (mode 700) and stays after the run.

Runs <command> in <worktree> inside bwrap (read-only root, tmpfs over /home, /tmp, /var/tmp and /run and over a
HOME outside /home, cleared
environment with an allowlist, HOME and TMPDIR in a private mode-700 run dir) under a systemd user
scope with a memory and a time cap. Only <worktree> is writable (its common .git is read-only).
The run dir is removed on every way out; a removal the guard refuses is reported and never forced.

Network (spec 043 FR-012, an amendment of spec 037: the hull no longer stays online): the sandbox has NO network by default
(bwrap --unshare-net: a private network namespace with a loopback of its own; the host's localhost services, its abstract unix
sockets and the outside are unreachable; /run/systemd/resolve is not bound). The network is on only when the trusted base config says
network "on" or the maintainer sets A1_OUTER_NETWORK=1 for that run; the script then prints one WARNING line naming the exposure.
Filesystem unix sockets of the host (D-Bus, docker, X11, ssh-agent) are hidden by the tmpfs over /run, /tmp, /var/tmp and /home;
a socket below the worktree or a declared prefix is the repo's own choice and stays reachable.

Install commands (npm ci|install|i|add|install-test, pnpm install|i|add, yarn (bare, install, add), bun install|i|add,
pip|pip3 install, python -m pip install, uv sync|add|pip install; also behind an env prefix and as the first words of sh|bash -c or -lc)
are refused with exit 97 only while the network is ON: they execute foreign code with a network. With the network off they run and
fail by themselves (nothing can be fetched). Dependencies must be fetched OUTSIDE the sandbox first. Only the first words are
inspected (not 'cd x && npm ci', not a script that runs npm, not npx, pnpm dlx, pnpm exec, yarn dlx, bunx, not
'env -S "..."', not 'sh -o option -c ...', not other tools): other ways to run foreign code are not detected and are the
caller's responsibility.

gh is OPT-IN: without A1_OUTER_GH=1 no gh config and no token is in the sandbox. With A1_OUTER_GH=1
the script binds ~/.config/gh read-only (so gh works for own, reviewed code, for example merge-check).
Known Issue: read-only does not stop reading: code in the sandbox can read the gh token. The script
prints one warning line when it does this. Never combine A1_OUTER_GH=1 with foreign code. gh needs the network: A1_OUTER_GH=1 with
the network off is refused with exit 97 (there is nothing to reach); the whole-merge-check mode needs A1_OUTER_GH=1 and A1_OUTER_NETWORK=1
together, with both warnings. The script never binds a token directory or the vault.

Git inside the sandbox is read-only: the common .git AND the whole per-worktree git dir (index, HEAD,
config.worktree ...) are bound read-only, so git add, git commit, git checkout and git stash do not work in the
sandboxed shell (accepted: a test run does not commit). Reading (status, diff, log, show, archive) works.
Before and after the run the script compares the git pointer files, the gitlinks (the mode-160000 entries of
the index, from git, each looked at BY NAME with its <path>/.git entry) and every .git entry below the worktree
other than <worktree>/.git; any new, removed, type-changed or changed one ends the run with exit 95 and is named
on stderr (one line per finding, file names with spaces or newlines are shell-escaped). Any directory below the
worktree that the caller cannot list or enter (chmod 0111, 000, 0444 ...) hides what it holds from that scan: it
is exit 95 as well, after the run, and also BEFORE the start (nothing is started, nothing is run); so is an error
reported by find or git. A worktree flagged 95 must get NO host git status (or any other host git command that
walks into submodules) before it is inspected by hand and cleaned up: a planted nested repository with
core.fsmonitor would run code outside the sandbox.

Known Issue: network ON. With A1_OUTER_NETWORK=1 (or network "on" in the config) a command in the sandbox shares the host's network:
it can reach localhost services and ABSTRACT unix sockets (they are not protected by the file system; for example an X11 server
started without -auth, seen on this host) and the outside. Use it only for own, reviewed code (merge-check with gh).
Host-side advice: start Xvnc/Xorg with -nolisten local and with -auth, and bind local services to
sockets with permissions, not to open abstract names.

Environment variables read:
  A1_OUTER_BASE     base dir for the run dirs (default /var/tmp/a1-outer-<uid>); must be owned by the
                    caller and not group/world writable
  A1_OUTER_NETWORK  1 = run WITH the host network (no --unshare-net, DNS bound, one WARNING line); exactly the value 1. The default
                    is no network. Needed for A1_OUTER_GH=1 (see Known Issue: network ON)
  A1_OUTER_OFFLINE  DEPRECATED (offline is the default now). 1 = no network, exactly the value 1, and it wins over A1_OUTER_NETWORK=1;
                    accepted with one deprecation note on stderr. Any other value changes nothing
  A1_OUTER_GH       1 = bind the gh config dir read-only (exactly the value 1; anything else = off); refused (97) with the network off
  A1_OUTER_GH_DIR   gh config dir to bind (default <passwd home>/.config/gh); bound only if it exists
  A1_TEST_MEM       memory cap (MemoryMax), digits with optional K, M, G or T (default 4G); swap is always 0
  A1_TEST_SECS      time cap in seconds (RuntimeMaxSec, default 1800)
  LANG              passed into the sandbox (default C.UTF-8)

Inside the sandbox only PATH, HOME, TMPDIR, LANG, A1_VAULT_ROOT, A1_GATE_LOG_LOCK_DIR and A1_OUTER_SANDBOX=1
are set. No GH_TOKEN or GITHUB_TOKEN is ever passed. A1_OUTER_SANDBOX is set inside only, never in the caller's
environment.

Host-side git (spec 043 FR-007): every git call the script makes outside the sandbox (before the start, and the gitlink listing after the
run) runs with no inherited GIT_* variable, no global or system config, no replace objects, no lazy fetch from a promisor remote, no
optional locks, core.fsmonitor empty, attributes read from the EMPTY tree (never from the worktree) and, once known, GIT_DIR,
GIT_COMMON_DIR and GIT_WORK_TREE pinned to the state taken before the start. A payload-written gitdir behind a changed .git file is never
followed. Residual: an attribute pin cannot stop a filter that the repo's own .git/info/attributes and .git/config already carry; inside the
sandbox those files are read-only, outside it only the caller can change them.

Gate log: the common .git stays read-only, so the lock of the gate log (gate-log.cjs) lives at
A1_GATE_LOG_LOCK_DIR=<run dir>/tmp/gate-log.lock.d, a path the script never creates itself (gate-log.cjs
makes it). Known limit: during a sandboxed run this lock does not exclude a writer outside the sandbox
on the same worktree gate log, nor a second sandboxed run on it (each has its own lock dir). A worktree
has one active writer.

Before the sandbox starts the script appends the pattern .a1/phases/*/gate-log.jsonl to
<common .git>/info/exclude if it is missing (gate-log.cjs cannot do it inside; nothing else is touched).

Exit codes: the command's own status; 97 usage or setup failure (also an invalid cap, a refused
install command while the network is on, A1_OUTER_GH=1 with the network off, a refused base dir, an invalid outer_sandbox or tmp prefix); 99 no usable sandbox (bwrap or systemd-run --user --scope
missing or failing its probe, nothing is run); 96 cleanup refused (the leftover run dir is named on
stderr; a refused cleanup wins over the command's status); 95 a git pointer file of the worktree
(<wt>/.git when it is a file, and in a linked worktree <gitdir>/commondir, <gitdir>/gitdir,
<gitdir>/config.worktree) differs after the run (bound read-only inside, fingerprinted by lstat before and
after), or a gitlink, a nested .git entry or an unreadable directory of the worktree changed or exists (see
above; the path is named on stderr; wins over the command's status); 128+N when the script got signal N.
HELP
}

# 0 when "$1" is a valid memory cap (digits, optional K/M/G/T, no leading zero, at most 12 digits).
osbx_valid_mem() {
  local n=${1%[KMGT]}
  case "$n" in ''|*[!0-9]*|0*) return 1;; esac
  [ "${#n}" -le 12 ]
}

# 0 when "$1" is a valid number of seconds (digits, no leading zero, at most 9 digits).
osbx_valid_secs() {
  case "$1" in ''|*[!0-9]*|0*) return 1;; esac
  [ "${#1}" -le 9 ]
}

# osbx_install_words WORDS...: 0 when the words start with a package install command (the first word may carry a
# path): npm ci|install|i|add|install-test|it|clean-install|ic, pnpm|bun install|i|add, yarn (bare, with only
# flags, install, add), pip|pip3 install, python[3] -m pip install, uv sync|add|pip install.
osbx_install_words() {
  local a=${1##*/} b=${2:-} c=${3:-} d=${4:-}
  case "$a" in
    npm) case "$b" in ci|install|i|add|install-test|it|clean-install|ic) return 0;; esac;;
    pnpm|bun) case "$b" in install|i|add) return 0;; esac;;
    yarn) case "$b" in ""|-*|install|add) return 0;; esac;;
    pip|pip3|pip3.*) [ "$b" = install ] && return 0;;
    python|python3|python3.*) [ "$b" = -m ] && case "$c" in pip|pip3) [ "$d" = install ] && return 0;; esac;;
    uv) case "$b" in sync|add) return 0;; pip) [ "$c" = install ] && return 0;; esac;;
  esac
  return 1
}

# osbx_is_install_cmd WORDS...: 0 when the command line is an install command: directly, behind an `env`
# prefix (options, NAME=value), or as the first words of `sh|bash|dash|zsh [-lc|-c|...] "<words>"` (nested up
# to 4 levels). Only the FIRST words are inspected: `cd x && npm ci` or a script that runs npm is not caught.
osbx_is_install_cmd() {
  local depth=0 w
  while [ "$depth" -lt 4 ]; do
    depth=$((depth + 1))
    while [ $# -gt 0 ]; do   # env prefix and NAME=value words
      case "$1" in
        [A-Za-z_]*=*) shift;;
        env|*/env) shift
          while [ $# -gt 0 ]; do
            case "$1" in
              -u|--unset|-C|--chdir|-S|--split-string) shift; [ $# -gt 0 ] && shift;;
              -*|[A-Za-z_]*=*) shift;;
              *) break;;
            esac
          done;;
        *) break;;
      esac
    done
    [ $# -gt 0 ] || return 1
    osbx_install_words "$@" && return 0
    case "${1##*/}" in
      sh|bash|dash|zsh)
        shift
        while [ $# -gt 0 ]; do
          case "$1" in
            --*) shift;;
            -*c*) shift; break;;      # -c, -lc, -ec ...: the next word is the command string
            -*) shift;;
            *) return 1;;
          esac
        done
        [ $# -gt 0 ] || return 1
        local IFS=$' \t\n'
        set -f; set -- $1; set +f;;
      *) return 1;;
    esac
  done
  return 1
}

# outer_config_network: "on" when the trusted config (outer_sandbox.network, read by osbx_cfg_load) asks for the network, else "off".
outer_config_network() { echo "$OSBX_CFG_NET"; }

# The shape of outer_sandbox as the hull checks it (stdin: the JSON text; stdout: "network <off|on>" and one "prefix <path>" per prefix; a
# violation: message on stderr, exit 3). The runner checks the same shape (verify-base.cjs checkOuterSandbox); the file system rules are the hull's.
OSBX_CFG_JS='const fail=(m)=>{console.error("outer_sandbox: "+m);process.exit(3)};let t="";process.stdin.on("data",(d)=>{t+=d}).on("end",()=>{
let c;try{c=JSON.parse(t)}catch(e){fail("the config is not valid JSON")}
const o=c!==null&&typeof c==="object"&&!Array.isArray(c)?c.outer_sandbox:undefined;if(o===undefined)return;
if(o===null||typeof o!=="object"||Array.isArray(o))fail("must be an object");
for(const k of Object.keys(o))if(!["required","tmp_prefixes","network"].includes(k))fail("unknown key "+JSON.stringify(k));
if(o.required!==undefined&&typeof o.required!=="boolean")fail("required must be a boolean");
const n=o.network===undefined?"off":o.network;if(n!=="off"&&n!=="on")fail("network must be \"off\" or \"on\"");
const p=o.tmp_prefixes===undefined?[]:o.tmp_prefixes;
if(!Array.isArray(p)||p.length>8||p.some((x)=>typeof x!=="string"||x===""||/[\0\n]/.test(x)))fail("tmp_prefixes must be an array of at most 8 non-empty strings");
console.log("network "+n);p.forEach((x)=>console.log("prefix "+x))});'

# osbx_cfg_ref WT GITDIR: prints the commit the config is read from: --config-ref, else the merge-base of HEAD and the default branch (the runner's
# candidates). Nothing printed = no trusted commit: the defaults apply. Never the worktree files (spec 043 FR-011).
osbx_cfg_ref() {
  local c sha
  if [ -n "$OSBX_CONFIG_REF" ]; then
    osbx_git_in "$1" "$2" rev-parse --verify --quiet "$OSBX_CONFIG_REF^{commit}" 2>/dev/null \
      || osbx_err "note: --config-ref '$OSBX_CONFIG_REF' does not resolve to a commit; the built-in defaults apply (network off, no tmp prefixes)"
    return 0
  fi
  for c in origin/main main master; do
    sha=$(osbx_git_in "$1" "$2" rev-parse --verify --quiet "$c^{commit}" 2>/dev/null) || continue
    osbx_git_in "$1" "$2" merge-base "$sha" HEAD 2>/dev/null; return 0
  done
}
# osbx_cfg_blob WT GITDIR SHA: .a1/verify.json at SHA as a git object (raw bytes, no filter), at most 1 MiB + 1 byte.
osbx_cfg_blob() { osbx_git_in "$1" "$2" cat-file blob "$3:.a1/verify.json" 2>/dev/null | head -c 1048577; }

# osbx_cfg_load WT GITDIR: reads outer_sandbox from the trusted commit into OSBX_CFG_NET and OSBX_CFG_PREFIXES. No ref, no file or no outer_sandbox:
# the defaults (network off, no prefixes). A config that is too big, or an invalid outer_sandbox: reason on stderr, return 1 (exit 97).
osbx_cfg_load() {
  local sha text out l
  OSBX_CFG_NET=off; OSBX_CFG_PREFIXES=()
  sha=$(osbx_cfg_ref "$1" "$2"); [ -n "$sha" ] || return 0
  text=$(osbx_cfg_blob "$1" "$2" "$sha")
  [ "${#text}" -le 1048576 ] || { osbx_err "refusing: .a1/verify.json at ${sha:0:12} is larger than 1 MiB"; return 1; }
  case "$text" in *outer_sandbox*|*\\*) ;; *) return 0;; esac   # no mention (a JSON escape could spell it): nothing to read, no node needed
  command -v node >/dev/null 2>&1 || { osbx_err "refusing: node is needed to read outer_sandbox from .a1/verify.json at ${sha:0:12} and was not found in PATH"; return 1; }
  out=$(printf '%s' "$text" | node -e "$OSBX_CFG_JS") || { osbx_err "refusing: .a1/verify.json at ${sha:0:12} holds an invalid outer_sandbox"; return 1; }
  while IFS= read -r l; do
    case "$l" in "network "*) OSBX_CFG_NET=${l#network };; "prefix "*) OSBX_CFG_PREFIXES+=("${l#prefix }");; esac
  done <<<"$out"
}

# 0 when the mode of $1 has a group or world write bit; 0 when A and B ($1, $2) are the same path or one lies below the other: osbx_disjoint is the opposite.
osbx_gw_writable() { local m; m=$(stat -c %a -- "$1" 2>/dev/null); case "${m%?}" in *[2367]) return 0;; esac; case "$m" in *[2367]) return 0;; esac; return 1; }
osbx_disjoint() { case "$1/" in "$2/"*) return 1;; esac; case "$2/" in "$1/"*) return 1;; esac; return 0; }
osbx_owned() { [ "$(stat -c %u -- "$1" 2>/dev/null)" = "$(id -u)" ]; }
osbx_pfx_no() { osbx_err "refusing tmp prefix '$1': $2"; return 1; }

OSBX_SYS_BELOW=(/bin /boot /dev /etc /lib /lib32 /lib64 /proc /root /run /sbin /sys /usr /var/lib /var/log)   # a prefix below these is refused (the exact names: osbx_system_dir)

# osbx_prefix_check PREFIX LABEL=PATH...: 0 when PREFIX may be a tmp prefix (spec 043 FR-010): absolute, no `..`, canonical, not /, no symlink in the
# chain, not a system directory (or below the system trees), not HOME or above or below it, disjoint from every LABEL=PATH (worktree, git dirs, base
# dir, earlier prefixes), an existing directory owned by the caller without group/world write, or missing with an existing parent that is.
# Otherwise the prefix and the reason on stderr and 1. The file system is only read; parents are never created.
osbx_prefix_check() {
  local p=$1 a h d s; shift
  case "$p" in /*) ;; *) osbx_pfx_no "$p" "not an absolute path"; return;; esac
  case "/$p/" in */../*) osbx_pfx_no "$p" "contains '..'"; return;; esac
  case "$p" in /) osbx_pfx_no "$p" "is /"; return;; esac
  case "$p/" in *//*|*/./*) osbx_pfx_no "$p" "not canonical ('.', '//' or a trailing '/' in it)"; return;; esac
  osbx_system_dir "$p" && { osbx_pfx_no "$p" "is a system directory"; return; }
  for s in "${OSBX_SYS_BELOW[@]}"; do case "$p/" in "$s/"*) osbx_pfx_no "$p" "lies below the system directory '$s'"; return;; esac; done
  for h in "${HOME:-}" "$(osbx_passwd_home)"; do
    [ -n "$h" ] && h=$(osbx_canon "$h") && [ -n "$h" ] || continue
    [ "$p" = "$h" ] && { osbx_pfx_no "$p" "is HOME"; return; }
    case "$h/" in "$p/"*) osbx_pfx_no "$p" "is an ancestor of HOME ($h)"; return;; esac
    case "$p/" in "$h/"*) osbx_pfx_no "$p" "lies below HOME ($h)"; return;; esac
  done
  d=$p; while [ -n "$d" ]; do
    [ -L "$d" ] && { osbx_pfx_no "$p" "has a symlink component '$d'"; return; }
    d=${d%/*}
  done
  for a in "$@"; do osbx_disjoint "$p" "${a#*=}" || { osbx_pfx_no "$p" "overlaps the ${a%%=*} '${a#*=}'"; return; }; done
  if [ -e "$p" ]; then
    [ -d "$p" ] || { osbx_pfx_no "$p" "not a directory"; return; }
    osbx_owned "$p" || { osbx_pfx_no "$p" "has another owner"; return; }
    osbx_gw_writable "$p" && { osbx_pfx_no "$p" "is group or world writable"; return; }
  else
    d=${p%/*}; [ -n "$d" ] || d=/
    [ -d "$d" ] || { osbx_pfx_no "$p" "does not exist and its parent '$d' does not exist (parents are never created)"; return; }
    osbx_owned "$d" || { osbx_pfx_no "$p" "does not exist and its parent '$d' has another owner"; return; }
    osbx_gw_writable "$d" && { osbx_pfx_no "$p" "does not exist and its parent '$d' is group or world writable"; return; }
  fi
  return 0
}

# osbx_prefix_make WT COMMON GITDIR: for each declared prefix: check it, create it (mode 700) when missing, create <prefix>/a1-outer-<runid> (700) and
# its tmp, and register the per-run dir (device and inode) for the guarded removal. TMPDIR is below the FIRST prefix; the others get a per-run dir
# of their own, bound the same way. A refusal returns 1: no fallback to <run dir>/tmp. A missing prefix stays after the run (it may be shared).
osbx_prefix_make() {
  local p d id=${OSBX_RUN##*.} avoid=("worktree=$1" "common git dir=$2" "git dir=$3" "base dir=$OSBX_BASE")
  OSBX_TMPDIR=""
  for p in ${OSBX_CFG_PREFIXES[@]+"${OSBX_CFG_PREFIXES[@]}"}; do
    osbx_prefix_check "$p" "${avoid[@]}" || return 1
    avoid+=("tmp prefix=$p")
    [ -d "$p" ] || ( umask 077; mkdir -m 700 -- "$p" ) 2>/dev/null || { osbx_err "cannot create tmp prefix '$p'"; return 1; }
    d="$p/a1-outer-$id"
    ( umask 077; mkdir -m 700 -- "$d" ) 2>/dev/null || { osbx_err "cannot create '$d' (it exists, or the prefix is not writable)"; return 1; }
    OSBX_PFX_DIRS+=("$d|$(stat -c %d:%i -- "$d")|$p")
    ( umask 077; mkdir -m 700 -- "$d/tmp" ) 2>/dev/null || { osbx_err "cannot create '$d/tmp'"; return 1; }
    [ -n "$OSBX_TMPDIR" ] || OSBX_TMPDIR="$d/tmp"
  done
  return 0
}

# osbx_net_decide WORDS...: sets OSBX_NET (on|off) and applies the rules that hang on it (spec 043 FR-003, FR-012, FR-013). Network on only
# for network "on" in the trusted config or A1_OUTER_NETWORK=1 (exactly 1); A1_OUTER_OFFLINE=1 (deprecated) always means off and wins.
# Returns 1 (reason on stderr) for an install command while the network is on and for A1_OUTER_GH=1 while it is off; nothing is created yet.
osbx_net_decide() {
  OSBX_NET=off
  if [ "${A1_OUTER_OFFLINE:-}" = 1 ]; then
    osbx_err "note: A1_OUTER_OFFLINE is deprecated: the sandbox has no network by default now; it still forces the network off. Use A1_OUTER_NETWORK=1 to switch the network on."
  elif [ "${A1_OUTER_NETWORK:-}" = 1 ] || [ "$(outer_config_network)" = on ]; then
    OSBX_NET=on
  fi
  if [ "$OSBX_NET" = on ] && osbx_is_install_cmd "$@"; then
    osbx_err "refusing to run an install command ('$1 ${2:-}') while the network is on: it executes foreign code with a network. Fetch the dependencies outside the sandbox first, then run without network (the default)."
    return 1
  fi
  if [ "${A1_OUTER_GH:-}" = 1 ] && [ "$OSBX_NET" != on ]; then
    osbx_err "refusing A1_OUTER_GH=1 with the network off: gh has nothing to reach. Set A1_OUTER_NETWORK=1 as well (own, reviewed code only) or drop A1_OUTER_GH=1."
    return 1
  fi
  if [ "$OSBX_NET" = on ]; then
    osbx_err "WARNING: the network is ON (A1_OUTER_NETWORK=1 or network \"on\" in the config): code in the sandbox can reach localhost services, abstract unix sockets and the outside. Own, reviewed code only."
  fi
  return 0
}

# osbx_probe: bwrap and systemd-run --user --scope must exist and work, else return 99 and run nothing.
osbx_probe() {
  local t=""
  command -v timeout >/dev/null 2>&1 && t="timeout 10"
  command -v bwrap >/dev/null 2>&1 || { osbx_err "bwrap not found in PATH; refusing to run without a sandbox"; return $OSBX_EXIT_NOSANDBOX; }
  command -v systemd-run >/dev/null 2>&1 || { osbx_err "systemd-run not found in PATH; refusing to run without a user scope"; return $OSBX_EXIT_NOSANDBOX; }
  $t bwrap --ro-bind / / -- true >/dev/null 2>&1 || { osbx_err "bwrap probe failed (cannot create a sandbox here); refusing to run"; return $OSBX_EXIT_NOSANDBOX; }
  command -v env >/dev/null 2>&1 && env --default-signal=INT true >/dev/null 2>&1 || { osbx_err "env --default-signal is not supported here (GNU coreutils 8.31 or newer needed); refusing to run"; return $OSBX_EXIT_NOSANDBOX; }
  $t systemd-run --user --scope --quiet -- true >/dev/null 2>&1 || { osbx_err "systemd-run --user --scope probe failed; refusing to run"; return $OSBX_EXIT_NOSANDBOX; }
  return 0
}

osbx_usage() {
  echo "Usage: outer-sandbox.sh <worktree> [--ro-path <dir>]... [--config-ref <commit>] -- <command...>" >&2
  echo "       outer-sandbox.sh --help" >&2
}

# osbx_check_ro_path DIR: 0 when DIR can be bound read-only into the sandbox: an absolute, existing, canonical directory (no symlink in the
# path, no `..`) that is not `/`. Otherwise the reason (naming DIR) on stderr and 1: a path that resolves somewhere else than it says would
# bind something the caller did not mean.
osbx_check_ro_path() {
  local d=$1 c
  case "$d" in /*) ;; *) osbx_err "--ro-path '$d' is not an absolute path"; return 1;; esac
  [ "$d" != / ] || { osbx_err "--ro-path '$d': refusing to bind the root"; return 1; }
  [ -d "$d" ] || { osbx_err "--ro-path '$d' is not an existing directory"; return 1; }
  c=$(realpath -- "$d" 2>/dev/null)
  [ "$c" = "$d" ] || { osbx_err "--ro-path '$d' is not canonical (resolves to '$c': a symlink or a '..' in the path)"; return 1; }
  return 0
}

# EXIT trap: remove the run dir, turn a refused removal into exit 96 (never silent, never forced).
osbx_on_exit() {
  local rc=$?
  trap - EXIT
  [ -z "$OSBX_KILLER" ] || kill "$OSBX_KILLER" 2>/dev/null
  local e d
  for e in ${OSBX_PFX_DIRS[@]+"${OSBX_PFX_DIRS[@]}"}; do
    d=${e%%|*}
    osbx_rm_prefix_dir "$d" || { osbx_err "LEFTOVER prefix dir '$d' was not removed; inspect it and remove it by hand (command exit status was $rc)"; rc=$OSBX_EXIT_CLEANUP; }
  done
  if [ -n "$OSBX_RUN" ]; then
    if ! osbx_rm_run_dir "$OSBX_RUN"; then
      osbx_err "LEFTOVER run dir '$OSBX_RUN' was not removed; inspect it and remove it by hand (command exit status was $rc)"
      rc=$OSBX_EXIT_CLEANUP
    fi
  fi
  exit "$rc"
}

# Deferral trap (HUP, INT, TERM) for the start: from before the run dir is made until the sandbox pid is recorded no
# signal may end the script half way (a run dir without bookkeeping, a sandbox without a recorded pid). The signal is
# remembered and acted on once the start is complete.
osbx_defer() { OSBX_PENDING=$1; }

# Signal trap (HUP, INT, TERM): stop the sandbox and let the main flow run the cleanup. After the grace
# period a stubborn payload gets SIGKILL. Before the sandbox started: exit at once (the EXIT trap cleans up).
osbx_on_signal() {
  OSBX_SIG=$1
  if [ -n "$OSBX_CHILD" ]; then
    kill -TERM "$OSBX_CHILD" 2>/dev/null
    if [ -z "$OSBX_KILLER" ]; then
      ( sleep "$OSBX_KILL_GRACE_SECS"; kill -KILL "$OSBX_CHILD" 2>/dev/null ) >/dev/null 2>&1 </dev/null &
      OSBX_KILLER=$!
    fi
  else
    exit $((128 + $1))
  fi
}

# osbx_prepare_base: validates or creates the base dir; sets OSBX_BASE (canonical). Returns 1 with a message.
osbx_prepare_base() {
  local raw=${A1_OUTER_BASE:-/var/tmp/a1-outer-$(id -u)}
  case "$raw" in /*) ;; *) osbx_err "base dir '$raw' is not an absolute path"; return 1;; esac
  if [ -L "$raw" ]; then osbx_err "base dir '$raw' is a symlink"; return 1; fi
  if [ ! -e "$raw" ]; then
    # a concurrent run may create it between the test and the mkdir: accept an existing dir, it is checked below
    ( umask 077; mkdir -m 700 -- "$raw" ) 2>/dev/null || [ -d "$raw" ] || { osbx_err "cannot create base dir '$raw' (its parent must exist)"; return 1; }
  fi
  [ -d "$raw" ] || { osbx_err "base dir '$raw' is not a directory"; return 1; }
  OSBX_BASE=$(osbx_canon "$raw")
  if osbx_forbidden "$OSBX_BASE"; then osbx_err "base dir '$raw' is a $OSBX_WHY"; OSBX_BASE=""; return 1; fi
  [ "$(stat -c %u -- "$OSBX_BASE" 2>/dev/null)" = "$(id -u)" ] || { osbx_err "base dir '$OSBX_BASE' has another owner"; OSBX_BASE=""; return 1; }
  if osbx_gw_writable "$OSBX_BASE"; then osbx_err "base dir '$OSBX_BASE' is group or world writable (mode $(stat -c %a -- "$OSBX_BASE" 2>/dev/null))"; OSBX_BASE=""; return 1; fi
  return 0
}

# osbx_make_run_dir: fresh, empty, owned, mode 700 dir directly below the base; sets OSBX_RUN only when every check holds.
osbx_make_run_dir() {
  local raw c
  raw=$( umask 077; mktemp -d "$OSBX_BASE/run.XXXXXX" ) || { osbx_err "cannot create a run dir below '$OSBX_BASE'"; return 1; }
  [ -n "$raw" ] || { osbx_err "mktemp printed nothing"; return 1; }
  c=$(osbx_canon "$raw")
  if [ "$c" != "$raw" ] || [ "${c%/*}" != "$OSBX_BASE" ] || [ ! -d "$c" ]; then
    osbx_err "run dir '$raw' is not directly below '$OSBX_BASE'; leaving it alone"; return 1
  fi
  case "${c##*/}" in run.??????) ;; *) osbx_err "run dir '$raw' has an unexpected name; leaving it alone"; return 1;; esac
  OSBX_RUN=$c   # from here on every way out tries the guarded removal (it refuses a dir without the marker)
  [ "$(stat -c '%a %u' -- "$c" 2>/dev/null)" = "700 $(id -u)" ] || { OSBX_RUN=""; osbx_err "run dir '$c' is not mode 700 and owned by this user; leaving it alone"; return 1; }
  [ -z "$(ls -A -- "$c" 2>/dev/null)" ] || { OSBX_RUN=""; osbx_err "run dir '$c' is not empty; leaving it alone"; return 1; }
  mkdir -m 700 -- "$c/$OSBX_META" "$c/home" "$c/tmp" || { osbx_err "cannot create meta, home and tmp in '$c'"; return 1; }
  : > "$c/$OSBX_META/$OSBX_MARKER" || { osbx_err "cannot write the marker file in '$c'"; return 1; }
  return 0
}

osbx_main() {
  set -u
  local wt_arg wt top common gitdir rc mem secs gh_dir
  case "${1:-}" in -h|--help) osbx_help; return 0;; esac
  if [ "$(uname -s 2>/dev/null)" != Linux ]; then osbx_err "Linux only (bwrap, systemd-run, GNU coreutils)"; return $OSBX_EXIT_NOSANDBOX; fi
  # the marker and every token-like variable exist only where this script puts them (inside, by --setenv)
  unset A1_OUTER_SANDBOX GH_TOKEN GITHUB_TOKEN
  if [ $# -lt 3 ] || [ -z "${1:-}" ]; then osbx_usage; return $OSBX_EXIT_SETUP; fi
  wt_arg=$1; shift
  local ropaths=() rp
  while [ $# -gt 0 ] && [ "$1" != -- ]; do   # options between the worktree and the separator
    case "$1" in
      --ro-path) [ $# -ge 3 ] && [ "$2" != -- ] || { osbx_err "--ro-path needs a directory"; osbx_usage; return $OSBX_EXIT_SETUP; }
                 ropaths+=("$2"); shift 2;;
      --config-ref) { [ $# -ge 3 ] && [ "$2" != -- ] && case "$2" in -*) false;; esac; } || { osbx_err "--config-ref needs a commit (not starting with '-')"; osbx_usage; return $OSBX_EXIT_SETUP; }
                    OSBX_CONFIG_REF=$2; shift 2;;
      *) osbx_err "unknown option '$1'"; osbx_usage; return $OSBX_EXIT_SETUP;;
    esac
  done
  [ "${1:-}" = -- ] || { osbx_usage; return $OSBX_EXIT_SETUP; }
  shift
  [ $# -ge 1 ] && [ -n "$1" ] || { osbx_usage; return $OSBX_EXIT_SETUP; }
  for rp in ${ropaths[@]+"${ropaths[@]}"}; do osbx_check_ro_path "$rp" || return $OSBX_EXIT_SETUP; done

  mem=${A1_TEST_MEM:-4G}; secs=${A1_TEST_SECS:-1800}
  osbx_valid_mem "$mem" || { osbx_err "invalid A1_TEST_MEM '$mem' (digits with optional K, M, G or T, no leading zero)"; return $OSBX_EXIT_SETUP; }
  osbx_valid_secs "$secs" || { osbx_err "invalid A1_TEST_SECS '$secs' (seconds, digits, no leading zero)"; return $OSBX_EXIT_SETUP; }

  wt=$(realpath -- "$wt_arg" 2>/dev/null)
  [ -n "$wt" ] && [ -d "$wt" ] || { osbx_err "worktree '$wt_arg' is not a directory"; return $OSBX_EXIT_SETUP; }
  if osbx_forbidden "$wt"; then osbx_err "worktree '$wt_arg' is a $OSBX_WHY and would be writable inside the sandbox"; return $OSBX_EXIT_SETUP; fi
  # the state the pins come from, taken before anything of the payload exists: the empty tree id (attributes come from it), the top level, the
  # common dir and the git dir, all from git under the pinned environment (no inherited GIT_*, no global config)
  OSBX_ATTR=$(osbx_git_run -- -C "$wt" hash-object -t tree /dev/null 2>/dev/null) || OSBX_ATTR=""
  top=$(osbx_git_run -- -C "$wt" rev-parse --show-toplevel 2>/dev/null)
  [ -n "$top" ] && [ "$(realpath -- "$top")" = "$wt" ] || { osbx_err "'$wt' is not the top level of a git work tree"; return $OSBX_EXIT_SETUP; }
  common=$(cd "$wt" && realpath -- "$(osbx_git_run -- rev-parse --git-common-dir)") || return $OSBX_EXIT_SETUP
  gitdir=$(cd "$wt" && realpath -- "$(osbx_git_run -- rev-parse --git-dir)") || return $OSBX_EXIT_SETUP
  OSBX_COMMON=$common
  osbx_cfg_load "$wt" "$gitdir" || return $OSBX_EXIT_SETUP   # the trusted config (merge-base or --config-ref), before the network decision needs it
  osbx_net_decide "$@" || return $OSBX_EXIT_SETUP

  osbx_probe || return $?
  osbx_prepare_base || return $OSBX_EXIT_SETUP

  trap osbx_on_exit EXIT
  trap 'osbx_defer 1' HUP
  trap 'osbx_defer 2' INT
  trap 'osbx_defer 15' TERM
  osbx_make_run_dir || return $OSBX_EXIT_SETUP
  osbx_prefix_make "$wt" "$common" "$gitdir" || return $OSBX_EXIT_SETUP   # a refusal ends the run: no fallback to <run dir>/tmp
  osbx_ensure_exclude "$common"

  local pf=() f
  while IFS= read -r f; do [ -n "$f" ] && pf+=("$f"); done < <(osbx_pointer_files "$wt" "$gitdir" "$common")
  local nested; nested=$(osbx_nested_fp "$wt" "$gitdir")
  # a worktree that cannot be scanned (an unreadable directory, a find or git error) gives a baseline that proves nothing: refuse before the start
  if ! osbx_nested_precheck "$nested"; then osbx_err "exit $OSBX_EXIT_INTEGRITY: the worktree cannot be scanned completely; nothing was started"; return $OSBX_EXIT_INTEGRITY; fi
  local fp="" ; for f in ${pf[@]+"${pf[@]}"}; do fp="$fp$(osbx_fp1 "$f")"$'\n'; done

  # tmpfs over /tmp, /var/tmp and /run: nothing of other users or other runs below them is visible; the run dir's home/tmp, the
  # worktree and its .git are bound back AFTER the tmpfs (the later mount wins), also when they lie below /var/tmp
  local bw=(bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp)
  if osbx_tmpfs_vartmp; then bw+=(--tmpfs /var/tmp); fi
  bw+=(--tmpfs /run)
  # the network is OFF unless osbx_net_decide turned it on: a private net namespace, and no DNS bind (FR-012)
  if [ "$OSBX_NET" = on ]; then
    [ -d "$OSBX_RESOLVE_DIR" ] && bw+=(--ro-bind "$OSBX_RESOLVE_DIR" "$OSBX_RESOLVE_DIR")
  else
    bw+=(--unshare-net)
  fi
  # tmpfs over the base dir hides the other run dirs; only this run's dir is bound back
  bw+=(--tmpfs /home)
  # a HOME outside /home (passwd entry or the caller's HOME) is hidden as well
  local hh seen=" " pp dd e
  for hh in "$(osbx_passwd_home)" "${HOME:-}"; do
    [ -n "$hh" ] || continue
    hh=$(osbx_canon "$hh"); [ -n "$hh" ] || continue
    case "$seen" in *" $hh "*) continue;; esac
    seen="$seen$hh "
    if osbx_hide_home "$hh"; then bw+=(--tmpfs "$hh"); fi
  done
  bw+=(--tmpfs "$OSBX_BASE" --bind "$OSBX_RUN/home" "$OSBX_RUN/home" --bind "$OSBX_RUN/tmp" "$OSBX_RUN/tmp" --bind "$wt" "$wt" --ro-bind "$common" "$common")
  [ "$gitdir" = "$common" ] || bw+=(--ro-bind "$gitdir" "$gitdir")
  # the whole per-worktree gitdir (index, HEAD, config.worktree ...) is read-only: git add/commit inside the sandbox do not work.
  # Second layer: the pointer files that exist are overlaid read-only once more and hashed
  for f in ${pf[@]+"${pf[@]}"}; do [ -f "$f" ] && bw+=(--ro-bind "$f" "$f"); done
  # one private per-run dir per declared prefix: the prefix is hidden by a tmpfs, ONLY the per-run dir is bound back (writable), the rest of the
  # prefix stays read-only (nothing of other runs or other tools below it is visible or writable)
  for e in ${OSBX_PFX_DIRS[@]+"${OSBX_PFX_DIRS[@]}"}; do dd=${e%%|*}; pp=${e##*|}; bw+=(--tmpfs "$pp" --bind "$dd" "$dd" --remount-ro "$pp"); done
  # read-only directories the caller asked for (the wrapper export of the 043 runner): bound last among the file system binds, so the later
  # mount wins over the tmpfs and over the worktree bind; read-only means the payload can neither patch nor replace what runs around it
  for rp in ${ropaths[@]+"${ropaths[@]}"}; do bw+=(--ro-bind "$rp" "$rp"); done
  if [ "${A1_OUTER_GH:-}" = 1 ]; then
    gh_dir=${A1_OUTER_GH_DIR:-$(osbx_passwd_home)/.config/gh}
    if [ -d "$gh_dir" ]; then
      mkdir -p -m 700 -- "$OSBX_RUN/home/.config/gh" || { osbx_err "cannot create the gh mount point"; return $OSBX_EXIT_SETUP; }
      bw+=(--ro-bind "$gh_dir" "$OSBX_RUN/home/.config/gh")
      osbx_err "WARNING: '$gh_dir' is bound read-only; code in the sandbox can read the gh token. Own, reviewed code only."
    fi
  fi
  bw+=(--unshare-pid --unshare-ipc --unshare-uts --die-with-parent --new-session
       --clearenv --setenv PATH "$PATH" --setenv HOME "$OSBX_RUN/home" --setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_RUN/tmp}"
       --setenv LANG "${LANG:-C.UTF-8}" --setenv A1_VAULT_ROOT "$wt/.a1/learnings" --setenv A1_OUTER_SANDBOX 1
       --setenv A1_GATE_LOG_LOCK_DIR "$OSBX_RUN/tmp/gate-log.lock.d"
       --chdir "$wt" -- env --default-signal=INT,QUIT -- "$@")

  [ -z "$OSBX_PENDING" ] || exit $((128 + OSBX_PENDING))   # a signal came during the setup: nothing started, the EXIT trap cleans up
  # the payload is started by a `&` job, which ignores SIGINT and SIGQUIT and passes that on: reset both (env first in argv)
  systemd-run --user --scope --quiet -p MemoryMax="$mem" -p MemorySwapMax=0 -p RuntimeMaxSec="$secs" -- "${bw[@]}" &
  OSBX_CHILD=$!
  trap 'osbx_on_signal 1' HUP
  trap 'osbx_on_signal 2' INT
  trap 'osbx_on_signal 15' TERM
  [ -z "$OSBX_PENDING" ] || osbx_on_signal "$OSBX_PENDING"   # a signal that came while the sandbox was starting
  wait "$OSBX_CHILD"; rc=$?
  # a trapped signal ends the wait early: wait for the payload to be really gone
  while [ -n "$OSBX_SIG" ] && kill -0 "$OSBX_CHILD" 2>/dev/null; do wait "$OSBX_CHILD"; rc=$?; done
  [ -z "$OSBX_SIG" ] || rc=$((128 + OSBX_SIG))
  local bad=0
  osbx_check_pointers "$fp" ${pf[@]+"${pf[@]}"} || bad=1
  osbx_check_nested "$nested" "$wt" "$gitdir" || bad=1
  if [ "$bad" = 1 ]; then
    osbx_err "exit $OSBX_EXIT_INTEGRITY: the git state of the worktree is not what it was before the run; run no host git command on it before it is inspected by hand"
    rc=$OSBX_EXIT_INTEGRITY
  fi
  return "$rc"
}

# Run main only when executed (not when sourced by the tests).
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  osbx_main "$@"
  exit $?
fi
