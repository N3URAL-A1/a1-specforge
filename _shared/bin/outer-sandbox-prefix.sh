#!/usr/bin/env bash
# outer-sandbox-prefix.sh: the run dir and tmp prefix functions of outer-sandbox.sh (spec 043; split out of it to keep both files under 800 lines).
# SOURCED by outer-sandbox.sh, never run: the hull finds it next to itself by the realpath of its own file (not from the environment or PATH),
# refuses a symlink, a world-writable file or a file of another user, and binds its own directory read-only inside the sandbox when it lies below the worktree.
# Everything here is function and constant definitions; the callers are in outer-sandbox.sh (osbx_main, osbx_on_exit). No behaviour changed by the split.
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
