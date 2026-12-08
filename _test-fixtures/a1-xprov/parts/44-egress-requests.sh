#!/usr/bin/env bash
# Part 44 — spec 038 Wave 1 Task B: the optional `request` field of the egress chain, the `consent-request` audit action and
# `xprov egress-verify --requests` (FR-027). Sourced by run-tests.sh. Lines are planted through the library of the tree copy
# (the gate wiring of the field comes in Wave 4); expectations are literals from the FR-027 acceptance text.
# Arm -> the single production change that turns it red (M-arms run it on a tree copy and assert the outcome flips):
#   EQ1  an old chain without any `request` verifies, with and without the flag (backward compatibility)
#   EQ2  a line after the first request-carrying line without `request` is named          M2 a missing request is skipped
#   EQ3  a forged / wrong-action / other-repo request is named                            M3 the action is not checked ([consent] instead of consent-request)
#   EQ4  every line at or after the first request resolves: exit 0; older lines ignored   M4 the cutoff is dropped (all lines checked)
#   EQ5  a request that is not 64 hex is off-format: the chain is BROKEN                  M5 validLine accepts any string
#   EQ6  appendEgress writes `request` only when given; plain verify unchanged
#   EQ7  usage: unknown flag, extra argument -> exit 2
#   EQ8  absent file exit 0; broken chain exit 1 with the flag
#   EQ9  consent-request is no grant action: the permit state is untouched
#   EQ10 a request asked for another phase or gate than the egress line is named (the audit line carries its scope; F3)   M10 phase and gate are not compared

mk_workdir TMP44 tmp44
SAVED_HOME_44="$HOME"
export HOME="$TMP44/home"; mkdir -p "$HOME/.codex"
EGRESS44() { printf '%s' "$HOME/.a1-xprov/egress-audit.jsonl"; }
SHA44="$(printf 'a%.0s' {1..64})"

prep44() { make_tree; make_phase p44; a1_fx_rm_tree "$HOME/.a1-xprov"; write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md; }
# lib44 <js> — runs <js> in the tree copy with E (egress), A (audit), C (common) and REPO (the phase repo toplevel) bound
lib44() {
  node -e '
    const path = require("path"); const L = path.join(process.argv[1], "_shared", "lib");
    const E = require(path.join(L, "xprov-egress-audit.cjs")), A = require(path.join(L, "xprov-audit.cjs")), C = require(path.join(L, "xprov-common.cjs"));
    const REPO = process.argv[3]; const KEY = C.commonDirOf(REPO);
    const out = (function () { return eval(process.argv[2]); })(); if (out !== undefined) process.stdout.write(String(out));
  ' "$TREE" "$1" "$PHASE_REPO"
}
# egress44 [request-sha] — appends one egress line for the phase repo, with the request when given
egress44() {
  lib44 "E.appendEgress({ repo: REPO, gate: 'plan-review-xprov', mode: 'review', phase: 'p44', round: 1, input_sha256: '$SHA44', model_pinned: 'm'${1:+, request: '$1'} }) && undefined"
}
# audit44 <action> [repo-key] [phase] [gate] — appends one audit line and prints its lineSha. A consent-request line carries its scope (spec 038 F3: phase, gate,
# target hash, question hash, doc), by default that of the egress44 lines (p44, the plan gate); any other action carries none.
audit44() {
  local scope=""
  [[ "$1" == consent-request ]] && scope=", scope: { phase: '${3:-p44}', gate: '${4:-plan-review-xprov}', target_sha256: '$SHA44', question_hash: '$SHA44', doc: null }"
  lib44 "A.lineSha(A.appendAudit({ repo: ${2:-KEY}, action: '$1'$scope }))"
}
ev44() { EV_OUT="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov egress-verify "$@" 2>"$TMP44/ev.err" </dev/null)"; EV_RC=$?; EV_ERR="$(cat "$TMP44/ev.err")"; }
BAD44="(j.requests ? j.requests.bad.join(',') : 'none')"
mut44() {
  node -e '
    const fs = require("fs"); const [f, from, to] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8");
    if (s.split(from).length !== 2) { console.error("mutation anchor not found exactly once: " + from); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, to));
  ' "$TREE/_shared/lib/$1" "$2" "$3" || bad "mut44: anchor '$2' not found exactly once in $1"
}

# EQ1: an old chain (automatic era) without any request
prep44; egress44; egress44; egress44
ev44; assert_rc "EQ1 plain verify of an old chain" 0 "$EV_RC" "$EV_ERR"
ev44 --requests; assert_rc "EQ1 --requests on an old chain: exit 0 (nothing at or after the first request)" 0 "$EV_RC" "$EV_ERR"
assert_json "EQ1 --requests output: ok true, 3 lines, bad none" "$EV_OUT" "[j.ok, j.lines, $BAD44].join('/')" "true/3/"
# EQ2 + M2: line 2 carries a valid request, line 3 carries none
prep44; R1="$(audit44 consent-request)"; egress44; egress44 "$R1"; egress44
ev44; assert_rc "EQ2 plain verify of the mixed chain still passes (unchanged behaviour)" 0 "$EV_RC" "$EV_ERR"
ev44 --requests; assert_eq "EQ2 mixed chain: exit 1" "$EV_RC" "1"
assert_json "EQ2 names exactly line 3" "$EV_OUT" "$BAD44" "3"
assert_eq "EQ2 stderr names line 3" "$([[ "$EV_ERR" == *"line 3"* ]] && echo yes || echo no)" "yes"
assert_json "EQ2 the chain itself is still ok" "$EV_OUT" "[j.ok, j.checked].join('/')" "false/true"
prep44; R1="$(audit44 consent-request)"; egress44; egress44 "$R1"; egress44
mut44 xprov-egress-audit.cjs "typeof lines[i].request === 'string' && ok(lines[i])" "typeof lines[i].request !== 'string' || ok(lines[i])"
ev44 --requests; assert_eq "M2 (red if a line without request is skipped) flips EQ2" "$EV_RC" "0"
# EQ3 + M3: forged, wrong action, other repo
prep44; R1="$(audit44 consent-request)"; RC1="$(audit44 consent)"; RO="$(audit44 consent-request "'/other/repo/key'")"
egress44 "$R1"; egress44 "$SHA44"; egress44 "$RC1"; egress44 "$RO"; egress44 "$R1"
ev44 --requests; assert_eq "EQ3 forged, wrong-action and other-repo requests: exit 1" "$EV_RC" "1"
assert_json "EQ3 names exactly lines 2, 3 and 4" "$EV_OUT" "$BAD44" "2,3,4"
mut44 xprov-egress-audit.cjs "AUDIT.verifyLineOf(line.request, key, AUDIT.ACTION.CONSENT_REQUEST, auditFile)" "AUDIT.verifyLineOf(line.request, key, AUDIT.ACTION.CONSENT, auditFile)"
mut44 xprov-egress-audit.cjs "AUDIT.lineOf(line.request, key, AUDIT.ACTION.CONSENT_REQUEST, auditFile)" "AUDIT.lineOf(line.request, key, AUDIT.ACTION.CONSENT, auditFile)"
mut44 xprov-egress-audit.cjs "asked !== null && asked.phase === line.phase && asked.gate === line.gate" "asked !== null" # a consent line carries no scope: the scope comparison would name it too
ev44 --requests; assert_json "M3 (red if the action is not checked) flips EQ3: the consent line 3 resolves, the real requests 1 and 5 do not" "$EV_OUT" "$BAD44" "1,2,4,5"
# EQ4 + M4: two old lines, then every line resolves
prep44; R1="$(audit44 consent-request)"; R2="$(audit44 consent-request)"; egress44; egress44; egress44 "$R1"; egress44 "$R2"
ev44 --requests; assert_rc "EQ4 every request resolves, older lines ignored: exit 0" 0 "$EV_RC" "$EV_ERR"
assert_json "EQ4 ok true, 4 lines, bad none-listed" "$EV_OUT" "[j.ok, j.lines, j.requests.bad.length].join('/')" "true/4/0"
mut44 xprov-egress-audit.cjs 'const first = lines.findIndex((l) => REQUEST_KEY in l);' 'const first = 0;'
ev44 --requests; assert_json "M4 (red if the cutoff is dropped) flips EQ4: lines 1 and 2 are named" "$EV_OUT" "$BAD44" "1,2"
# EQ10 + M10 (F3): a request that names a consent-request line of ANOTHER phase or gate is named, a matching one is not
prep44; RA="$(audit44 consent-request KEY p44)"; RB="$(audit44 consent-request KEY other-phase)"; RG="$(audit44 consent-request KEY p44 design-review-xprov)"
egress44 "$RA"; egress44 "$RB"; egress44 "$RG"
ev44 --requests; assert_json "EQ10 egress lines whose request was asked for another phase (line 2) or gate (line 3) are named, the matching one is not" "$EV_OUT" "$BAD44" "2,3"
mut44 xprov-egress-audit.cjs "asked !== null && asked.phase === line.phase && asked.gate === line.gate" "asked !== null"
ev44 --requests; assert_eq "M10 (red if phase and gate are not compared) flips EQ10: exit 0" "$EV_RC" "0"
# EQ5 + M5: off-format requests break the chain
prep44; egress44
node -e '
  const fs = require("fs"); const f = process.argv[1]; const o = JSON.parse(fs.readFileSync(f, "utf8").trim()); const { prev, ...rest } = o;
  fs.writeFileSync(f, JSON.stringify({ ...rest, request: "not-64-hex", prev }) + "\n");
' "$(EGRESS44)"
ev44; assert_eq "EQ5 a request that is not 64 hex: exit 1, BROKEN, line 1 off-format" "$EV_RC/$([[ "$EV_ERR" == *"BROKEN"*"line 1 is off-format"* ]] && echo yes || echo no)" "1/yes"
prep44; egress44
node -e '
  const fs = require("fs"); const f = process.argv[1]; const o = JSON.parse(fs.readFileSync(f, "utf8").trim());
  fs.writeFileSync(f, JSON.stringify({ ...o, extra: "x" }) + "\n");
' "$(EGRESS44)"
ev44; assert_eq "EQ5 an unknown extra key is still off-format (the key set stays closed)" "$EV_RC" "1"
prep44; egress44
node -e '
  const fs = require("fs"); const f = process.argv[1]; const o = JSON.parse(fs.readFileSync(f, "utf8").trim()); const { prev, ...rest } = o;
  fs.writeFileSync(f, JSON.stringify({ ...rest, request: "not-64-hex", prev }) + "\n");
' "$(EGRESS44)"
mut44 xprov-egress-audit.cjs 'typeof o.request === '"'"'string'"'"' && SHA_RE.test(o.request)' "typeof o.request === 'string'"
ev44; assert_eq "M5 (red if validLine accepts any request string) flips EQ5" "$EV_RC" "0"
# EQ6: the field is written only when given
prep44; egress44; R1="$(audit44 consent-request)"; egress44 "$R1"
assert_json "EQ6 line 1 has the 15 old keys and no request" "$(sed -n 1p "$(EGRESS44)")" "[Object.keys(j).length, 'request' in j].join('/')" "15/false"
assert_json "EQ6 line 2 has request = the given lineSha, key before prev" "$(sed -n 2p "$(EGRESS44)")" "[j.request === '$R1', Object.keys(j).length, Object.keys(j).pop()].join('/')" "true/16/prev"
# EQ7: usage
prep44
ev44 --bogus; assert_rc "EQ7 an unknown flag exits 2" 2 "$EV_RC" "$EV_ERR"
ev44 --requests extra; assert_rc "EQ7 --requests plus an extra argument exits 2" 2 "$EV_RC" "$EV_ERR"
ev44 --requests --requests; assert_rc "EQ7 the flag twice exits 2" 2 "$EV_RC" "$EV_ERR"
# EQ8: absent file, broken chain
prep44; ev44 --requests; assert_rc "EQ8 absent file with --requests: exit 0" 0 "$EV_RC" "$EV_ERR"
prep44; egress44; egress44; node -e 'const fs=require("fs");const f=process.argv[1];const l=fs.readFileSync(f,"utf8").split("\n");const o=JSON.parse(l[0]);o.round=9;l[0]=JSON.stringify(o);fs.writeFileSync(f,l.join("\n"));' "$(EGRESS44)"
ev44 --requests; assert_eq "EQ8 broken chain with --requests: exit 1, BROKEN" "$EV_RC/$([[ "$EV_ERR" == *BROKEN* ]] && echo yes || echo no)" "1/yes"
# EQ9: consent-request is no grant action
prep44
node "$TREE_TOOLS" xprov permit-check --repo "$PHASE_REPO" >/dev/null 2>&1; before44="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov permit-check 2>/dev/null </dev/null | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));process.stdout.write(j.state+"/"+j.audit)')"
audit44 consent-request >/dev/null
after44="$(cd "$PHASE_REPO" && node "$TREE_TOOLS" xprov permit-check 2>/dev/null </dev/null | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));process.stdout.write(j.state+"/"+j.audit)')"
assert_eq "EQ9 permit stays allowed/ok before and after a consent-request line" "$before44 $after44" "allowed/ok allowed/ok"
assert_eq "EQ9 the action name and its absence from the grant actions" "$(lib44 "A.ACTION.CONSENT_REQUEST + '/' + A.GRANT_ACTIONS.includes(A.ACTION.CONSENT_REQUEST)")" "consent-request/false"

export HOME="$SAVED_HOME_44"
