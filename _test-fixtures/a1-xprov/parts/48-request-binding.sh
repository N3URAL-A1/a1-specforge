#!/usr/bin/env bash
# Part 48 — spec 038 Wave 5: spawn-time bindings of a claimed request (FR-017, FR-023, FR-024, FR-026). Sourced by run-tests.sh.
# Runner calls are counted by the fake runner (FAKE_RUNNER_COUNT_FILE); the real Codex is never reached. Expectations are literals written
# from the FR text. Mutant arms run production changes on a tree copy (a missed anchor is a FAIL); each scenario prints "reason/calls".
#   RB1  PLAN.md edited between the claim and the snapshot (TOCTOU): 0 runner calls, request_target_changed                          [M: sent hash compare]
#   RB2  a marker planted by hand with an audit sha that is not in the chain: 0 runner calls, request_unverified                    [M: audit verify]
#   RB3  a marker copied into the shared artifacts dir with the repo key of ANOTHER repository (audit line of the first): unverified [M: audit repo]
#   RB4  a marker copied and retargeted (same audit line, other plan sha): both refuse, 0 runner calls                               [M: sibling agreement]
#   RB5  budget: three failed spawns consume the request, the fourth is request_budget_spent with 0 calls; a copied marker + index row
#        does not buy a fourth                                                                                                      [M: budget]
#   RB6  round 2 without a fail-with-findings of this request: request_budget_spent, 0 calls                                         [M: round rule]
#   RB7  secret_in_snapshot with a claimed yes: 0 bytes to the runner, no egress line, the budget is intact afterwards
#   RB8  the run dir of a requested spawn carries a1-request.json naming the request; egress-verify --requests flags a planted line
#        without a request (Bash forge, detected afterwards)
#   RB9  an unrequested legacy run record stays readable (no a1-request.json is needed)

mk_workdir TMP48 "a1x48"
[[ -n "$TMP48" && -d "$TMP48" ]] || { echo "FAIL  part 48: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_48="$HOME"
export HOME="$TMP48/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT48="$TMP48/count.txt"
ORG48=https://github.com/N3URAL-A1/fixture.git
NET48='{"FAKE_RUNNER_CODEX_STDOUT":"net-disconnect"}'
OK48='{"FAKE_RUNNER_CASE":"approved"}'
SEQ48=""
make_tree # once, outside any subshell: the fake PATH and FAKE_BIN are set up here

prep48() {
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT48"; SEQ48=""
  mktree48; make_phase p48
  ( cd "$PHASE_REPO" && git remote add origin "$ORG48" )
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
}
# gate48 <repo> <phase> [flags…] — `xprov gate` of the plan gate from <repo>; runner calls counted in $COUNT48. Sets G_OUT, G_ERR, G_RC.
gate48() {
  local repo="$1" phase="$2"; shift 2
  FAKE_RUNNER_CASE="${FAKE_RUNNER_CASE:-approved}" FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT48" FAKE_RUNNER_SEQUENCE="${SEQ48:-[$OK48]}" fake_runner_env
  G_OUT="$(cd "$repo" && node "$TREE_TOOLS" xprov gate --phase "$phase" --gate "$GATE_PLAN" --timeout 7 "$@" 2>"$TMP48/err.txt" </dev/null)"; G_RC=$?
  G_ERR="$(cat "$TMP48/err.txt")"
}
calls48() { if [[ -f "$COUNT48" ]]; then wc -l < "$COUNT48" | tr -d ' '; else echo 0; fi; }
sum48() { [[ -n "${DEBUG48:-}" ]] && { echo "== $G_RC $G_OUT"; echo "$G_ERR" | head -c 800; } >&2; echo "$(json_get "$G_OUT" "j.reason")/$(calls48)"; }
audit_sha48() { node -e 'const fs=require("fs"),c=require("crypto");const ls=fs.readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).filter((l)=>JSON.parse(l).action==="consent-request");process.stdout.write(c.createHash("sha256").update(ls[ls.length-1]).digest("hex"))' "$HOME/.a1-xprov/consent-audit.jsonl"; }
egress_n48() { if [[ -f "$HOME/.a1-xprov/egress-audit.jsonl" ]]; then wc -l < "$HOME/.a1-xprov/egress-audit.jsonl" | tr -d ' '; else echo 0; fi; }
# lib48 <js> — runs <js> in the tree copy with RS (request store), AU (audit), E (egress), C (common) bound; ROOT = the phase repo
lib48() {
  node -e '
    const path = require("path"); const L = path.join(process.argv[1], "_shared", "lib");
    const RS = require(path.join(L, "xprov-request-store.cjs")), AU = require(path.join(L, "xprov-audit.cjs")), E = require(path.join(L, "xprov-egress-audit.cjs")), C = require(path.join(L, "xprov-common.cjs"));
    const ROOT = process.argv[3]; const KEY = C.commonDirOf(ROOT);
    const out = (function () { return eval(process.argv[2]); })(); if (out !== undefined) process.stdout.write(String(out));
  ' "$TREE" "$1" "${2:-$PHASE_REPO}" "${3:-}"
}
# marker48 — prints the JSON of the newest a1-requested.json of the owner artifacts
marker48() { lib48 "JSON.stringify(RS.list(ROOT).map((e) => e.marker).filter(Boolean).pop())"; }
mktree48() {
  make_tree
  [[ -z "${MUT48_JSON:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const tree = process.argv[1];
    for (const [rel, from, to] of JSON.parse(process.argv[2])) {
      const f = tree + "/_shared/lib/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
      if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
      fs.writeFileSync(f, s.replace(from, () => to));
    }
  ' "$TREE" "$MUT48_JSON" || bad "RB harness: mutation failed: $MUT48_JSON"
}
# red48 <name> <scenario fn> <want> <json [[lib file, from, to], …]> — the scenario on the real tree gives <want>; with the production change it does not
red48() {
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mut="$(MUT48_JSON="$4" $fn)"
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}

# ---------- RB1: PLAN.md edited between the claim and the snapshot ----------
# A codex wrapper edits PLAN.md on its first call (the preflight): after findRequest saw the claimed sha and before the input copy is made.
scenToctou48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  local bin="$TMP48/toctou-bin" flag="$TMP48/toctou-flag"; a1_fx_rm_tree "$bin"; a1_fx_rm_tree "$flag"; mkdir -p "$bin"
  printf '#!/usr/bin/env bash\nif [[ ! -e %q ]]; then : > %q; printf "\\n## edited after the claim\\n" >> %q; fi\nexec %q "$@"\n' "$flag" "$flag" "$PHASE_REPO/.a1/phases/p48/PLAN.md" "$FAKE_BIN/codex" > "$bin/codex"
  chmod +x "$bin/codex"
  PATH="$bin:$PATH" gate48 "$PHASE_REPO" p48
  echo "$(sum48)"
}
caseRB1() {
  assert_eq "RB1 PLAN.md edited between claim and snapshot: request_target_changed, 0 runner calls" "$(scenToctou48)" "request_target_changed/0"
  red48 "RB1" scenToctou48 "request_target_changed/0" '[["xprov-request-gate.cjs","if (o.sent !== undefined && o.sent !== expected)","if (false)"]]'
}
caseRB1

# ---------- RB2: a marker planted by hand, audit reference forged ----------
scenForged48() {
  prep48
  lib48 "RS.write(ROOT, { version: 1, kind: 'owner_requested', question_hash: 'a'.repeat(64), tool_use_id: 'toolu_f', session_id: 'sess_f', answered_at: '2026-12-08T10:00:00.000Z', claimed_at: '2026-12-08T10:00:05.000Z', gate: 'plan-review-xprov', phase: 'p48', plan_sha256: require('crypto').createHash('sha256').update(require('fs').readFileSync(ROOT + '/.a1/phases/p48/PLAN.md')).digest('hex'), head: 'c'.repeat(40), repo: KEY, audit: 'd'.repeat(64) }) && undefined"
  gate48 "$PHASE_REPO" p48
  echo "$(sum48)"
}
caseRB2() {
  assert_eq "RB2 a hand-planted marker with a forged audit reference: request_unverified, 0 runner calls" "$(scenForged48)" "request_unverified/0"
  scenForged48 >/dev/null; assert_eq "RB2 the refusal is exit 1 and writes no egress line" "$G_RC/$(egress_n48)" "1/0"
  red48 "RB2" scenForged48 "request_unverified/0" '[["xprov-request-gate.cjs","if (v.state !== AU.STATE.OK || line === null)","if (false)"]]'
}
caseRB2

# ---------- RB3: a marker rewritten to ANOTHER repository (its audit line is the first repository's) ----------
scenOtherRepo48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  local b="$TMP48/other/$(basename "$PHASE_REPO")"; a1_fx_rm_tree "$TMP48/other"; mkdir -p "$TMP48/other"; cp -a "$PHASE_REPO" "$b"
  ( cd "$b" && git remote set-url origin "https://github.com/N3URAL-A1/other.git" ); write_permit "$b" fixture record/2026-09-24-fixture.md
  lib48 "(() => { const m = RS.list(ROOT).map((e) => e.marker).filter(Boolean).pop(); const k = C.commonDirOf(process.argv[4]); RS.write(ROOT, { ...m, repo: k }); })() || undefined" "$PHASE_REPO" "$b"
  rm -f "$COUNT48"; gate48 "$b" p48
  echo "$(sum48)"
}
caseRB3() {
  assert_eq "RB3 a marker rewritten to another repository key, audit line of the first: request_unverified, 0 runner calls" "$(scenOtherRepo48)" "request_unverified/0"
  red48 "RB3" scenOtherRepo48 "request_unverified/0" '[["xprov-request-gate.cjs","AU.verifyLineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile)","AU.verifyLineOf(marker.audit, JSON.parse(require(\"fs\").readFileSync(AU.auditPath(), \"utf8\").split(\"\\n\")[0]).repo, AU.ACTION.CONSENT_REQUEST, auditFile)"],["xprov-request-gate.cjs","if (marker.repo !== key) return","if (false) return"],["xprov-request-gate.cjs","AU.lineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile)","AU.lineOf(marker.audit, JSON.parse(require(\"fs\").readFileSync(AU.auditPath(), \"utf8\").split(\"\\n\")[0]).repo, AU.ACTION.CONSENT_REQUEST, auditFile)"]]'
}
caseRB3

# ---------- RB4: a copied marker retargeted at another plan state (same audit line) ----------
scenRetarget48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  lib48 "(() => { const m = RS.list(ROOT).map((e) => e.marker).filter(Boolean).pop(); RS.write(ROOT, { ...m, plan_sha256: 'e'.repeat(64) }); })() || undefined"
  gate48 "$PHASE_REPO" p48
  echo "$(sum48)"
}
caseRB4() {
  assert_eq "RB4 two markers of one audit line that disagree on the target: request_unverified, 0 runner calls" "$(scenRetarget48)" "request_unverified/0"
  red48 "RB4" scenRetarget48 "request_unverified/0" '[["xprov-request-gate.cjs","const agree = siblings.every(","const agree = true || siblings.every("]]'
}
caseRB4

# ---------- RB5: the 3-spawn budget ----------
# Three failed spawns (the gate retries a network failure twice) use the request up; a fourth gate call, with or without a copied marker + index row, spawns nothing.
scenBudget48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  SEQ48="[$NET48]"; gate48 "$PHASE_REPO" p48
  local first; first="$(egress_n48)/$(json_get "$G_OUT" "j.reason")"
  rm -f "$COUNT48"; SEQ48="[$OK48]"; gate48 "$PHASE_REPO" p48
  echo "$first/$(sum48)"
}
scenBudgetCopy48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  SEQ48="[$NET48]"; gate48 "$PHASE_REPO" p48
  lib48 "(() => { const m = RS.list(ROOT).map((e) => e.marker).filter(Boolean).pop(); const w = RS.write(ROOT, { ...m }); const f = ROOT + '/.a1/phases/p48/xreview/index.json'; const rows = JSON.parse(require('fs').readFileSync(f, 'utf8')); require('fs').writeFileSync(f, JSON.stringify([...rows, { gate: m.gate, wave: null, lane: null, accepted: 'owner_requested', reason: 'owner_requested', plan_sha256: m.plan_sha256, result_path: w.file, ts: m.claimed_at }])); })() || undefined"
  rm -f "$COUNT48"; SEQ48="[$OK48]"; gate48 "$PHASE_REPO" p48
  echo "$(sum48)"
}
caseRB5() {
  assert_eq "RB5 three failed spawns: 3 egress lines naming the request, then the fourth gate call is request_budget_spent with 0 runner calls" "$(scenBudget48)" "3/codex_unavailable/request_budget_spent/0"
  red48 "RB5" scenBudget48 "3/codex_unavailable/request_budget_spent/0" '[["xprov-request-gate.cjs","if (mine.length >= SPAWN_BUDGET)","if (mine.length >= 99)"]]'
  assert_eq "RB5 a copied marker (same audit line) in a new requested-* dir does not buy a fourth spawn" "$(scenBudgetCopy48)" "request_budget_spent/0"
}
caseRB5

# A retry after one recorded outage stays inside the budget: 1 failed spawn, 1 retry that passes (2 lines naming the request).
scenRetry48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  SEQ48='[{"FAKE_RUNNER_CODEX_STDOUT":"usage-limit"}]'; gate48 "$PHASE_REPO" p48
  local first; first="$(json_get "$G_OUT" "j.reason")/$(calls48)"
  rm -f "$COUNT48"; SEQ48="[$OK48]"; gate48 "$PHASE_REPO" p48
  echo "$first/$(json_get "$G_OUT" "j.verdict")/$(calls48)/$(egress_n48)"
}
caseRB5b() {
  assert_eq "RB5 a retry after the recorded outage is released by the same request (2 spawns of 3)" "$(scenRetry48)" "codex_unavailable/1/pass/1/2"
  red48 "RB5 retry" scenRetry48 "codex_unavailable/1/pass/1/2" '[["xprov-request-gate.cjs","if (done.length === 0) return true;","if (done.length === 0) return false;"]]'
}
caseRB5b

# ---------- RB6: round 2 only after a fail-with-findings of this request ----------
scenRound2Pass48() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  gate48 "$PHASE_REPO" p48; rm -f "$COUNT48"
  gate48 "$PHASE_REPO" p48 --round 2
  echo "$(sum48)"
}
caseRB6() {
  assert_eq "RB6 an explicit round 2 after a PASS of this request: request_budget_spent, 0 runner calls" "$(scenRound2Pass48)" "request_budget_spent/0"
  red48 "RB6" scenRound2Pass48 "request_budget_spent/0" '[["xprov-request-gate.cjs","if (mine.length > 0 && !reopened(o, m.gate === X.GATE_IDS.DESIGN_REVIEW))","if (false)"]]'
}
caseRB6

# ---------- RB7: secret_in_snapshot with a claimed yes ----------
scenSecret48() {
  prep48
  printf '\nSECRETNEEDLE48 token\n' >> "$PHASE_REPO/.a1/phases/p48/PLAN.md"; ( cd "$PHASE_REPO" && git add -A && git commit -qm "plan with needle" )
  xp_grant_request "$PHASE_REPO" p48 || return 0
  FAKE_GITLEAKS_NEEDLE="SECRETNEEDLE48" gate48 "$PHASE_REPO" p48
  local first; first="$(json_get "$G_OUT" "j.reason")/$(calls48)/$(egress_n48)"
  gate48 "$PHASE_REPO" p48
  echo "$first/$(json_get "$G_OUT" "j.verdict")/$(calls48)/$(egress_n48)"
}
caseRB7() {
  assert_eq "RB7 secret hit with a claimed yes: secret_in_snapshot, 0 bytes to the runner, no egress line; the request is intact: the next clean run spawns once" "$(scenSecret48)" "secret_in_snapshot/0/0/pass/1/1"
}
caseRB7

# ---------- RB8: the run dir names the request; a planted line without a request is detected afterwards ----------
caseRB8() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  gate48 "$PHASE_REPO" p48
  local rp rd; rp="$(json_get "$G_OUT" "j.result_path")"; rd="$(dirname "$rp")"
  assert_eq "RB8 the run dir holds a1-request.json" "$([[ -f "$rd/a1-request.json" ]] && echo yes || echo no)" "yes"
  assert_json "RB8 a1-request.json names the consent-request line, gate and phase" "$(cat "$rd/a1-request.json" 2>/dev/null || echo '{}')" "[j.request === '$(audit_sha48)', j.gate, j.phase, j.round].join('|')" "true|plan-review-xprov|p48|1"
  local v rc; v="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov egress-verify --requests 2>&1 </dev/null)"; rc=$?
  assert_rc "RB8 egress-verify --requests accepts the chain of the requested run" 0 "$rc" "$v"
  lib48 "E.appendEgress({ repo: ROOT, gate: 'plan-review-xprov', mode: 'review', phase: 'p48', round: 1, input_sha256: 'a'.repeat(64), model_pinned: 'm' }) && undefined"
  v="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov egress-verify --requests 2>&1 </dev/null)"; rc=$?
  assert_rc "RB8 a Bash-planted egress line without a request after a request line: egress-verify --requests exits 1" 1 "$rc" "$v"
}
caseRB8

# ---------- RB9: legacy run record without the link stays readable ----------
caseRB9() {
  prep48; xp_grant_request "$PHASE_REPO" p48 || return 0
  gate48 "$PHASE_REPO" p48
  local rd; rd="$(dirname "$(json_get "$G_OUT" "j.result_path")")"; rm -f "$rd/a1-request.json"
  local out; out="$(lib48 "require(require('path').join(process.argv[1], '_shared', 'lib', 'xprov-runrecord.cjs')).requestOf('$rd/result.json', ROOT)")"
  assert_eq "RB9 a run dir without a1-request.json has no request (null prints as empty), the record is still read" "$out$(lib48 "require(require('path').join(process.argv[1], '_shared', 'lib', 'xprov-runrecord.cjs')).runRecord('$rd/result.json', ROOT) !== null")" "nulltrue"
}
caseRB9

export HOME="$SAVED_HOME_48"
