# Sourced by run-tests.sh after cases-retired.sh (spec 047-needs-hull-reason, feature 058-merge-check-needs-hull-reason, Waves 1 and 5).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# Uses the helpers of run-tests.sh (new_pr, mc, js, reasons, expect, ok, bad, g, ci_pr, ce, ran, seed_fixes, MARK, CIEV, WORK, TOOLS, REPO_ROOT),
# cases-runner.sh (mr_repo, mr_suite, mr_mc) and cases-envred.sh (ENVRED_HERE).
#
# A command without a wrapper or per-command hull that exits 98 (no signal, no timeout) while the checker has no A1_OUTER_SANDBOX=1
# refused to run on purpose (a sandbox guard). `verify run` names it `needs_hull`; merge-check reports it as its own blocking reason.
# Every call sets the checker env EXPLICITLY (nh_bare: variable unset, nh_hull: A1_OUTER_SANDBOX=1), because the suite itself runs inside
# the hull where the variable is already set, and in CI where it is not. A bare `mc` is not allowed in this file.
#
# RED-PROOF (Wave 1, 2026-12-15): this file run once against `git archive c74fb55` (origin/main, code of b9f214a for these files)
# through the A1_FX_TOOLS seam, inside the hull. Measured: 380 passed, 27 failed (364 pre-existing cases all pass).
#   Red there (every assert of these labels that depends on the new reason): NH1, NH2, NH3, NH5, NH6, NH8, NH9, NH10, NH13, NH14, NH15, NH-DOC.
#   Controls green there: NH4 (hull set: unchanged, goes red only under mutant M-c), NH7 (exit 1 on both sides), NH11 (ci_evidence runs nothing), NH12 (timeout wins).
#   Shapes seen on that code: NH10 = suite_red_on_head (implausible_crash), NH9 / NH1 = base_red_unreported, NH13 = exit 0 (env_red excuses it),
#   NH5 with --bug and NH6 with --bug = exit 0 (cleared), NH8 = verdict pass with pre_existing_red [unit].
#
# MUTANT ARMS (Wave 5): see the end of the file. Eight arms at the end of the file (five of SC-003 a-e, plus f, g on commandReason and h on the hull half of isBareRun); each must report "killed".

# nh_env <bare|hull> <fn> [args]: run a suite helper with A1_OUTER_SANDBOX unset (bare) or 1 (hull); the previous state is restored.
nh_env() {
  local mode="$1" fn="$2"; shift 2
  local had=0 old=""
  if [[ -v A1_OUTER_SANDBOX ]]; then had=1; old="$A1_OUTER_SANDBOX"; fi
  if [[ "$mode" == hull ]]; then export A1_OUTER_SANDBOX=1; else unset A1_OUTER_SANDBOX; fi
  "$fn" "$@"; local rc=$?
  if (( had )); then export A1_OUTER_SANDBOX="$old"; else unset A1_OUTER_SANDBOX; fi
  return "$rc"
}
nh_bare() { nh_env bare mc "$@"; }
nh_hull() { nh_env hull mc "$@"; }
# nh_verify_raw <verify run args>: `verify run` in $P (spawn log in NH_SPAWN when set); sets OUT, RC.
nh_verify_raw() {
  OUT="$(cd "$P" && env ${NH_SPAWN:+A1_VERIFY_SPAWN_LOG="$NH_SPAWN"} node "$TOOLS" verify run --project "$P" --phase fx-nh "$@" 2>"$WORK/err")"; RC=$?
}
nh_verify() { nh_env bare nh_verify_raw "$@"; }
nhj() { js "$1" 2>/dev/null || true; }   # a missing key reads as empty, so the case goes red instead of aborting
nh_has() { nhj "j.reasons.some(r=>r.reason==='$1')"; }

NH_HINT='the suite refused to run outside a sandbox (exit 98): start pr merge-check inside the outer-sandbox hull, e.g. A1_OUTER_GH=1 A1_OUTER_NETWORK=1 bash <a1-specforge>/_shared/bin/outer-sandbox.sh <worktree> --ro-path <a1-specforge> -- node <a1-specforge>/_shared/a1-tools.cjs pr merge-check --pr <n>; own, reviewed code only (A1_OUTER_GH=1 exposes the gh token to the suites)'
NH_BUG=2026-10-21-unit-red-on-main

# ---------- NH1 = S1: both sides refused, bare ----------
nh_case_1() {
  new_pr nh1 98 98; nh_bare
  expect "NH1 both sides exit 98, bare: exit 1" 1 "$RC"
  expect "NH1 reasons exactly needs_hull (count 1)" "needs_hull|1" "$(reasons)|$(nhj 'j.reasons.length')"
  expect "NH1 commands is [unit] (count 1)" '["unit"]|1' "$(nhj 'JSON.stringify(j.reasons[0].commands)')|$(nhj 'j.reasons[0].commands.length')"
  expect "NH1 the hint is the exact fixed text (SC-004)" "$NH_HINT" "$(nhj 'j.reasons[0].hint')"
  expect "NH1 pre_existing_red is empty (count 0), no base_red_unreported" "0|false" "$(nhj 'j.suites.pre_existing_red.length')|$(nh_has base_red_unreported)"
}

# ---------- NH2 = S2: head refused, base green ----------
nh_case_2() {
  new_pr nh2 0 98; nh_bare
  expect "NH2 head exit 98, base green, bare: exit 1, reasons exactly needs_hull (no suite_red_on_head)" "1|needs_hull" "$RC|$(reasons)"
  expect "NH2 one reason (count 1)" 1 "$(nhj 'j.reasons.length')"
}

# ---------- NH3 = S4: one refused command, one really red command ----------
nh3_hook() {
  printf '#!/usr/bin/env bash\nexit 0\n' > "$1/a.sh"; cp "$1/a.sh" "$1/b.sh"
  printf '{"commands":[{"id":"a","argv":["bash","a.sh"]},{"id":"b","argv":["bash","b.sh"]}]}\n' > "$1/.a1/verify.json"
}
nh_case_3() {
  BASE_HOOK=nh3_hook new_pr nh3 0 0
  printf '#!/usr/bin/env bash\nexit 98\n' > "$P/a.sh"; printf '#!/usr/bin/env bash\nexit 1\n' > "$P/b.sh"; g "$P" add -A; g "$P" commit -q -m "a refuses, b fails"
  nh_bare
  expect "NH3 mixed: exit 1, reasons needs_hull plus suite_red_on_head (count 2)" "1|needs_hull,suite_red_on_head|2" "$RC|$(reasons)|$(nhj 'j.reasons.length')"
  expect "NH3 needs_hull names only a (count 1)" '["a"]|1' "$(nhj "JSON.stringify(j.reasons.find(r=>r.reason==='needs_hull').commands)")|$(nhj "j.reasons.find(r=>r.reason==='needs_hull').commands.length")"
  expect "NH3 suite_red_on_head failed[] names only b (count 1)" "b|1" "$(nhj "j.reasons.find(r=>r.reason==='suite_red_on_head').failed.map(f=>f.command).join()")|$(nhj "j.reasons.find(r=>r.reason==='suite_red_on_head').failed.length")"
  expect "NH3 suite_red_on_head causes do not hold needs_hull" "false" "$(nhj "j.reasons.find(r=>r.reason==='suite_red_on_head').causes.includes('needs_hull')")"
}

# ---------- NH4 = N2: the hull is set, nothing changes ----------
nh_case_4() {
  new_pr nh4 98 98; nh_hull
  expect "NH4 checker has A1_OUTER_SANDBOX=1: exit 1, reasons exactly base_red_unreported (as before)" "1|base_red_unreported" "$RC|$(reasons)"
  expect "NH4 the shared red is named (count 1), no needs_hull" "1|false" "$(nhj 'j.reasons[0].red_on_base_and_head.length')|$(nh_has needs_hull)"
}

# ---------- NH5 = N3: --bug does not excuse needs_hull ----------
nh_case_5() {
  BASE_HOOK=seed_fixes new_pr nh5 98 98; nh_bare --bug "$NH_BUG"
  expect "NH5 --bug resolving: exit 1, reasons exactly needs_hull (count 1)" "1|needs_hull|1" "$RC|$(reasons)|$(nhj 'j.reasons.length')"
  expect "NH5 no bug_unresolved, no base_red_unreported" "false|false" "$(nh_has bug_unresolved)|$(nh_has base_red_unreported)"
  nh_bare --bug 2026-10-21-does-not-exist
  expect "NH5 --bug that resolves to nothing: still exactly needs_hull (no bug_unresolved)" "1|needs_hull" "$RC|$(reasons)"
}

# ---------- NH6 = N4: base refused, head really red ----------
nh_case_6() {
  BASE_HOOK=seed_fixes new_pr nh6 98 1; nh_bare
  expect "NH6 base 98, head 1, bare: exit 1, suite_red_on_head (not base_red_unreported)" "1|suite_red_on_head" "$RC|$(reasons)"
  expect "NH6 no pre_existing_red (count 0), no needs_hull" "0|false" "$(nhj 'j.suites.pre_existing_red.length')|$(nh_has needs_hull)"
  nh_bare --bug "$NH_BUG"
  expect "NH6 --bug does not clear it: exit 1 suite_red_on_head" "1|suite_red_on_head" "$RC|$(reasons)"
}

# ---------- NH7 = N1 (control): other exit code ----------
nh_case_7() {
  new_pr nh7 1 1; nh_bare
  expect "NH7 control base 1, head 1, bare: exit 1, base_red_unreported" "1|base_red_unreported" "$RC|$(reasons)"
  expect "NH7 control hint is the --bug hint, no needs_hull" "re-run with --bug <fix-report-id> on the first run|false" "$(nhj 'j.reasons[0].hint')|$(nh_has needs_hull)"
}

# ---------- NH8 = S3: plain verify run, no retry ----------
nh_case_8() {
  new_pr nh8 98 98; NH_SPAWN="$WORK/nh8-spawn.log"; : > "$NH_SPAWN"
  nh_verify --base main --no-cache; NH_SPAWN=""
  expect "NH8 verify run --base main, bare: exit 1, verdict fail, command reason needs_hull" "1|fail|needs_hull" "$RC|$(nhj 'j.verdict')|$(nhj 'j.commands[0].reason')"
  expect "NH8 pre_existing_red empty (count 0), flaky empty (count 0)" "0|0" "$(nhj 'j.pre_existing_red.length')|$(nhj 'j.flaky.length')"
  expect "NH8 failed_ids is [unit], not retried" '["unit"]|false' "$(nhj 'JSON.stringify(j.commands[0].failed_ids)')|$(nhj 'j.commands[0].retried')"
  expect "NH8 one head spawn for unit (count 1), no retry spawn (count 0)" "1|0" "$(grep -c '^h' "$WORK/nh8-spawn.log" | tr -d ' ')|$(grep -c '^r' "$WORK/nh8-spawn.log" | tr -d ' ')"
  expect "NH8 the output record has no bare_run key (golden shape)" "false" "$(nhj '"bare_run" in j.commands[0]')"
}

# ---------- NH9: runner path (the real bin/run-suites.sh copy) ----------
nh_case_9() {
  mr_repo nh9 "mr_suite s1 'exit 98'" "mr_suite s1 'exit 98'"; nh_env bare mr_mc nh9
  expect "NH9 runner path, suite exits 98 on base and head, bare: exit 1, runner_source base, reasons exactly needs_hull" "1|base|needs_hull" "$RC|$(nhj 'j.suites.runner_source')|$(reasons)"
  expect "NH9 commands names the suite id (count 1)" "_test-fixtures/s1/run-tests.sh|1" "$(nhj "j.reasons.find(r=>r.reason==='needs_hull').commands.join()")|$(nhj "j.reasons.find(r=>r.reason==='needs_hull').commands.length")"
}

# ---------- NH10: counting reporter, zero failures, exit 98 ----------
nh10_hook() {
  printf '%s\n' '#!/usr/bin/env bash' 'for a in "$@"; do case "$a" in --outputFile=*) f="${a#--outputFile=}";; esac; done' \
    'printf "{\"numPassedTests\":3,\"numFailedTests\":0,\"testResults\":[]}" > "$f"' 'exit 98' > "$1/jsuite.sh"
  printf '{"commands":[{"id":"unit","reporter":"jest","argv":["bash","jsuite.sh"]}]}\n' > "$1/.a1/verify.json"
}
nh_case_10() {
  BASE_HOOK=nh10_hook new_pr nh10 0 0; nh_bare
  expect "NH10 counting reporter (jest), 0 failures, exit 98, bare: exit 1, reasons exactly needs_hull (98 wins over the counts)" "1|needs_hull" "$RC|$(reasons)"
  expect "NH10 no suite_red_on_head (count 0)" "0" "$(nhj "j.reasons.filter(r=>r.reason==='suite_red_on_head').length")"
}

# ---------- NH11 = N6 (control): ci_evidence runs no command ----------
nh11_hook() { cihook "$1"; sed -i.bak 's/exit 0"/exit 98"/' "$1/.a1/verify.json"; rm -f "$1/.a1/verify.json.bak"; }
nh_case_11() {
  BASE_HOOK=nh11_hook new_pr nh11 0 0
  expect "NH11 premise: the sed put exit 98 into the plan (count 1)" 1 "$(grep -c 'exit 98' "$P/.a1/verify.json" | tr -d ' ')"
  nh_env bare ce "$WORK/ci-green.json"
  expect "NH11 ci_evidence used (all checks green), plan whose suite would exit 98: exit 0, no command ran (marker empty)" "0|no|true" "$RC|$(ran)|$(nhj 'j.ci_evidence.used')"
  expect "NH11 no needs_hull reason (count 0)" "0" "$(nhj "j.reasons.filter(r=>r.reason==='needs_hull').length")"
}

# ---------- NH12 (control): a timeout wins over exit 98 ----------
nh12_hook() { printf '{"commands":[{"id":"unit","timeout_ms":500,"argv":["bash","-c","sleep 20; exit 98"]}]}\n' > "$1/.a1/verify.json"; }
nh_case_12() {
  BASE_HOOK=nh12_hook new_pr nh12 0 0; nh_bare
  expect "NH12 control: the command hits its timeout (then would exit 98): exit 1, cause timeout, no needs_hull" "1|true|false" "$RC|$(nhj "JSON.stringify(j.reasons).includes('timeout')")|$(nh_has needs_hull)"
  expect "NH12 the reason is suite_red_on_head only (count 1)" "suite_red_on_head|1" "$(reasons)|$(nhj 'j.reasons.length')"
}

# ---------- NH13: env_red does not excuse a refused id ----------
nh_case_13() {
  BASE_HOOK=ENVRED_HERE new_pr nh13 98 98; nh_bare
  expect "NH13 listed env_red id exits 98 on both sides, bare: exit 1, reasons exactly needs_hull" "1|needs_hull" "$RC|$(reasons)"
  expect "NH13 suites.env_red does not list it (absent)" "true" "$(nhj 'j.suites.env_red===undefined')"
}

# ---------- NH14: other causes stay in suite_red_on_head ----------
nh_case_14() {
  new_pr nh14 98 98
  printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"timeout_ms":60000}\n' > "$P/.a1/verify.json"; g "$P" commit -q -am "change the verify config"; nh_bare
  expect "NH14 verify config changed and the suite exits 98, bare: exit 1, reasons needs_hull plus suite_red_on_head (count 2)" "1|needs_hull,suite_red_on_head|2" "$RC|$(reasons)|$(nhj 'j.reasons.length')"
  expect "NH14 causes keep verify_config_changed and drop needs_hull" "true|false" "$(nhj "j.reasons.find(r=>r.reason==='suite_red_on_head').causes.includes('verify_config_changed')")|$(nhj "j.reasons.find(r=>r.reason==='suite_red_on_head').causes.includes('needs_hull')")"
}

# ---------- NH15: the cache follows the run that produced the record ----------
nh_case_15() {
  new_pr nh15 98 98; nh_verify
  expect "NH15 plain verify run, bare, cache miss: reason needs_hull, cache.head miss" "needs_hull|miss" "$(nhj 'j.commands[0].reason')|$(nhj 'j.cache.head')"
  nh_env hull nh_verify_raw
  expect "NH15 same call with A1_OUTER_SANDBOX=1: cache.head hit and the cached record is still needs_hull" "hit|needs_hull" "$(nhj 'j.cache.head')|$(nhj 'j.commands[0].reason')"
}

# ---------- NH-DOC: help texts and the registry row ----------
nh_doc_text() { node -e 'process.stdout.write(String(require(process.argv[1])[process.argv[2]]))' "$1/_shared/lib/$2" "$3" 2>/dev/null; }
nh_case_doc() {
  local mch vh row
  mch="$(nh_doc_text "$REPO_ROOT" help-merge-check.cjs MERGE_CHECK_HELP)"; vh="$(nh_doc_text "$REPO_ROOT" help-verify.cjs VERIFY_HELP)"
  row="$(grep -F '| `pr-merge-check` |' "$REPO_ROOT/_shared/gates-registry.md" | head -1)"
  nh_doc_has() { grep -qF -- "$2" <<<"$1" && echo yes || echo no; }
  expect "NH-DOC MERGE_CHECK_HELP names needs_hull, its JSON shape, the hull script, the --bug rule and the gh-token caveat" "yes|yes|yes|yes|yes" "$(nh_doc_has "$mch" 'needs_hull')|$(nh_doc_has "$mch" 'commands[]')|$(nh_doc_has "$mch" 'outer-sandbox.sh')|$(nh_doc_has "$mch" 'never cleared by --bug')|$(nh_doc_has "$mch" 'exposes the gh token')"
  expect "NH-DOC VERIFY_HELP names needs_hull, never pre_existing_red, never retried" "yes|yes|yes" "$(nh_doc_has "$vh" 'needs_hull')|$(nh_doc_has "$vh" 'never pre_existing_red')|$(nh_doc_has "$vh" 'never retried')"
  expect "NH-DOC the pr-merge-check registry row names needs_hull (row found: count 1)" "yes|1" "$(nh_doc_has "$row" 'needs_hull')|$(printf '%s' "$row" | grep -c .)"
}

# ---------- NH16: the order of the guards in the real exported commandReason() ----------
# A timed-out command never reaches exit 98 through the real runner (the group is killed with SIGKILL, so it has a signal), so the
# order "timeout and signal win over 98" is pinned on the real function with real record shapes, not on a copy of its logic.
nh_case_16() {
  local got want="needs_hull,timeout,implausible_crash,command_failed,command_failed,needs_hull"
  got="$(node -e 'const v=require(process.argv[1]);
    const mk=(x)=>({exit_code:98,signal:null,timed_out:false,spawn_error:false,bare_run:true,passed:null,failed:null,failed_ids:[],...x});
    console.log([mk({}),mk({timed_out:true}),mk({signal:"SIGTERM"}),mk({bare_run:false}),mk({exit_code:97}),mk({passed:3,failed:0})].map((r)=>v.commandReason(r,false)).join(","))' "$(dirname "$TOOLS")/lib/verify-run.cjs" 2>&1)"
  expect "NH16 commandReason: bare 98 is needs_hull; with timed_out it is timeout, with a signal implausible_crash, not bare or exit 97 command_failed, 98 beats a zero-failure count" "$want" "$got"
}

# ---------- NH17: a command inside a per-command hull is never bare (the hull half of isBareRun) ----------
# The plan requires the hull (a recording stub, as in cases-hull.sh); the stub runs the suite, which exits 98 on both sides. The checker is bare.
nh_case_17() {
  local keep_cfg="$MH_CFG"
  mh_tools "${NH_SRC_DIR:-$REPO_ROOT/_shared}"; MH_BASE_HULL=none
  MH_CFG='{"outer_sandbox":{"required":true},"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'
  export A1_FX_HULL_LOG="$WORK/nh17-hull"; export A1_FX_CLOG="$WORK/nh17-clog"; : > "$A1_FX_HULL_LOG"; : > "$A1_FX_CLOG"
  BASE_HOOK=mh_hook new_pr nh17 98 98; MH_CFG="$keep_cfg"; nh_bare
  expect "NH17 hull plan, suite exits 98 inside the hull, checker bare: exit 1, base_red_unreported (never needs_hull)" "1|base_red_unreported|false" "$RC|$(reasons)|$(nh_has needs_hull)"
  expect "NH17 premise: the command went through the hull (ARGV lines, count at least 1)" "yes" "$([[ "$(grep -c '^ARGV' "$A1_FX_HULL_LOG")" -ge 1 ]] && echo yes || echo no)"
}

nh_run_all() {
  nh_case_1; nh_case_2; nh_case_3; nh_case_4; nh_case_5; nh_case_6; nh_case_7; nh_case_8; nh_case_9; nh_case_10
  nh_case_11; nh_case_12; nh_case_13; nh_case_14; nh_case_15; nh_case_16; nh_case_17; nh_case_doc
}
nh_run_all

# ---------- mutant arms (spec 047 SC-003) ----------
# nh_mutant <name> <file under _shared/lib> <needle> <replacement> <case fn> <label>...: a copy of _shared (a scratch dir below the suite root,
# removed with it) gets ONE change; the case function runs against it in a subshell and every named label must report FAIL there. A needle that
# does not occur exactly once is a FAIL of the arm, never a silent skip.
NH_MUT_N=0
nh_mutant() {
  local name="$1" file="$2" needle="$3" repl="$4" fn="$5" mdir out label; shift 5
  NH_MUT_N=$((NH_MUT_N + 1)); mk_workdir mdir "nh-mutant-$NH_MUT_N"; cp -R "$REPO_ROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("needle found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$needle" "$repl" 2>&1)" || { bad "NH mutant $name: the needle was not applied: $out"; return 0; }
  out="$( TOOLS="$mdir/_shared/a1-tools.cjs"; NH_SRC_DIR="$mdir/_shared"; "$fn" 2>&1 )"
  for label in "$@"; do
    case "$out" in *"FAIL  $label "*) ok "NH mutant $name: $label goes red (killed)" ;; *) bad "NH mutant $name: $label stayed green (survived)" ;; esac
  done
}
nh_arm_a() { nh_case_1; nh_case_2; }
nh_arm_b() { nh_case_1; nh_case_6; }
nh_arm_d() { nh_case_3; nh_case_5; }
nh_mutant "a detection off in commandReason" verify-run.cjs "if (r.exit_code === NEEDS_HULL_EXIT && r.signal === null && r.bare_run === true) return 'needs_hull';" "if (false) return 'needs_hull';" nh_arm_a NH1 NH2
nh_mutant "b needs_hull removed from NEVER_PRE_EXISTING" verify-base.cjs "Object.freeze(['timeout', 'implausible_crash', 'needs_hull'])" "Object.freeze(['timeout', 'implausible_crash'])" nh_arm_b NH1 NH6
nh_mutant "c hull and env condition removed (bare always true)" verify-run.cjs "return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';" "return true;" nh_case_4 NH4
nh_mutant "d merge-check split removed" pr-merge-check.cjs "return ids.length === 0 ? null : {" "return true ? null : {" nh_arm_d NH3 NH5
nh_mutant "e bare_run not set on runner-path records" verify-run.cjs "const withBare = (rec) => ({ ...rec, bare_run: isBareRun({}, ctx.env) });" "const withBare = (rec) => rec;" nh_case_9 NH9
nh_mutant "f 98 checked before the timeout" verify-run.cjs "if (r.timed_out) return 'timeout';" "if (r.timed_out && r.exit_code !== NEEDS_HULL_EXIT) return 'timeout';" nh_case_16 NH16
nh_mutant "g signal guard removed from the 98 branch" verify-run.cjs "r.exit_code === NEEDS_HULL_EXIT && r.signal === null && r.bare_run === true" "r.exit_code === NEEDS_HULL_EXIT && r.bare_run === true" nh_case_16 NH16
nh_mutant "h hull half removed from isBareRun" verify-run.cjs "return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';" "return !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';" nh_case_17 NH17
. "$(dirname "${BASH_SOURCE[0]}")/cases-destructive-gate.sh"   # spec 058 / feature 065: scanner and gate cases, last on purpose (after the mutant arms above)
