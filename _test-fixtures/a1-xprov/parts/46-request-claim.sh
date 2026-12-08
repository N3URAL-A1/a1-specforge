#!/usr/bin/env bash
# Part 46 — spec 038 Wave 3: the claim of a recorded request yes (`xprov consent request --phase <p> [--doc <path>] [--spec-size <S|M|L>]`, FR-008).
# Sourced by run-tests.sh. The owner yes is simulated through fake/consent-sim.cjs (the real PostToolUse shape of the capture-derived template).
# Expectations are literals written from the FR text. Mutant arms run ONE production change on a tree copy (a missed anchor is a FAIL).
#   RC1  happy path: audit line `consent-request` first, then marker a1-requested.json (audit = sha256 of that line), then the index row [M3]
#   RC1b failure after the audit line (index unwritable): the audit line stays, no marker, no requested-* dir (audit first, never a marker without audit)
#   RC2  no recorded yes / a No / a yes for another question: request_not_confirmed, nothing written                       [M1]
#   RC3  second claim for the same target: already_claimed, nothing written, the new yes is not spent                      [M2]
#   RC4  an edited PLAN.md is a new target (new question, new request); a design document claim names doc and doc_body_sha256
#   RC5  refusals and usage errors: no permit (request_not_possible), missing --phase, bad flags

mk_workdir TMP46 "a1x46"
[[ -n "$TMP46" && -d "$TMP46" ]] || { echo "FAIL  part 46: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_46="$HOME"
export HOME="$TMP46/home"; mkdir -p "$HOME"
ORG46=https://github.com/N3URAL-A1/fixture.git
TPL46="$CASES/consent"
SIM46="$FAKE/consent-sim.cjs"

make_tree; T46="$TREE"; T46_TOOLS="$TREE_TOOLS"
make_phase p46; REPO46="$(cd "$PHASE_REPO" && pwd -P)"; PHASE_DIR46="$PHASE_DIR"; PLAN46="$PHASE_PLAN"; PLAN46_ORIG="$TMP46/PLAN.orig"; cp "$PLAN46" "$PLAN46_ORIG"
mkdir -p "$REPO46/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO46/docs/adr/d46.md"
git -C "$REPO46" remote add origin "$ORG46"
KEY46="$(node -e 'const p=require("path"),fs=require("fs"),{execFileSync}=require("child_process");const r=process.argv[1];process.stdout.write(fs.realpathSync(p.resolve(r,execFileSync("git",["-C",r,"rev-parse","--git-common-dir"],{encoding:"utf8"}).trim())))' "$REPO46")"
ART46() { echo "$HOME/.a1-xprov/artifacts/$(basename "$REPO46")"; }
AUDIT46() { echo "$HOME/.a1-xprov/consent-audit.jsonl"; }

prep46() { a1_fx_rm_tree "$HOME/.a1-xprov"; a1_fx_rm_tree "$PHASE_DIR46/xreview"; cp "$PLAN46_ORIG" "$PLAN46"; write_permit "$REPO46" fixture record/2026-09-24-fixture.md; }
cli46() { C_OUT="$(cd "$REPO46" && env -u A1_VAULT_ROOT node "${TOOLS46:-$T46_TOOLS}" xprov consent "$@" 2>"$TMP46/err.txt" </dev/null)"; C_RC=$?; C_ERR="$(cat "$TMP46/err.txt")"; }
sim46() { SIM_OUT="$(node "$SIM46" "$1" 2>"$TMP46/sim.err")"; SIM_RC=$?; }
# ask46 <extra json fields> [tool_use] — the hook's PreToolUse (opens the marker); ans46 <extra> <mode> [tool_use] — its PostToolUse
ask46() { sim46 "{\"cmd\":\"ask\",\"tree\":\"${TREE46:-$T46}\",\"root\":\"$REPO46\",\"kind\":\"request\",\"phase\":\"p46\"$1,\"tool_use\":\"${2:-toolu_q}\",\"session\":\"sess_1\"}"; }
ans46() { sim46 "{\"cmd\":\"answer\",\"tree\":\"${TREE46:-$T46}\",\"root\":\"$REPO46\",\"kind\":\"request\",\"phase\":\"p46\"$1,\"mode\":\"$2\",\"text\":\"vielleicht\",\"tool_use\":\"${3:-toolu_q}\",\"session\":\"sess_1\",\"template\":\"$TPL46/post-tool-use.answers.template.json\"}"; }
yes46() { ask46 "${1:-}" "${2:-toolu_q}"; ans46 "${1:-}" yes "${2:-toolu_q}"; }
sha46() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
# state46 — one hash over the audit log, the index and every file below the artifacts dir: "nothing written" is a byte comparison
state46() {
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto"); const h = crypto.createHash("sha256");
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); const st = fs.lstatSync(p);
      if (st.isDirectory()) { h.update("D" + p + "\n"); walk(p); } else h.update("F" + p + "\n" + fs.readFileSync(p)); } };
    walk(process.argv[1] + "/.a1-xprov/artifacts");
    for (const f of [process.argv[2], process.argv[1] + "/.a1-xprov/consent-audit.jsonl"]) h.update(fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f) : "(none)");
    process.stdout.write(h.digest("hex"));
  ' "$HOME" "$PHASE_DIR46/xreview/index.json"
}
dirs46() { find "$(ART46)" -maxdepth 1 -type d -name 'requested-*' 2>/dev/null | wc -l | tr -d ' '; }
firstdir46() { find "$(ART46)" -maxdepth 1 -type d -name 'requested-*' 2>/dev/null | sort | head -n 1; }
lines46() { wc -l < "$(AUDIT46)" 2>/dev/null | tr -d ' '; }
lastline46() { tail -n 1 "$(AUDIT46)"; }
marker46() { cat "$(firstdir46)/a1-requested.json"; }
mutate46() {   # mutate46 <tree> <rel file> <from> <to> — one exact-once replacement
  node -e '
    const fs = require("fs"); const [tree, rel, from, to] = process.argv.slice(1);
    const f = tree + "/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
    if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, () => to));
  ' "$@" || bad "RC harness: mutation failed in $2: $3"
}
red46() {   # red46 <name> <scenario fn> <want> <lib file> <from> <to>
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  make_tree; mutate46 "$TREE" "_shared/lib/$4" "$5" "$6"; TREE46="$TREE"; TOOLS46="$TREE/_shared/a1-tools.cjs"
  mut="$($fn)"; unset TREE46 TOOLS46
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}

# ---------- RC1: the happy path (FR-008 order: audit line, marker, index row) ----------
caseRC1() {
  prep46; yes46
  local lines0; lines0="$(lines46)"
  cli46 request --phase p46
  assert_rc "RC1 request with a recorded yes exits 0" 0 "$C_RC" "$C_ERR"
  assert_json "RC1 the result names state requested, gate, phase and the marker path" "$C_OUT" "[j.ok, j.state, j.gate, j.phase, j.marker_path.endsWith('/a1-requested.json')].join('|')" "true|requested|plan-review-xprov|p46|true"
  assert_eq "RC1 exactly one requested-* run dir" "$(dirs46)" "1"
  assert_eq "RC1 exactly one audit line was appended" "$(( $(lines46) - lines0 ))" "1"
  assert_json "RC1 the audit line: action consent-request, the repo key, the tool_use_id and session_id of the yes" "$(lastline46)" "[j.action, j.repo === '$KEY46', j.tool_use_id, j.session_id].join('|')" "consent-request|true|toolu_q|sess_1"
  assert_json "RC1 marker: the fixed shape, gate, phase, repo key, PLAN.md sha256 (no doc)" "$(marker46)" \
    "[j.version, j.kind, j.gate, j.phase, j.repo === '$KEY46', j.plan_sha256 === '$(sha46 "$PLAN46")', j.doc === undefined, j.tool_use_id, j.session_id, /^[0-9a-f]{64}\$/.test(j.question_hash), /^[0-9a-f]{40}\$/.test(j.head), typeof j.answered_at, typeof j.claimed_at].join('|')" \
    "1|owner_requested|plan-review-xprov|p46|true|true|true|toolu_q|sess_1|true|true|string|string"
  assert_json "RC1 marker.audit is the sha256 of the audit line as written" "$(marker46)" "j.audit === '$(printf '%s\n' "$(lastline46)" | head -c -1 | sha256sum | cut -d' ' -f1)'" "true"
  local d; d="$(firstdir46)"
  assert_eq "RC1 modes: dir 700, file 600" "$(mode_of "$d")/$(mode_of "$d/a1-requested.json")" "700/600"
  assert_json "RC1 the index row points at the marker (gate, accepted, plan_sha256, result_path)" "$(cat "$PHASE_DIR46/xreview/index.json")" \
    "j.length === 1 && [j[0].gate, j[0].accepted, j[0].plan_sha256 === '$(sha46 "$PLAN46")', j[0].result_path.endsWith('/a1-requested.json')].join('|')" "plan-review-xprov|owner_requested|true|true"
  cli46 ensure --kind request --phase p46
  assert_json "RC1 the yes is spent: ensure reports the marker as used and asks again" "$C_OUT" "j.state + '|' + j.ask" "used|true"
  red46 "RC1 M3 (red if marker.audit is not the sha of the audit line)" sc_audit46 "true" xprov-consent-request.cjs 'audit: AU.lineSha(line),' 'audit: line.prev || "0".repeat(64),'
}
sc_audit46() { prep46; yes46; cli46 request --phase p46; node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const l=require("fs").readFileSync(process.argv[2],"utf8").trimEnd().split("\n").pop(); process.stdout.write(String(j.audit === require("crypto").createHash("sha256").update(l).digest("hex")))' "$(firstdir46)/a1-requested.json" "$(AUDIT46)" 2>/dev/null; }
caseRC1

# ---------- RC1b: a failure after the audit line leaves the line, never a marker ----------
caseRC1b() {
  prep46; yes46; mkdir -p "$PHASE_DIR46/xreview/index.json"   # an index that cannot be read as a file: the index row step fails
  local lines0; lines0="$(lines46)"
  cli46 request --phase p46
  assert_rc "RC1b a failing index step exits 1" 1 "$C_RC" "$C_ERR"
  assert_json "RC1b reason request_unwritable" "$C_OUT" "j.reason" "request_unwritable"
  assert_eq "RC1b the audit line is there (detectable)" "$(( $(lines46) - lines0 ))" "1"
  assert_eq "RC1b no requested-* dir is left behind" "$(dirs46)" "0"
}
caseRC1b

# ---------- RC2: no confirmed yes ----------
sc_noyes46() { prep46; ask46 ""; local s; s="$(state46)"; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$([[ "$(state46)" == "$s" ]] && echo same || echo changed)"; }
sc_no46() { prep46; ask46 ""; ans46 "" no; local s; s="$(state46)"; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$([[ "$(state46)" == "$s" ]] && echo same || echo changed)"; }
sc_nomarker46() { prep46; local s; s="$(state46)"; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$([[ "$(state46)" == "$s" ]] && echo same || echo changed)"; }
sc_size46() { prep46; yes46 ',"spec_size":"L"'; local s; s="$(state46)"; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$([[ "$(state46)" == "$s" ]] && echo same || echo changed)"; }
sc_edited46() { prep46; yes46; printf '\nedited after the yes\n' >> "$PLAN46"; local s; s="$(state46)"; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$([[ "$(state46)" == "$s" ]] && echo same || echo changed)"; }
caseRC2() {
  assert_eq "RC2 a question asked but not answered: exit 1 request_not_confirmed, nothing written" "$(sc_noyes46)" "1|request_not_confirmed|0|same"
  assert_eq "RC2 a recorded No: exit 1 request_not_confirmed, nothing written" "$(sc_no46)" "1|request_not_confirmed|0|same"
  assert_eq "RC2 no marker at all: exit 1 request_not_confirmed, nothing written" "$(sc_nomarker46)" "1|request_not_confirmed|0|same"
  assert_eq "RC2 a yes for the spec-size L question does not claim the question without --spec-size" "$(sc_size46)" "1|request_not_confirmed|0|same"
  assert_eq "RC2 PLAN.md edited after the yes: another question hash, nothing written" "$(sc_edited46)" "1|request_not_confirmed|0|same"
  prep46; yes46 ',"spec_size":"L"'; cli46 request --phase p46 --spec-size L
  assert_rc "RC2 the same --spec-size as the question claims it" 0 "$C_RC" "$C_ERR"
  red46 "RC2 M1 (red if the claim result is ignored)" sc_noyes46 "1|request_not_confirmed|0|same" xprov-consent-request.cjs "if (!claim.ok) return refuse('request_not_confirmed'" "if (false) return refuse('request_not_confirmed'"
}
caseRC2

# ---------- RC3: the second claim ----------
sc_twice46() { prep46; yes46; cli46 request --phase p46; local l0; l0="$(lines46)"; yes46 "" toolu_q2; cli46 request --phase p46; echo "$C_RC|$(json_get "$C_OUT" j.reason)|$(dirs46)|$(( $(lines46) - l0 ))"; }
caseRC3() {
  assert_eq "RC3 a second claim for the same target (even with a fresh yes): ok already_claimed, still one dir, no further audit line" "$(sc_twice46)" "0|already_claimed|1|0"
  red46 "RC3 M2 (red if the already-claimed check is dropped)" sc_twice46 "0|already_claimed|1|0" xprov-consent-request.cjs 'const earlier = firstClaim(o.root, b, o.now);' 'const earlier = null;'
}
caseRC3

# ---------- RC4: a new target is a new request; the design document ----------
caseRC4() {
  prep46; yes46; cli46 request --phase p46
  printf '\nsecond version\n' >> "$PLAN46"; yes46 "" toolu_q3; cli46 request --phase p46
  assert_rc "RC4 an edited PLAN.md is a new target: its own yes claims" 0 "$C_RC" "$C_ERR"
  assert_eq "RC4 two requested-* dirs (one per PLAN.md sha)" "$(dirs46)" "2"
  prep46; yes46 ',"doc":"docs/adr/d46.md"'; cli46 request --phase p46 --doc docs/adr/d46.md
  assert_rc "RC4 design document claim exits 0" 0 "$C_RC" "$C_ERR"
  local m; m="$(env -u A1_VAULT_ROOT node -e 'const DS=require(process.argv[1]+"/_shared/lib/xprov-design.cjs"); process.stdout.write(DS.bodyHash(require("fs").readFileSync(process.argv[2],"utf8")))' "$T46" "$REPO46/docs/adr/d46.md")"
  assert_json "RC4 the design marker names gate, doc and doc_body_sha256 (no plan_sha256)" "$(marker46)" "[j.gate, j.doc, j.doc_body_sha256 === '$m', j.plan_sha256 === undefined].join('|')" "design-review-xprov|docs/adr/d46.md|true|true"
  cli46 request --phase p46 --doc docs/adr/d46.md
  assert_json "RC4 the design claim twice: already_claimed" "$C_OUT" "j.reason" "already_claimed"
}
caseRC4

# ---------- RC5: refusals ----------
caseRC5() {
  prep46; yes46; rm -f "$HOME/.a1-xprov/permits.json" "$REPO46/.a1/xprov.json"; local s; s="$(state46)"
  cli46 request --phase p46
  assert_rc "RC5 no permit: exit 1" 1 "$C_RC" "$C_ERR"
  assert_json "RC5 no permit: request_not_possible" "$C_OUT" "j.reason" "request_not_possible"
  assert_eq "RC5 no permit: nothing written" "$([[ "$(state46)" == "$s" ]] && echo same || echo changed)" "same"
  prep46
  cli46 request; assert_rc "RC5 --phase is required (exit 2)" 2 "$C_RC"
  cli46 request --phase p46 --scan snap-x; assert_rc "RC5 --scan does not belong to request (exit 2)" 2 "$C_RC"
  cli46 request --phase p46 --kind request; assert_rc "RC5 --kind is not a flag of request (exit 2)" 2 "$C_RC"
  cli46 request --phase p46 --doc docs/notes.md; assert_rc "RC5 a --doc outside docs/adr and docs/architecture is exit 2" 2 "$C_RC"
  cli46 request --phase p46 --spec-size XL; assert_rc "RC5 a bad --spec-size is exit 2" 2 "$C_RC"
  cli46 request --phase nope; assert_rc "RC5 an unknown phase is exit 2" 2 "$C_RC"
  cli46 record --kind request; assert_rc "RC5 consent record does not take the request kind (exit 2)" 2 "$C_RC"
}
caseRC5

# ---------- RC6: the harness helper xp_grant_request (used by the parts that move to the request path in waves 4 and 5) ----------
caseRC6() {
  prep46; TREE="$T46"; TREE_TOOLS="$T46_TOOLS"; xp_grant_request "$REPO46" p46 && ok "RC6 xp_grant_request claims a plan request" || bad "RC6 xp_grant_request failed"
  assert_eq "RC6 the helper left one requested-* dir" "$(dirs46)" "1"
  xp_grant_request "$REPO46" p46 docs/adr/d46.md && ok "RC6 xp_grant_request claims a design request" || bad "RC6 xp_grant_request (doc) failed"
  assert_eq "RC6 two requested-* dirs after the design request" "$(dirs46)" "2"
}
caseRC6

export HOME="$SAVED_HOME_46"
