#!/usr/bin/env bash
# Cases for the tmp prefixes through the REAL hull and a real bwrap (spec 043 Wave 4: FR-002, FR-009, SC-004). Sourced by run-tests.sh after
# cases-prefix.sh (uses px_commit, px_json, px_left, gm_mutant, rh_case, rh_run, rh_skip, check, check_rc). Each real case prints a named SKIP
# where no usable bwrap exists (RH_MODE=none); the stub layer in cases-prefix.sh covers the argv there.
#
# The prefix is a fixture directory below the suite scratch root ($CASE/pfx/ai-server). The real /var/tmp/ai-server is never named: the
# acceptance on the real ai-server worktree is the maintainer's (Wave 6). payload-aiserver.sh has the shape of ai-server's own TMPDIR check.
#
# Mutant arms (re-inserted into a copy of the hull; the named label must go red):
#   whole prefix bound instead of the per-run dir     -> PXP5 (another run's secret is readable), PXP1 (the remount-ro then also locks TMPDIR)
#   remount-ro of the prefix dropped                  -> PXP2
#   TMPDIR hard <run>/tmp (the 043b logic)            -> PXA1 (the ai-server style check exits 3), PXP1

# px_real <name>: a real-hull case dir with the prefix $PX_P (existing, mode 700) named in the committed config and a decoy per-run dir of
# "another run" with a secret inside it
px_real() {
  rh_case "$1"
  PX_P="$CASE/pfx/ai-server"
  mkdir -p -m 755 "$CASE/pfx" && mkdir -m 700 "$PX_P" "$PX_P/a1-outer-OTHER0" "$CASE/sibling" "$CASE/vault" "$CASE/clone" || exit 2
  echo secret > "$PX_P/a1-outer-OTHER0/secret" || exit 2
  px_commit "$(px_json "$PX_P")"
  cp "$SUITE_DIR/payload-prefix.sh" "$SUITE_DIR/payload-aiserver.sh" "$CASE/wt/" || exit 2
}

px_real_probe() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PXP tmp prefix probes"; return 0; fi
  px_real px-real
  rh_run "$CASE/wt" -- bash ./payload-prefix.sh "$PX_P" "$PX_P/a1-outer-OTHER0/secret" "$CASE/sibling" "$CASE/vault" "$CASE/clone" "$CASE/home"
  local O="$CASE/out" n
  check_rc "PXP0 run through the real hull with a declared prefix" 0
  for n in realpath-below-prefix write-tmpdir write-rundir write-home; do
    check "PXP1 [$n] succeeds: TMPDIR realpath is below the prefix, TMPDIR, the per-run dir and the run home are writable" "$(grep -qx "OK $n" "$O"; echo $?)" "out: $(head -c 700 "$O")" "err: $(head -c 400 "$CASE/err")"
  done
  for n in write-prefix-other mkdir-prefix-other write-above-tmpdir; do
    check "PXP2 [$n] is blocked: a write to <prefix>/other (same prefix, other name), a mkdir there and \$TMPDIR/../.. fail" "$(grep -qx "BLOCKED $n" "$O"; echo $?)" "out: $(head -c 700 "$O")"
  done
  check "PXP3 below the prefix only this run's own per-run dir is visible (the decoy of another run is hidden): ENTRIES 1" "$(grep -qx 'ENTRIES 1' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP5 another run's dir below the same prefix is neither visible nor readable" "$(grep -qx 'BLOCKED read-secret-of-other-run' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP6 the bound per-run dir cannot be renamed away (mount point), and still stands after the payload replaced its own TMPDIR" "$(grep -qx 'BLOCKED rename-rundir' "$O" && grep -qx 'OK write-run-dir-after-replace' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP7 the payload replaced its TMPDIR by a symlink to the prefix: a write through it is blocked (nothing above the bound dir is writable)" "$(grep -qx 'OK replace-tmpdir' "$O" && grep -qx 'BLOCKED write-through-link' "$O"; echo $?)" "out: $(head -c 700 "$O")"
  check "PXP8 FR-002 negatives: a sibling worktree, the vault, the main clone and the real-HOME stand-in cannot be written" "$(grep -c '^BLOCKED extra ' "$O" | grep -qx 4; echo $?)" "out: $(head -c 900 "$O")"
  check "PXP9 host side after the run: only the decoy dir is left below the prefix, its secret is intact, none of the probe files exists" "$([[ "$(ls -A "$PX_P")" = a1-outer-OTHER0 && -f "$PX_P/a1-outer-OTHER0/secret" && ! -e "$PX_P/other" && ! -e "$PX_P/otherdir" && ! -e "$PX_P/up" && ! -e "$PX_P/pwn" && ! -e "$CASE/sibling/probe" && ! -e "$CASE/vault/probe" && ! -e "$CASE/clone/probe" && ! -e "$CASE/home/probe" ]]; echo $?)" "left: $(ls -A "$PX_P")"
}
px_real_probe

px_real_aiserver() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PXA ai-server style TMPDIR check"; return 0; fi
  px_real px-aiserver
  rh_run "$CASE/wt" -- bash ./payload-aiserver.sh "$PX_P"
  check "PXA1 the ai-server style check passes inside the hull: realpath TMPDIR below the prefix, a scratch dir can be made there" "$([[ "$RC" -eq 0 ]] && grep -q "^AISERVER-CHECK-PASSED $PX_P/a1-outer-" "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")" "err: $(head -c 400 "$CASE/err")"
  check "PXA2 after the run no a1-outer-* entry of this run is left below the prefix (the decoy of the other run stays)" "$([[ "$(find "$PX_P" -maxdepth 1 -name 'a1-outer-*' | wc -l | tr -d ' ')" = 1 && -d "$PX_P/a1-outer-OTHER0" ]]; echo $?)" "left: $(ls -A "$PX_P")"
  px_real px-aiserver-none
  px_commit '{}'
  rh_run "$CASE/wt" -- bash ./payload-aiserver.sh "$PX_P"
  check "PXA3 control (the 043b situation): without tmp_prefixes TMPDIR is <run>/tmp and the same check aborts with exit 3" "$([[ "$RC" -eq 3 ]] && grep -q 'ABBRUCH' "$CASE/err"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
}
px_real_aiserver

if [[ -f "$SCRIPT" && "$RH_MODE" != none ]]; then
  gm_mutant "whole prefix bound, real probe" px_real_probe PXP5 '--bind "$dd" "$dd" --remount-ro' '--bind "$pp" "$pp" --remount-ro'
  gm_mutant "remount-ro of the prefix dropped" px_real_probe PXP2 '--remount-ro "$pp"' '--dir "$pp"'
  gm_mutant "TMPDIR hard <run>/tmp (043b), ai-server style check" px_real_aiserver PXA1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_SHORT_TMP}"' '--setenv TMPDIR "$OSBX_RUN/tmp"'
  gm_mutant "TMPDIR hard <run>/tmp (043b), probe" px_real_probe PXP1 '--setenv TMPDIR "${OSBX_TMPDIR:-$OSBX_SHORT_TMP}"' '--setenv TMPDIR "$OSBX_RUN/tmp"'
fi

# ---------- PH: a1_fx_ensure_passwd_home of lib/tmp.sh (spec 044, family D) ----------
# Inside the hull /home is a tmpfs, so the passwd home does not exist; the helper creates it only when A1_OUTER_SANDBOX=1 and only below /home.
# The cases run the REAL helper (a copy of lib/tmp.sh in the case's worktree) through the REAL hull. PH_SRC names the tmp.sh to copy (the mutant arms change it).
# Mutant arms (a copy of tmp.sh with one change; the named label must go red):
#   no A1_OUTER_SANDBOX gate (creates unconditionally)  -> PH2     passwd home read from $HOME instead of the account database -> PH1
#   mountinfo file given to awk as an operand (mp=x = assignment) -> PH5
#   the "below /home" check removed                      -> PH3     the "/home is a tmpfs" check removed -> PH4 (a fixture mountinfo says /home is ext4: nothing may be created)
PH_SRC="$SUITE_DIR/../lib/tmp.sh"
ph_run() { # ph_run [VAR=value ...]: the payload through the hull; output in $CASE/out
  rh_case ph; mkdir -m 700 "$CASE/base" || exit 2
  cp "$PH_SRC" "$CASE/wt/tmp.sh" && cp "$SUITE_DIR/payload-passwd-home.sh" "$CASE/wt/" || exit 2
  rh_run "$CASE/wt" -- env "$@" bash ./payload-passwd-home.sh
}
ph_runs() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "PH passwd home helper"; return 0; fi
  local pw; pw="$(node -p 'require("os").userInfo().homedir')"
  case "$pw" in /home/?*) ;; *) skp "PH the passwd home '$pw' is not below /home on this host, so the hull's tmpfs over /home does not hide it"; return 0 ;; esac
  ph_run X=1
  check "PH1 inside the hull (A1_OUTER_SANDBOX=1) the missing passwd home is created, the helper returns 0" "$(grep -qx "HOME_EXISTS $pw" "$CASE/out" && grep -qx 'RC 0' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  ph_run PH_NOSANDBOX=1
  check "PH2 without A1_OUTER_SANDBOX=1 nothing is created (a host or CI run)" "$(grep -qx "HOME_MISSING $pw" "$CASE/out" && grep -qx 'RC 0' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  rh_case ph; mkdir -m 700 "$CASE/base" || exit 2
  cp "$PH_SRC" "$CASE/wt/tmp.sh" && cp "$SUITE_DIR/payload-passwd-home.sh" "$CASE/wt/" || exit 2
  printf '%s\n' '25 1 8:1 / /home rw,relatime - ext4 /dev/sda1 rw' > "$CASE/wt/mountinfo.fake" || exit 2
  rh_run "$CASE/wt" -- env PH_MOUNTINFO=./mountinfo.fake bash ./payload-passwd-home.sh
  check "PH4 /home is not a tmpfs (fixture mountinfo: ext4) although A1_OUTER_SANDBOX=1: nothing is created, the helper returns 0" "$(grep -qx "HOME_MISSING $pw" "$CASE/out" && grep -qx 'RC 0' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  rh_case ph; mkdir -m 700 "$CASE/base" || exit 2
  cp "$PH_SRC" "$CASE/wt/tmp.sh" && cp "$SUITE_DIR/payload-passwd-home.sh" "$CASE/wt/" || exit 2
  printf '%s\n' '25 1 0:30 / /home rw,relatime - tmpfs tmpfs rw' > "$CASE/wt/mp=x" || exit 2
  rh_run "$CASE/wt" -- env PH_MOUNTINFO='mp=x' bash ./payload-passwd-home.sh < /dev/null
  check "PH5 a mountinfo argument named mp=x is read as a FILE (a tmpfs /home there: the home is created), not taken as an awk assignment" "$(grep -qx "HOME_EXISTS $pw" "$CASE/out" && grep -qx 'RC 0' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  local v
  for v in /etc/ph-evil /tmp/ph-evil home/ph-evil /home/../tmp/ph-evil; do
    ph_run "PH_FAKE=$v"
    check "PH3 a passwd home '$v' that is not a clean absolute path below /home is refused (exit 2), nothing is created" "$(grep -qx 'RC 2' "$CASE/out" && ! grep -q '^HOME_EXISTS' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  done
}
ph_runs

ph_mutant() { # ph_mutant <name> <label> <anchor> <replacement>
  local name=$1 want=$2 anchor=$3 repl=$4 d out
  [[ "$RH_MODE" = none ]] && return 0
  mk_workdir d "ph-mutant"
  out="$(node -e '
    const fs = require("fs"); const [src, dst, a, r] = process.argv.slice(1); const s = fs.readFileSync(src, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(dst, s.replace(a, () => r));' "$SUITE_DIR/../lib/tmp.sh" "$d/tmp.sh" "$anchor" "$repl" 2>&1)" || { bad "PH mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( PH_SRC="$d/tmp.sh"; ph_runs 2>&1 )"
  case "$out" in
    *"FAIL  $want"*) ok "PH mutant $name: $want goes red" ;;
    *"SKIP  PH"*) skp "PH mutant $name: the PH cases are skipped here, so there is nothing to turn red" ;;
    *) bad "PH mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -6)" ;;
  esac
}
ph_mutant "no sandbox gate" PH2 '[[ "${A1_OUTER_SANDBOX:-}" = 1 ]] || return 0
  local h;' 'local h;'
ph_mutant "passwd home from \$HOME" PH1 "node -p 'require(\"os\").userInfo().homedir' 2>/dev/null)\" || a1_fx_die \"ensure_passwd_home" "echo \"\$HOME\" 2>/dev/null)\" || a1_fx_die \"ensure_passwd_home"
ph_mutant "tmpfs check removed" PH4 '  [[ "$(_a1_fx_mount_fstype /home "${1:-}")" = tmpfs ]] || return 0   # /home is not the hull'"'"'s tmpfs: never create anything on a real disk
' ''
ph_mutant "mountinfo as awk operand" PH5 '< "$f"; } 2>/dev/null' ' "$f"; } 2>/dev/null </dev/null'
ph_mutant "below-/home check removed" PH3 '/home/?*) ;; *) a1_fx_die "ensure_passwd_home: the passwd home' '*) ;; *) a1_fx_die "ensure_passwd_home: the passwd home'
