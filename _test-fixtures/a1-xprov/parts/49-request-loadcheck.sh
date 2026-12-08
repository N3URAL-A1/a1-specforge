#!/usr/bin/env bash
# Part 49 — spec 038 Wave 6: load-check accepts `codex_not_requested` only from clean owner-home sources, a requested review stays binding for the
# phase, every legacy accepted value keeps its meaning, every not-requested acceptance leaves one observation line (FR-003, FR-004, FR-005, FR-018,
# FR-029; SEC-1, H1, H6). Sourced by run-tests.sh. Runner calls are counted by the fake runner; the real Codex is never reached. Expectations are
# literals written from the FR text. Mutant arms run ONE production change on a tree copy (a missed anchor is a FAIL). A scenario prints
# "<load-check exit>/<accepted>/<reason>".
#   LC1  SC-001  permitted repo, nobody asked: load-check exit 0, accepted codex_not_requested, no index row, 0 runner calls, one observation line
#   LC2  SC-008  request + REVISE at sha A, then PLAN.md to sha B / the index row deleted by Bash / every other trace deleted: plan_review_missing
#   LC3  every owner-home source alone keeps the plan unaccepted: a request dir, an egress line, a legacy run record, an index row, open findings   [M per source]
#   LC4  a requested pass followed by a cosmetic edit: the existing carry (carried_from) still applies
#   LC5  a legacy automatic-era run (egress line without `request`) plus a later edit: plan_review_missing, as today
#   LV   one test per legacy accepted value (10 incl. carried_from and both not_applicable causes) + permit valid + denial valid + broken permit
#   OB   SC-011  exactly one observation line per acceptance (load-check and gate) with the three booleans; open_findings_elsewhere_in_phase
#   FR18 a requested plan review stays blocking, a requested design review stays warning (registry cells)

mk_workdir TMP49 "a1x49"
[[ -n "$TMP49" && -d "$TMP49" ]] || { echo "FAIL  part 49: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_49="$HOME"
export HOME="$TMP49/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT49="$TMP49/count.txt"
ORG49=https://github.com/N3URAL-A1/fixture.git
DOC49="docs/adr/d49.md"
GATE_DESIGN49="design-review-xprov"
REVISE49='{"FAKE_RUNNER_CASE":"revise"}'
OK49='{"FAKE_RUNNER_CASE":"approved"}'
SEQ49=""
make_tree # once, outside any subshell: the fake PATH and FAKE_BIN are set up here

# prep49 [nopermit] — fresh tree, phase repo p49 (own-org origin, ADR file, permit unless "nopermit"), compliant home, empty owner store
prep49() {
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT49"; SEQ49=""
  mktree49; make_phase p49
  mkdir -p "$PHASE_REPO/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$PHASE_REPO/$DOC49"
  ( cd "$PHASE_REPO" && git add -A && git commit -qm "fixture: adr" && git remote add origin "$ORG49" )
  [[ "${1:-}" == nopermit ]] || write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
}
mktree49() {
  make_tree
  [[ -z "${MUT49_JSON:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const tree = process.argv[1];
    for (const [rel, from, to] of JSON.parse(process.argv[2])) {
      const f = tree + "/_shared/lib/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
      if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
      fs.writeFileSync(f, s.replace(from, () => to));
    }
  ' "$TREE" "$MUT49_JSON" || bad "LC harness: mutation failed: $MUT49_JSON"
}
# red49 <name> <scenario fn> <want> <json [[lib file, from, to], …]> — the scenario on the real tree gives <want>; with the production change it does not
red49() {
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mut="$(MUT49_JSON="$4" $fn)"
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}

# gate49 <repo> <phase> <gate> [flags…] — `xprov gate`; runner calls counted in $COUNT49. Sets G_OUT, G_ERR, G_RC.
gate49() {
  local repo="$1" phase="$2" gate="$3"; shift 3
  FAKE_RUNNER_CASE="${FAKE_RUNNER_CASE:-approved}" FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT49" FAKE_RUNNER_SEQUENCE="${SEQ49:-[$OK49]}" fake_runner_env
  G_OUT="$(cd "$repo" && node "$TREE_TOOLS" xprov gate --phase "$phase" --gate "$gate" --timeout 7 "$@" 2>"$TMP49/err.txt" </dev/null)"; G_RC=$?
  G_ERR="$(cat "$TMP49/err.txt")"
}
plan49() { gate49 "$PHASE_REPO" p49 "$GATE_PLAN"; }
design49() { gate49 "$PHASE_REPO" p49 "$GATE_DESIGN49" --doc "$DOC49"; }
calls49() { if [[ -f "$COUNT49" ]]; then wc -l < "$COUNT49" | tr -d ' '; else echo 0; fi; }
# lc49 [flags…] — `xprov load-check --phase p49`. Sets G_OUT, G_ERR, G_RC.
lc49() {
  G_OUT="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov load-check --phase p49 "$@" 2>"$TMP49/err.txt" </dev/null)"; G_RC=$?
  G_ERR="$(cat "$TMP49/err.txt")"
}
sumlc49() { echo "$G_RC/$(json_get "$G_OUT" "String(j.accepted)")/$(json_get "$G_OUT" "String(j.reason)")"; }
# lib49 <js> — runs <js> in the tree copy with RS (request store), AU (audit), E (egress), C (common), RR (run record), X, A bound; ROOT = the phase repo
lib49() {
  node -e '
    const path = require("path"); const L = path.join(process.argv[1], "_shared", "lib"); const fs = require("fs"); const crypto = require("crypto");
    const RS = require(path.join(L, "xprov-request-store.cjs")), AU = require(path.join(L, "xprov-audit.cjs")), E = require(path.join(L, "xprov-egress-audit.cjs")), C = require(path.join(L, "xprov-common.cjs"));
    const RR = require(path.join(L, "xprov-runrecord.cjs")), X = require(path.join(L, "xprov.cjs")), A = require(path.join(L, "xprov-artifacts.cjs"));
    const ROOT = process.argv[3]; const KEY = C.commonDirOf(ROOT); const PLAN_PATH = ROOT + "/.a1/phases/p49/PLAN.md"; const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
    const PLAN_SHA = () => sha(fs.readFileSync(PLAN_PATH)); const ARTS = X.artifactsDir(A.repoSlug(ROOT)); const GATE = "plan-review-xprov";
    const out = (function () { return eval(process.argv[2]); })(); if (out !== undefined) process.stdout.write(String(out));
  ' "$TREE" "$1" "${2:-$PHASE_REPO}"
}
obs49() { cat "$PHASE_DIR/observations.jsonl" 2>/dev/null; }
obsn49() { obs49 | grep -c . || true; }
obsline49() { obs49 | grep -F xprov_not_applicable | tail -n 1; }
plan_edit49() { printf '\n## A new section after the review\n\nNew words.\n' >> "$PHASE_REPO/.a1/phases/p49/PLAN.md"; }

# seed49 <kind> — the state the OLD code left, written by hand in its format (never through the new request path). Prints nothing.
seed49() {
  node -e '
    const path = require("path"), fs = require("fs"), crypto = require("crypto"); const L = path.join(process.argv[1], "_shared", "lib");
    const X = require(path.join(L, "xprov.cjs")), A = require(path.join(L, "xprov-artifacts.cjs")), C = require(path.join(L, "xprov-common.cjs")), RR = require(path.join(L, "xprov-runrecord.cjs"));
    const [kind, root] = process.argv.slice(2); const GATE = "plan-review-xprov";
    const sha = crypto.createHash("sha256").update(fs.readFileSync(root + "/.a1/phases/p49/PLAN.md")).digest("hex");
    const arts = X.artifactsDir(A.repoSlug(root)); fs.mkdirSync(arts, { recursive: true, mode: 0o700 });
    const put = (dir, files) => { const d = path.join(arts, dir); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); for (const [f, b] of Object.entries(files)) fs.writeFileSync(path.join(d, f), JSON.stringify(b) + "\n"); return path.join(d, "result.json"); };
    const rec = (verdict) => ({ status: "completed", mode: "review", plan_sha256: sha, response: { verdict } });
    const idx = path.join(root, ".a1/phases/p49/xreview/index.json"); fs.mkdirSync(path.dirname(idx), { recursive: true });
    const base = { gate: GATE, wave: null, lane: null, round: 1, ts: "2026-11-01T10:00:00.000Z", plan_sha256: sha };
    let row = null;
    if (kind === "pass") row = { ...base, verdict: "pass", result_path: put("claudex-leg-pass", { "result.json": rec("APPROVED"), "a1-pass.json": { plan_sha256: sha, gate: GATE } }) };
    if (kind === "blocked") row = { ...base, verdict: "fail", reason: "blocked", result_path: put("claudex-leg-blocked", { "result.json": rec("BLOCKED"), "a1-blocked.json": { gate: GATE, plan_sha256: sha, blocked_twice: true } }) };
    if (kind === "unavailable") row = { ...base, verdict: "not_applicable", reason: "codex_unavailable", result_path: RR.writeUnavailableMarker(root, { gate: GATE, plan_sha256: sha }) };
    if (kind === "dispositions") {
      const findings = JSON.stringify({ gate: GATE, round: X.ROUND_CAP, blocker: [] }) + "\n"; const fsha = crypto.createHash("sha256").update(findings).digest("hex");
      const rp = put("claudex-leg-disp", { "result.json": rec("REVISE"), "a1-disposed.json": { gate: GATE, wave: null, lane: null, plan_sha256: sha, round: X.ROUND_CAP, reviewed_plan_sha256: sha, findings_sha256: fsha } });
      fs.writeFileSync(path.join(path.dirname(rp), "a1-findings.json"), findings);
      row = { ...base, verdict: "fail-with-findings", accepted: "dispositions", round: X.ROUND_CAP, result_path: rp };
    }
    if (kind === "secret_declined" || kind === "owner_declined") {
      const rp = put("declined-leg-" + kind, { "result.json": { kind, gate: GATE, plan_sha256: sha, wave: null, lane: null } });
      row = { ...base, accepted: kind, verdict: "not_applicable", result_path: rp };
    }
    if (row !== null) fs.writeFileSync(idx, JSON.stringify([row], null, 2) + "\n");
    if (kind === "waiver") {
      const dir = process.env.HOME + "/.a1-xprov"; fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(dir + "/waivers.json", JSON.stringify({ version: 1, waivers: [{ repo: C.commonDirOf(root), phase: "p49", gate: GATE, plan_sha256: sha, wave: null, lane: null, head: null, base: null, reason: "fixture", by: "fixture", ts: "2026-10-03T00:00:00.000Z" }] }) + "\n", { mode: 0o600 });
    }
    if (kind === "denied") {
      fs.writeFileSync(root + "/.a1/xprov.json", JSON.stringify({ external_review: "denied", decided_by: "robert", decided_on: "2026-10-05" }) + "\n");
      const dir = process.env.HOME + "/.a1-xprov"; fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(dir + "/permit-denials.json", JSON.stringify({ version: 1, denials: { [C.commonDirOf(root)]: { decided_by: "robert", decided_on: "2026-10-05", ts: "2026-10-05T00:00:00.000Z" } } }) + "\n", { mode: 0o600 });
    }
    if (kind === "mismatch") fs.writeFileSync(root + "/.a1/xprov.json", JSON.stringify({ external_review: "denied", decided_by: "robert", decided_on: "2026-10-05" }) + "\n");
  ' "$TREE" "$1" "$PHASE_REPO"
}
# ---------- LC1 (SC-001): nobody asked ----------
scenDefault49() {
  prep49
  lc49
  echo "$(sumlc49)/$(calls49)/$([[ -e "$PHASE_DIR/xreview/index.json" ]] && echo index || echo noindex)"
}
caseLC1() {
  assert_eq "LC1 permitted repo, no request, no egress, no run: load-check exit 0, codex_not_requested, 0 runner calls, no index row written" "$(scenDefault49)" "0/codex_not_requested/null/0/noindex"
  scenDefault49 >/dev/null
  assert_json "LC1 the result names the gate, enforcement blocking and no matched entry" "$G_OUT" "[j.ok, j.gate, j.enforcement, String(j.matched_entry)].join('|')" "true|plan-review-xprov|blocking|null"
  [[ "$G_ERR" == *"codex_not_requested"* || "$G_ERR" == *"no owner request"* ]] && ok "LC1 the notice line says nothing was requested" || bad "LC1 notice missing: $G_ERR"
  lc49; assert_eq "LC1 a second load-check accepts again and does not write an index row either" "$(sumlc49)/$([[ -e "$PHASE_DIR/xreview/index.json" ]] && echo index || echo noindex)" "0/codex_not_requested/null/noindex"
  lc49 --expect-sha "$(printf '%064d' 1)"; assert_eq "LC1 a moved PLAN.md (--expect-sha) is plan_changed, exit 1, never accepted" "$(sumlc49)" "1/null/plan_changed"
}
caseLC1

# ---------- LC2 (SC-008): a requested REVISE stays binding ----------
# <how>: edit | delidx | both | delreq | delall — request at sha A, REVISE at A, then what the session does to get past it.
scenSticky49() {
  local how="$1"
  prep49; xp_grant_request "$PHASE_REPO" p49 || return 0
  SEQ49="[$REVISE49]"; plan49
  [[ "$(json_get "$G_OUT" "j.verdict")" == fail-with-findings ]] || { echo "no-revise:$(json_get "$G_OUT" "j.verdict")"; return 0; }
  local arts; arts="$(lib49 "ARTS")"
  case "$how" in
    edit|both|delreq|delall) plan_edit49 ;;
  esac
  case "$how" in
    delidx|both|delreq|delall) rm -f "$PHASE_DIR/xreview/index.json" ;;
  esac
  case "$how" in
    delreq|delall) for _a1d in "$arts"/requested-*; do [[ -e "$_a1d" || -L "$_a1d" ]] && a1_fx_rm_tree "$_a1d"; done ;;
  esac
  [[ "$how" == delall ]] && rm -f "$HOME/.a1-xprov/egress-audit.jsonl"
  lc49
  echo "$(sumlc49)"
}
caseLC2() {
  assert_eq "LC2 REVISE at sha A, PLAN.md changed to sha B (no new yes): plan_review_missing, never codex_not_requested" "$(scenSticky49 edit)" "1/null/plan_review_missing"
  assert_eq "LC2 REVISE at sha A, the index row deleted by Bash, PLAN.md unchanged: still plan_review_missing" "$(scenSticky49 delidx)" "1/null/plan_review_missing"
  assert_eq "LC2 REVISE at sha A, PLAN.md changed AND the index row deleted: still plan_review_missing" "$(scenSticky49 both)" "1/null/plan_review_missing"
  assert_eq "LC2 the requested-* dirs also deleted: the egress chain and the run dir still hold the phase" "$(scenSticky49 delreq)" "1/null/plan_review_missing"
  assert_eq "LC2 only the run dir with its request link left: it still holds the phase" "$(scenSticky49 delall)" "1/null/plan_review_missing"
}
caseLC2

# ---------- LC3: every owner-home source alone ----------
scenSource49() {
  local src="$1"
  prep49
  case "$src" in
    request) xp_grant_request "$PHASE_REPO" p49 || return 0 ;;
    waiver) seed49 waiver; plan_edit49 ;;
    requestedit) xp_grant_request "$PHASE_REPO" p49 || return 0; plan_edit49 ;;
    egress) lib49 "E.appendEgress({ repo: ROOT, gate: GATE, mode: 'review', phase: 'p49', round: 1, input_sha256: 'a'.repeat(64), model_pinned: 'm' }) && undefined" ;;
    run) lib49 "(() => { const d = ARTS + '/claudex-legacy-1'; fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.writeFileSync(d + '/result.json', JSON.stringify({ status: 'completed', mode: 'review', plan_sha256: PLAN_SHA(), response: { verdict: 'APPROVED' } })); })() || undefined" ;;
    index) mkdir -p "$PHASE_DIR/xreview"; printf '[{"gate":"plan-review-xprov","round":1,"verdict":"pass","plan_sha256":"%064d","result_path":"/nowhere/result.json"}]\n' 7 > "$PHASE_DIR/xreview/index.json" ;;
    findings) mkdir -p "$PHASE_DIR/xreview"; lib49 "(() => { fs.writeFileSync(ROOT + '/.a1/phases/p49/xreview/index.json', JSON.stringify([{ gate: GATE, round: 1, verdict: 'fail-with-findings', plan_sha256: PLAN_SHA(), result_path: '/nowhere/result.json' }])); })() || undefined" ;;
  esac
  lc49
  echo "$(sumlc49)"
}
caseLC3() {
  assert_eq "LC3 a claimed request dir alone (no spawn yet): the plan stays unaccepted" "$(scenSource49 request)" "1/null/plan_review_missing"
  assert_eq "LC3 a claimed request dir alone, PLAN.md edited to another sha: the request still binds the phase (identity first, not the target hash)" "$(scenSource49 requestedit)" "1/null/plan_review_missing"
  assert_eq "LC3 a store waiver of this phase alone, PLAN.md edited afterwards: the plan stays unaccepted" "$(scenSource49 waiver)" "1/null/plan_review_missing"
  assert_eq "LC3 an egress line alone (no request field, a legacy run): the plan stays unaccepted" "$(scenSource49 egress)" "1/null/plan_review_missing"
  assert_eq "LC3 a legacy run record of this sha alone: the plan stays unaccepted" "$(scenSource49 run)" "1/null/plan_review_missing"
  assert_eq "LC3 an index row of a review of this gate alone: the plan stays unaccepted" "$(scenSource49 index)" "1/null/plan_review_missing"
  assert_eq "LC3 an open fail-with-findings row for the current sha alone: never codex_not_requested (FR-003 d)" "$(scenSource49 findings)" "1/null/plan_review_missing"
}
caseLC3

# ---------- LC4: the carry of a requested pass ----------
scenCarry49() {
  prep49; xp_grant_request "$PHASE_REPO" p49 || return 0
  plan49
  printf '\n\n' >> "$PHASE_REPO/.a1/phases/p49/PLAN.md"
  lc49
  echo "$(sumlc49)/$(json_get "$G_OUT" "j.carried_from === null ? 'none' : 'carried'")"
}
caseLC4() {
  assert_eq "LC4 requested pass, then a whitespace-only edit: accepted pass with carried_from (the carry survives the request)" "$(scenCarry49)" "0/pass/null/carried"
}
caseLC4

# ---------- LC5: a legacy automatic run and a later edit ----------
scenLegacyAuto49() {
  prep49
  lib49 "E.appendEgress({ repo: ROOT, gate: GATE, mode: 'review', phase: 'p49', round: 1, input_sha256: 'a'.repeat(64), model_pinned: 'm' }) && undefined"
  plan_edit49
  lc49
  echo "$(sumlc49)"
}
caseLC5() {
  assert_eq "LC5 phase with an automatic-era egress line (no request field) and a later non-cosmetic edit: plan_review_missing, as today" "$(scenLegacyAuto49)" "1/null/plan_review_missing"
}
caseLC5

# ---------- LV: the legacy accepted values ----------
scenLegacy49() {
  local kind="$1"
  if [[ "$kind" == nopermit ]]; then prep49 nopermit; else prep49; fi
  [[ "$kind" == denied || "$kind" == mismatch ]] && rm -f "$PHASE_REPO/.a1/xprov.json" "$HOME/.a1-xprov/permits.json"
  seed49 "$kind"
  lc49
  echo "$(sumlc49)"
}
caseLV() {
  assert_eq "LV1 pass (a real approved review of exactly this PLAN.md): accepted pass, as before" "$(scenLegacy49 pass)" "0/pass/null"
  assert_eq "LV2 waiver (owner store, bound to this PLAN.md sha): accepted waiver, as before" "$(scenLegacy49 waiver)" "0/waiver/null"
  assert_eq "LV3 not_applicable, denied repository: accepted not_applicable, as before" "$(scenLegacy49 denied)" "0/not_applicable/null"
  assert_eq "LV4 not_applicable, no permit: accepted not_applicable, as before" "$(scenLegacy49 nopermit)" "0/not_applicable/null"
  assert_eq "LV5 codex_blocked_fallback (twice BLOCKED, a1 marker): accepted codex_blocked_fallback, as before" "$(scenLegacy49 blocked)" "0/codex_blocked_fallback/null"
  assert_eq "LV6 codex_unavailable (a1 marker): accepted codex_unavailable, as before" "$(scenLegacy49 unavailable)" "0/codex_unavailable/null"
  assert_eq "LV7 dispositions (round-cap marker, no blocker): accepted dispositions, as before" "$(scenLegacy49 dispositions)" "0/dispositions/null"
  assert_eq "LV8 secret_declined (a1 marker): accepted secret_declined, as before" "$(scenLegacy49 secret_declined)" "0/secret_declined/null"
  assert_eq "LV9 owner_declined (phase from before this change): accepted owner_declined, as before" "$(scenLegacy49 owner_declined)" "0/owner_declined/null"
  assert_eq "LV10 a broken permit state (file denied, owner store empty): exit 1, plan_review_missing, as before" "$(scenLegacy49 mismatch)" "1/null/plan_review_missing"
  # pass + carried_from is LC4. The permit stays valid: a permitted repository still runs the gate through a request (part 47 RG2); a valid permit alone
  # accepts nothing, so a PLAN.md without any trace is the new default of LC1.
  prep49
  assert_eq "LV11 permit still valid: permit-check exits 0 in the permitted repository" "$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov permit-check >/dev/null 2>&1 </dev/null; echo $?)" "0"
}
caseLV

# ---------- OB (SC-011): one observation line per acceptance ----------
scenObs49() {
  prep49
  lc49
  local n1; n1="$(obsn49)"
  lc49
  echo "$n1/$(obsn49)/$(json_get "$(obsline49)" "[j.pattern, j.reason, j.prior_request, j.prior_egress, j.open_findings_elsewhere_in_phase, j.agent, j.gate].join('|')")"
}
scenObsGate49() {
  prep49
  plan49
  echo "$(sumgate49)/$(obsn49)/$(json_get "$(obsline49)" "[j.pattern, j.reason, j.prior_request, j.prior_egress, j.open_findings_elsewhere_in_phase].join('|')")"
}
sumgate49() { echo "$(json_get "$G_OUT" "j.reason")/$(calls49)"; }
# a design REVISE in the same phase: the plan gate accepts not-requested, the trace says the open finding is elsewhere
scenObsElsewhere49() {
  local how="$1"
  prep49; xp_grant_request "$PHASE_REPO" p49 "$DOC49" || return 0
  SEQ49="[$REVISE49]"; design49
  lc49
  echo "$(sumlc49)/$(json_get "$(obsline49)" "[j.prior_request, j.prior_egress, j.open_findings_elsewhere_in_phase].join('|')")"
}
caseOB() {
  assert_eq "OB1 load-check acceptance: one line per call (1 after the first, 2 after the second), pattern xprov_not_applicable, reason codex_not_requested, three booleans false" "$(scenObs49)" "1/2/xprov_not_applicable|codex_not_requested|false|false|false|xprov-codex|plan-review-xprov"
  assert_eq "OB2 gate acceptance (no request): codex_not_requested, 0 runner calls, exactly one line with the three booleans" "$(scenObsGate49)" "codex_not_requested/0/1/xprov_not_applicable|codex_not_requested|false|false|false"
  assert_eq "OB3 an open design REVISE of a requested review in the same phase: the plan gate accepts, open_findings_elsewhere_in_phase is true, prior_request false" "$(scenObsElsewhere49 open)" "0/codex_not_requested/null/false|false|true"
}
caseOB

# ---------- FR18: the enforcement cells ----------
caseFR18() {
  local reg="$TREE/_shared/gates-registry.md"
  assert_eq "FR18 plan-review-xprov stays blocking in the registry" "$(grep -F '| `plan-review-xprov` |' "$reg" | grep -c 'blocking')" "1"
  assert_eq "FR18 design-review-xprov stays warning in the registry" "$(grep -F '| `design-review-xprov` |' "$reg" | grep -c 'warning')" "1"
  prep49; xp_grant_request "$PHASE_REPO" p49 || return 0
  SEQ49="[$REVISE49]"; plan49
  assert_eq "FR18 a requested plan REVISE: the gate result is fail-with-findings, enforcement blocking, and load-check stays exit 1" "$(json_get "$G_OUT" "j.verdict + '/' + j.enforcement")/$(lc49; echo "$G_RC")" "fail-with-findings/blocking/1"
}
caseFR18

# ---------- mutant arms: one production change each, on a tree copy ----------
S49='xprov-request-sticky.cjs'; G49='xprov-gate.cjs'
caseMUT() {
  local ok_all='["'$S49'","ok: !prior_request && !prior_egress && !prior_run && !open_findings_here,","ok: true,"]'
  red49 "LC2a [M ok-ignores-sources: the sticky state is not consulted] edit" "scenSticky49 edit" "1/null/plan_review_missing" "[$ok_all]"
  red49 "LC2b same, the index row deleted" "scenSticky49 delidx" "1/null/plan_review_missing" "[$ok_all]"
  red49 "LC2c same, every request dir deleted" "scenSticky49 delreq" "1/null/plan_review_missing" "[$ok_all]"
  red49 "LC2d same, only the run dir left" "scenSticky49 delall" "1/null/plan_review_missing" "[$ok_all]"
  red49 "LC3a [M request source dropped] a request dir alone" "scenSource49 request" "1/null/plan_review_missing" '[["'$S49'","const prior_request = req.named || req.unattributable;","const prior_request = false;"]]'
  red49 "LC3b [M request bound to the target hash] a request alone, PLAN.md edited" "scenSource49 requestedit" "1/null/plan_review_missing" '[["'$S49'","e.marker.gate === o.gate)","e.marker.gate === o.gate && RS.targetOf(e.marker).sha === o.planSha)"]]'
  red49 "LC3c [M egress source dropped] an egress line alone" "scenSource49 egress" "1/null/plan_review_missing" '[["'$S49'","const prior_egress = egress.sent || egress.unreadable;","const prior_egress = false;"]]'
  red49 "LC5 [M egress source dropped] legacy automatic run, then an edit" "scenLegacyAuto49" "1/null/plan_review_missing" '[["'$S49'","const prior_egress = egress.sent || egress.unreadable;","const prior_egress = false;"]]'
  red49 "LC3g [M waiver source dropped] a store waiver alone, then an edit" "scenSource49 waiver" "1/null/plan_review_missing" '[["'$S49'","|| priorWaiver(o);","|| false;"]]'
  red49 "LC3d [M run source dropped] a legacy run record alone" "scenSource49 run" "1/null/plan_review_missing" '[["'$S49'","scan.runs.some((r) => belongs(r, o, shas))","false"]]'
  red49 "LC3e [M index evidence dropped] an index row alone" "scenSource49 index" "1/null/plan_review_missing" '[["'$S49'","|| rows.some((r) => runRow(r, o.gate)) ||","|| false ||"]]'
  red49 "LC3f [M condition d dropped] an open fail-with-findings row alone" "scenSource49 findings" "1/null/plan_review_missing" '[["'$S49'","|| rows.some((r) => runRow(r, o.gate)) ||","|| false ||"],["'$S49'","const open_findings_here = openHere(scan.runs, rows, o);","const open_findings_here = false;"]]'
  # legacy values: a sticky state that overrides an accepted value would break every phase that holds a run record next to its accepted value
  local over='["'$G49'","const accepted = existing !== null ? existing : (","const accepted = nr !== null && !nr.accepted ? null : existing !== null ? existing : ("],["'$G49'","existing === null && !moved && np.permit.ok === true ? STK.accept(","!moved && np.permit.ok === true ? STK.accept("]'
  red49 "LV1 [M sticky overrides accepted values] pass" "scenLegacy49 pass" "0/pass/null" "[$over]"
  red49 "LV5 same, codex_blocked_fallback" "scenLegacy49 blocked" "0/codex_blocked_fallback/null" "[$over]"
  red49 "LV6 same, codex_unavailable" "scenLegacy49 unavailable" "0/codex_unavailable/null" "[$over]"
  red49 "LV7 same, dispositions" "scenLegacy49 dispositions" "0/dispositions/null" "[$over]"
  red49 "LV10 [M permit state not required] a broken permit state stays exit 1" "scenLegacy49 mismatch" "1/null/plan_review_missing" '[["'$G49'","existing === null && !moved && np.permit.ok === true ?","existing === null && !moved ?"]]'
  red49 "OB1 [M no trace in load-check] one line per acceptance" "scenObs49" "1/2/xprov_not_applicable|codex_not_requested|false|false|false|xprov-codex|plan-review-xprov" '[["'$S49'","const t = trace({ ...o, state });","const t = { ok: true, file: null };"]]'
  red49 "OB2 [M no trace in the gate] one line per acceptance" "scenObsGate49" "codex_not_requested/0/1/xprov_not_applicable|codex_not_requested|false|false|false" '[["'$G49'","const t = STK.trace({ ...o, state: STK.notRequestedState(o) });","const t = { ok: true };"]]'
  red49 "OB3 [M elsewhere never true] an open finding of another gate in the phase" "scenObsElsewhere49 open" "0/codex_not_requested/null/false|false|true" '[["'$S49'","const elsewhere = markers.filter(","const elsewhere = [].filter("]]'
}
caseMUT

export HOME="$SAVED_HOME_49"
