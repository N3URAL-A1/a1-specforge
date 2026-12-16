#!/usr/bin/env bash
# Gate cases G1-G8 for the registered advisory gate `pr-blocker-evidence` (FR-013, plan Wave 6).
# Sourced by run-tests.sh. These cases call the REAL facade (`node _shared/a1-tools.cjs pr findings ...`) from inside a fixture
# repo (cwd = the clone), so the gate-log hook appends to that clone's `.a1/phases/<scope>/gate-log.jsonl`.
#
#   G1  check with one unverified BLOCKER and --phase pr-7: exactly one line, gate pr-blocker-evidence, verdict fail,
#       blockers_checked 1, unverified 1 (the AC of FR-013)
#   G2  verdict pass for exit 0, fail for exit 1 (also the invalid-block exit 1 with 0/0), a second call appends (chain of 2)
#   G3  the extras are integers and the line passes the gate-log readback (readTrustedChain); a retyped extra is untrusted
#   G4  write mode writes no gate-log line
#   G5  --phase is stripped (no unknown_flag)
#   G6  an extras value of the wrong type is rejected by sanitizeExtra (setRecordExtra reports bad_value)
#   G7  the registry row (deterministic, cheap, warning, invoke `pr findings --check` @ a1-pr-review) lints clean and is wired
#   G8  removing the 02-review call site makes `gates lint` report the row unwired (scratch copy)
#
# Measured red (one line changed in a scratch copy, suite run in the outer hull; labels from the run):
#   EXTRA_RULES without blockers_checked/unverified -> G1, G2, G2c, G3, G3c, G6 red; registry row removed -> G1-G5, G7, G8 red (16);
#   readback key loop without the two keys -> G3c red; setRecordExtra call dropped in check mode -> G1, G2, G2c, G3, G3c red;
#   row enforcement blocking -> G7 red; row invoke `pr findings` (matches --write too) -> G4, G7, G8b red.
#   Red proof (Wave 6): with pf switched to the facade and no dispatch, 136 passed, 87 failed; G cases alone before that: 16 red.

gt_eq() {
  if [[ "$2" == "$3" ]]; then pass_case "$1"; else fail_case "$1"; printf '        got:  %s\n        want: %s\n' "$2" "$3"; fi
}

# gt_js <json> <js expression over j>: prints the value (objects as JSON).
gt_js() {
  node -e 'let j; try { j = JSON.parse(process.argv[1]); } catch (e) { process.stdout.write("unparsable"); process.exit(0); }
    const v = (new Function("j", "return " + process.argv[2]))(j);
    process.stdout.write(typeof v === "object" ? JSON.stringify(v) : String(v));' "$1" "$2" 2>&1
}

# gt_run <cwd> <args...>: the facade from inside <cwd>. GT_OUT, GT_ERR, GT_RC.
gt_run() {
  local cwd="$1"
  shift
  GT_OUT="$(cd "$cwd" && node "$TOOLS" pr findings "$@" 2>"$WORK/gt-err")"
  GT_RC=$?
  GT_ERR="$(cat "$WORK/gt-err")"
}

# gt_log <wt> <scope>: the gate-log file of a scope.
gt_log() { printf '%s' "$1/.a1/phases/$2/gate-log.jsonl"; }

# gt_lines <wt> <scope>: number of log lines (0 without a file).
gt_lines() {
  local f
  f="$(gt_log "$1" "$2")"
  if [[ -f "$f" ]]; then node -e 'process.stdout.write(String(require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).length))' "$f"; else printf '0'; fi
}

# gt_rec <wt> <scope> <index> <js expression over r>: field of one log line.
gt_rec() {
  node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean);
    const r = JSON.parse(l[Number(process.argv[2])]); const v = (new Function("r", "return " + process.argv[3]))(r);
    process.stdout.write(typeof v === "object" ? JSON.stringify(v) : String(v));' "$(gt_log "$1" "$2")" "$3" "$4" 2>&1
}

# --- fixture repo: base (lib/a.cjs, 20 lines), head adds lib/b.cjs; one clone is the worktree under test -------------------
fx_repo "$WORK/gt-repo"
gt_a=""
for ((i = 1; i <= 20; i++)); do gt_a+="  alpha_$i();"$'\n'; done
fx_put "lib/a.cjs" "$gt_a"
fx_commit "base"
GT_BASE="$FX_SHA"
fx_put "lib/b.cjs" $'beta();\n'
fx_commit "head"
GT_HEAD="$FX_SHA"
GT_WT="$WORK/gt-wt"
git clone -q "$WORK/gt-repo" "$GT_WT" 2>/dev/null || fx_die "clone for the gate cases"
GT_IN="$WORK/gt-in"
mkdir -p "$GT_IN"
fx_block "$GT_IN/ok.json" '{"summary":"ok","blocker":[{"title":"Alpha bug","file":"lib/a.cjs","line":5,"detail":"d","evidence":"alpha_5();"}],"major":[],"minor":[]}'
fx_block "$GT_IN/bad.json" '{"summary":"bad","blocker":[{"title":"Ghost bug","file":"lib/a.cjs","line":5,"detail":"d","evidence":"nonexistent();"}],"major":[],"minor":[]}'
fx_block "$GT_IN/notjson.json" 'this is not json'

# gt_check <wt> <block> <phase>
gt_check() {
  gt_run "$1" --check --worktree "$1" --head "$GT_HEAD" --base "$GT_BASE" --reinhard "$(cli_stage "$1" "$2")" --phase "$3"
}

echo "== G1: check with one unverified BLOCKER and --phase pr-7 appends one gate-log line"
gt_check "$GT_WT" "$GT_IN/bad.json" pr-7
gt_eq "G1 exit 1 and one line" "$GT_RC/$(gt_lines "$GT_WT" pr-7)" "1/1"
gt_eq "G1 gate, verdict, extras of the line" \
  "$(gt_rec "$GT_WT" pr-7 0 'r.gate + "/" + r.verdict + "/" + r.exit + "/" + r.blockers_checked + "/" + r.unverified + "/" + r.scope')" \
  "pr-blocker-evidence/fail/1/1/1/pr-7"

echo "== G2: verdict pass for exit 0, fail for exit 1; the chain grows"
gt_check "$GT_WT" "$GT_IN/ok.json" pr-8
gt_eq "G2 verified: exit 0, one line, verdict pass, 1 checked, 0 unverified" \
  "$GT_RC/$(gt_lines "$GT_WT" pr-8)/$(gt_rec "$GT_WT" pr-8 0 'r.verdict + "/" + r.blockers_checked + "/" + r.unverified')" "0/1/pass/1/0"
gt_check "$GT_WT" "$GT_IN/ok.json" pr-8
gt_eq "G2b a second call appends a second line" "$GT_RC/$(gt_lines "$GT_WT" pr-8)" "0/2"
gt_check "$GT_WT" "$GT_IN/notjson.json" pr-8
gt_eq "G2c a block that is not JSON: exit 1, third line, verdict fail, 0 checked, 0 unverified" \
  "$GT_RC/$(gt_lines "$GT_WT" pr-8)/$(gt_rec "$GT_WT" pr-8 2 'r.verdict + "/" + r.blockers_checked + "/" + r.unverified')" "1/3/fail/0/0"
gt_run "$GT_WT" --check --worktree "$GT_WT" --head "$GT_HEAD" --base "$GT_BASE" --reinhard "$GT_IN/missing.json" --phase pr-8
gt_eq "G2d hostile input (exit 2): fourth line, verdict error, no extras" \
  "$GT_RC/$(gt_lines "$GT_WT" pr-8)/$(gt_rec "$GT_WT" pr-8 3 'r.verdict + "/" + ("blockers_checked" in r)')" "2/4/error/false"

echo "== G3: the extras are integers and pass the gate-log readback"
G3_OUT="$(node -e '
  const gl = require(process.argv[1]);
  const t = gl.readTrustedChain(process.argv[2], process.argv[3]);
  const r = t.ok ? t.chain.records[0] : {};
  process.stdout.write([t.ok, t.ok ? t.chain.records.length : t.why, Number.isInteger(r.blockers_checked), Number.isInteger(r.unverified)].join("/"));
' "$REPO_ROOT/_shared/lib/gate-log.cjs" "$GT_WT" pr-7 2>&1)"
gt_eq "G3 pr-7: trusted chain of 1 line, both extras integers" "$G3_OUT" "true/1/true/true"
G3B_OUT="$(node -e '
  const gl = require(process.argv[1]);
  const t = gl.readTrustedChain(process.argv[2], process.argv[3]);
  process.stdout.write([t.ok, t.ok ? t.chain.records.length : t.why].join("/"));
' "$REPO_ROOT/_shared/lib/gate-log.cjs" "$GT_WT" pr-8 2>&1)"
gt_eq "G3b pr-8: trusted chain of 4 lines" "$G3B_OUT" "true/4"
gt_check "$GT_WT" "$GT_IN/bad.json" pr-10
G3C_BEFORE="$(node -e '
  const t = require(process.argv[1]).readTrustedChain(process.argv[2], process.argv[3]);
  process.stdout.write(String(t.ok));
' "$REPO_ROOT/_shared/lib/gate-log.cjs" "$GT_WT" pr-10 2>&1)"
node -e '
  const fs = require("fs"); const f = process.argv[1]; const s = fs.readFileSync(f, "utf8");
  if (!s.includes("\"blockers_checked\":1")) process.exit(3);
  fs.writeFileSync(f, s.replace("\"blockers_checked\":1", "\"blockers_checked\":\"1\""));
' "$(gt_log "$GT_WT" pr-10)"
G3C_OUT="$(node -e '
  const gl = require(process.argv[1]);
  const t = gl.readTrustedChain(process.argv[2], process.argv[3]);
  process.stdout.write(String(t.ok));
' "$REPO_ROOT/_shared/lib/gate-log.cjs" "$GT_WT" pr-10 2>&1)"
gt_eq "G3c the line is trusted, and untrusted once blockers_checked is retyped to a string" "$G3C_BEFORE/$G3C_OUT" "true/false"

echo "== G4: write mode writes no gate-log line"
G4_BEFORE="$(gt_lines "$GT_WT" pr-7)"
gt_run "$GT_WT" --write --worktree "$GT_WT" --head "$GT_HEAD" --base "$GT_BASE" --reinhard "$(cli_stage "$GT_WT" "$GT_IN/bad.json")"
G4_LOGS="$(cd "$GT_WT/.a1/phases" && ls)"
gt_eq "G4 write: exit 0, findings.json written, pr-7 log unchanged, no new phase directory" \
  "$GT_RC/$([[ -f "$GT_WT/.a1-review/findings.json" ]] && echo yes || echo no)/$(gt_lines "$GT_WT" pr-7)/$G4_BEFORE/$(printf '%s' "$G4_LOGS" | tr '\n' ',')" \
  "0/yes/1/1/pr-10,pr-7,pr-8"

echo "== G5: --phase is stripped before the command parses its flags"
gt_check "$GT_WT" "$GT_IN/ok.json" pr-11
gt_eq "G5 exit 0, mode check, no unknown_flag in stdout or stderr" \
  "$GT_RC/$(gt_js "$GT_OUT" 'j.mode')/$(printf '%s%s' "$GT_OUT" "$GT_ERR" | grep -c unknown_flag)" "0/check/0"

echo "== G6: an extras value of the wrong type is rejected by sanitizeExtra"
G6_OUT="$(node -e '
  const gl = require(process.argv[1]);
  const rep = (f) => JSON.stringify(gl.setRecordExtra(f).rejected);
  process.stdout.write([rep({ blockers_checked: "1" }), rep({ unverified: -1 }), rep({ unverified: 1.5 }), rep({ blockers_checked: 2, unverified: 0 })].join(" "));
' "$REPO_ROOT/_shared/lib/gate-log.cjs" 2>/dev/null)"
gt_eq "G6 string, negative, fractional: bad_value; valid counts: no rejection" "$G6_OUT" \
  '[{"key":"blockers_checked","reason":"bad_value"}] [{"key":"unverified","reason":"bad_value"}] [{"key":"unverified","reason":"bad_value"}] []'

echo "== G7: the registry row"
G7_ROW="$(node -e '
  const t = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("| `pr-blocker-evidence` |"));
  if (t.length !== 1) { process.stdout.write("rows=" + t.length); process.exit(0); }
  const c = t[0].split("|").map((s) => s.trim());
  process.stdout.write([c[1], c[3], c[4], c[6], c[c.length - 2]].join(" / "));
' "$REPO_ROOT/_shared/gates-registry.md" 2>&1)"
gt_eq "G7 row: id, deterministic, cheap, warning, invoke" "$G7_ROW" '`pr-blocker-evidence` / deterministic / cheap / warning / `pr findings --check` @ a1-pr-review'
G7_AFTER="$(node -e '
  const ids = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("| `")).map((l) => l.split("|")[1].trim());
  const i = ids.indexOf("`pr-reinhard`");
  process.stdout.write(String(i >= 0 && ids[i + 1] === "`pr-blocker-evidence`"));
' "$REPO_ROOT/_shared/gates-registry.md" 2>&1)"
gt_eq "G7b the row sits directly after pr-reinhard" "$G7_AFTER" "true"
GT_LINT="$(cd "$REPO_ROOT" && node "$TOOLS" gates lint 2>"$WORK/gt-err")"
GT_LINT_RC=$?
gt_eq "G7c gates lint on the real tree: exit 0, no findings, pr-blocker-evidence@a1-pr-review wired" \
  "$GT_LINT_RC/$(gt_js "$GT_LINT" 'j.findings.length + "/" + j.wired.some((w) => w.gate + "@" + w.skill === "pr-blocker-evidence@a1-pr-review")')" "0/0/true"

echo "== G8: without the 02-review call site the row is unwired (scratch copy)"
GT_TREE="$WORK/gt-tree"
mkdir -p "$GT_TREE/skills/a1-pr-review/workflows"
cp "$REPO_ROOT"/skills/a1-pr-review/workflows/*.md "$GT_TREE/skills/a1-pr-review/workflows/"
cp "$REPO_ROOT/skills/a1-pr-review/SKILL.md" "$GT_TREE/skills/a1-pr-review/SKILL.md"
node -e '
  const fs = require("fs");
  const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
  fs.writeFileSync(process.argv[2], lines.filter((l) => l.startsWith("| id |") || l.startsWith("|---|") || l.startsWith("| `pr-blocker-evidence` |")).join("\n") + "\n");
' "$REPO_ROOT/_shared/gates-registry.md" "$WORK/gt-row.md"
GT_LINT="$(cd "$REPO_ROOT" && node "$TOOLS" gates lint --root "$GT_TREE" --registry "$WORK/gt-row.md" 2>"$WORK/gt-err")"
GT_LINT_RC=$?
gt_eq "G8 with the real workflows: exit 0, row wired" "$GT_LINT_RC/$(gt_js "$GT_LINT" 'j.findings.length + "/" + j.wired.length')" "0/0/1"
node -e '
  const fs = require("fs"); const f = process.argv[1];
  const s = fs.readFileSync(f, "utf8").split("\n").filter((l) => !l.includes("pr findings --check")).join("\n");
  fs.writeFileSync(f, s);
' "$GT_TREE/skills/a1-pr-review/workflows/02-review.md"
GT_LINT="$(cd "$REPO_ROOT" && node "$TOOLS" gates lint --root "$GT_TREE" --registry "$WORK/gt-row.md" 2>"$WORK/gt-err")"
GT_LINT_RC=$?
gt_eq "G8b call site removed: exit 1, one finding, rule unwired for pr-blocker-evidence" \
  "$GT_LINT_RC/$(gt_js "$GT_LINT" 'j.findings.map((f) => f.rule + ":" + f.gate).join(",")')" "1/unwired:pr-blocker-evidence"
