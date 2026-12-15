#!/usr/bin/env bash
# Cases for the sourced helper of _shared/bin/outer-sandbox.sh (spec 043 Wave 5, the 800-line split): the run dir and tmp prefix functions live in
# _shared/bin/outer-sandbox-prefix.sh, which the hull sources. The helper is guarded like the hull itself: found next to the hull by the realpath of
# the hull, never from the environment or PATH, a regular file (no symlink), not world-writable, owned by the caller or root, and not writable inside the sandbox when the hull
# lies below the worktree. Sourced by run-tests.sh after cases-prefix-real.sh (uses case_start, run_osbx pieces, rh_case, rh_run, gm_mutant, check,
# check_rc, ok, bad). The existing hull cases are the proof that the split changed no behaviour (exit codes, options, help lines stay as they were).
#
# Mutant arms (a hull copy with one change; the named label must go red):
#   helper taken from the environment (A1_OUTER_PREFIX_HELPER)  -> HP2
#   helper symlink accepted                                      -> HP4
#   world-writable helper accepted                               -> HP5c
#   helper of another user accepted                              -> HP5e
#   hull dir not bound read-only inside the sandbox              -> HP6 (every write probe says WROTE)
#   the sourced helper is not required (a missing one is skipped)-> HP3
#   twin (rm-guard.sh) sourced without the helper checks         -> HP7e
#   twin not required (a missing one is skipped)                 -> HP7c

HP_NAME=outer-sandbox-prefix.sh
HP_TWIN=rm-guard.sh   # the second helper of the loader (spec 046): the shell twin of the deletion guard, checked exactly like the first
# hp_case <name>: a case dir with the hull and its helper copied to $CASE/hull (both from ${SCRIPT%/*}); the helper copy records its load in $HP_MARK
hp_case() {
  case_start "$1"
  mkdir -m 755 "$CASE/hull" "$CASE/evil" || exit 2
  cp "$SCRIPT" "$CASE/hull/outer-sandbox.sh" || exit 2
  sed "s|^OSBX_FIXED_PATH=.*|OSBX_FIXED_PATH=$STUBS:$TOOLS|" "$CASE/hull/outer-sandbox.sh" > "$CASE/hull/outer-sandbox.new" && mv "$CASE/hull/outer-sandbox.new" "$CASE/hull/outer-sandbox.sh" && chmod 755 "$CASE/hull/outer-sandbox.sh" || exit 2   # the loader uses the fixed path only: this copy points it at the stat stub (HP5e)
  if [[ -f "${SCRIPT%/*}/$HP_NAME" ]]; then cp "${SCRIPT%/*}/$HP_NAME" "$CASE/hull/$HP_NAME" || exit 2; fi
  if [[ -f "${SCRIPT%/*}/$HP_TWIN" ]]; then cp "${SCRIPT%/*}/$HP_TWIN" "$CASE/hull/$HP_TWIN" || exit 2; fi
  HP_MARK="$CASE/marks/helper-loaded"; HP_EVIL="$CASE/marks/evil-loaded"
  if [[ -f "$CASE/hull/$HP_NAME" ]]; then printf '\nprintf loaded >> "%s"\n' "$HP_MARK" >> "$CASE/hull/$HP_NAME"; fi
  printf 'printf evil >> "%s"\n' "$HP_EVIL" > "$CASE/evil/$HP_NAME"
  printf 'printf evil >> "%s"\n' "$HP_EVIL" > "$CASE/evil/$HP_TWIN"
  HP_TMARK="$CASE/marks/twin-loaded"
  if [[ -f "$CASE/hull/$HP_TWIN" ]]; then printf '\nprintf loaded >> "%s"\n' "$HP_TMARK" >> "$CASE/hull/$HP_TWIN"; fi
}
# hp_run <env...> -- <hull args>: the hull copy with a cleared environment; stdout/stderr in $CASE/out, $CASE/err; status in RC
hp_run() {
  local e=()
  while [[ $# -gt 0 && "$1" != -- ]]; do e+=("$1"); shift; done
  shift
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_BASE="$CASE/base" STUB_LOG="$CASE/log" ${e[@]+"${e[@]}"} \
    bash "$CASE/hull/outer-sandbox.sh" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
hp_loaded() { [[ "$(cat "$HP_MARK" 2>/dev/null)" = loaded ]]; }

hp_found_next_to_hull() {
  hp_case hp-1; hp_run -- --help
  check_rc "HP1 the hull starts and prints its help with the helper next to it" 0
  check "HP1b the helper next to the hull was sourced (exactly once)" "$(hp_loaded; echo $?)" "mark: $(cat "$HP_MARK" 2>/dev/null)"
  check "HP1c the help names the helper-independent usage line" "$(grep -q '^Usage: outer-sandbox.sh <worktree>' "$CASE/out"; echo $?)"
}
hp_found_next_to_hull

hp_not_from_env() {
  hp_case hp-2
  local save=$OSBX_PATH
  OSBX_PATH="$CASE/evil:$OSBX_PATH"   # an evil dir with a helper of the same name in front of PATH, and every plausible variable naming it
  hp_run "A1_OUTER_PREFIX_HELPER=$CASE/evil/$HP_NAME" "OSBX_HELPER=$CASE/evil/$HP_NAME" "A1_OUTER_HELPER=$CASE/evil/$HP_NAME" "CDPATH=$CASE/evil" -- --help
  OSBX_PATH=$save
  check_rc "HP2 helper variables in the environment, an evil helper dir in front of PATH: the hull still starts" 0
  check "HP2b the helper next to the hull was sourced, the evil one named by the environment or found on PATH was not" "$(hp_loaded && [[ ! -e "$HP_EVIL" ]]; echo $?)" "evil: $(cat "$HP_EVIL" 2>/dev/null) mark: $(cat "$HP_MARK" 2>/dev/null)"
}
hp_not_from_env

hp_missing() {
  hp_case hp-3
  rm -f "$CASE/hull/$HP_NAME"
  hp_run -- --help
  check_rc "HP3 helper missing next to the hull: exit 97 (setup failure), nothing else runs" 97
  check "HP3b stderr names the helper" "$(grep -q "$HP_NAME" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  # sourced (the test seam): the shell survives, the status is the hull's setup code
  env -i PATH="$OSBX_PATH" A1_OUTER_HOST_PATH="${OSBX_HOST:-$OSBX_PATH}" bash -c '. "$1"; echo "after-source rc=$?"' _ "$CASE/hull/outer-sandbox.sh" >"$CASE/out" 2>"$CASE/err"
  check "HP3c sourcing the hull without its helper returns 97 and does not kill the shell" "$(grep -q '^after-source rc=97$' "$CASE/out"; echo $?)" "out: $(cat "$CASE/out") err: $(cat "$CASE/err")"
}
hp_missing

hp_symlink() {
  hp_case hp-4
  rm -f "$CASE/hull/$HP_NAME"; ln -s "$CASE/evil/$HP_NAME" "$CASE/hull/$HP_NAME" || exit 2
  hp_run -- --help
  check_rc "HP4 helper is a symlink to another file: exit 97" 97
  check "HP4b the file behind the link was not sourced" "$([[ ! -e "$HP_EVIL" ]]; echo $?)"
}
hp_symlink

hp_writable() {
  hp_case hp-5
  chmod 666 "$CASE/hull/$HP_NAME"; hp_run -- --help
  check_rc "HP5 helper writable by everyone (666): exit 97" 97
  check "HP5b stderr says why" "$(grep -qi 'writable' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  chmod 646 "$CASE/hull/$HP_NAME"; hp_run -- --help
  check_rc "HP5c world-writable helper (646): exit 97" 97
  chmod 664 "$CASE/hull/$HP_NAME"; hp_run -- --help
  check_rc "HP5d control: a group-writable helper (664, a checkout under umask 002) is accepted" 0
  chmod 644 "$CASE/hull/$HP_NAME"; hp_run "STUB_FOREIGN_PATH=$CASE/hull/$HP_NAME" -- --help
  check_rc "HP5e helper owned by another user (the stat stub reports uid 99999): exit 97" 97
  check "HP5f stderr names the owner problem" "$(grep -qi 'another user' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  hp_run -- --help
  check_rc "HP5g control: 644 owned by the caller is accepted" 0
}
hp_writable

# the twin of the deletion guard (rm-guard.sh) is the second helper: same five checks, the hull does not start without it (spec 046, Wave 9)
hp_tmark() { [[ "$(cat "$HP_TMARK" 2>/dev/null)" = loaded ]]; }
hp_twin() {
  hp_case hp-7; hp_run -- --help
  check_rc "HP7 the hull starts with both helpers next to it" 0
  check "HP7b the twin next to the hull was sourced, and the prefix helper too" "$(hp_tmark && hp_loaded; echo $?)" "twin: $(cat "$HP_TMARK" 2>/dev/null) helper: $(cat "$HP_MARK" 2>/dev/null)"
  hp_case hp-7c; rm -f "$CASE/hull/$HP_TWIN"; hp_run -- --help
  check_rc "HP7c twin missing next to the hull: exit 97, nothing else runs" 97
  check "HP7d stderr names the twin" "$(grep -q "$HP_TWIN" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  hp_case hp-7e; rm -f "$CASE/hull/$HP_TWIN"; ln -s "$CASE/evil/$HP_TWIN" "$CASE/hull/$HP_TWIN" || exit 2; hp_run -- --help
  check_rc "HP7e twin is a symlink to another file: exit 97" 97
  check "HP7f the file behind the twin link was not sourced" "$([[ ! -e "$HP_EVIL" ]]; echo $?)"
  hp_case hp-7g; chmod 646 "$CASE/hull/$HP_TWIN"; hp_run -- --help
  check_rc "HP7g world-writable twin (646): exit 97" 97
  check "HP7h stderr names the twin and says why" "$(grep -q "$HP_TWIN" "$CASE/err" && grep -qi 'writable' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
  chmod 664 "$CASE/hull/$HP_TWIN"; hp_run -- --help
  check_rc "HP7i control: a group-writable twin (664, a checkout under umask 002) is accepted" 0
  chmod 644 "$CASE/hull/$HP_TWIN"; hp_run "STUB_FOREIGN_PATH=$CASE/hull/$HP_TWIN" -- --help
  check_rc "HP7j twin owned by another user (the stat stub reports uid 99999): exit 97" 97
  hp_case hp-7k
  local save=$OSBX_PATH
  OSBX_PATH="$CASE/evil:$OSBX_PATH"   # an evil twin in front of PATH and every plausible variable naming it
  hp_run "A1_OUTER_RM_GUARD=$CASE/evil/$HP_TWIN" "OSBX_RM_GUARD=$CASE/evil/$HP_TWIN" "CDPATH=$CASE/evil" -- --help
  OSBX_PATH=$save
  check_rc "HP7k twin variables in the environment, an evil twin dir in front of PATH: the hull still starts" 0
  check "HP7l the twin next to the hull was sourced, the evil one was not" "$(hp_tmark && [[ ! -e "$HP_EVIL" ]]; echo $?)" "evil: $(cat "$HP_EVIL" 2>/dev/null)"
}
hp_twin

# the hull below the worktree: the payload must not be able to change the files the NEXT run sources outside the sandbox (real bwrap)
hp_self() {
  if [[ "$RH_MODE" = none ]]; then rh_skip "HP6 hull dir read-only inside the sandbox"; return 0; fi
  local save=$SCRIPT
  rh_case hp-6; mkdir -m 755 "$CASE/wt/hullcopy" || exit 2
  cp "$SCRIPT" "$CASE/wt/hullcopy/outer-sandbox.sh" || exit 2
  if [[ -f "${SCRIPT%/*}/$HP_NAME" ]]; then cp "${SCRIPT%/*}/$HP_NAME" "$CASE/wt/hullcopy/$HP_NAME" || exit 2; fi
  if [[ -f "${SCRIPT%/*}/$HP_TWIN" ]]; then cp "${SCRIPT%/*}/$HP_TWIN" "$CASE/wt/hullcopy/$HP_TWIN" || exit 2; fi
  cp "$SUITE_DIR/payload-hullself.sh" "$CASE/wt/payload.sh" || exit 2
  SCRIPT="$CASE/wt/hullcopy/outer-sandbox.sh"
  rh_run "$CASE/wt" -- bash payload.sh "$CASE/wt/hullcopy" "$CASE/wt"
  SCRIPT=$save
  local n bad=""
  for n in hull-script helper twin new-file helper-rename helper-chmod twin-rename twin-chmod; do grep -qxF "BLOCKED $n" "$CASE/out" || bad="$bad $n"; done
  check_rc "HP6 hull below the worktree: the run itself ends with the payload's status" 0
  check "HP6b every write to the hull dir is BLOCKED from inside (script, helper, twin, new file, rename, chmod of either)" "$([[ -z "$bad" ]] && ! grep -q '^WROTE ' "$CASE/out"; echo $?)" "not blocked:$bad out: $(head -c 500 "$CASE/out")"
  check "HP6c positive probe: the worktree itself is writable, so BLOCKED is not a broken probe" "$(grep -qx 'OKWRITE worktree' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  check "HP6d the helper on the host is byte-for-byte what was copied" "$(cmp -s "$save" "$CASE/wt/hullcopy/outer-sandbox.sh" && cmp -s "${save%/*}/$HP_NAME" "$CASE/wt/hullcopy/$HP_NAME" && cmp -s "${save%/*}/$HP_TWIN" "$CASE/wt/hullcopy/$HP_TWIN"; echo $?)"
}
hp_self

# mutant arms
gm_mutant "helper taken from the environment" hp_not_from_env HP2b 'h="$OSBX_SELF_DIR/${1:?osbx_load_helper needs a helper name}"' 'h="${A1_OUTER_PREFIX_HELPER:-$OSBX_SELF_DIR/$1}"'
gm_mutant "helper symlink accepted" hp_symlink HP4 '[ -f "$h" ] && [ ! -L "$h" ] ||' '[ -f "$h" ] ||'
gm_mutant "world-writable helper accepted" hp_writable HP5c '*[2367]) return 0;; esac   # other users may write' 'NEVER) return 0;; esac   # other users may write'
gm_mutant "helper of another user accepted" hp_writable HP5e '[ "$m" = "$(id -u)" ] || [ "$m" = 0 ] || { osbx_helper_no "$h" "belongs to another user"' 'true || { osbx_helper_no "$h" "belongs to another user"'
gm_mutant "missing helper skipped" hp_missing HP3 'osbx_load_helper outer-sandbox-prefix.sh && osbx_load_helper rm-guard.sh || {' 'osbx_load_helper outer-sandbox-prefix.sh && osbx_load_helper rm-guard.sh || [ ! -e "$OSBX_SELF_DIR/outer-sandbox-prefix.sh" ] || {'
if [[ "$RH_MODE" != none ]]; then
  gm_mutant "hull dir not bound read-only" hp_self HP6b 'case "$OSBX_SELF_DIR/" in "$wt/"*) bw+=(--ro-bind "$OSBX_SELF_DIR" "$OSBX_SELF_DIR");; esac' ':'
fi
gm_mutant "twin sourced without the helper checks" hp_twin HP7e 'osbx_load_helper outer-sandbox-prefix.sh && osbx_load_helper rm-guard.sh ||' 'osbx_load_helper outer-sandbox-prefix.sh && . "$OSBX_SELF_DIR/rm-guard.sh" ||'
gm_mutant "twin not required (a missing one is skipped)" hp_twin HP7c 'osbx_load_helper outer-sandbox-prefix.sh && osbx_load_helper rm-guard.sh ||' 'osbx_load_helper outer-sandbox-prefix.sh && { osbx_load_helper rm-guard.sh || [ ! -e "$OSBX_SELF_DIR/rm-guard.sh" ]; } ||'
