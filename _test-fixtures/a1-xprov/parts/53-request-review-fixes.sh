#!/usr/bin/env bash
# Part 53 — spec 038 review round (Reinhard M1..M3, Samuel SEC-1..SEC-3): the run layer, a renewed request, the scope of the audit line. Sourced by run-tests.sh.
# Runner calls are counted by the fake runner (FAKE_RUNNER_COUNT_FILE); the real Codex is never reached. Expectations are literals written from the finding text.
# Mutant arms run production changes on a tree copy (a missed anchor is a FAIL); each scenario prints "reason/calls/…".
#   RF1  `xprov run` WITHOUT --request, plan and design gate: exit 1, request_not_confirmed, 0 runner calls, nothing written       [M: the check; M: check + guard = the bypass]
#   RF2  a valid request, the input copy holds OTHER bytes than the claimed target and --sent-sha names the claimed hash: request_target_changed,
#        0 calls; a wrong --sent-sha on the claimed bytes is refused too; the right (or no) --sent-sha on the claimed bytes spawns once      [M: sent hash taken from the flag]
#   RF3  --plan is a file that is neither PLAN.md nor the requested document (plan gate and design gate): refused, 0 calls                  [M: sent compare; M: flag]
#   RF4  a request that expired (25 h, no spawn) or spent its budget gives way to a new yes and a new marker; the gate spawns on the new one [M: firstClaim; M: findRequest]
#   RF5  stickiness stays: with only the expired request load-check still says plan_review_missing (it is no codex_not_requested again)
#   RF6  a marker rewritten for another target or another phase (same audit line): request_unverified, 0 calls                          [M: field comparison]
#   RF7  key sets of the audit chain: every old form stays valid, the scope keys are valid on consent-request only, all or none          [M: action condition]

mk_workdir TMP53 "a1x53"
[[ -n "$TMP53" && -d "$TMP53" ]] || { echo "FAIL  part 53: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_53="$HOME"
export HOME="$TMP53/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT53="$TMP53/count.txt"
ORG53=https://github.com/N3URAL-A1/fixture.git
NET53='{"FAKE_RUNNER_CODEX_STDOUT":"net-disconnect"}'
OK53='{"FAKE_RUNNER_CASE":"approved"}'
SEQ53=""
REPO53=""
make_tree # once, outside any subshell: the fake PATH and FAKE_BIN are set up here

# mktree53 — make_tree; inside a mutant arm the production changes of MUT53_JSON ([[lib file, from, to], …], each needle exactly once)
mktree53() {
  make_tree
  [[ -z "${MUT53_JSON:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const tree = process.argv[1];
    for (const [rel, from, to] of JSON.parse(process.argv[2])) {
      const f = tree + "/_shared/lib/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
      if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
      fs.writeFileSync(f, s.replace(from, () => to));
    }
  ' "$TREE" "$MUT53_JSON" || bad "RF harness: mutation failed: $MUT53_JSON"
}
red53() {   # red53 <name> <scenario fn> <want> <json [[lib file, from, to], …]> — the scenario on the real tree gives <want>; with the production change it does not
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mut="$(MUT53_JSON="$4" $fn)"
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}
# prep53 — fresh tree, phase repo p53 (own-org origin, permit, one ADR file and one plain file), compliant home, empty owner store
prep53() {
  rm -rf "$HOME/.a1-xprov"; rm -f "$COUNT53"; SEQ53=""
  mktree53; make_phase p53
  mkdir -p "$PHASE_REPO/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$PHASE_REPO/docs/adr/d53.md"; printf 'const x = 1;\n' > "$PHASE_REPO/src/x53.js"
  ( cd "$PHASE_REPO" && git add -A && git commit -qm "fixture: adr" && git remote add origin "$ORG53" )
  PHASE_HEAD="$(cd "$PHASE_REPO" && git rev-parse HEAD)"
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
  REPO53="$(cd "$PHASE_REPO" && pwd -P)"
}
sha53() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
calls53() { if [[ -f "$COUNT53" ]]; then wc -l < "$COUNT53" | tr -d ' '; else echo 0; fi; }
egress53() { if [[ -f "$HOME/.a1-xprov/egress-audit.jsonl" ]]; then wc -l < "$HOME/.a1-xprov/egress-audit.jsonl" | tr -d ' '; else echo 0; fi; }
markers53() { find "$HOME/.a1-xprov/artifacts" -name a1-requested.json 2>/dev/null | wc -l | tr -d ' '; }
markerfile53() { find "$HOME/.a1-xprov/artifacts" -name a1-requested.json 2>/dev/null | sort | sed -n "${1:-1}p"; }
# snap53 <file relative to the repo> — snapshot of HEAD with that file as the plan input copy. Sets SNAP53.
snap53() {
  local out; out="$(cd "$REPO53" && node "$TREE_TOOLS" xprov snapshot --repo "$REPO53" --commit "$PHASE_HEAD" --plan "$REPO53/$1" 2>"$TMP53/snap-err.txt")"
  SNAP53="$(json_get "$out" "j.snapshot || ''")"; [[ "$SNAP53" == "UNPARSEABLE" ]] && SNAP53=""
}
# run53 <gate> [flags…] — `xprov run` from the repo on SNAP53 with its plan input copy; the phase is p53. Sets R_OUT, R_RC.
run53() {
  local gate="$1"; shift
  FAKE_RUNNER_CASE=approved FAKE_RUNNER_COUNT_FILE="$COUNT53" FAKE_RUNNER_SEQUENCE="${SEQ53:-[$OK53]}" fake_runner_env
  R_OUT="$(cd "$REPO53" && node "$TREE_TOOLS" xprov run --mode review --snapshot "$SNAP53" --plan "$SNAP53.inputs/PLAN.md" --phase p53 --gate "$gate" --timeout 7 "$@" 2>"$TMP53/run-err.txt" </dev/null)"; R_RC=$?
}
gate53() {
  FAKE_RUNNER_CASE=approved FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT53" FAKE_RUNNER_SEQUENCE="${SEQ53:-[$OK53]}" fake_runner_env
  G_OUT="$(cd "$REPO53" && node "$TREE_TOOLS" xprov gate --phase p53 --gate "$GATE_PLAN" --timeout 7 2>"$TMP53/gerr.txt" </dev/null)"; G_RC=$?
}
audit53() { xp_request "$REPO53" p53 "$@"; }
rsum53() { echo "$(json_get "$R_OUT" "j.reason || j.verdict || 'ok'")/$(calls53)/rc$R_RC/$(egress53)"; }
gsum53() { echo "$(json_get "$G_OUT" "j.reason || j.verdict")/$(calls53)/rc$G_RC"; }
# written53 — what a refused run may not leave: any run dir of the owner artifacts, any phase log or xreview entry
written53() { local n=0; ls "$HOME/.a1-xprov/artifacts/"*/claudex-* >/dev/null 2>&1 && n=1; [[ -e "$REPO53/.a1/phases/p53/PLAN-REVIEW-LOG.md" || -e "$REPO53/.a1/phases/p53/xreview" ]] && n=$((n + 2)); echo "$n"; }
lib53() {   # lib53 <js> — runs <js> in the tree copy with RS (request store), AU (audit), C (common) bound; ROOT = the repo
  node -e '
    const path = require("path"); const L = path.join(process.argv[1], "_shared", "lib");
    const RS = require(path.join(L, "xprov-request-store.cjs")), AU = require(path.join(L, "xprov-audit.cjs")), C = require(path.join(L, "xprov-common.cjs"));
    const ROOT = process.argv[3]; const KEY = C.commonDirOf(ROOT);
    const out = (function () { return eval(process.argv[2]); })(); if (out !== undefined) process.stdout.write(String(out));
  ' "$TREE" "$1" "$REPO53"
}
ZERO53="$(printf '%064d' 0)"

# ---------- RF1: xprov run without --request (SEC-1, M1) ----------
scenNoRequest53() {
  prep53; snap53 ".a1/phases/p53/PLAN.md"; local before; before="$(sha53 "$PHASE_PLAN")"
  run53 "$GATE_PLAN"; local plan; plan="$(rsum53)/$(written53)"
  snap53 "docs/adr/d53.md"; run53 "design-review-xprov"
  echo "$plan|$(rsum53)/$(written53)"
}
caseRF1() {
  assert_eq "RF1 xprov run without --request: plan and design gate exit 1 request_not_confirmed, 0 runner calls, 0 egress lines, nothing written" "$(scenNoRequest53)" "request_not_confirmed/0/rc1/0/0|request_not_confirmed/0/rc1/0/0"
  prep53; snap53 ".a1/phases/p53/PLAN.md"; run53 "$GATE_PLAN"
  assert_json "RF1 the refusal names --request and says nothing was sent" "$R_OUT" "[j.ok, /--request/.test(j.reason_detail), /nothing was sent/.test(j.reason_detail)].join('/')" "false/true/true"
  red53 "RF1 M1 (red if the run layer does not require the request)" scenNoRequest53 "request_not_confirmed/0/rc1/0/0|request_not_confirmed/0/rc1/0/0" '[["xprov-run.cjs","if (ctx0.request === undefined) return emit(ctx0, REQUEST_GATE.noRequestRefusal(), X.EXIT_FAIL);",""]]'
  red53 "RF1 M2 (red if neither the check nor the guard hold: the run sends without any request)" scenNoRequest53 "request_not_confirmed/0/rc1/0/0|request_not_confirmed/0/rc1/0/0" '[["xprov-run.cjs","if (ctx0.request === undefined) return emit(ctx0, REQUEST_GATE.noRequestRefusal(), X.EXIT_FAIL);",""],["xprov-run.cjs","guard: REQUEST_GATE.spawnGuard(ctx, inputs.plan)","guard: undefined"]]'
}
caseRF1

# ---------- RF2: the content sent is computed from the input copy (SEC-1 variant, M1) ----------
scenSwap53() {   # a yes for PLAN.md (hash A); PLAN.md changes (B); the snapshot copies B; the caller claims A through --sent-sha
  prep53; local rq a; rq="$(audit53)"; a="$(sha53 "$PHASE_PLAN")"
  printf '\n## swapped in after the claim\n' >> "$PHASE_PLAN"
  snap53 ".a1/phases/p53/PLAN.md"; run53 "$GATE_PLAN" --request "$rq" --sent-sha "$a"; rsum53
}
scenWrongSent53() {   # the claimed bytes, a --sent-sha that is not their hash
  prep53; local rq; rq="$(audit53)"; snap53 ".a1/phases/p53/PLAN.md"; run53 "$GATE_PLAN" --request "$rq" --sent-sha "$ZERO53"; rsum53
}
scenRightSent53() {   # the claimed bytes with the right --sent-sha, then without any: both release the run
  prep53; local rq a; rq="$(audit53)"; a="$(sha53 "$PHASE_PLAN")"; snap53 ".a1/phases/p53/PLAN.md"
  run53 "$GATE_PLAN" --request "$rq" --sent-sha "$a"; local one; one="$(rsum53)"
  run53 "$GATE_PLAN" --request "$rq"; echo "$one|$(rsum53)"
}
caseRF2() {
  assert_eq "RF2 a yes for A, the copy holds B, --sent-sha says A: request_target_changed, exit 1, 0 runner calls, 0 egress lines" "$(scenSwap53)" "request_target_changed/0/rc1/0"
  assert_eq "RF2 the claimed bytes with a --sent-sha that is not their hash: refused (the flag is a consistency check only)" "$(scenWrongSent53)" "request_target_changed/0/rc1/0"
  assert_eq "RF2 the claimed bytes with the right --sent-sha, and without it: one spawn each, exit 0" "$(scenRightSent53)" "ok/1/rc0/1|ok/2/rc0/2"
  red53 "RF2 M3 (red if --sent-sha is taken as the hash of what is sent)" scenSwap53 "request_target_changed/0/rc1/0" '[["xprov-request-gate.cjs","if (ctx.sentSha === undefined || ctx.sentSha === planInputSha) return planInputSha;","if (ctx.sentSha !== undefined) return ctx.sentSha;\n  if (ctx.sentSha === undefined) return planInputSha;"]]'
}
caseRF2

# ---------- RF3: --plan names a file that is not the target (SEC-1 c) ----------
scenOtherFile53() {   # a yes for PLAN.md, the plan input copy is a source file
  prep53; local rq; rq="$(audit53)"; snap53 "src/x53.js"; run53 "$GATE_PLAN" --request "$rq"; rsum53
}
scenOtherDoc53() {   # a yes for the document, the design input copy is PLAN.md
  prep53; local rq; rq="$(audit53 docs/adr/d53.md)"; snap53 ".a1/phases/p53/PLAN.md"; run53 "design-review-xprov" --request "$rq"; rsum53
}
scenOkDoc53() {   # the same request on the document itself: one spawn
  prep53; local rq; rq="$(audit53 docs/adr/d53.md)"; snap53 "docs/adr/d53.md"; run53 "design-review-xprov" --request "$rq"; rsum53
}
caseRF3() {
  assert_eq "RF3 plan gate with a yes for PLAN.md and a source file as --plan copy: request_target_changed, 0 runner calls, 0 egress lines" "$(scenOtherFile53)" "request_target_changed/0/rc1/0"
  assert_eq "RF3 design gate with a yes for the document and PLAN.md as --plan copy: request_target_changed, 0 runner calls" "$(scenOtherDoc53)" "request_target_changed/0/rc1/0"
  assert_eq "RF3 the same design request on the document itself: one spawn, exit 0 (the legal direct run still works)" "$(scenOkDoc53)" "ok/1/rc0/1"
  red53 "RF3 M4 (red if the plan gate does not compare the sent hash)" scenOtherFile53 "request_target_changed/0/rc1/0" '[["xprov-request-gate.cjs","if (o.sent !== undefined && o.sent !== expected)","if (false)"]]'
  red53 "RF3 M5 (red if the design gate does not compare the sent hash)" scenOtherDoc53 "request_target_changed/0/rc1/0" '[["xprov-request-gate.cjs","if (o.sent !== undefined && o.sent !== expected)","if (false)"]]'
}
caseRF3

# ---------- RF4: an expired or spent request gives way to a new yes (M2) ----------
age53() {   # age53 <n> <hours> — claimed_at of the n-th request marker (oldest first) that many hours into the past
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const m = JSON.parse(fs.readFileSync(f, "utf8"));
    m.claimed_at = new Date(Date.now() - Number(process.argv[2]) * 3600 * 1000).toISOString(); fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$(markerfile53 "$1")" "$2"
}
scenRenew53() {   # claimed, 25 h pass without a spawn, the owner says yes again, claims again, the gate runs
  prep53; xp_grant_request "$REPO53" p53 || return 0; age53 1 25
  local second; second="$(audit53)"
  SEQ53="[$OK53]"; gate53
  local hit; hit="$(json_get "$(tail -n 1 "$HOME/.a1-xprov/egress-audit.jsonl" 2>/dev/null || echo '{}')" "j.request === '$second'")"
  echo "$(markers53)/$(gsum53)/$(egress53)/$hit"
}
scenRenewSpent53() {   # three failed spawns spend the budget, the owner asks again, the gate runs on the new request
  prep53; xp_grant_request "$REPO53" p53 || return 0
  SEQ53="[$NET53]"; gate53; local first; first="$(gsum53)"
  local second; second="$(audit53)"
  rm -f "$COUNT53"; SEQ53="[$OK53]"; gate53
  local hit; hit="$(json_get "$(tail -n 1 "$HOME/.a1-xprov/egress-audit.jsonl")" "j.request === '$second'")"
  echo "$first/$(markers53)/$(gsum53)/$hit"
}
scenSticky53() {   # only an expired request: load-check must not fall back to codex_not_requested
  prep53; xp_grant_request "$REPO53" p53 || return 0; age53 1 25
  local out; out="$(cd "$REPO53" && node "$TREE_TOOLS" xprov load-check --phase p53 2>/dev/null </dev/null)"
  echo "$(json_get "$out" "String(j.accepted)")/$(json_get "$out" "String(j.reason)")"
}
caseRF4() {
  assert_eq "RF4 an expired request (25 h, no spawn): a new yes and claim write a second marker, the gate spawns once on it and the egress line names it" "$(scenRenew53)" "2/pass/1/rc0/1/true"
  assert_eq "RF4 a spent budget (3 failed spawns): a new yes and claim give a new budget, the gate spawns once more on the new request" "$(scenRenewSpent53)" "codex_unavailable/3/rc1/2/pass/1/rc0/true"
  red53 "RF4 M6 (red if an expired request still counts as the claim)" scenRenew53 "2/pass/1/rc0/1/true" '[["xprov-consent-request.cjs","return same.find((e) => !chain.ok || RG.lifeRefusal(o(e), e.marker, chain.lines) === null) || null;","return same[0] || null;"]]'
  red53 "RF4 M7 (red if the gate keeps the first exact hit although a newer one is live)" scenRenew53 "2/pass/1/rc0/1/true" '[["xprov-request-gate.cjs","return live || hits[0];","return hits[0];"]]'
  red53 "RF4 M8 (red if a spent request still counts as the claim)" scenRenewSpent53 "codex_unavailable/3/rc1/2/pass/1/rc0/true" '[["xprov-consent-request.cjs","return same.find((e) => !chain.ok || RG.lifeRefusal(o(e), e.marker, chain.lines) === null) || null;","return same[0] || null;"]]'
}
caseRF4
prep53
assert_eq "RF5 stickiness stays: a phase whose only request expired is still not codex_not_requested (plan_review_missing)" "$(scenSticky53)" "null/plan_review_missing"

# RF5b (M minor): an unreadable egress chain is fail closed AND says so — it must not claim Codex was sent the plan
scenUnreadable53() {
  prep53; mkdir -p "$HOME/.a1-xprov"; chmod 700 "$HOME/.a1-xprov"; printf 'truncated-last-line' > "$HOME/.a1-xprov/egress-audit.jsonl"; chmod 600 "$HOME/.a1-xprov/egress-audit.jsonl"
  local out; out="$(cd "$REPO53" && node "$TREE_TOOLS" xprov load-check --phase p53 2>/dev/null </dev/null)"
  json_get "$out" "[String(j.accepted), /egress audit chain cannot be read/.test(j.detail), /Codex was sent it/.test(j.detail)].join('/')"
}
caseRF5b() {
  assert_eq "RF5b a broken egress chain: not accepted, the detail names the unreadable chain and does not say Codex was sent the plan" "$(scenUnreadable53)" "null/true/false"
  red53 "RF5b M12 (red if the detail blames a send for an unreadable chain)" scenUnreadable53 "null/true/false" '[["xprov-request-sticky.cjs","state.prior_egress && !state.egress_unreadable","state.prior_egress"]]'
}
caseRF5b

# ---------- RF6: a marker rewritten for another target or phase (SEC-3, M3) ----------
scenRewriteTarget53() {   # a yes for A; PLAN.md becomes B; the marker is rewritten to B (same audit line, tool_use_id and session_id)
  prep53; xp_grant_request "$REPO53" p53 || return 0
  printf '\n## the plan the owner never saw\n' >> "$PHASE_PLAN"
  node -e '
    const fs = require("fs"); const [f, sha] = process.argv.slice(1); const m = JSON.parse(fs.readFileSync(f, "utf8")); m.plan_sha256 = sha; fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$(markerfile53 1)" "$(sha53 "$PHASE_PLAN")"
  gate53; gsum53
}
scenRewritePhase53() {   # a yes for p53; the marker is rewritten to phase p53b, which holds the same PLAN.md
  prep53; xp_grant_request "$REPO53" p53 || return 0
  mkdir -p "$REPO53/.a1/phases/p53b"; cp "$PHASE_PLAN" "$REPO53/.a1/phases/p53b/PLAN.md"
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const m = JSON.parse(fs.readFileSync(f, "utf8")); m.phase = "p53b"; fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$(markerfile53 1)"
  FAKE_RUNNER_CASE=approved FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT53" FAKE_RUNNER_SEQUENCE="[$OK53]" fake_runner_env
  G_OUT="$(cd "$REPO53" && node "$TREE_TOOLS" xprov gate --phase p53b --gate "$GATE_PLAN" --timeout 7 2>/dev/null </dev/null)"; G_RC=$?; gsum53
}
caseRF6() {
  assert_eq "RF6 a marker rewritten to another plan hash (audit line, tool_use_id and session_id kept): request_unverified, 0 runner calls" "$(scenRewriteTarget53)" "request_unverified/0/rc1"
  assert_eq "RF6 a marker rewritten to another phase: request_unverified, 0 runner calls" "$(scenRewritePhase53)" "request_unverified/0/rc1"
  red53 "RF6 M9 (red if the audit line is not compared with the marker field by field: target)" scenRewriteTarget53 "request_unverified/0/rc1" '[["xprov-request-gate.cjs","if (differs.length > 0) return unverified(","if (false) return unverified("]]'
  red53 "RF6 M10 (red if the audit line is not compared with the marker field by field: phase)" scenRewritePhase53 "request_unverified/0/rc1" '[["xprov-request-gate.cjs","if (differs.length > 0) return unverified(","if (false) return unverified("]]'
}
caseRF6

# ---------- RF7: the key sets of the audit chain ----------
scenKeys53() {
  prep53
  lib53 '(() => {
    const fs = require("fs"), crypto = require("crypto"), os = require("os"), path = require("path");
    const sha = (t) => crypto.createHash("sha256").update(t).digest("hex"); const H = "a".repeat(64);
    const SCOPE = { phase: "p", gate: "plan-review-xprov", target_sha256: H, question_hash: H, doc: null };
    const chainOf = (extraFor) => { const lines = []; let prev = null; const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "a1x53k-"));
      for (const a of Object.values(AU.ACTION)) { const e = extraFor(a); const o = { ts: "2026-12-08T00:00:00.000Z", repo: "/k", action: a, tool_use_id: null, session_id: null, permission_mode: null, ...e.extra, prev };
        const t = JSON.stringify(o); lines.push(t); prev = sha(t); }
      const f = path.join(dir, "audit.jsonl"); fs.writeFileSync(f, lines.join("\n") + "\n"); const st = AU.readChain(f).state; fs.rmSync(dir, { recursive: true, force: true }); return st; };
    const one = (action, extra) => { const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "a1x53k-")); const f = path.join(dir, "a.jsonl");
      fs.writeFileSync(f, JSON.stringify({ ts: "2026-12-08T00:00:00.000Z", repo: "/k", action, tool_use_id: null, session_id: null, permission_mode: null, ...extra, prev: null }) + "\n");
      const st = AU.readChain(f).state; fs.rmSync(dir, { recursive: true, force: true }); return st; };
    const others = Object.values(AU.ACTION).filter((a) => a !== AU.ACTION.CONSENT_REQUEST);
    const { doc, ...four } = SCOPE;
    return [
      chainOf(() => ({ extra: {} })),                                                  // every action in its old exact key set: a valid chain
      others.every((a) => one(a, SCOPE) === "broken"),                                  // the scope keys on any other action: off-format
      one(AU.ACTION.CONSENT_REQUEST, SCOPE),                                            // consent-request with the whole scope: valid
      one(AU.ACTION.CONSENT_REQUEST, {}),                                               // consent-request in the old form: still a valid link
      one(AU.ACTION.CONSENT_REQUEST, four),                                             // a partial scope: off-format
      one(AU.ACTION.CONSENT_REQUEST, { ...SCOPE, extra: "x" }),                         // an unknown key: off-format
      one(AU.ACTION.CONSENT_REQUEST, { ...SCOPE, target_sha256: "nothex" }),            // a malformed hash: off-format
    ].join("/");
  })()'
}
caseRF7() {
  assert_eq "RF7 old forms of all actions valid; scope keys refused on every other action; consent-request: full scope and old form valid, partial, unknown key and bad hash off-format" "$(scenKeys53)" "ok/true/ok/ok/broken/broken/broken"
  red53 "RF7 M11 (red if the scope keys are accepted on any action)" scenKeys53 "ok/true/ok/ok/broken/broken/broken" '[["xprov-audit.cjs","return o.action === ACTION.CONSENT_REQUEST && extra.length === SCOPE_KEYS.length","return extra.length === SCOPE_KEYS.length"]]'
  prep53
  local out; out="$(lib53 'let r = "no-throw"; try { AU.appendAudit({ repo: KEY, action: "consent", scope: { phase: "p", gate: "g", target_sha256: "a".repeat(64), question_hash: "a".repeat(64), doc: null } }); } catch (e) { r = e.reason || "threw"; } r')"
  assert_eq "RF7 appendAudit refuses a scope for an action that is not consent-request" "$out" "audit_input"
}
caseRF7

export HOME="$SAVED_HOME_53"
