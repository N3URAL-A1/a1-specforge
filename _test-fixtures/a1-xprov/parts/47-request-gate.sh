#!/usr/bin/env bash
# Part 47 — spec 038 Wave 4: both Codex gates are off by default; a claimed owner request releases exactly one target (FR-001, FR-002, FR-009,
# FR-010, FR-025). Sourced by run-tests.sh. Runner calls are counted by the fake runner (FAKE_RUNNER_COUNT_FILE); the real Codex is never reached.
# Expectations are literals written from the FR text. Mutant arms run ONE production change on a tree copy (a missed anchor is a FAIL).
#   RG1  no request, permitted repo: plan gate and design gate make 0 runner calls, return not_applicable / codex_not_requested (exit 1), write nothing  [M1]
#   RG2  happy path: a claimed request releases exactly 1 runner call; the egress line carries request = sha256 of the consent-request audit line   [M4]
#   RG3  bindings: another PLAN.md sha, phase, repo (same folder name), doc body, doc path and gate each mean 0 runner calls                            [M2, M3]
#   RG4  a second claim for the same target is already_claimed (exit 0, nothing written); a deleted index row does not hide the request
#   RG5  refusals with 0 runner calls and nothing written: denied, no permit, void permit (origin changed), customer repo without a Ludwig record
#   RG6  existing permit / denial states are unchanged by the request path (regression, one assertion each)

mk_workdir TMP47 "a1x47"
[[ -n "$TMP47" && -d "$TMP47" ]] || { echo "FAIL  part 47: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_47="$HOME"
export HOME="$TMP47/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
GATE_DESIGN47="design-review-xprov"
COUNT47="$TMP47/count.txt"
ORG47=https://github.com/N3URAL-A1/fixture.git
DOC47="docs/adr/d47.md"
OTHER_DOC47="docs/adr/e47.md"

# prep47 — fresh tree, phase repo p47 (own-org origin, permit, two ADR files), compliant home, empty owner store. Sets TREE*, PHASE_*.
prep47() {
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT47"
  mktree47; make_phase p47
  mkdir -p "$PHASE_REPO/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$PHASE_REPO/$DOC47"; printf '# ADR\n\nBody of the decision.\n' > "$PHASE_REPO/$OTHER_DOC47"
  ( cd "$PHASE_REPO" && git add -A && git commit -qm "fixture: adr" && git remote add origin "$ORG47" )
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
}
# gate47 <repo> <phase> <gate> [flags…] — `xprov gate` from <repo>; every runner call is counted in $COUNT47. Sets G_OUT, G_ERR, G_RC.
gate47() {
  local repo="$1" phase="$2" gate="$3"; shift 3
  FAKE_RUNNER_CASE="${FAKE_RUNNER_CASE:-approved}" FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT47" FAKE_RUNNER_SEQUENCE='[{}]' fake_runner_env
  G_OUT="$(cd "$repo" && node "$TREE_TOOLS" xprov gate --phase "$phase" --gate "$gate" --timeout 7 "$@" 2>"$TMP47/err.txt")"; G_RC=$?
  G_ERR="$(cat "$TMP47/err.txt")"
}
plan47() { gate47 "${1:-$PHASE_REPO}" "${2:-p47}" "$GATE_PLAN"; }
design47() { gate47 "${1:-$PHASE_REPO}" "${2:-p47}" "$GATE_DESIGN47" --doc "${3:-$DOC47}"; }
calls47() { if [[ -f "$COUNT47" ]]; then wc -l < "$COUNT47" | tr -d ' '; else echo 0; fi; }
# state47 <repo> — one hash over the egress audit, the index and run logs of the phase and every file of the owner artifacts except the request dirs
state47() {
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto"); const h = crypto.createHash("sha256");
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); const st = fs.lstatSync(p);
      if (st.isDirectory()) { h.update("D" + p + "\n"); walk(p); } else h.update("F" + p + "\n" + fs.readFileSync(p)); } };
    walk(process.argv[2] + "/.a1/phases/p47/xreview");
    for (const f of [process.argv[1] + "/.a1-xprov/egress-audit.jsonl", process.argv[1] + "/.a1-xprov/consent-audit.jsonl", process.argv[2] + "/.a1/phases/p47/PLAN-REVIEW-LOG.md"]) h.update(fs.existsSync(f) ? fs.readFileSync(f) : "(none)");
    process.stdout.write(h.digest("hex"));
  ' "$HOME" "$1"
}
grant47() { xp_grant_request "$@"; }
egress47() { cat "$HOME/.a1-xprov/egress-audit.jsonl" 2>/dev/null | tail -n 1; }
audit_sha47() { node -e 'const fs=require("fs"),c=require("crypto");const ls=fs.readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).filter((l)=>JSON.parse(l).action==="consent-request");process.stdout.write(c.createHash("sha256").update(ls[ls.length-1]).digest("hex"))' "$HOME/.a1-xprov/consent-audit.jsonl"; }
# mktree47 — make_tree, then (inside a mutant arm) ONE exact-once production change on that fresh copy; a missed anchor is a FAIL
mktree47() {
  make_tree
  [[ -z "${MUT47_REL:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const [tree, rel, from, to] = process.argv.slice(1);
    const f = tree + "/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
    if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, () => to));
  ' "$TREE" "$MUT47_REL" "$MUT47_FROM" "$MUT47_TO" || bad "RG harness: mutation failed in $MUT47_REL: $MUT47_FROM"
  # wave 5: the spawn-time guards of part 48 back the lookup up; an arm may name MORE production changes (the same guard dropped there): JSON [[lib file, from, to], ...]
  [[ -z "${MUT47_MORE:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const tree = process.argv[1];
    for (const [rel, from, to] of JSON.parse(process.argv[2])) {
      const f = tree + "/_shared/lib/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
      if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
      fs.writeFileSync(f, s.replace(from, () => to));
    }
  ' "$TREE" "$MUT47_MORE" || bad "RG harness: further mutation failed: $MUT47_MORE"
}
red47() {   # red47 <name> <scenario fn> <want> <lib file> <from> <to> [<more JSON>] — the scenario on the real tree gives <want>; with the production change(s) it does not
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mut="$(MUT47_REL="_shared/lib/$4" MUT47_FROM="$5" MUT47_TO="$6" MUT47_MORE="${7:-}" $fn)"
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}
scenNoRequest47() { prep47; plan47; echo "$(calls47)"; }
scenEdited47() { prep47; grant47 "$PHASE_REPO" p47 >/dev/null; printf '\n## edited\n' >> "$PHASE_REPO/.a1/phases/p47/PLAN.md"; plan47; echo "$(calls47)"; }
scenSameFolder47() {
  prep47; grant47 "$PHASE_REPO" p47 >/dev/null
  local b="$TMP47/other/$(basename "$PHASE_REPO")"; a1_fx_rm_tree "$TMP47/other"; mkdir -p "$TMP47/other"; cp -a "$PHASE_REPO" "$b"
  ( cd "$b" && git remote set-url origin "https://github.com/N3URAL-A1/other.git" ); write_permit "$b" fixture record/2026-09-24-fixture.md
  plan47 "$b" p47; echo "$(calls47)"
}
scenRequest47() { prep47; grant47 "$PHASE_REPO" p47 >/dev/null; plan47; egress47 | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{try{process.stdout.write(typeof JSON.parse(s).request)}catch(e){process.stdout.write("none")}})'; }

# ---------- RG1: default off (FR-001, FR-002) ----------
caseRG1() {
  prep47; local s; s="$(state47 "$PHASE_REPO")"
  plan47
  assert_rc "RG1 plan gate without a request exits 1" 1 "$G_RC" "$G_ERR"
  assert_json "RG1 plan gate: not_applicable / codex_not_requested" "$G_OUT" "[j.verdict, j.reason].join('/')" "not_applicable/codex_not_requested"
  assert_eq "RG1 plan gate: 0 runner calls" "$(calls47)" "0"
  assert_eq "RG1 plan gate: nothing written (no xreview row, no log, no egress line)" "$([[ "$(state47 "$PHASE_REPO")" == "$s" ]] && echo same || echo changed)" "same"
  [[ ! -e "$PHASE_REPO/.a1/phases/p47/xreview" && ! -e "$PHASE_REPO/.a1/phases/p47/PLAN-REVIEW-LOG.md" ]] && ok "RG1 plan gate: no xreview/ and no PLAN-REVIEW-LOG.md" || bad "RG1 plan gate wrote into the phase: $(ls -A "$PHASE_REPO/.a1/phases/p47")"
  design47
  assert_rc "RG1 design gate without a request exits 1" 1 "$G_RC" "$G_ERR"
  assert_json "RG1 design gate: not_applicable / codex_not_requested" "$G_OUT" "[j.verdict, j.reason].join('/')" "not_applicable/codex_not_requested"
  assert_eq "RG1 design gate: 0 runner calls" "$(calls47)" "0"
  assert_eq "RG1 design gate: nothing written" "$([[ "$(state47 "$PHASE_REPO")" == "$s" ]] && echo same || echo changed)" "same"
  [[ "$G_ERR" == *"codex_not_requested"* ]] && ok "RG1 the stderr notice names codex_not_requested" || bad "RG1 stderr lacks the notice: $G_ERR"
}
caseRG1
red47 "RG1" scenNoRequest47 "0" xprov-gate.cjs "const asked = RG.requestRefusal(ctx.root) === null ? RG.findRequest(ctx) : null;" "const asked = RG.findRequest(ctx) || { audit: undefined };" '[["xprov-gate.cjs","const early = RG.gateRefusal(ctx, asked);","const early = null;"],["xprov-gate.cjs","const late = RG.gateRefusal(ctx, asked, sent === null ? '"'"''"'"' : sent);","const late = null;"],["xprov-run.cjs","if (ctx0.request === undefined) return emit(ctx0, REQUEST_GATE.noRequestRefusal(), X.EXIT_FAIL);",""],["xprov-run.cjs","guard: REQUEST_GATE.spawnGuard(ctx, inputs.plan)","guard: undefined"]]'

# ---------- RG2: the request releases exactly one run; the egress line names it (FR-025) ----------
caseRG2() {
  prep47; grant47 "$PHASE_REPO" p47
  plan47
  assert_rc "RG2 plan gate with a claimed request exits 0" 0 "$G_RC" "$G_ERR"
  assert_json "RG2 verdict pass" "$G_OUT" "j.verdict" "pass"
  assert_eq "RG2 exactly 1 runner call" "$(calls47)" "1"
  assert_json "RG2 the egress line carries request = sha256 of the consent-request audit line" "$(egress47)" "[j.gate, j.phase, j.request === '$(audit_sha47)'].join('|')" "plan-review-xprov|p47|true"
  rm -f "$COUNT47"; grant47 "$PHASE_REPO" p47 "$DOC47"
  design47
  assert_eq "RG2 a claimed design request releases 1 runner call" "$(calls47)" "1"
  assert_json "RG2 the design egress line carries request = the audit sha of its own claim" "$(egress47)" "[j.gate, j.request === '$(audit_sha47)'].join('|')" "design-review-xprov|true"
  local v; v="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov egress-verify --requests 2>&1)"; local rc=$?
  assert_rc "RG2 egress-verify --requests accepts the chain" 0 "$rc" "$v"
}
caseRG2
red47 "RG2" scenRequest47 "string" xprov-gate.cjs "  if (ctx.request) argv.push('--request', ctx.request);" "  if (false) argv.push('--request', ctx.request);"

# ---------- RG3: every binding (FR-009) ----------
caseRG3() {
  prep47; grant47 "$PHASE_REPO" p47
  printf '\n## edited\n' >> "$PHASE_REPO/.a1/phases/p47/PLAN.md"; plan47
  assert_json "RG3 another PLAN.md sha (1 edit): codex_not_requested" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 another PLAN.md sha: 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47
  mkdir -p "$PHASE_REPO/.a1/phases/p47b"; cp "$PHASE_REPO/.a1/phases/p47/PLAN.md" "$PHASE_REPO/.a1/phases/p47b/PLAN.md"
  plan47 "$PHASE_REPO" p47b
  assert_json "RG3 another phase with the same PLAN.md: codex_not_requested" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 another phase: 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47
  local b="$TMP47/other/$(basename "$PHASE_REPO")"; a1_fx_rm_tree "$TMP47/other"; mkdir -p "$TMP47/other"; cp -a "$PHASE_REPO" "$b"
  ( cd "$b" && git remote set-url origin "https://github.com/N3URAL-A1/other.git" ); write_permit "$b" fixture record/2026-09-24-fixture.md
  plan47 "$b" p47
  assert_json "RG3 another repository with the same folder name and plan: codex_not_requested" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 another repository: 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47 "$DOC47"
  printf 'one more line\n' >> "$PHASE_REPO/$DOC47"; ( cd "$PHASE_REPO" && git add -A && git commit -qm "edit adr" ); design47
  assert_json "RG3 another doc body: codex_not_requested" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 another doc body: 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47 "$DOC47"; design47 "$PHASE_REPO" p47 "$OTHER_DOC47"
  assert_json "RG3 another doc path with the same body: codex_not_requested" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 another doc path: 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47 "$DOC47"; plan47
  assert_json "RG3 a design request does not release the plan gate" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 a design request: plan gate made 0 runner calls" "$(calls47)" "0"
  prep47; grant47 "$PHASE_REPO" p47; design47
  assert_json "RG3 a plan request does not release the design gate" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG3 a plan request: design gate made 0 runner calls" "$(calls47)" "0"
}
caseRG3
red47 "RG3 plan sha" scenEdited47 "0" xprov-request-gate.cjs "return t.sha === sha && t.doc ===" "return t.doc ===" '[["xprov-request-gate.cjs","if (o.sent !== undefined && o.sent !== expected)","if (false)"]]'
red47 "RG3 repo key" scenSameFolder47 "0" xprov-request-gate.cjs "e.marker !== null && e.marker.repo === key && e.marker.phase" "e.marker !== null && e.marker.phase" '[["xprov-request-gate.cjs","m.audit === o.request && m.repo === key","m.audit === o.request"],["xprov-request-gate.cjs","if (marker.repo !== key) return","if (false) return"],["xprov-request-gate.cjs","AU.lineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile)","AU.lineOf(marker.audit, JSON.parse(require(\"fs\").readFileSync(AU.auditPath(), \"utf8\").split(\"\\n\")[0]).repo, AU.ACTION.CONSENT_REQUEST, auditFile)"],["xprov-request-gate.cjs","AU.verifyLineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile)","AU.verifyLineOf(marker.audit, JSON.parse(require(\"fs\").readFileSync(AU.auditPath(), \"utf8\").split(\"\\n\")[0]).repo, AU.ACTION.CONSENT_REQUEST, auditFile)"]]'

# ---------- RG4: second claim, deleted index row ----------
caseRG4() {
  prep47; grant47 "$PHASE_REPO" p47; local n0
  n0="$(find "$HOME/.a1-xprov/artifacts" -maxdepth 2 -name 'requested-*' | wc -l | tr -d ' ')"
  local out rc; out="$(xp_grant_try "$PHASE_REPO" p47 2>&1)"; rc=$?
  assert_rc "RG4 a second claim for the same target exits 0 (already_claimed)" 0 "$rc" "$out"
  assert_eq "RG4 a second claim wrote no second requested-* dir" "$(find "$HOME/.a1-xprov/artifacts" -maxdepth 2 -name 'requested-*' | wc -l | tr -d ' ')" "$n0"
  rm -f "$PHASE_REPO/.a1/phases/p47/xreview/index.json"; plan47
  assert_eq "RG4 the request survives a deleted index row: 1 runner call" "$(calls47)" "1"
}
caseRG4

# ---------- RG5: refusals (FR-010) ----------
refuse47() {   # refuse47 <name> <want reason>: the gate in the prepared repo refuses with 0 runner calls and nothing written; no request can be claimed
  local name="$1" want="$2" s; s="$(state47 "$PHASE_REPO")"
  plan47
  assert_json "$name: plan gate not_applicable / $want" "$G_OUT" "[j.verdict, j.reason].join('/')" "not_applicable/$want"
  assert_eq "$name: 0 runner calls" "$(calls47)" "0"
  assert_eq "$name: nothing written" "$([[ "$(state47 "$PHASE_REPO")" == "$s" ]] && echo same || echo changed)" "same"
  local c; c="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov consent request --phase p47 2>&1)"; local rc=$?
  assert_rc "$name: the claim is refused (exit 1)" 1 "$rc" "$c"
  assert_eq "$name: no requested-* dir" "$(find "$HOME/.a1-xprov/artifacts" -maxdepth 2 -name 'requested-*' 2>/dev/null | wc -l | tr -d ' ')" "0"
}
caseRG5() {
  prep47; rm -f "$HOME/.a1-xprov/permits.json" "$PHASE_REPO/.a1/xprov.json"
  refuse47 "RG5 no permit" external_review_not_permitted
  prep47; ( cd "$PHASE_REPO" && git remote set-url origin "https://github.com/N3URAL-A1/moved.git" )
  refuse47 "RG5 void permit (origin changed)" external_review_not_permitted
  prep47; ( cd "$PHASE_REPO" && git remote set-url origin "https://github.com/some-customer/app.git" ); rebind_permit "$PHASE_REPO"
  refuse47 "RG5 customer repository without a Ludwig record" codex_not_requested
}
caseRG5

# ---------- RG6: denial state is unchanged (regression) ----------
caseRG6() {
  prep47
  permit_lib "$TREE" "P.permitDeny({ repoRoot: '$PHASE_REPO', by: 'robert', today: '2026-10-05' })" >/dev/null
  plan47
  assert_json "RG6 a denied repository still answers not_applicable / external_review_denied (a denial, never a request)" "$G_OUT" "[j.verdict, j.reason].join('/')" "not_applicable/external_review_denied"
  local c; c="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov consent request --phase p47 2>&1)"; local rc=$?
  assert_rc "RG6 a denied repository: the claim is refused (exit 1)" 1 "$rc" "$c"
  assert_eq "RG6 a denied repository: 0 runner calls" "$(calls47)" "0"
}
caseRG6

# ---------- RG7: a REVISE round 2 on the EDITED plan is released by the request whose own spawn produced the REVISE (FR-001) ----------
caseRG7() {
  prep47; grant47 "$PHASE_REPO" p47
  FAKE_RUNNER_CASE=revise plan47
  assert_json "RG7 round 1 is a REVISE (fail-with-findings)" "$G_OUT" "j.verdict" "fail-with-findings"
  local disp; disp="$(json_get "$G_OUT" "j.next.dispositions_path")"
  printf 'R1: accepted - will fix\n' > "$disp"
  printf '\n## revised after R1\n' >> "$PHASE_REPO/.a1/phases/p47/PLAN.md"
  rm -f "$COUNT47"; FAKE_RUNNER_CASE=revise gate47 "$PHASE_REPO" p47 "$GATE_PLAN" --round 2
  assert_eq "RG7 round 2 on the edited PLAN.md made 1 runner call (no new question)" "$(calls47)" "1"
  assert_json "RG7 the round 2 egress line carries the same request as round 1" "$(egress47)" "[j.round, j.request === '$(audit_sha47)'].join('|')" "2|true"
  # a plan edited with NO REVISE behind it is a new target
  prep47; grant47 "$PHASE_REPO" p47; plan47; printf '\n## edited after a pass\n' >> "$PHASE_REPO/.a1/phases/p47/PLAN.md"; rm -f "$COUNT47"; plan47
  assert_json "RG7 an edit after a PASS is not released (codex_not_requested)" "$G_OUT" "j.reason" "codex_not_requested"
  assert_eq "RG7 an edit after a PASS: 0 runner calls" "$(calls47)" "0"
}
caseRG7
scenAfterPass47() { prep47; grant47 "$PHASE_REPO" p47 >/dev/null; FAKE_RUNNER_CASE=approved plan47; printf '\n## edited after a pass\n' >> "$PHASE_REPO/.a1/phases/p47/PLAN.md"; rm -f "$COUNT47"; plan47; echo "$(calls47)"; }
red47 "RG7 successor needs a REVISE" scenAfterPass47 "0" xprov-request-gate.cjs "reviseRecorded(ctx, ctx.round - 1, e.marker.audit) && " "" '[["xprov-request-gate.cjs","if (mine.length > 0 && !reopened(o, m.gate === X.GATE_IDS.DESIGN_REVIEW))","if (false)"],["xprov-request-gate.cjs","Number(o.round) > reviseRound && reviseRecorded(o, reviseRound, o.request) ?","Number(o.round) > reviseRound ?"]]'

export HOME="$SAVED_HOME_47"
