#!/usr/bin/env bash
# Part 43 — spec 038 Wave 1 Task A: `xprov recommend --phase <p> [--doc <path>] [--spec-size <S|M|L>]` (FR-012).
# Sourced by run-tests.sh. Expectations are literals written from the FR-012 acceptance text, not taken from the module's output.
# Arm -> the single production change that turns it red (M-arms run the change on a tree copy and assert the outcome flips):
#   RC1  architecture_doc: PLAN.md names docs/adr/** -> yes             M1 the signal is never set
#   RC2  size_l: --spec-size L -> yes, M -> no                          M2 any --spec-size sets the signal
#   RC3  waves_ge_6: 6 waves yes, 5 waves no                            M3 threshold 5
#   RC4  security_surface: a named src/auth.js -> yes                   M4 the signal is never set
#   RC5  nothing set -> no, possible true, size: unknown
#   RC-doc-unnamed  --doc names a file PLAN.md does not name: architecture_doc unset; asked only if another signal is set
#                                                                       M5 --doc alone sets architecture_doc
#   RC6  denied repo -> no / possible false / blocked_reason denied     M6 the denial branch is dropped
#   RC7  customer repo without a stored Ludwig record -> no / false; with the vouched record -> possible true
#                                                                       M7 the customer block always passes
#   RC8  no-permit repo: signals computed, possible false
#   RC9  two runs are byte-identical (stdout)
#   RC10 usage errors exit 2 with an empty stdout; nothing written to the owner home; 0 runner spawns

mk_workdir TMP43 tmp43
SAVED_HOME_43="$HOME"
export HOME="$TMP43/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT43="$TMP43/count.txt"
ORG43="https://github.com/N3URAL-A1/fixture.git"
CUST43="https://git.example.com/acme/fixture.git"

# prep43 [origin] — phase repo p43 (permitted, own-org origin by default), the current tree
prep43() {
  make_tree; make_phase p43
  git -C "$PHASE_REPO" remote add origin "${1:-$ORG43}"
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT43"
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
}
# plan43 <printf-format> — rewrites PLAN.md of p43
plan43() { printf "$1" > "$PHASE_PLAN"; }
waves43() { local i out=""; for ((i = 1; i <= $1; i++)); do out+="## Wave $i — w$i\n\n"; done; plan43 "# PLAN\n\n$out"; }
# rec43 <tools> <args...> -> R_OUT R_ERR R_RC (cwd = $PHASE_REPO); --phase p43 is added; recraw43 adds nothing
rec43() { local tools="$1"; shift; recraw43 "$tools" --phase p43 "$@"; }
recraw43() {
  local tools="$1"; shift
  R_OUT="$(cd "$PHASE_REPO" && env -u A1_VAULT_ROOT FAKE_RUNNER_COUNT_FILE="$COUNT43" node "$tools" xprov recommend "$@" 2>"$TMP43/err.txt" </dev/null)"; R_RC=$?
  R_ERR="$(cat "$TMP43/err.txt")"
}
SUM43="[j.recommend, j.signals.join(','), j.possible, String(j.blocked_reason)].join('/')"
owner43() { find "$HOME/.a1-xprov" -type f 2>/dev/null | sort | xargs -r sha256sum 2>/dev/null | sha256sum | cut -c1-16; }
key43() { node -e 'const p=require("path"),fs=require("fs"),{execFileSync}=require("child_process");const r=process.argv[1];process.stdout.write(fs.realpathSync(p.resolve(r,execFileSync("git",["-C",r,"rev-parse","--git-common-dir"],{encoding:"utf8"}).trim())))' "$PHASE_REPO"; }
# mut43 <file-in-lib> <from> <to> — rewrites ONE exact occurrence in the tree copy (a miss is a FAIL, never a silent pass)
mut43() {
  node -e '
    const fs = require("fs"); const [f, from, to] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8");
    if (s.split(from).length !== 2) { console.error("mutation anchor not found exactly once: " + from); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, to));
  ' "$TREE/_shared/lib/$1" "$2" "$3" || bad "mut43: anchor '$2' not found exactly once in $1"
}
ADRPLAN43='# PLAN\n\nWrites `docs/adr/x.md`.\n'

# RC1 + M1
prep43; plan43 "$ADRPLAN43"
rec43 "$TREE_TOOLS"
assert_rc "RC1 recommend exits 0" 0 "$R_RC" "$R_ERR"
assert_json "RC1 PLAN.md names an ADR: yes / architecture_doc / possible" "$R_OUT" "$SUM43" "yes/architecture_doc/true/null"
prep43; plan43 "$ADRPLAN43"; mut43 xprov-recommend.cjs 'if (archNamed) set.add(SIGNAL.ARCH);' ''
rec43 "$TREE_TOOLS"; assert_json "M1 (red if the architecture_doc signal is never set) flips RC1" "$R_OUT" "j.recommend" "no"

# RC2 + M2
prep43; plan43 '# PLAN\n\nNothing.\n'
rec43 "$TREE_TOOLS" --spec-size L
assert_json "RC2 --spec-size L: yes / size_l" "$R_OUT" "$SUM43" "yes/size_l/true/null"
assert_json "RC2 a given --spec-size prints no size key" "$R_OUT" "'size' in j" "false"
rec43 "$TREE_TOOLS" --spec-size M; assert_json "RC2 --spec-size M: no" "$R_OUT" "$SUM43" "no//true/null"
prep43; plan43 '# PLAN\n\nNothing.\n'; mut43 xprov-recommend.cjs "specSize === 'L'" "specSize !== undefined"
rec43 "$TREE_TOOLS" --spec-size M; assert_json "M2 (red if any --spec-size sets size_l) flips RC2" "$R_OUT" "j.recommend" "yes"

# RC3 + M3
prep43; waves43 6; rec43 "$TREE_TOOLS"
assert_json "RC3 6 waves: yes / waves_ge_6" "$R_OUT" "$SUM43" "yes/waves_ge_6/true/null"
waves43 5; rec43 "$TREE_TOOLS"; assert_json "RC3 5 waves: no" "$R_OUT" "$SUM43" "no//true/null"
prep43; waves43 5; mut43 xprov-recommend.cjs 'const WAVES_THRESHOLD = 6;' 'const WAVES_THRESHOLD = 5;'
rec43 "$TREE_TOOLS"; assert_json "M3 (red if the wave threshold drops to 5) flips RC3" "$R_OUT" "j.recommend" "yes"

# RC4 + M4
prep43; plan43 '# PLAN\n\nTouches `src/auth.js`.\n'; rec43 "$TREE_TOOLS"
assert_json "RC4 a named auth file: yes / security_surface" "$R_OUT" "$SUM43" "yes/security_surface/true/null"
prep43; plan43 '# PLAN\n\nTouches `src/auth.js`.\n'; mut43 xprov-recommend.cjs 'if (SC.classifyPaths(paths).security_surface === true) set.add(SIGNAL.SECURITY);' ''
rec43 "$TREE_TOOLS"; assert_json "M4 (red if the security_surface signal is never set) flips RC4" "$R_OUT" "j.recommend" "no"

# RC5: nothing set, size unknown
prep43; plan43 '# PLAN\n\nTouches `src/add.js`.\n'; rec43 "$TREE_TOOLS"
assert_json "RC5 nothing set: no / [] / possible true" "$R_OUT" "$SUM43" "no//true/null"
assert_json "RC5 missing --spec-size prints size: unknown" "$R_OUT" "j.size" "unknown"
assert_json "RC5 key order is stable" "$R_OUT" "Object.keys(j).join(',')" "recommend,signals,possible,blocked_reason,size"

# RC-doc-unnamed + M5
prep43; plan43 "$ADRPLAN43"
rec43 "$TREE_TOOLS" --doc docs/adr/y.md; assert_json "RC-doc-unnamed: --doc names a file PLAN.md does not name: no signal" "$R_OUT" "$SUM43" "no//true/null"
rec43 "$TREE_TOOLS" --doc docs/adr/y.md --spec-size L; assert_json "RC-doc-unnamed: asked only because another signal is set" "$R_OUT" "$SUM43" "yes/size_l/true/null"
rec43 "$TREE_TOOLS" --doc ./docs/adr/x.md; assert_json "RC-doc-unnamed: --doc names a file PLAN.md names: architecture_doc" "$R_OUT" "$SUM43" "yes/architecture_doc/true/null"
prep43; plan43 "$ADRPLAN43"; mut43 xprov-recommend.cjs 'ARCH_RE.test(doc) && named.has(doc)' 'ARCH_RE.test(doc)'
rec43 "$TREE_TOOLS" --doc docs/adr/y.md; assert_json "M5 (red if --doc alone sets architecture_doc) flips RC-doc-unnamed" "$R_OUT" "j.recommend" "yes"

# RC6 + M6: denied (file AND store, as the owner command leaves it)
prep43; plan43 "$ADRPLAN43"; a1_fx_rm_tree "$HOME/.a1-xprov"
KEY43="$(key43)"
mkdir -p "$HOME/.a1-xprov" "$PHASE_REPO/.a1"; chmod 700 "$HOME/.a1-xprov"
printf '{"version":1,"denials":{"%s":{"decided_by":"robert","decided_on":"2026-12-01","ts":"2026-12-01T00:00:00.000Z"}}}\n' "$KEY43" > "$HOME/.a1-xprov/permit-denials.json"; chmod 600 "$HOME/.a1-xprov/permit-denials.json"
printf '{"external_review":"denied","decided_by":"robert","decided_on":"2026-12-01"}\n' > "$PHASE_REPO/.a1/xprov.json"
rec43 "$TREE_TOOLS" --spec-size L; assert_json "RC6 denied repo: no / possible false / denied" "$R_OUT" "$SUM43" "no//false/denied"
mut43 xprov-recommend.cjs 'if (permit.state === STATES.DENIED) return' 'if (false) return'
rec43 "$TREE_TOOLS" --spec-size L; assert_json "M6 (red if the denial branch is dropped) flips RC6" "$R_OUT" "j.recommend" "yes"

# RC7 + M7: customer repository
prep43 "$CUST43"; plan43 "$ADRPLAN43"; KEY43="$(key43)"; rec43 "$TREE_TOOLS"
assert_json "RC7 customer without a Ludwig record: no / possible false" "$R_OUT" "$SUM43" "no//false/customer_without_legal_record"
node -e '
  const fs = require("fs"), path = require("path"), crypto = require("crypto");
  const [home, key, origin] = process.argv.slice(1); const dir = path.join(home, ".a1-xprov"); const log = path.join(dir, "consent-audit.jsonl");
  const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
  const ls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean); const prev = ls.length ? sha(ls[ls.length - 1]) : null;
  const text = JSON.stringify({ ts: "2026-12-01T00:00:00.000Z", repo: key, action: "consent-classify", tool_use_id: null, session_id: null, permission_mode: null, prev });
  fs.appendFileSync(log, text + "\n", { mode: 0o600 });
  const cls = { who: "owner-chat", when: "2026-12-01T00:00:00.000Z", header: "h", origin, question_hash: "q", answer_label: "a", audit: sha(text), ludwig_record: "record/2026-12-01-ludwig-fixture.md" };
  fs.writeFileSync(path.join(dir, "consent.json"), JSON.stringify({ version: 1, consents: {}, classifications: { [key]: cls } }) + "\n", { mode: 0o600 });
' "$HOME" "$KEY43" "$CUST43"
rec43 "$TREE_TOOLS"; assert_json "RC7 customer with a vouched Ludwig record: yes / possible true" "$R_OUT" "$SUM43" "yes/architecture_doc/true/null"
prep43 "$CUST43"; plan43 "$ADRPLAN43"; mut43 xprov-recommend.cjs 'if (customerBlock(o.root, key) !== null)' 'if (false)'
rec43 "$TREE_TOOLS"; assert_json "M7 (red if the customer block always passes) flips RC7" "$R_OUT" "j.possible" "true"

# RC8: no permit
prep43; plan43 "$ADRPLAN43"; a1_fx_rm_tree "$HOME/.a1-xprov"; a1_fx_rm_tree "$PHASE_REPO/.a1/xprov.json"
rec43 "$TREE_TOOLS"; assert_json "RC8 no permit: signals computed, possible false" "$R_OUT" "$SUM43" "yes/architecture_doc/false/external_review_not_permitted"

# RC9: determinism; RC10: usage errors, nothing written, no spawn
prep43; plan43 '# PLAN\n\nTouches `src/auth.js` and `docs/adr/x.md`.\n'
rec43 "$TREE_TOOLS" --spec-size L; first43="$R_OUT"; rec43 "$TREE_TOOLS" --spec-size L
assert_eq "RC9 two runs are byte-identical" "$R_OUT" "$first43"
assert_json "RC9 signals are sorted" "$R_OUT" "j.signals.join(',')" "architecture_doc,security_surface,size_l"
before43="$(owner43)"; tree_before43="$(git -C "$PHASE_REPO" status --short | tr '\n' ';')"
rec43 "$TREE_TOOLS" --spec-size XL; assert_rc "RC10 bad --spec-size exits 2" 2 "$R_RC" "$R_ERR"; assert_eq "RC10 bad --spec-size: empty stdout" "$R_OUT" ""
recraw43 "$TREE_TOOLS"; assert_rc "RC10 missing --phase exits 2" 2 "$R_RC" "$R_ERR"
recraw43 "$TREE_TOOLS" --phase nope; assert_rc "RC10 unknown phase exits 2" 2 "$R_RC" "$R_ERR"
rec43 "$TREE_TOOLS" --doc /etc/passwd; assert_rc "RC10 absolute --doc exits 2" 2 "$R_RC" "$R_ERR"
rec43 "$TREE_TOOLS" --doc ../x.md; assert_rc "RC10 --doc with .. exits 2" 2 "$R_RC" "$R_ERR"
assert_eq "RC10 nothing written to the owner home" "$(owner43)" "$before43"
assert_eq "RC10 nothing written to the repo" "$(git -C "$PHASE_REPO" status --short | tr '\n' ';')" "$tree_before43"
assert_eq "RC10 0 runner spawns" "$([[ -f "$COUNT43" ]] && wc -l < "$COUNT43" | tr -d ' ' || echo 0)" "0"

export HOME="$SAVED_HOME_43"
