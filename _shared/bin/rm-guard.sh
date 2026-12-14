# rm-guard.sh: the shell twin of _shared/lib/rm-guard.cjs (spec 046). SOURCE it; it defines functions only and has no side effects.
#
#   a1_rm_guard_tree [--one-file-system] TARGET ROOT [ROOT...]   recursive removal of a tree
#   a1_rm_guard_file TARGET ROOT [ROOT...]                        removal of one file or link (refuses a directory)
#   a1_rm_guard_dir  TARGET ROOT [ROOT...]                        removal of an EMPTY directory
#   a1_rm_guard_check TARGET ROOT [ROOT...]                       the checks of a tree removal only (like assertRemovable): deletes nothing; a caller that must change modes before the removal calls it first
#
# Same checks, same reason ids and the same single stderr line as the node guard:
#   FAIL rm-guard: target=<t> reason=<id> roots=<r1,r2>
# A refusal returns 1 and deletes nothing; no refusal path returns success. Order: roots, target string, lexical protected check
# (tree only), realpath of the nearest existing ancestor of the parent, strictly below one root, then the removal. The removal
# runs `rm`/`rmdir` with `--`, on the normalized absolute path, so a target can never become an option.
# Protected: / /home /Users /root, the account-database home (getent, dscl, ~user; never only $HOME) and every ancestor of it,
# $HOME itself. A fake $HOME strictly below the tmp dir does not protect its own ancestors for a root at or below that tmp dir
# (rule of _test-fixtures/lib/tmp.sh). Bash 3.2 and GNU/BSD tools; POSIX only. The NUL checks of the node guard have no shell
# counterpart: a shell argument cannot hold a NUL byte.

# _a1_rg_show STRING -> _A1_RG_S: control characters as \xNN (the node guard does the same)
_a1_rg_show() {
  _A1_RG_S="$(
    LC_ALL=C
    s="$1"; out=""; i=0; n=${#s}
    while [ "$i" -lt "$n" ]; do
      c="${s:$i:1}"
      case "$c" in
        [[:cntrl:]]) out="$out$(printf '\\x%02x' "'$c")" ;;
        *) out="$out$c" ;;
      esac
      i=$((i + 1))
    done
    printf '%s' "$out"
  )"
}

# _a1_rg_refuse REASON TARGET [ROOT...]: writes the one line, returns 1
_a1_rg_refuse() {
  local reason="$1" target="$2" list="" first=1 r t
  shift 2
  _a1_rg_show "$target"; t="$_A1_RG_S"
  for r in "$@"; do
    _a1_rg_show "$r"
    if [ "$first" = 1 ]; then list="$_A1_RG_S"; first=0; else list="$list,$_A1_RG_S"; fi
  done
  printf 'FAIL rm-guard: target=%s reason=%s roots=%s\n' "$t" "$reason" "$list" >&2
  return 1
}

# _a1_rg_normalize ABS -> _A1_RG_N: lexical normalization (collapses //, /./ and /../), like path.resolve
_a1_rg_normalize() {
  local rest="${1#/}" seg out="" n=0 i
  local -a stack
  stack=()
  while [ -n "$rest" ]; do
    case "$rest" in
      */*) seg="${rest%%/*}"; rest="${rest#*/}" ;;
      *) seg="$rest"; rest="" ;;
    esac
    case "$seg" in
      ""|.) ;;
      ..) if [ "$n" -gt 0 ]; then n=$((n - 1)); fi ;;
      *) stack[$n]="$seg"; n=$((n + 1)) ;;
    esac
  done
  i=0
  while [ "$i" -lt "$n" ]; do out="$out/${stack[$i]}"; i=$((i + 1)); done
  [ -n "$out" ] || out=/
  _A1_RG_N="$out"
}

# _a1_rg_phys PATH -> _A1_RG_P: the physical path of an existing path (cd -P / pwd -P for a directory); 1 when it cannot be resolved
_a1_rg_phys() {
  local p="$1" d b
  _A1_RG_P=""
  if [ -d "$p" ]; then
    _A1_RG_P="$(CDPATH= cd -P -- "$p" 2>/dev/null && pwd -P)" || return 1
    [ -n "$_A1_RG_P" ] || return 1
    return 0
  fi
  [ -e "$p" ] || return 1
  d="${p%/*}"; [ -n "$d" ] || d=/
  b="${p##*/}"
  _a1_rg_phys "$d" || return 1
  if [ "$_A1_RG_P" = / ]; then _A1_RG_P="/$b"; else _A1_RG_P="$_A1_RG_P/$b"; fi
}

# _a1_rg_canon PATH -> _A1_RG_C: physical when it resolves, else the lexical form
_a1_rg_canon() {
  if _a1_rg_phys "$1"; then _A1_RG_C="$_A1_RG_P"; else _A1_RG_C="$1"; fi
}

# _a1_rg_below CHILD PARENT: 0 when CHILD is strictly below PARENT
_a1_rg_below() {
  [ "$1" != "$2" ] || return 1
  [ "$2" != / ] || return 0
  case "$1" in "$2"/*) return 0 ;; esac
  return 1
}

# _a1_rg_ancestor A D: 0 when A is a proper ancestor of D
_a1_rg_ancestor() {
  [ "$1" != "$2" ] || return 1
  [ "$1" != / ] || return 0
  case "$2" in "$1"/*) return 0 ;; esac
  return 1
}

# _a1_rg_account_home -> _A1_RG_H: the home of the account database (getent, dscl, ~user), HOME only as the last fallback
_a1_rg_account_home() {
  local u h=""
  u="$(id -un 2>/dev/null)" || u=""
  if command -v getent >/dev/null 2>&1; then h="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"; fi
  if [ -z "$h" ] && [ -n "$u" ] && command -v dscl >/dev/null 2>&1; then
    h="$(dscl . -read "/Users/$u" NFSHomeDirectory 2>/dev/null | sed -n 's/^NFSHomeDirectory:[[:space:]]*//p' | head -n 1)"
  fi
  if [ -z "$h" ] && [ -n "$u" ]; then h="$(eval "printf '%s' ~$u" 2>/dev/null)"; case "$h" in "~"*) h="" ;; esac; fi
  [ -n "$h" ] || h="${HOME:-}"
  _A1_RG_H="$h"
}

# _a1_rg_home_forms HOME ARRAYNAME: appends the lexical and physical forms of an absolute home to the named array (global)
_a1_rg_home_forms() {
  local h="$1" lex
  case "$h" in /*) ;; *) return 0 ;; esac
  _a1_rg_normalize "$h"; lex="$_A1_RG_N"
  _a1_rg_canon "$lex"
  if [ "$2" = real ]; then
    _A1_RG_REAL[${#_A1_RG_REAL[@]}]="$lex"
    if [ "$_A1_RG_C" != "$lex" ]; then _A1_RG_REAL[${#_A1_RG_REAL[@]}]="$_A1_RG_C"; fi
  else
    _A1_RG_ENV[${#_A1_RG_ENV[@]}]="$lex"
    if [ "$_A1_RG_C" != "$lex" ]; then _A1_RG_ENV[${#_A1_RG_ENV[@]}]="$_A1_RG_C"; fi
  fi
}

# _a1_rg_context: reads what is protected right now (never cached)
_a1_rg_context() {
  local t
  _A1_RG_REAL=(); _A1_RG_ENV=(); _A1_RG_TMP=""
  _a1_rg_account_home
  _a1_rg_home_forms "$_A1_RG_H" real
  _a1_rg_home_forms "${HOME:-}" env
  t="${TMPDIR:-${TMP:-${TEMP:-/tmp}}}"
  while [ "${#t}" -gt 1 ] && [ "${t%/}" != "$t" ]; do t="${t%/}"; done
  case "$t" in /*) _a1_rg_canon "$t"; _A1_RG_TMP="$_A1_RG_C" ;; esac
}

# _a1_rg_protected PATH TMPROOTED(0|1): 0 when protected
_a1_rg_protected() {
  local p="$1" h
  case "$p" in /|/home|/Users|/root) return 0 ;; esac
  for h in ${_A1_RG_REAL[@]+"${_A1_RG_REAL[@]}"}; do
    if [ "$p" = "$h" ] || _a1_rg_ancestor "$p" "$h"; then return 0; fi
  done
  for h in ${_A1_RG_ENV[@]+"${_A1_RG_ENV[@]}"}; do
    [ "$p" != "$h" ] || return 0
    if _a1_rg_ancestor "$p" "$h"; then
      if [ "$2" = 1 ] && [ -n "$_A1_RG_TMP" ] && _a1_rg_below "$h" "$_A1_RG_TMP"; then continue; fi
      return 0
    fi
  done
  return 1
}

# _a1_rg_check KIND TARGET ROOT...  (KIND tree|file|dir): returns 0 and sets _A1_RG_CAND, or refuses (returns 1)
_a1_rg_check() {
  local kind="$1" target="$2" raw lex real tmprooted anytmp=0 cand parent anc rest candreal i hit=0 n
  shift 2
  local -a rlex rreal
  rlex=(); rreal=()
  if [ "$#" -eq 0 ]; then _a1_rg_refuse roots-empty "$target"; return 1; fi
  _a1_rg_context
  for raw in "$@"; do
    if [ -z "$raw" ]; then _a1_rg_refuse root-empty "$target" "$@"; return 1; fi
    case "$raw" in /*) ;; *) _a1_rg_refuse root-not-absolute "$target" "$@"; return 1 ;; esac
    _a1_rg_normalize "$raw"; lex="$_A1_RG_N"
    case "$lex" in /|/home|/Users|/root) _a1_rg_refuse root-protected "$target" "$@"; return 1 ;; esac
    if [ ! -d "$lex" ]; then
      if [ -e "$lex" ]; then _a1_rg_refuse root-not-dir "$target" "$@"; else _a1_rg_refuse root-missing "$target" "$@"; fi
      return 1
    fi
    if ! _a1_rg_phys "$lex"; then _a1_rg_refuse root-missing "$target" "$@"; return 1; fi
    real="$_A1_RG_P"
    tmprooted=0
    if [ -n "$_A1_RG_TMP" ] && { [ "$real" = "$_A1_RG_TMP" ] || _a1_rg_below "$real" "$_A1_RG_TMP"; }; then tmprooted=1; anytmp=1; fi
    if _a1_rg_protected "$lex" "$tmprooted" || _a1_rg_protected "$real" "$tmprooted"; then
      _a1_rg_refuse root-protected "$target" "$@"; return 1
    fi
    rlex[${#rlex[@]}]="$lex"; rreal[${#rreal[@]}]="$real"
  done
  if [ -z "$target" ]; then _a1_rg_refuse target-empty "$target" "$@"; return 1; fi
  case "$target" in /*) ;; *) _a1_rg_refuse target-relative "$target" "$@"; return 1 ;; esac
  case "/$target/" in */../*) _a1_rg_refuse target-dotdot "$target" "$@"; return 1 ;; esac
  _a1_rg_normalize "$target"; cand="$_A1_RG_N"
  if [ "$kind" = tree ] && _a1_rg_protected "$cand" "$anytmp"; then _a1_rg_refuse target-protected "$target" "$@"; return 1; fi
  if [ "$cand" = / ]; then
    candreal=/
  else
    parent="${cand%/*}"; [ -n "$parent" ] || parent=/
    anc="$parent"
    while [ ! -e "$anc" ] && [ ! -L "$anc" ] && [ "$anc" != / ]; do anc="${anc%/*}"; [ -n "$anc" ] || anc=/; done
    if ! _a1_rg_phys "$anc"; then _a1_rg_refuse ancestor-unresolvable "$target" "$@"; return 1; fi
    if [ "$parent" = "$anc" ]; then rest=""; elif [ "$anc" = / ]; then rest="${parent#/}"; else rest="${parent#"$anc"/}"; fi
    candreal="$_A1_RG_P"
    if [ -n "$rest" ]; then if [ "$candreal" = / ]; then candreal="/$rest"; else candreal="$candreal/$rest"; fi; fi
    if [ "$candreal" = / ]; then candreal="/${cand##*/}"; else candreal="$candreal/${cand##*/}"; fi
  fi
  if [ "$kind" = tree ] && _a1_rg_protected "$candreal" "$anytmp"; then _a1_rg_refuse target-protected "$target" "$@"; return 1; fi
  n="${#rreal[@]}"; i=0
  while [ "$i" -lt "$n" ]; do
    if _a1_rg_below "$candreal" "${rreal[$i]}"; then hit=1; fi
    i=$((i + 1))
  done
  if [ "$hit" = 0 ]; then
    i=0
    while [ "$i" -lt "$n" ]; do
      if [ "$candreal" = "${rreal[$i]}" ]; then _a1_rg_refuse target-is-root "$target" "$@"; return 1; fi
      i=$((i + 1))
    done
    i=0
    while [ "$i" -lt "$n" ]; do
      if _a1_rg_ancestor "$candreal" "${rreal[$i]}"; then _a1_rg_refuse target-ancestor-of-root "$target" "$@"; return 1; fi
      i=$((i + 1))
    done
    _a1_rg_refuse target-outside-root "$target" "$@"; return 1
  fi
  if [ "$kind" = file ] && [ -d "$cand" ] && [ ! -L "$cand" ]; then _a1_rg_refuse is-directory "$target" "$@"; return 1; fi
  _A1_RG_CAND="$cand"
  return 0
}

a1_rm_guard_tree() {
  local ofs=""
  if [ "${1:-}" = "--one-file-system" ]; then ofs="--one-file-system"; shift; fi
  _a1_rg_check tree "${1:-}" "${@:2}" || return 1
  if [ -n "$ofs" ]; then rm -rf --one-file-system -- "$_A1_RG_CAND"; else rm -rf -- "$_A1_RG_CAND"; fi
}

a1_rm_guard_check() {
  _a1_rg_check tree "${1:-}" "${@:2}"
}

a1_rm_guard_file() {
  _a1_rg_check file "${1:-}" "${@:2}" || return 1
  rm -f -- "$_A1_RG_CAND"
}

a1_rm_guard_dir() {
  _a1_rg_check dir "${1:-}" "${@:2}" || return 1
  rmdir -- "$_A1_RG_CAND"
}
