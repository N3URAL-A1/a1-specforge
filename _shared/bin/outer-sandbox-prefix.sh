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

# osbx_wipe DIR ROOT: the one recursive removal of this script (DIR passed the guards of its caller), through the shell twin rm-guard.sh
# (spec 046) with ROOT as the allowed root: the base dir for a run dir, the registered prefix for a prefix dir. The sandboxed command may have
# made read-only or mode-000 dirs: restore access first, one chmod per directory before find reads it (never follows symlinks). The twin checks
# first (a1_rm_guard_check): a refused target never reaches the chmod.
osbx_wipe() {
  local PATH=$OSBX_HOST_PATH
  a1_rm_guard_check "$1" "${2:-}" || { osbx_err "removal of '$1' failed"; return 1; }
  find "$1" -type d -exec chmod u+rwx {} \; 2>/dev/null || true
  a1_rm_guard_tree --one-file-system "$1" "${2:-}" || { osbx_err "removal of '$1' failed"; return 1; }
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
  osbx_wipe "$c" "$OSBX_BASE"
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
  osbx_wipe "$c" "$pfx"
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
  [ -z "$(PATH=$OSBX_HOST_PATH ls -A -- "$c" 2>/dev/null)" ] || { OSBX_RUN=""; osbx_err "run dir '$c' is not empty; leaving it alone"; return 1; }
  mkdir -m 700 -- "$c/$OSBX_META" "$c/home" "$c/tmp" || { osbx_err "cannot create meta, home and tmp in '$c'"; return 1; }
  : > "$c/$OSBX_META/$OSBX_MARKER" || { osbx_err "cannot write the marker file in '$c'"; return 1; }
  return 0
}

# ---------------------------------------------------------------------------------------------------------------------------
# The long parts of osbx_main (spec 043 fix round 1: osbx_main was 150 lines): they read and fill the locals of osbx_main (bash scoping).
# ---------------------------------------------------------------------------------------------------------------------------

# osbx_check_ro_path DIR: 0 when DIR can be bound read-only into the sandbox: an absolute, existing, canonical directory (no symlink in the
# path, no `..`) that is not `/`. Otherwise the reason (naming DIR) on stderr and 1: a path that resolves somewhere else than it says would
# bind something the caller did not mean.
osbx_check_ro_path() {
  local d=$1 o=${2:---ro-path} c
  case "$d" in /*) ;; *) osbx_err "$o '$d' is not an absolute path"; return 1;; esac
  [ "$d" != / ] || { osbx_err "$o '$d': refusing to bind the root"; return 1; }
  [ -d "$d" ] || { osbx_err "$o '$d' is not an existing directory"; return 1; }
  c=$(realpath -- "$d" 2>/dev/null)
  [ "$c" = "$d" ] || { osbx_err "$o '$d' is not canonical (resolves to '$c': a symlink or a '..' in the path)"; return 1; }
  return 0
}

# osbx_check_rw_path DIR: the ro-path rules, and DIR must be owned by the caller, not group or world writable, not a system directory, not HOME or above.
osbx_check_rw_path() {
  osbx_check_ro_path "$1" --rw-path || return 1
  if osbx_forbidden "$1"; then osbx_err "--rw-path '$1' is a $OSBX_WHY"; return 1; fi
  osbx_owned "$1" || { osbx_err "--rw-path '$1' has another owner"; return 1; }
  if osbx_gw_writable "$1"; then osbx_err "--rw-path '$1' is group or world writable"; return 1; fi
  return 0
}

# --bug-report and --bug-slug (spec 065 FR-026, FR-028): the report of the vault the caller names for this one run. The values start empty here, so a value
# in the environment of the same name has no effect; only osbx_parse_opts sets them, from the command line.
OSBX_BUG_REPORT=""    # the id (without an optional .md) of project/<slug>/fixes/<id>.md
OSBX_BUG_SLUG=""      # the project slug of the caller; empty: the helper takes the roadmap project at the merge-base
OSBX_REPORT_PATH=/run/a1-bug-report.json   # where the extract is shown inside the sandbox, read-only
OSBX_ID_MAX=201       # BUG_RE of pr-merge-check.cjs: a letter or digit, then up to 200 of letters, digits, . _ -
OSBX_SLUG_MAX=101     # SAFE_NAME_RE of outer-bug-report.cjs

# osbx_report_help: the help text of --bug-report, from the shell part of the report helper; nothing is printed where that part is not there (an exported hull)
osbx_report_help() { if { osbx_load_helper outer-sandbox-report.sh; } 2>/dev/null; then osbx_report_help_text; fi; return 0; }

# osbx_bug_cause OPTION: the refusal cause of an option
osbx_bug_cause() { if [ "$1" = --bug-slug ]; then echo bug_report_slug; else echo bug_report_id; fi; }

# osbx_bug_word VALUE MAX: 0 when VALUE is one word of the id alphabet (ASCII letters, digits, . _ -, starting with a letter or digit) of at most MAX bytes
osbx_bug_word() {
  local LC_ALL=C
  [ -n "$1" ] && [ "${#1}" -le "$2" ] || return 1
  case "$1" in [A-Za-z0-9]*) ;; *) return 1;; esac
  case "$1" in *[!A-Za-z0-9._-]*) return 1;; esac
  return 0
}

# osbx_bug_opt OPTION VALUE: takes one --bug-report or --bug-slug. The id follows BUG_RE after an optional .md and must not end in .postmortem, so that
# <id>.md names the same file as <id>; each option at most once. Else the cause and the reason on stderr and 1.
osbx_bug_opt() {
  local v=$2 c
  c=$(osbx_bug_cause "$1")
  if [ "$1" = --bug-slug ]; then
    [ -z "$OSBX_BUG_SLUG" ] || { osbx_err "$c: --bug-slug given twice"; return 1; }
    osbx_bug_word "$v" "$OSBX_SLUG_MAX" || { osbx_err "$c: the slug is not a safe name"; return 1; }
    OSBX_BUG_SLUG=$v; return 0
  fi
  [ -z "$OSBX_BUG_REPORT" ] || { osbx_err "$c: --bug-report given twice"; return 1; }
  v=${v%.md}   # one optional .md; a stem that still ends in .md (x.md.md) would be stripped again by the helper and name another report
  case "$v" in *.md) osbx_err "$c: the id ends in .md twice"; return 1;; esac
  osbx_bug_word "$v" "$OSBX_ID_MAX" && case "$v" in *.postmortem) false;; esac || { osbx_err "$c: the id is not a report id (letters, digits, . _ -, no slash, not a postmortem)"; return 1; }
  OSBX_BUG_REPORT=$v
}

# osbx_parse_opts ARGS...: the options between the worktree and the `--`, the `--` and a command (spec 043 FR-008, FR-015). Fills the caller's ropaths and rwpaths and
# OSBX_CONFIG_REPO / OSBX_CONFIG_REF; sets OSBX_NARGS to the number of words before the command. A bad option or path: the reason on stderr and 97.
osbx_parse_opts() {
  local total=$# rp
  OSBX_BUG_REPORT=""; OSBX_BUG_SLUG=""   # only this command line names them: never the environment (spec 065 FR-026)
  while [ $# -gt 0 ] && [ "$1" != -- ]; do   # options between the worktree and the separator
    case "$1" in
      --ro-path) [ $# -ge 3 ] && [ "$2" != -- ] || { osbx_err "--ro-path needs a directory"; osbx_usage; return $OSBX_EXIT_SETUP; }
                 ropaths+=("$2"); shift 2;;
      --rw-path) [ $# -ge 3 ] && [ "$2" != -- ] || { osbx_err "--rw-path needs a directory"; osbx_usage; return $OSBX_EXIT_SETUP; }
                 rwpaths+=("$2"); shift 2;;
      --config-repo) [ $# -ge 3 ] && [ "$2" != -- ] || { osbx_err "--config-repo needs a directory"; osbx_usage; return $OSBX_EXIT_SETUP; }
                     OSBX_CONFIG_REPO=$2; shift 2;;
      --config-ref) { [ $# -ge 3 ] && [ "$2" != -- ] && case "$2" in -*) false;; esac; } || { osbx_err "--config-ref needs a commit (not starting with '-')"; osbx_usage; return $OSBX_EXIT_SETUP; }
                    OSBX_CONFIG_REF=$2; shift 2;;
      --bug-report|--bug-slug) [ $# -ge 3 ] && [ "$2" != -- ] || { osbx_err "$(osbx_bug_cause "$1"): $1 needs a value"; return $OSBX_EXIT_SETUP; }
                 osbx_bug_opt "$1" "$2" || return $OSBX_EXIT_SETUP; shift 2;;
      *) osbx_err "unknown option '$1'"; osbx_usage; return $OSBX_EXIT_SETUP;;
    esac
  done
  [ -z "$OSBX_BUG_SLUG" ] || [ -n "$OSBX_BUG_REPORT" ] || { osbx_err "bug_report_id: --bug-slug needs --bug-report"; return $OSBX_EXIT_SETUP; }
  [ "${1:-}" = -- ] || { osbx_usage; return $OSBX_EXIT_SETUP; }
  shift
  [ $# -ge 1 ] && [ -n "$1" ] || { osbx_usage; return $OSBX_EXIT_SETUP; }
  OSBX_NARGS=$((total - $#))   # the options and the `--`: the caller shifts them away, the command words stay
  for rp in ${ropaths[@]+"${ropaths[@]}"}; do osbx_check_ro_path "$rp" || return $OSBX_EXIT_SETUP; done
  for rp in ${rwpaths[@]+"${rwpaths[@]}"}; do osbx_check_rw_path "$rp" || return $OSBX_EXIT_SETUP; done
}

# osbx_bw_build COMMAND...: builds the bwrap argv in the caller's array bw: the mounts, the namespaces, the cleared environment and the command. Reads the caller's wt, common,
# gitdir, plain, pf, ropaths and rwpaths. Returns 97 when a mount point cannot be made.
osbx_bw_build() {
  local hh seen=" " pp dd e gh_dir rp f
  # tmpfs over /tmp, /var/tmp and /run: nothing of other users or other runs below them is visible; the run dir's home/tmp, the
  # worktree and its .git are bound back AFTER the tmpfs (the later mount wins), also when they lie below /var/tmp
  bw=(bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp)
  if osbx_tmpfs_vartmp; then bw+=(--tmpfs /var/tmp); fi
  bw+=(--tmpfs /run)
  # directories of daemons whose unix sockets are reached by path (the private net namespace does not stop that): hidden where present (spec 043 SEC-2)
  for e in "${OSBX_SOCK_DIRS[@]}"; do dd=$(realpath -- "$e" 2>/dev/null) && [ -d "$dd" ] && bw+=(--tmpfs "$dd"); done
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
  bw+=(--tmpfs "$OSBX_BASE" --bind "$OSBX_RUN/home" "$OSBX_RUN/home" --bind "$OSBX_RUN/tmp" "$OSBX_RUN/tmp" --bind "$wt" "$wt")
  # the same tmp dir at the short fixed path; not when the worktree or a prefix dir lies on it (the later bind would hide it)
  case "$wt/" in "$OSBX_SHORT_TMP"/*|/var/tmp/) OSBX_SHORT_TMP=$OSBX_RUN/tmp;; *) bw+=(--bind "$OSBX_RUN/tmp" "$OSBX_SHORT_TMP");; esac
  [ "$plain" = 1 ] || bw+=(--ro-bind "$common" "$common")
  [ "$plain" = 1 ] || [ "$gitdir" = "$common" ] || bw+=(--ro-bind "$gitdir" "$gitdir")
  # the whole per-worktree gitdir (index, HEAD, config.worktree ...) is read-only: git add/commit inside the sandbox do not work.
  # Second layer: the pointer files that exist are overlaid read-only once more and hashed
  for f in ${pf[@]+"${pf[@]}"}; do [ -f "$f" ] && bw+=(--ro-bind "$f" "$f"); done
  # one private per-run dir per declared prefix: the prefix is hidden by a tmpfs, ONLY the per-run dir is bound back (writable), the rest of the
  # prefix stays read-only (nothing of other runs or other tools below it is visible or writable)
  for e in ${OSBX_PFX_DIRS[@]+"${OSBX_PFX_DIRS[@]}"}; do dd=${e%%|*}; pp=${e##*|}; bw+=(--tmpfs "$pp" --bind "$dd" "$dd" --remount-ro "$pp"); done
  # read-only directories the caller asked for (the wrapper export of the 043 runner): bound last among the file system binds, so the later
  # mount wins over the tmpfs and over the worktree bind; read-only means the payload can neither patch nor replace what runs around it
  # the hull's own directory (script and helper) when it lies below the worktree: read-only, so the next run does not source what a payload wrote
  case "$OSBX_SELF_DIR/" in "$wt/"*) bw+=(--ro-bind "$OSBX_SELF_DIR" "$OSBX_SELF_DIR");; esac
  for rp in ${ropaths[@]+"${ropaths[@]}"}; do bw+=(--ro-bind "$rp" "$rp"); done
  for rp in ${rwpaths[@]+"${rwpaths[@]}"}; do bw+=(--bind "$rp" "$rp"); done   # a runner-provided scratch dir (the report file of a command), writable
  if [ "${A1_OUTER_GH:-}" = 1 ]; then
    gh_dir=${A1_OUTER_GH_DIR:-$(osbx_passwd_home)/.config/gh}
    if [ -d "$gh_dir" ]; then
      mkdir -p -m 700 -- "$OSBX_RUN/home/.config/gh" || { osbx_err "cannot create the gh mount point"; return $OSBX_EXIT_SETUP; }
      bw+=(--ro-bind "$gh_dir" "$OSBX_RUN/home/.config/gh")
      osbx_err "WARNING: '$gh_dir' is bound read-only; code in the sandbox can read the gh token. Own, reviewed code only."
    fi
  fi
  # the extract of the report (spec 065 FR-029): this one file, read-only, after the tmpfs over /run; the vault and the report itself are never bound
  [ -z "$OSBX_BUG_REPORT" ] || bw+=(--ro-bind "$OSBX_RUN/$OSBX_META/bug-report.json" "$OSBX_REPORT_PATH")
  osbx_sock_mask || return $OSBX_EXIT_SETUP   # every other socket reachable below a bind-visible path is covered, last: the later mount wins
  bw+=(--unshare-pid --unshare-ipc --unshare-uts --die-with-parent --new-session
       --clearenv --setenv PATH "$OSBX_CALLER_PATH" --setenv HOME "$OSBX_RUN/home" --setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_SHORT_TMP}"
       --setenv LANG "${LANG:-C.UTF-8}" --setenv A1_VAULT_ROOT "$wt/.a1/learnings" --setenv A1_OUTER_SANDBOX 1
       --setenv A1_GATE_LOG_LOCK_DIR "$OSBX_RUN/tmp/gate-log.lock.d")
  [ -z "$OSBX_BUG_REPORT" ] || bw+=(--setenv A1_OUTER_BUG_REPORT "$OSBX_REPORT_PATH")
  bw+=(--chdir "$wt" -- env --default-signal -- env -u RUST_SIGPIPE -- "$@")
}

# osbx_run_sandbox: starts the sandbox under the user scope, waits for it, then compares the git state of the work tree with the baseline (exit 95 when it changed). Reads the
# caller's bw, mem, secs, plain, fp, pf, nested, wt and gitdir; returns the command's status, or 95, or 128+N after a signal.
osbx_run_sandbox() {
  local rc esc=() w
  [ -z "$OSBX_PENDING" ] || exit $((128 + OSBX_PENDING))   # a signal came during the setup: nothing started, the EXIT trap cleans up
  # the payload is started by a `&` job, which ignores SIGINT and SIGQUIT, and a caller may have ignored more (nohup: HUP): `env --default-signal` (no list) in the
  # bwrap argv resets EVERY signal of the command to its default (spec 048), so nothing the hull's own start inherited reaches the command. uutils env (the env of Ubuntu 26.04)
  # then exports RUST_SIGPIPE=default to what it starts when SIGPIPE is in the reset (measured, env 0.10.0): the second `env -u RUST_SIGPIPE` takes it out again, so the
  # environment inside stays exactly the allowlist (E1). Nothing is reset or set by the second env; GNU env has no such variable and the unset does nothing there.
  for w in "${bw[@]}"; do
    if [ "$OSBX_SD_EXPANDS" = 1 ]; then esc+=("${w//\$/\$\$}"); else esc+=("$w"); fi   # every word, the payload's too, reaches bwrap as it was
  done
  systemd-run --user --scope --quiet -p MemoryMax="$mem" -p MemorySwapMax=0 -p RuntimeMaxSec="$secs" -- "${esc[@]}" &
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
  if [ "$plain" = 0 ]; then   # a plain directory has no git state: no host git ever runs on it
    osbx_check_pointers "$fp" ${pf[@]+"${pf[@]}"} || bad=1
    osbx_check_nested "$nested" "$wt" "$gitdir" || bad=1
  fi
  if [ "$bad" = 1 ]; then
    osbx_err "exit $OSBX_EXIT_INTEGRITY: the git state of the worktree is not what it was before the run; run no host git command on it before it is inspected by hand"
    rc=$OSBX_EXIT_INTEGRITY
  fi
  return "$rc"
}

# ---------------------------------------------------------------------------------------------------------------------------
# Unix sockets reachable by path (spec 043 SEC-2) and the overlap rule of --rw-path (SEC-4).
# ---------------------------------------------------------------------------------------------------------------------------
OSBX_SOCK_DIRS=(/var/snap /var/lib/lxd /var/lib/docker /var/lib/libvirt)   # directories of daemons (lxd, docker, libvirt, snapd): hidden by a tmpfs where present
OSBX_SOCK_SKIP=(/usr /bin /sbin /lib /lib32 /lib64 /boot)   # system trees of the package manager: no daemon keeps a socket there, and scanning /usr alone costs 100 ms per hull start
OSBX_SOCK_MAX=64     # more sockets than this below the visible paths cannot be covered one by one: setup failure
OSBX_SOCK_SECS=20    # time limit of the scan; a scan that does not finish is a setup failure

# osbx_sock_mask: appends to the caller's bw a /dev/null cover for every unix socket file that is still reachable: found by a bounded scan of the root file system (one device,
# at most 8 levels, without the system trees /usr /bin /sbin /lib* /boot and the paths that a tmpfs already hides: /proc /sys /dev /run /tmp /var/tmp /home ...) and of every directory the caller binds in (--ro-path, --rw-path,
# the per-run prefix dirs). A connect to a covered path is refused (it is a character device), stat says so. A socket that cannot be covered safely (control characters in its
# name) or too many of them: the reason names it, return 1 (the caller turns that into 97).
osbx_sock_mask() {
  local PATH=$OSBX_HOST_PATH i s n=0 roots=(/) pr=() list=$OSBX_RUN/$OSBX_META/sockets rc e
  for ((i = 0; i + 1 < ${#bw[@]}; i++)); do [ "${bw[i]}" = --tmpfs ] && pr+=(-o -path "${bw[i+1]}"); done
  for e in "${OSBX_SOCK_SKIP[@]}"; do pr+=(-o -path "$e"); done
  for e in ${ropaths[@]+"${ropaths[@]}"} ${rwpaths[@]+"${rwpaths[@]}"}; do roots+=("$e"); done
  for e in ${OSBX_PFX_DIRS[@]+"${OSBX_PFX_DIRS[@]}"}; do roots+=("${e%%|*}"); done
  ( cd / && timeout "$OSBX_SOCK_SECS" find "${roots[@]}" -xdev -maxdepth 8 \( -false "${pr[@]}" \) -prune -o -type s -print0 ) > "$list" 2>/dev/null; rc=$?
  [ "$rc" != 124 ] || { osbx_err "the scan for unix sockets did not finish in ${OSBX_SOCK_SECS} s; refusing to run"; return 1; }
  while IFS= read -r -d '' s; do
    case "$s" in *[[:cntrl:]]*) osbx_err "cannot cover the socket $(osbx_q "$s"): its name has a control character; refusing to run"; return 1;; esac
    n=$((n + 1))
    [ "$n" -le "$OSBX_SOCK_MAX" ] || { osbx_err "too many unix sockets are reachable (more than $OSBX_SOCK_MAX, e.g. $(osbx_q "$s")); cannot cover them; refusing to run"; return 1; }
    bw+=(--ro-bind /dev/null "$s")
  done < <(LC_ALL=C sort -zu "$list")
  return 0
}

# osbx_rw_overlap COMMON GITDIR: every --rw-path must be disjoint from the common git dir, the git dir, the pointer files, this script's own directory, the folder of the
# report modules (spec 065 FR-027: <hull folder>/../lib, left out where it does not exist, as in an exported hull) and every --ro-path
# (a writable scratch dir there would undo what those read-only binds protect). Reads the caller's rwpaths, ropaths and pf. A refusal names both paths and returns 1.
osbx_rw_overlap() {
  local w o mod
  mod=$(osbx_report_module_dir)
  for w in ${rwpaths[@]+"${rwpaths[@]}"}; do
    for o in "$1" "$2" "$OSBX_SELF_DIR" ${mod:+"$mod"} ${pf[@]+"${pf[@]}"} ${ropaths[@]+"${ropaths[@]}"}; do
      osbx_disjoint "$w" "$o" || { osbx_err "--rw-path '$w' overlaps '$o' (the git state, the hull's own files or a read-only path); refusing to run"; return 1; }
    done
  done
  return 0
}

# ---------------------------------------------------------------------------------------------------------------------------
# --bug-report (spec 065 FR-026..FR-029): the hull side. The host helper reads the report of the vault OUTSIDE the sandbox; only an extract of ids
# (never the body) is bound read-only inside. The shell part and the helper lie next to this file; they load only when the option is given, so a hull
# without them (an export of an older commit) runs as before and refuses only the option.
# ---------------------------------------------------------------------------------------------------------------------------
OSBX_BUG_SHA=""   # the SHA-256 of the report file the extract was made from (set by osbx_bug_report_make)

# osbx_report_module_dir: the canonical folder of the report modules, <hull folder>/../lib; empty when it does not exist
osbx_report_module_dir() { realpath -e -- "$OSBX_SELF_DIR/../lib" 2>/dev/null || true; }

# osbx_report_no CAUSE TEXT: the refusal of --bug-report, always 97; nothing runs after it
osbx_report_no() { osbx_err "bug_report_refused: cause $1: $2"; return $OSBX_EXIT_SETUP; }

# osbx_report_cause FILE: the cause the host helper named in its stderr, a line {"error":"bug_report_refused","cause":"<word>",...}; only one word of the id alphabet counts,
# anything else (no file, no such line, a longer or odd text) is the cause helper. Prints the cause.
osbx_report_cause() {
  local c
  c=$(head -c 2000 "$1" 2>/dev/null | sed -n 's/^{"error":"bug_report_refused","cause":"\([^"]*\)".*/\1/p' | head -n 1)
  if osbx_bug_word "$c" 60; then printf '%s' "$c"; else printf helper; fi
}

# osbx_report_base_check WT: the base dir (its run dir holds the extract) must lie apart from the worktree, every --rw-path and every --ro-path, in both directions: on, above
# or below. A bind of one of them over or around the base would show the run dirs, or the extract itself, where the command can read or write them. Reads OSBX_BASE, rwpaths and ropaths.
osbx_report_base_check() {
  local o
  for o in "$1" ${rwpaths[@]+"${rwpaths[@]}"} ${ropaths[@]+"${ropaths[@]}"}; do
    osbx_disjoint "$OSBX_BASE" "$o" || { osbx_report_no base_overlap "the base dir '$OSBX_BASE' overlaps '$o' (the worktree, a --rw-path or a --ro-path); the run dir of the extract must lie apart"; return; }
  done
  return 0
}

# osbx_report_in_worktree WT: 0 when the hull folder or the module folder lies inside the checked worktree (or is it): a payload could write code there that
# the next start would run on the host (spec 065 D11). Compares canonical paths; runs before any helper code is read.
osbx_report_in_worktree() {
  local d mod
  mod=$(osbx_report_module_dir)
  for d in "$OSBX_SELF_DIR" ${mod:+"$mod"}; do
    case "$d/" in "$1/"*) return 0;; esac
  done
  return 1
}

# osbx_bug_report_make WT REPO: with --bug-report: refuses a hull inside the worktree (hull_in_worktree) BEFORE anything of the helper is read, loads the shell part
# and checks every module (helper_missing), then runs the host helper `extract`, which writes <run dir>/meta/bug-report.json (mode 0400) and prints its SHA-256; the hull
# repeats the SHA-256 on stderr. Every failure is 97 and stands in the way of the run: there is no run without the report. Reads OSBX_RUN, OSBX_NODE, OSBX_CONFIG_REF.
osbx_bug_report_make() {
  local wt=$1 repo=$2 shared=${OSBX_SELF_DIR%/*} m="$OSBX_RUN/$OSBX_META" sha rc=0 args
  [ -n "$OSBX_BUG_REPORT" ] || return 0
  [ -z "$OSBX_CONFIG_REPO" ] || { osbx_report_no config_repo "--bug-report is not run with --config-repo: the checked project and the snapshot are two directories"; return $OSBX_EXIT_SETUP; }
  osbx_report_base_check "$wt" || return
  if osbx_report_in_worktree "$wt"; then
    osbx_report_no hull_in_worktree "the hull or its module folder lies inside the checked worktree; use the hull of the main checkout"; return
  fi
  if [ "${OSBX_SELF_DIR##*/}" != bin ] || ! osbx_load_helper outer-sandbox-report.sh || ! osbx_report_check "$shared"; then
    osbx_report_no helper_missing "the report helper or one of its modules is not in its place (an exported hull has no --bug-report)"; return
  fi
  args=(extract --repo "$repo" --id "$OSBX_BUG_REPORT" --out "$m/bug-report.json")
  [ -z "$OSBX_BUG_SLUG" ] || args+=(--slug "$OSBX_BUG_SLUG")
  [ -z "$OSBX_CONFIG_REF" ] || args+=(--config-ref "$OSBX_CONFIG_REF")
  sha=$(osbx_report_run "$shared" "${args[@]}" 2>"$m/report.err") || rc=$?
  if [ "$rc" -ne 0 ] || [ ! -f "$m/bug-report.json" ] || [ -L "$m/bug-report.json" ]; then
    osbx_report_no "$(osbx_report_cause "$m/report.err")" "the host helper ended with $rc: $(osbx_clean "$(head -c 600 "$m/report.err" 2>/dev/null)")"; return
  fi
  case "$sha" in *[!0-9a-f]*|"") osbx_report_no helper "the host helper printed no SHA-256"; return;; esac
  [ "${#sha}" -eq 64 ] || { osbx_report_no helper "the host helper printed no SHA-256"; return; }
  OSBX_BUG_SHA=$sha
  osbx_err "bug_report_sha256 $sha"
}

# ---------------------------------------------------------------------------------------------------------------------------
# Signal forwarding (spec 048-hull-init-process). A HUP, INT or TERM that reaches the hull while the sandbox runs goes to the sandbox's own command, not to
# the outer bwrap (bwrap does not forward signals: the command would be SIGKILLed through --die-with-parent and its trap would never run). bwrap installs its own
# reaper as PID 1 of the new PID namespace and runs the command as PID 2; no init process is added and `--as-pid-1` is never used.
# The target is the ONE process of the host's /proc that
#   - sits directly below bwrap's reaper, which sits directly below the sandbox pid (OSBX_CHILD): target -> reaper -> OSBX_CHILD, two levels. That is the MEASURED chain
#     (systemd-run --scope execs bwrap). A deeper real chain, e.g. one more systemd-run level, is unmeasured: the forward would then only fall back to SIGTERM on the sandbox
#     pid, never hit a wrong process; the live measurement (plan L1-L3) may justify a deeper search. An orphan with an NSpid ending in 1 that bwrap's reaper adopted
#     (a nested unshare inside the sandbox) is no reaper: its PPid is not OSBX_CHILD, so a process below it never counts,
#   - has an NSpid of at least two fields whose last field is 2 (PID 2 of the new namespace), a reaper whose NSpid also has at least two fields and ends in 1, and is not a
#     zombie or dead,
#   - is unique (a second candidate means no target), and is checked AGAIN (same shape, same start time, field 22 of stat) right before the kill.
# Anything else falls back, silently, to what origin/main did: SIGTERM to the sandbox pid. The pid is read from /proc and a recheck narrows, but cannot close, the window
# in which a pid could be reused (microseconds; accepted, see the security review of spec 048). Only shell builtins are used (the host PATH stays OSBX_HOST_PATH).
# OSBX_PROC_ROOT is a constant of this script: an environment value of that name is overwritten when the file is sourced; only the unit cases change it, after sourcing.
# ---------------------------------------------------------------------------------------------------------------------------
OSBX_PROC_ROOT=/proc

# osbx_fwd_read PID: reads the status of PID below the proc root into OSBX_F_STATE (first letter), OSBX_F_PPID and OSBX_F_NSPID; fails when it cannot (a pid must be digits only)
osbx_fwd_read() {
  local k v seen=0
  OSBX_F_STATE=""; OSBX_F_PPID=""; OSBX_F_NSPID=""
  case ${1:-} in ''|*[!0-9]*) return 1;; esac
  while IFS=$'\t' read -r k v; do
    case $k in
      State:) OSBX_F_STATE=${v%% *}; seen=$((seen | 1));;
      PPid:) OSBX_F_PPID=$v; seen=$((seen | 2));;
      NSpid:) OSBX_F_NSPID=$v; seen=$((seen | 4)); break;;
    esac
  done 2>/dev/null < "$OSBX_PROC_ROOT/$1/status"
  [ "$seen" = 7 ]
}

# osbx_fwd_last NSPID MINFIELDS LAST: success when the NSpid value has at least MINFIELDS fields and the last one is exactly LAST
osbx_fwd_last() { local f; read -r -a f <<< "${1//$'\t'/ }"; [ "${#f[@]}" -ge "$2" ] && [ "${f[${#f[@]}-1]}" = "$3" ]; }

# osbx_fwd_shape PID CHILD: success when PID has the shape of the command of the sandbox CHILD (see the block above)
osbx_fwd_shape() {
  local par
  osbx_fwd_read "$1" || return 1
  case $OSBX_F_STATE in Z|X|"") return 1;; esac
  osbx_fwd_last "$OSBX_F_NSPID" 2 2 || return 1
  par=$OSBX_F_PPID
  osbx_fwd_read "$par" || return 1
  osbx_fwd_last "$OSBX_F_NSPID" 2 1 || return 1
  [ "$OSBX_F_PPID" = "$2" ]
}

# osbx_fwd_start PID: start time of PID (field 22 of stat) into OSBX_F_START; the comm field may hold spaces, so it is cut at the last ") "
osbx_fwd_start() {
  local line f
  OSBX_F_START=""
  case ${1:-} in ''|*[!0-9]*) return 1;; esac
  IFS= read -r line 2>/dev/null < "$OSBX_PROC_ROOT/$1/stat" || return 1
  read -r -a f <<< "${line##*) }"
  OSBX_F_START=${f[19]:-}
  case $OSBX_F_START in ''|*[!0-9]*) OSBX_F_START=""; return 1;; esac
}

# osbx_fwd_find CHILD: prints "<pid> <start time>" of the one matching process and returns 0; returns 1 with no output when there is none or more than one
osbx_fwd_find() {
  local child=${1:-} d pid found="" n=0
  case $child in ''|*[!0-9]*) return 1;; esac
  for d in "$OSBX_PROC_ROOT"/[0-9]*; do   # an unmatched pattern stays literal and is refused by osbx_fwd_read
    pid=${d##*/}
    osbx_fwd_shape "$pid" "$child" || continue
    n=$((n + 1)); found=$pid
  done
  [ "$n" = 1 ] || return 1
  osbx_fwd_start "$found" || return 1
  printf '%s %s\n' "$found" "$OSBX_F_START"
}

# osbx_fwd_recheck PID START CHILD: 0 only when PID still has the shape and START is still its start time (a reused pid fails one of the two)
osbx_fwd_recheck() { osbx_fwd_shape "$1" "$3" && osbx_fwd_start "$1" && [ "$OSBX_F_START" = "$2" ]; }

# osbx_fwd_signal SIGNUM CHILD: sends SIGNUM to the command of the sandbox CHILD (found, rechecked, then killed); with no valid target or when the kill fails: SIGTERM to CHILD,
# as origin/main did. Nothing is written to stderr on any path.
osbx_fwd_signal() {
  local num=$1 child=$2 found pid start
  if found=$(osbx_fwd_find "$child" 2>/dev/null) && read -r pid start <<< "$found" && osbx_fwd_recheck "$pid" "$start" "$child" 2>/dev/null; then
    kill -"$num" "$pid" 2>/dev/null && return 0
  fi
  kill -TERM "$child" 2>/dev/null
  return 0
}
