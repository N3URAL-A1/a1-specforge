# Part 02 (Wave 1) — the restricted YAML reader (FR-010; AC-032-2.6). Every case drives the REAL
# exported parse() from _shared/lib/ci-yaml.cjs on a planted file; expected values are literals.

# yparse <file> — JSON {ok, value, comments} or {ok:false, line, reason}.
yparse() {
  node -e '
const y = require(process.argv[1]); const fs = require("fs");
const r = y.parse(fs.readFileSync(process.argv[2], "utf8"));
process.stdout.write(JSON.stringify(r.ok ? { ok: true, value: r.value, comments: r.comments } : r));
' "$LIB/ci-yaml.cjs" "$1"
}
# yline <file> <path-json> — line number lineOf() reports for a path.
yline() {
  node -e '
const y = require(process.argv[1]); const fs = require("fs");
const r = y.parse(fs.readFileSync(process.argv[2], "utf8"));
process.stdout.write(String(y.lineOf(r.node, JSON.parse(process.argv[3]))));
' "$LIB/ci-yaml.cjs" "$1" "$2"
}
# ybad <label> <expected-line> <content-printf-format> [forbidden-substring-in-reason]
ybad() {
  local label="$1" want="$2" content="$3" secret="${4:-}" f="$WORK/bad-$1.yml" r
  printf "$content" > "$f"
  r="$(yparse "$f")"
  expect "02.bad $label: parse fails (never skipped)" "false" "$(jx "$r" 'j.ok')"
  expect "02.bad $label: error names line $want" "$want" "$(jx "$r" 'j.line')"
  expect "02.bad $label: no partial value returned" "undefined" "$(jx "$r" 'typeof j.value === "undefined" ? "undefined" : "present"')"
  if [[ -n "$secret" ]]; then expect_lacks "02.bad $label: reason does not echo file content" "$secret" "$(jx "$r" 'j.reason')"; fi
}

# --- on-key: YAML 1.1 reads `on` as boolean true; the reader must keep the string ---
R="$(yparse "$CASES/02-parser/on-key.yml")"
expect "02.1 on-key: parsed ok" "true" "$(jx "$R" 'j.ok')"
expect "02.1b on-key: top-level keys are the strings name,on,jobs" '["name","on","jobs"]' "$(jx "$R" 'Object.keys(j.value)')"
expect "02.1c on-key: no key named true" "false" "$(jx "$R" '"true" in j.value')"
expect "02.1d on-key: nested value reachable under the string key" '["main"]' "$(jx "$R" 'j.value.on.push.branches')"

# --- every allowed construct ---
R="$(yparse "$CASES/02-parser/allowed.yml")"
expect "02.2 allowed constructs parse" "true" "$(jx "$R" 'j.ok')"
expect "02.2b inline flow list under on" '["push","pull_request"]' "$(jx "$R" 'j.value.on')"
expect "02.2c double-quoted scalar keeps # inside quotes" "quoted # not a comment" "$(jx "$R" 'j.value.env.TEXT')"
expect "02.2d # without a preceding space is content" "a#b" "$(jx "$R" 'j.value.env.HASH')"
expect "02.2e single-quoted '' escape" "it's" "$(jx "$R" 'j.value.env.SINGLE')"
expect "02.2f empty value is null (push: null edge case)" "null" "$(jx "$R" 'j.value.env.EMPTY')"
expect "02.2g ~ is null" "null" "$(jx "$R" 'j.value.env.TILDE')"
expect "02.2h integer is a number" "42" "$(jx "$R" 'j.value.env.NUM')"
expect "02.2i float is a number" "1.5" "$(jx "$R" 'j.value.env.FLT')"
expect "02.2j true is a boolean" "true" "$(jx "$R" 'j.value.env.FLAG')"
expect "02.2k quoted number stays a string" '"42"' "$(jx "$R" 'JSON.stringify(j.value.env.STRNUM)')"
expect "02.2l flow map with nested flow collections" '{"a":1,"b":["x","y"],"c":{"d":"e"}}' "$(jx "$R" 'j.value.env.FLOW')"
expect "02.2m empty flow list and map" '[[],{}]' "$(jx "$R" '[j.value.env.EMPTYSEQ, j.value.env.EMPTYMAP]')"
expect "02.2n expression scalar is a string" "\${{ github.event_name == 'push' }}" "$(jx "$R" 'j.value.env.EXPR')"
expect "02.2o job scalar and number" '20' "$(jx "$R" 'j.value.jobs.build["timeout-minutes"]')"
expect "02.2p flow list with a quoted item" '["lint","other"]' "$(jx "$R" 'j.value.jobs.build.needs')"
expect "02.2q seq of maps (with: nested map)" "false" "$(jx "$R" 'j.value.jobs.build.steps[0].with["persist-credentials"]')"
expect "02.2r literal block scalar is a string (indent kept, # kept, blank kept, clip)" '"echo one\n# not a comment\n  indented\n\necho two\n"' "$(jx "$R" 'JSON.stringify(j.value.jobs.build.steps[1].run)')"
expect "02.2s |- strips the final newline" '"echo x"' "$(jx "$R" 'JSON.stringify(j.value.jobs.build.steps[2].run)')"
expect "02.2t >- folds lines, blank line becomes newline" '"a b\nc"' "$(jx "$R" 'JSON.stringify(j.value.jobs.build.steps[3].run)')"
expect "02.2u dash alone, value on the next lines" "dash alone" "$(jx "$R" 'j.value.jobs.build.steps[4].name')"
expect "02.2v nested sequence" '["nested","seq"]' "$(jx "$R" 'j.value.jobs.build.steps[5]')"
expect "02.2w key without value before a sibling is null" "null" "$(jx "$R" 'j.value.jobs.lint')"
expect "02.2x sequence at the same indent as its key" '[{"run":"x"},{"run":"y"}]' "$(jx "$R" 'j.value.jobs.samelevel.steps')"

# --- comments: kept as {line, text}; # inside quotes / block scalars / a#b are not comments ---
expect "02.3 comments are exactly the two real ones, with line numbers" '[{"line":1,"text":"leading comment"},{"line":2,"text":"trailing comment"}]' "$(jx "$R" 'j.comments')"

# --- line numbers on keys and items (Wave 2 reports a line per finding) ---
expect "02.4 lineOf a map key" "21" "$(yline "$CASES/02-parser/allowed.yml" '["jobs","build","timeout-minutes"]')"
expect "02.4b lineOf a sequence item" "51" "$(yline "$CASES/02-parser/allowed.yml" '["jobs","samelevel","steps",1]')"
expect "02.4c lineOf a nested sequence item" "46" "$(yline "$CASES/02-parser/allowed.yml" '["jobs","build","steps",5,1]')"
expect "02.4d lineOf an unknown path is null, not a throw" "null" "$(yline "$CASES/02-parser/allowed.yml" '["jobs","nope"]')"
expect "02.4e lineOf the empty path is the first content line" "1" "$(yline "$CASES/02-parser/on-key.yml" '[]')"

# --- leading document marker is fine; BOM, CRLF ---
printf -- '---\na: 1\n' > "$WORK/lead.yml"
expect "02.5 one leading --- is accepted" "1" "$(jx "$(yparse "$WORK/lead.yml")" 'j.value.a')"
printf '\xef\xbb\xbfa: 1\r\nb:\r\n  - x\r\n' > "$WORK/crlf.yml"
expect "02.5b BOM and CRLF are accepted" '{"a":1,"b":["x"]}' "$(jx "$(yparse "$WORK/crlf.yml")" 'j.value')"
printf '' > "$WORK/empty.yml"
expect "02.5c empty file parses to null (the audit reports it, the reader does not guess)" "null" "$(jx "$(yparse "$WORK/empty.yml")" 'j.value')"
printf '__proto__: 1\nconstructor: 2\n' > "$WORK/proto.yml"
expect "02.5d __proto__ and constructor are plain keys, Object.prototype stays clean" '["__proto__","constructor"]|undefined' "$(jx "$(yparse "$WORK/proto.yml")" 'JSON.stringify(Object.keys(j.value)) + "|" + typeof ({}).polluted')"

# --- every other construct is an error naming the line ---
ybad anchor 2 'a: 1\nb: &SECRETNAME 2\n' SECRETNAME
ybad anchor-on-item 2 'a:\n  - &x v\n'
ybad alias 2 'a: 1\nb: *SECRETNAME\n' SECRETNAME
ybad merge-alias 1 'a: &base {b: 1}\nc:\n  <<: *base\n'
ybad tag 2 'a: 1\nb: !!str 2\n'
ybad custom-tag 2 'a: 1\nb: !SECRETNAME 2\n' SECRETNAME
ybad second-doc 2 'a: 1\n---\nb: 2\n'
ybad doc-end 2 'a: 1\n...\n'
ybad directive 1 '%%YAML 1.2\n---\na: 1\n'
ybad multiline-flow-seq 2 'a: 1\nb: [x,\n  y]\n'
ybad multiline-flow-map 1 'b: {x: 1,\n  y: 2}\n'
ybad unbalanced-flow 1 'b: [x, y\n'
ybad multiline-quoted 1 'b: "abc\n  def"\n'
ybad tab-indent 2 'a:\n\tb: 1\n'
ybad dup-key 2 'a: 1\na: 2\n'
ybad dup-key-nested 4 'x:\n  a: 1\n  b: 2\n  a: 3\n'
ybad plain-continuation 2 'a: foo\n  bar\n'
ybad complex-key 1 '? a\n: b\n'
ybad mapping-in-value 1 'a: b: c\n'
ybad bad-indent 3 'a:\n    b: 1\n  c: 2\n'
ybad junk-after-quote 1 'a: "x" y\n'
ybad junk-after-flow 1 'a: [x] y\n'
ybad flow-pair-in-seq 1 'a: [x: 1]\n'
ybad empty-flow-entry 1 'a: [x,,y]\n'
ybad block-scalar-indicator 1 'a: |2\n    x\n'
ybad nul-byte 1 'a: \000\n'
ybad unknown-escape 1 'a: "\\q"\n'
ybad alias-in-flow 1 'a: [*x]\n'

# --- depth guard: a hostile file is an error, not a crash ---
node -e 'process.stdout.write("a: " + "[".repeat(300) + "]".repeat(300) + "\n")' > "$WORK/deep-flow.yml"
R="$(yparse "$WORK/deep-flow.yml")"
expect "02.6 deeply nested flow collection fails cleanly" "false" "$(jx "$R" 'j.ok')"
node -e 'let s=""; for (let i=0;i<300;i++) s += " ".repeat(i) + "k" + i + ":\n"; process.stdout.write(s)' > "$WORK/deep-block.yml"
R="$(yparse "$WORK/deep-block.yml")"
expect "02.6b deeply nested block maps fail cleanly" "false" "$(jx "$R" 'j.ok')"

# --- through the CLI: an unsupported construct is CI-000 with the line, error severity ---
mk_repo R6 parser-cli
printf 'name: x\nenv:\n  A: &anc 1\n' > "$R6/.github/workflows/anchor.yml"
audit "$R6" --json
expect "02.7 anchor in a workflow: exit 1" "1" "$RC"
expect "02.7b finding is CI-000, severity error" "CI-000|error" "$(jx "$OUT" 'j.findings[0].id + "|" + j.findings[0].severity')"
expect "02.7c finding names the line" "3" "$(jx "$OUT" 'j.findings[0].line')"
expect "02.7d finding names the file" ".github/workflows/anchor.yml" "$(jx "$OUT" 'j.findings[0].file')"
