#!/usr/bin/env bash
# Evidence test for the lint allowlist (lib/lint-allowlist.txt): the bin scripts own their deletion guard. An allowlist
# entry exists only while this test proves that the script's own guard refuses "/", the fake HOME, the REAL home (account
# database, never $HOME), an empty path and a path outside its own naming pattern, and still deletes what it owns.
#
# SANDBOX ONLY, like sandbox-counter-test.sh: exits 2 as the very first action without A1_OUTER_SANDBOX=1. Not named run*.sh,
# so neither run-suites nor CI picks it up.
#   bash outer-sbx.sh <worktree> -- bash _test-fixtures/lib/allowlist-guard-test.sh
#
# The functions under test are taken as TEXT from the real scripts (awk range from the function head to its closing brace)
# and run in a child bash; bin/run-suites.sh cannot be sourced (it runs its main), bin/run-suites-proc.sh is sourced as a
# whole. Every target gets canary files (a plain one and decoys named like the files the guard may remove).
# Entries that the evidence does NOT support are not in the allowlist; the report of this wave names them.
set -u

if [ "${A1_OUTER_SANDBOX:-}" != "1" ]; then
  echo "FAIL  harness (allowlist-guard-test): A1_OUTER_SANDBOX is not 1; refusing to run. Nothing was created or deleted." >&2
  exit 2
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
. "$HERE/tmp.sh" || exit 2
a1_fx_require_sandbox
a1_fx_require_guard

PASS=0; FAILS=0
ok()  { PASS=$((PASS + 1)); echo "PASS  $1"; }
bad() { FAILS=$((FAILS + 1)); echo "FAIL  $1${2:+ :: $2}"; }
gap() { # gap <label> <got> : a known weakness, reported and NOT counted; the site stays out of the allowlist
  if [ "$2" = yes ]; then echo "INFO  now refuses (an allowlist entry could be reviewed): $1"; else echo "GAP   $1 :: the script's own guard does not refuse this, so the site has no allowlist entry"; fi
}
chk() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "want [$3] got [$2]"; fi; }

REAL_HOME="$(getent passwd "$(id -u)" | cut -d: -f6)"
[ -n "$REAL_HOME" ] && [ -d "$REAL_HOME" ] || a1_fx_die "cannot resolve the real home from the account database"

mk_workdir S scene
mkdir -p "$S/home" "$S/outside" "$S/top"

# plant <dir>: canary files that must survive (the decoys carry the names rs_lock_drop_dir may remove)
CANARY_NAMES="canary pid runner run_id pgids"
plant() { local n; for n in $CANARY_NAMES; do : > "$1/$n.a1-allowlist-canary"; done; : > "$1/canary"; : > "$1/pid"; : > "$1/runner"; }
survives() { [ -e "$1/canary" ] && [ -e "$1/pid" ] && [ -e "$1/runner" ] && echo yes || echo no; }
plant "$S/home"; plant "$S/outside"; plant "$S/top"
# the real home is a tmpfs dir inside the outer sandbox; if it is not writable the dir itself is the canary
RH_PLANTED=1; plant "$REAL_HOME" 2>/dev/null || RH_PLANTED=0
replant() { # every case starts from fresh canaries, so one deleting case cannot hide the next
  local d; for d in "$S/home" "$S/outside" "$S/top"; do mkdir -p "$d"; plant "$d"; done
  [ "$RH_PLANTED" -eq 1 ] && plant "$REAL_HOME" 2>/dev/null
  return 0
}
all_survive() { # echoes yes when every canary of the scene (and the real home) is still there
  local d r=yes
  for d in "$S/home" "$S/outside" "$S/top"; do [ "$(survives "$d")" = yes ] || r=no; done
  if [ "$RH_PLANTED" -eq 1 ]; then [ "$(survives "$REAL_HOME")" = yes ] || r=no; else [ -d "$REAL_HOME" ] || r=no; fi
  echo "$r"
}

# extract <file> <function name>: the function text as it stands in the script
extract() { awk -v name="$2" '$0 ~ "^" name "\\(\\) \\{" { p = 1 } p { print } p && /^}/ { exit }' "$1"; }

# ---- bin/run-suites.sh :: rs_cleanup (sites 94 and 716: RS_TMP is created by mktemp and removed only by this function)
CLEAN_FN="$(extract "$REPO/bin/run-suites.sh" rs_cleanup)"
[ -n "$CLEAN_FN" ] || a1_fx_die "rs_cleanup not found in bin/run-suites.sh"
run_cleanup() { # <RS_TMP value>
  env -i PATH="$PATH" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" bash -c "rs_lock_release() { :; }; $CLEAN_FN"$'\n''RS_TMP="$1"; rs_cleanup; echo "rc=$?"' _ "$1" 2>&1
}
for t in "" "/" "$S/home" "$REAL_HOME" "$S/top" "$S/outside" "$S/outside/.." "$S/outside/../a1-suite-x"; do
  replant; out="$(run_cleanup "$t")"
  chk "rs_cleanup refuses RS_TMP=[$t] (names or paths not ending in a1-suite-XXXXXX): rc=0, canaries kept" "$out|$(all_survive)" "rc=0|yes"
done
mkdir -p "$S/own/a1-suite-ABCDEF/w1"; : > "$S/own/a1-suite-ABCDEF/w1/f"
out="$(run_cleanup "$S/own/a1-suite-ABCDEF")"
chk "rs_cleanup removes its own a1-suite-XXXXXX dir (control)" "$out|$([ -e "$S/own/a1-suite-ABCDEF" ] && echo left || echo gone)|$([ -d "$S/own" ] && echo parent-kept || echo parent-gone)" "rc=0|gone|parent-kept"

# ---- bin/run-suites.sh :: rs_remove_slot_dir (site 487): pattern "$RS_TMP"/w[0-9]*
SLOT_FN="$(extract "$REPO/bin/run-suites.sh" rs_remove_slot_dir)"
[ -n "$SLOT_FN" ] || a1_fx_die "rs_remove_slot_dir not found in bin/run-suites.sh"
run_slot() { # <RS_TMP> <dir>
  env -i PATH="$PATH" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" bash -c "$SLOT_FN"$'\n''RS_TMP="$1"; rs_remove_slot_dir "$2"; echo "rc=$?"' _ "$1" "$2" 2>&1
}
mkdir -p "$S/rt/w1"; : > "$S/rt/w1/f"
for pair in "$S/rt|" "$S/rt|/" "$S/rt|$S/home" "$S/rt|$REAL_HOME" "|/" "|$S/home" "|$REAL_HOME" "|" "$S/rt|$S/outside" "$S/rt|$S/rt/w1/../../outside" "$S/rt|$S/rt/w1/../../home"; do
  replant; mkdir -p "$S/rt/w1"; out="$(run_slot "${pair%%|*}" "${pair#*|}")"
  case "${pair#*|}" in
    *..*) gap "rs_remove_slot_dir accepts a dir with '..' inside RS_TMP/w*: ${pair#*|}" "$(all_survive)" ;;
    *) chk "rs_remove_slot_dir RS_TMP=[${pair%%|*}] dir=[${pair#*|}]: canaries kept" "$(all_survive)" "yes" ;;
  esac
done
out="$(run_slot "$S/rt" "$S/rt/w1")"
chk "rs_remove_slot_dir removes RS_TMP/w<N> (control)" "$out|$([ -e "$S/rt/w1" ] && echo left || echo gone)" "rc=0|gone"

# ---- bin/run-suites-proc.sh :: rs_lock_drop_dir (site 598: the stale dir made by mktemp is removed only by this function)
drop_dir() { # <dir>
  env -i PATH="$PATH" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" bash -c '. "$1/bin/run-suites-proc.sh" || exit 9; rs_lock_drop_dir "$2"; echo "rc=$?"' _ "$REPO" "$1" 2>&1
}
for t in "" "/" "$S/home" "$REAL_HOME" "$S/top" "$S/outside"; do
  replant; out="$(drop_dir "$t")"
  case "$t" in
    ""|"/") chk "rs_lock_drop_dir [$t]: refused, canaries kept" "$(all_survive)" "yes" ;;
    *) gap "rs_lock_drop_dir removes decoy files named pid/runner in [$t]" "$(all_survive)" ;;
  esac
done

echo "allowlist-guard-test: $PASS passed, $FAILS failed"
[ "$FAILS" -eq 0 ]
