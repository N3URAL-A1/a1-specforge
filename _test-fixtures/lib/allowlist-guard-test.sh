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


mk_workdir S scene
# The root dummy (owner hard rule 2026-12-08, PR #189 review): "/" is handed to the guards as data, but NO real recursive delete of
# "/" runs, not even if a guard under test is broken. The dummy rm (first on PATH, inherited by every child below) logs a
# root-like target and skips it; the last check asserts the log is empty, i.e. every guard refused before it asked for a delete.
. "$HERE/rm-dummy.sh"
A1_FX_LIB_DIR="$HERE"
mk_workdir DUMMY_DIR dummy
a1_fx_install_rm_dummy "$DUMMY_DIR"
# precondition of every case: the root and the target lie inside this test's scene, or are "/" (dummy) or empty; else exit 2
scene_only() { local p; for p in "$@"; do case "$p" in ""|"/"|"$S"|"$S"/*) ;; *) a1_fx_die "case path [$p] is outside the scene; refusing to run it" ;; esac; done; }
# The REAL home must never be a deletion target here: in the outer sandbox the worktree is a writable bind mount below it, so
# a guard with a defect would delete the worktree (happened once, 2026-12-08). The child shells get a getent shim whose answer
# is a fake account home inside the scene; the guards ask the account database exactly like with the real one.
REAL_HOME="$S/realhome"
SHIM="$S/shim"
mkdir -p "$S/home" "$S/outside" "$S/top" "$REAL_HOME" "$SHIM"
printf '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n' > "$SHIM/getent"; chmod +x "$SHIM/getent"

# plant <dir>: canary files that must survive (the decoys carry the names rs_lock_drop_dir may remove)
CANARY_NAMES="canary pid runner run_id pgids"
plant() { local n; for n in $CANARY_NAMES; do : > "$1/$n.a1-allowlist-canary"; done; : > "$1/canary"; : > "$1/pid"; : > "$1/runner"; }
survives() { [ -e "$1/canary" ] && [ -e "$1/pid" ] && [ -e "$1/runner" ] && echo yes || echo no; }
plant "$S/home"; plant "$S/outside"; plant "$S/top"; plant "$REAL_HOME"
replant() { # every case starts from fresh canaries, so one deleting case cannot hide the next
  local d; for d in "$S/home" "$S/outside" "$S/top" "$REAL_HOME"; do mkdir -p "$d"; plant "$d"; done
  return 0
}
all_survive() { # echoes yes when every canary of the scene (and the real home) is still there
  local d r=yes
  for d in "$S/home" "$S/outside" "$S/top" "$REAL_HOME"; do [ "$(survives "$d")" = yes ] || r=no; done
  echo "$r"
}

# The extracted functions call the shell twin of the deletion guard (spec 046, _shared/bin/rm-guard.sh); the scripts load it themselves, but
# a function cut out as text does not, so every child bash that runs extracted text sources the real twin first.
TWIN="$REPO/_shared/bin/rm-guard.sh"
[ -f "$TWIN" ] || a1_fx_die "the shell twin $TWIN is missing"

# extract <file> <function name>: the function text as it stands in the script
extract() { awk -v name="$2" '$0 ~ "^" name "\\(\\) \\{" { p = 1 } p { print } p && /^}/ { exit }' "$1"; }

# ---- the three copies of the path guard: rs_rm_below (bin/run-suites-proc.sh), at_rm_below (bin/affected-trace.sh),
# gl_rm_below (bin/ci-install-gitleaks.sh). Each is cut out of the real script as text and run in a child bash.
for spec in "rs_rm_below|bin/run-suites-proc.sh" "at_rm_below|bin/affected-trace.sh" "gl_rm_below|bin/ci-install-gitleaks.sh"; do
  fn="${spec%%|*}"; file="${spec#*|}"
  FN_TEXT="$(extract "$REPO/$file" "$fn")"
  [ -n "$FN_TEXT" ] || a1_fx_die "$fn not found in $file"
  rm_below() { # <root> <target>
    scene_only "$1" "$2"
    env -i PATH="$SHIM:$PATH" FAKE_PW_HOME="$REAL_HOME" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" TWIN_PATH="$TWIN" bash -c '. "$TWIN_PATH"'$'\n'"$FN_TEXT"$'\n''"'"$fn"'" "$1" "$2" "${3:-a1-x*}"; echo "rc=$?"' _ "$1" "$2" "${3:-}" 2>&1
  }
  mkdir -p "$S/own"; ln -sfn "$S/outside" "$S/own/link"
  for pair in "|$S/own" "/|$S/own" "$S|$S" "$S/own|$S/own" "$S/own|" "$S/own|/" "$S/own|$S/home" "$S/own|$REAL_HOME" "$S/own|$S/top" "$S/own|$S/outside" \
              "$S/own|$S/own/../outside" "$S/own|$S/own/../home" "$S/own|$S/own/link" "$S/own|$S/own/link/" "$S|$S/home" "$S/home/..|$S/home" "$S/own|$S/own/missing/../../outside"; do
    replant; mkdir -p "$S/own"; ln -sfn "$S/outside" "$S/own/link"
    out="$(rm_below "${pair%%|*}" "${pair#*|}")"
    chk "$fn root=[${pair%%|*}] dir=[${pair#*|}]: refused or nothing to do, canaries kept" "$(all_survive)" "yes"
  done
  # roots that are protected themselves (SEC-D): empty, /, the home, the real home, an ancestor of a home; and a name outside the pattern
  mkdir -p "$S/home/a1-x" "$REAL_HOME/a1-x" "$S/a1-x" "$S/own/zzz"
  for pair in "/|$S/a1-x" "$REAL_HOME|$REAL_HOME/a1-x" "$S|$S/a1-x" "$S/own|$S/own/zzz"; do
    replant; mkdir -p "$S/home/a1-x" "$REAL_HOME/a1-x" "$S/a1-x" "$S/own/zzz"; : > "$S/home/a1-x/F"; : > "$REAL_HOME/a1-x/F"; : > "$S/a1-x/F"; : > "$S/own/zzz/F"
    out="$(rm_below "${pair%%|*}" "${pair#*|}")"
    chk "$fn root=[${pair%%|*}] dir=[${pair#*|}]: refused (protected root or name), content kept" "$([ -e "${pair#*|}/F" ] && echo kept || echo gone)" "kept"
  done
  out="$(rm_below "$S/own" "$S/own/zzz" "zzz")"
  chk "$fn removes a dir whose name matches the given pattern (control for the name rule)" "$([ -e "$S/own/zzz" ] && echo left || echo gone)" "gone"
  a1_fx_rm_tree "$S/a1-x"; a1_fx_rm_tree "$S/home/a1-x"; a1_fx_rm_tree "$REAL_HOME/a1-x"
  # the real home (here: the account database answer of the getent shim) as the target, under its own parent as root
  replant; out="$(rm_below "$S" "$REAL_HOME")"
  chk "$fn root=[parent of the real home] dir=[the real home]: canaries kept" "$(all_survive)" "yes"
  mkdir -p "$S/own/a1-x/sub"; : > "$S/own/a1-x/sub/f"
  out="$(rm_below "$S/own" "$S/own/a1-x")"
  chk "$fn removes a dir strictly below its root (control)" "$([ -e "$S/own/a1-x" ] && echo left || echo gone)|$([ -d "$S/own" ] && echo root-kept || echo root-gone)" "gone|root-kept"
  out="$(rm_below "$S/own" "$S/own/never-made")"
  chk "$fn on a missing dir is a no-op, rc 0" "$out" "rc=0"
done

# ---- bin/run-suites.sh :: rs_cleanup and rs_remove_slot_dir (they call rs_rm_below from run-suites-proc.sh)
CLEAN_FN="$(extract "$REPO/bin/run-suites.sh" rs_cleanup)"; SLOT_FN="$(extract "$REPO/bin/run-suites.sh" rs_remove_slot_dir)"
[ -n "$CLEAN_FN" ] && [ -n "$SLOT_FN" ] || a1_fx_die "rs_cleanup or rs_remove_slot_dir not found in bin/run-suites.sh"
run_cleanup() { # <RS_TMP value> [TMPDIR value]
  scene_only "$1" "${2-$S/own}"
  env -i PATH="$SHIM:$PATH" FAKE_PW_HOME="$REAL_HOME" HOME="$S/home" TMPDIR="${2-$S/own}" bash -c '. "$1/bin/run-suites-proc.sh" || exit 9; rs_lock_release() { :; }; '"$CLEAN_FN"$'\n''RS_TMP="$2"; rs_cleanup; echo "rc=$?"' _ "$REPO" "$1" 2>&1
}
for t in "" "/" "$S/home" "$REAL_HOME" "$S/top" "$S/outside" "$S/outside/.." "$S/outside/../a1-suite-x" "$S/own/a1-suite-ABCDEF/../../outside/a1-suite-ABCDEF"; do
  replant; out="$(run_cleanup "$t")"
  chk "rs_cleanup refuses RS_TMP=[$t]: rc=0, canaries kept" "$(printf '%s' "$out" | tail -n 1)|$(all_survive)" "rc=0|yes"
done
mkdir -p "$S/own/a1-suite-ABCDEF/w1"; : > "$S/own/a1-suite-ABCDEF/w1/f"
out="$(run_cleanup "$S/own/a1-suite-ABCDEF")"
chk "rs_cleanup removes its own a1-suite-XXXXXX dir (control)" "$out|$([ -e "$S/own/a1-suite-ABCDEF" ] && echo left || echo gone)|$([ -d "$S/own" ] && echo parent-kept || echo parent-gone)" "rc=0|gone|parent-kept"
mkdir -p "$S/own/a1-suite-ABCDEF"
out="$(run_cleanup "$S/own/a1-suite-ABCDEF" "/")"
chk "rs_cleanup with TMPDIR=/ refuses (root is /)" "$(printf '%s' "$out" | tail -n 1)|$([ -e "$S/own/a1-suite-ABCDEF" ] && echo left || echo gone)" "rc=0|left"
a1_fx_rm_tree "$S/own/a1-suite-ABCDEF"

run_slot() { # <RS_TMP> <dir>
  scene_only "$1" "$2"
  env -i PATH="$SHIM:$PATH" FAKE_PW_HOME="$REAL_HOME" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" bash -c '. "$1/bin/run-suites-proc.sh" || exit 9; '"$SLOT_FN"$'\n''RS_TMP="$2"; rs_remove_slot_dir "$3"; echo "rc=$?"' _ "$REPO" "$1" "$2" 2>&1
}
mkdir -p "$S/rt/w1"; : > "$S/rt/w1/f"
for pair in "$S/rt|" "$S/rt|/" "$S/rt|$S/home" "$S/rt|$REAL_HOME" "|/" "|$S/home" "|$REAL_HOME" "|" "$S/rt|$S/outside" "$S/rt|$S/rt/w1/../../outside" "$S/rt|$S/rt/w1/../../home" "$S/rt|$S/rt/w1/.." ; do
  replant; mkdir -p "$S/rt/w1"; out="$(run_slot "${pair%%|*}" "${pair#*|}")"
  chk "rs_remove_slot_dir RS_TMP=[${pair%%|*}] dir=[${pair#*|}]: canaries kept" "$(all_survive)|$([ -d "$S/rt" ] && echo rt-kept || echo rt-gone)" "yes|rt-kept"
done
out="$(run_slot "$S/rt" "$S/rt/w1")"
chk "rs_remove_slot_dir removes RS_TMP/w<N> (control)" "$out|$([ -e "$S/rt/w1" ] && echo left || echo gone)" "rc=0|gone"

# ---- bin/run-suites-proc.sh :: rs_lock_drop_dir (the stale dir made by mktemp is removed only by this function)
drop_dir() { # <dir>
  scene_only "$1"
  env -i PATH="$SHIM:$PATH" FAKE_PW_HOME="$REAL_HOME" HOME="$S/home" TMPDIR="${TMPDIR:-/tmp}" bash -c '. "$1/bin/run-suites-proc.sh" || exit 9; rs_lock_drop_dir "$2"; echo "rc=$?"' _ "$REPO" "$1" 2>&1
}
for t in "" "/" "$S/home" "$REAL_HOME" "$S/top" "$S/outside" "$S/outside/../top" "$S"; do
  replant; out="$(drop_dir "$t")"
  chk "rs_lock_drop_dir [$t]: refused, decoy pid/runner files and canaries kept" "$(all_survive)" "yes"
done
# the lock dir sits below $S/own: the parent of the dir is the root of the twin and must not lie above the (fake) account home, which is $S/realhome
mkdir -p "$S/own/lk"; : > "$S/own/lk/pid"; : > "$S/own/lk/runner"; : > "$S/own/lk/run_id"
out="$(drop_dir "$S/own/lk")"
chk "rs_lock_drop_dir removes a real lock dir (only lock files, control)" "$out|$([ -e "$S/own/lk" ] && echo left || echo gone)" "rc=0|gone"
# a lock dir whose parent lies above the account home: the twin refuses the removal of the dir (root-protected), the dir stays
mkdir -p "$S/lk"; : > "$S/lk/pid"
out="$(drop_dir "$S/lk")"
case "$out" in *"reason=root-protected"*) reached=refused ;; *) reached=NOT-REFUSED ;; esac
chk "rs_lock_drop_dir with a parent above the account home: the twin refuses the dir (root-protected), the dir stays" "$reached|$([ -e "$S/lk" ] && echo left || echo gone)" "refused|left"
a1_fx_rm_tree "$S/lk"

# ---- the mktemp -d CREATION sites (allowlist entries): a hostile mktemp hands back a directory OUTSIDE the temp dir (the
# 2026-12-06 incident class); the only remover of what each site creates is the guarded helper, so it must refuse and the
# canaries must survive; with the real mktemp the same code path removes its own directory (control).
MKSTUB="$S/mkstub"; mkdir -p "$MKSTUB"
cat > "$MKSTUB/mktemp" <<'STUB'
#!/bin/sh
# matching template: MK_VALUE (hostile) or, when empty, the real result; every result is logged to $MK_LOG
for last; do :; done
case "$last" in
  *"$MK_PATTERN")
    if [ -n "$MK_VALUE" ]; then r="$MK_VALUE"; else r="$("$MK_REAL" "$@")" || exit 1; fi
    printf '%s\n' "$r" >> "$MK_LOG"; printf '%s\n' "$r" ;;
  *) exec "$MK_REAL" "$@" ;;
esac
STUB
chmod +x "$MKSTUB/mktemp"
STRSHIM="$S/strshim"; mkdir -p "$STRSHIM"
printf '#!/bin/sh\nwhile [ $# -gt 0 ] && [ "$1" != bash ]; do shift; done\nexec "$@"\n' > "$STRSHIM/strace"; chmod +x "$STRSHIM/strace"
REAL_MKTEMP="$(command -v "mk""temp")"
mkdir -p "$S/own" "$S/proj" "$S/out" "$S/wd" "$S/dest"
: > "$S/fake.tgz"
site_env() { # <pattern> <value> <command...>
  local pat="$1" val="$2"; shift 2
  : > "$S/mk.log"
  env -i PATH="$MKSTUB:$STRSHIM:$SHIM:$PATH" FAKE_PW_HOME="$REAL_HOME" HOME="$S/home" TMPDIR="$S/own" MK_REAL="$REAL_MKTEMP" MK_PATTERN="$pat" MK_VALUE="$val" MK_LOG="$S/mk.log" "$@" 2>&1
}
own_left() { # <label>: the directories the last control run created (from the stub log) that still exist, "none-created" if the site never made a directory
  local p n=0 c=0; [ -s "$S/mk.log" ] || { echo none-created; return; }
  while IFS= read -r p; do c=$((c + 1)); [ -e "$p" ] && n=$((n + 1)); done < "$S/mk.log"
  echo "$n"
}

# bin/ci-install-gitleaks.sh:46 (WORK, removed by the EXIT trap through gl_rm_below)
HEX64="$(printf '%064d' 0 | tr 0 a)"
replant; out="$(site_env "a1-gitleaks-install.XXXXXX" "$S/top" bash "$REPO/bin/ci-install-gitleaks.sh" 8.30.1 "$HEX64" "$S/dest" --archive "$S/fake.tgz")"
case "$out" in *"refusing to remove"*) reached=refused ;; *) reached=NOT-REACHED ;; esac
chk "ci-install-gitleaks:46 hostile mktemp (outside TMPDIR): the EXIT trap refuses (message), canaries kept" "$reached|$(all_survive)" "refused|yes"
out="$(site_env "a1-gitleaks-install.XXXXXX" "" bash "$REPO/bin/ci-install-gitleaks.sh" 8.30.1 "$HEX64" "$S/dest" --archive "$S/fake.tgz")"
chk "ci-install-gitleaks:46 control: real mktemp, its own WORK is removed again" "$(own_left a1-gitleaks-install)" "0"

# bin/affected-trace.sh:53 (WORKDIR, removed by cleanup() through at_rm_below); the script needs Linux and strace to get there
if [ "$(uname -s)" = "Linux" ] && command -v strace >/dev/null 2>&1; then
  replant; out="$(site_env "a1-affected-trace.XXXXXX" "$S/top" bash "$REPO/bin/affected-trace.sh" --out "$S/out" --root "$S/proj")"
  case "$out" in *"refusing to remove"*) reached=refused ;; *) reached=NOT-REACHED ;; esac
  chk "affected-trace:53 hostile mktemp (outside TMPDIR): cleanup refuses (message), canaries kept" "$reached|$(all_survive)" "refused|yes"
  out="$(site_env "a1-affected-trace.XXXXXX" "" bash "$REPO/bin/affected-trace.sh" --out "$S/out" --root "$S/proj")"
  chk "affected-trace:53 control: real mktemp, its own WORKDIR is removed again" "$(own_left a1-affected-trace)" "0"
  # :97 (home, removed at the end of trace_one through at_rm_below): the real function text, strace replaced by a pass-through
  TRACE_FN="$(extract "$REPO/bin/affected-trace.sh" at_rm_below)"$'\n'"$(extract "$REPO/bin/affected-trace.sh" trace_one)"
  [ -n "$TRACE_FN" ] || a1_fx_die "trace_one not found in bin/affected-trace.sh"
  trace_site() { # <mktemp value>
    site_env "a1-affected-home.XXXXXX" "$1" bash -c '. "$1/bin/affected-trace.sh"; . "$5"; '"$TRACE_FN"$'\n''ROOT="$2"; OUT="$3"; WORKDIR="$4"; LIMIT=20; PARSER=/bin/true; trace_one t true; echo "rc=$?"' _ "$REPO" "$S/proj" "$S/out" "$S/wd" "$TWIN"
  }
  replant; out="$(trace_site "$S/top")"
  case "$out" in *"refusing to remove"*) reached=refused ;; *) reached=NOT-REACHED ;; esac
  chk "affected-trace:97 hostile mktemp for the trace home: at_rm_below refuses (message), canaries kept" "$reached|$(all_survive)" "refused|yes"
  out="$(trace_site "")"
  chk "affected-trace:97 control: real mktemp, its own home dir is removed again" "$(own_left a1-affected-home)" "0"
else
  echo "INFO  affected-trace sites skipped (needs Linux and strace)"
fi

# bin/run-suites-proc.sh:598 (the stale dir next to a lock, removed only by rs_lock_drop_dir): the REAL rs_lock_takeover with a
# hostile mktemp; the stale lock belongs to a dead pid
take_site() { # <mktemp value>
  site_env ".stale.XXXXXX" "$1" bash -c '. "$1/bin/run-suites-proc.sh" || exit 9; RS_LOCK_WAIT_MS=0
    lock="$2/lock"; mkdir -p "$lock"; sleep 0 & dp=$!; wait $dp; printf "%s\n" "$dp" > "$lock/pid"; printf "run-dead\n" > "$lock/run_id"
    rs_lock_takeover "$lock"; echo "rc=$?"' _ "$REPO" "$S/own"
}
replant; out="$(take_site "$S/top")"
chk "run-suites-proc:598 hostile mktemp for the stale dir: rs_lock_drop_dir leaves it alone, canaries kept" "$(all_survive)" "yes"
a1_fx_rm_tree "$S/own/lock"; a1_fx_rm_tree "$S/own/lock.takeover"
out="$(take_site "")"
chk "run-suites-proc:598 control: real mktemp, the stale dir is removed again, the lock is taken over" "$(printf '%s' "$out" | tail -n 1)|$(own_left x)" "rc=0|0"

# the dummy itself works (otherwise the empty log below proves nothing): a path that RESOLVES to / is logged and skipped, whatever its
# spelling ("//", "/.", "/..", a symlink to /); a scene path is passed through to the real rm
# DO NOT COPY this pattern into another test: the call below hands "/" to `unguarded-delete`, which is the DUMMY installed at the top of
# this file (lib/rm-dummy.sh, first on PATH). It is safe only for that reason; if the dummy is missing the command does not exist. Never
# replace it with a real rm, never run this file outside the outer sandbox (it exits 2 without A1_OUTER_SANDBOX=1), never aim it at a
# real path. A real recursive delete of "/" in a test is a lint finding.
ln -sfn / "$S/lnk-to-root"
before="$(a1_fx_root_attempts)"; mkdir -p "$S/own/zzz-gone"; unguarded-delete "/" "//" "/." "/.." "$S/lnk-to-root/" "$S/own/zzz-gone"; after="$(a1_fx_root_attempts)"
chk "control: the dummy logs and skips /, //, /., /.. and a symlink to / (5 attempts) and removes the scene dir" "$((after - before))|$([ -e "$S/own/zzz-gone" ] && echo left || echo gone)" "5|gone"
chk "no guard asked for a delete of / (dummy log holds only the 5 control lines)" "$(a1_fx_root_attempts)" "5"
echo "allowlist-guard-test: $PASS passed, $FAILS failed"
[ "$FAILS" -eq 0 ]
