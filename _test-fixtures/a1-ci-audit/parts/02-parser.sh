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

# --- Fix round A (pre-push review): the reader never keeps as a plain scalar what YAML reads as a mapping,
# a sequence or an error. Expectations are YAML 1.2 semantics; the corpus behind them was diffed against
# the `yaml` npm package (1.2, failsafe schema, uniqueKeys) with 0 differences: a tab after a key colon
# is a separator, everything the reader cannot read exactly is CI-000 with the line.
# RED proof: in keySplit() of ci-yaml.cjs revert the separator class `[ \t]+` to ` +` -> 02.8a-e red;
# drop the `s` flag of the key regex -> 02.8h red; revert plainStart()/the `:[` check -> 02.9 flow cases red.
yval() { jx "$(yparse "$1")" "$2"; }
printf 'on:\n  pull_request:\t{}\n' > "$WORK/tab-colon.yml"
expect "02.8a tab after a key colon is a separator: pull_request is a mapping" '{"on":{"pull_request":{}}}' "$(yval "$WORK/tab-colon.yml" 'j.value')"
printf 'on:\n  pull_request :\t{}\n' > "$WORK/tab-colon2.yml"
expect "02.8b space before and tab after the colon" '{"on":{"pull_request":{}}}' "$(yval "$WORK/tab-colon2.yml" 'j.value')"
printf 'a:\t1\nb :\t\tx\n"c":\ty\n'"'d'"':\tz\n' > "$WORK/tab-colon3.yml"
expect "02.8c tab separator after plain and quoted keys" '{"a":1,"b":"x","c":"y","d":"z"}' "$(yval "$WORK/tab-colon3.yml" 'j.value')"
printf 'on:\n  push:\n    branches:\t[main]\n' > "$WORK/tab-colon4.yml"
expect "02.8d tab then a flow list" '{"on":{"push":{"branches":["main"]}}}' "$(yval "$WORK/tab-colon4.yml" 'j.value')"
printf 'a: {b:\t1, c :\t[x,\ty]}\n' > "$WORK/tab-flow.yml"
expect "02.8e tabs between flow tokens" '{"a":{"b":1,"c":["x","y"]}}' "$(yval "$WORK/tab-flow.yml" 'j.value')"
printf 'on: {pull_request:\t[], push: 1}\n' > "$WORK/tab-flow2.yml"
expect "02.8g flow key, tab, flow list: the tab is a separator (YAML 1.2)" '{"on":{"pull_request":[],"push":1}}' "$(yval "$WORK/tab-flow2.yml" 'j.value')"
printf 'o:\n  k:\t{a: 1}\n- x\n' > "$WORK/tab-then-bad.yml"
expect "02.8f a tab-separated mapping followed by junk still fails" "false" "$(yval "$WORK/tab-then-bad.yml" 'j.ok')"
printf 'a: x\xe2\x80\xa8y\n' > "$WORK/u2028.yml"
expect "02.8h U+2028 inside a value does not turn the mapping into a scalar" 'true' "$(yval "$WORK/u2028.yml" 'j.value.a === "x\u2028y"')"
printf 'a: 0x1F\nb: 1e3\nc: 010\nd: "<<"\n' > "$WORK/nums.yml"
expect "02.8i hex, exponent and leading-zero numbers read like YAML 1.2; a quoted << is a plain string" '{"a":31,"b":1000,"c":10,"d":"<<"}' "$(yval "$WORK/nums.yml" 'j.value')"
printf "a:\n  '<<': 1\n" > "$WORK/quoted-merge.yml"
expect "02.8j a quoted <<  key is an ordinary key" '{"a":{"<<":1}}' "$(yval "$WORK/quoted-merge.yml" 'j.value')"

ybad flow-glued-seq 1 'on: {pull_request:[], push: {branches: [main]}}\n'
ybad flow-glued-map 1 'o: {k:{a: 1}}\n'
ybad flow-glued-in-seq 1 'o: [k:[x]]\n'
ybad dash-tab 2 'a:\n  -\tx\n'
ybad dash-space-tab 2 'a:\n  - \tx\n'
ybad dash-tab-map 2 'a:\n  -\tb: 1\n'
ybad seq-in-value 1 'a: - x\n'
ybad seq-in-value-bare 1 'a: -\n'
ybad seq-in-value-tab 1 'a:\t- x\n'
ybad seq-in-flow-map 1 'a: {b: - x}\n'
ybad seq-in-flow-seq 1 'a: [- x]\n'
ybad dash-in-flow-seq 1 'a: [-]\n'
ybad complex-key-in-flow-seq 1 'a: [? x]\n'
ybad complex-key-in-flow-map 1 'a: {? x: y}\n'
ybad complex-key-tab 1 '?\ta\n:\tb\n'
ybad at-value 1 'a: @x\n'
ybad backtick-value 1 'a: `x\n'
ybad percent-value 1 'a: %%x\n'
ybad bracket-value 1 'a: ]\n'
ybad brace-value 1 'a: }\n'
ybad comma-value 1 'a: ,x\n'
ybad percent-key-later 2 'a: 1\n%%b: 2\n'
ybad percent-key-nested 2 'a:\n  %%b: 1\n'
ybad at-key 1 '@a: 1\n'
ybad block-char-in-flow 1 'o: {k: |}\n'
ybad block-char-in-flow-seq 1 'o: [>x]\n'
ybad block-char-key 1 '|x: 1\n'
ybad merge-block 2 'a: 1\n<<: {b: 2}\n'
ybad merge-nested 2 'c:\n  <<: {b: 1}\n  d: 2\n'
ybad merge-flow 1 'c: {<<: {b: 1}, d: 2}\n'
ybad tab-mapping-in-value 1 'a: x:\ty\n'
ybad tab-mapping-in-flow-seq 1 'a: [x:\t1]\n'
ybad control-char 2 'a: 1\nb: x\001y\n'
ybad vtab-char 1 'a: x\013y\n'
ybad del-char 1 'a: x\177y\n'
ybad bom-inside 2 'a: 1\n\xef\xbb\xbfb: 2\n'
ybad lone-cr 1 'a: x\rb\n'

# --- through the CLI: the two review repros are no longer exit 0 / clean ---
mk_repo R8 tab-cli
printf 'name: x\non:\n  pull_request:\t{}\njobs:\n  b:\n    runs-on: x\n    timeout-minutes: 5\n    steps: []\n' > "$R8/.github/workflows/tab.yml"
audit "$R8" --json
expect "02.9 tab after the key colon: the PR trigger is seen (CI-002 reported), not a silent clean exit 0" "1|findings|CI-002" "$RC|$(jx "$OUT" 'j.status')|$(jx "$OUT" 'j.findings.map(f => f.id).join(",")')"
printf 'name: x\non: {pull_request:[], push: {branches: [main]}}\njobs: {}\n' > "$R8/.github/workflows/tab.yml"
audit "$R8" --json
expect "02.9b flow key glued to a flow indicator: CI-000 on line 2, exit 1" "1|CI-000|2" "$RC|$(jx "$OUT" 'j.findings[0].id')|$(jx "$OUT" 'j.findings[0].line')"

# --- Fix round 3: YAML whitespace is space and tab only; Unicode spaces are content (characters built with printf escapes) ---
yval() { printf "$1" > "$WORK/yv.yml"; R="$(yparse "$WORK/yv.yml")"; }
yval 'a: true\xc2\xa0\n'
expect "02.10 NBSP after true: the value is the string, not the boolean (YAML keeps U+00A0)" '"true "' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: true\xe3\x80\x80\n'
expect "02.10b U+3000 after true: string" '"true　"' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: true\xe2\x80\xa8\n'
expect "02.10c U+2028 after true: string" '"true "' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: true \t\n'
expect "02.10d space and tab after true are trimmed: boolean" 'true' "$(jx "$R" 'j.value.a')"
yval 'a: x\xc2\xa0#y\n'
expect "02.10e NBSP before # does not start a comment" '"x #y"' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: [true\xc2\xa0, b]\n'
expect "02.10f flow item with trailing NBSP stays a string" '["true ","b"]' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a\xc2\xa0: 1\n'
expect "02.10g key with trailing NBSP keeps it" '["a "]' "$(jx "$R" 'JSON.stringify(Object.keys(j.value))')"
yval 'a: 1\n\xc2\xa0\nb: 2\n'
expect "02.10h a line holding only NBSP is content, not blank: parse fails (never skipped)" 'false' "$(jx "$R" 'j.ok')"
yval 'a: |+\n  x\n'
expect "02.11 keep chomping at EOF: exactly one newline" '"x\n"' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: |+\n  x\n\n'
expect "02.11b keep chomping with one trailing blank line at EOF" '"x\n\n"' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: |+\n  x\n\nb: 1\n'
expect "02.11c keep chomping before another key (unchanged)" '"x\n\n"' "$(jx "$R" 'JSON.stringify(j.value.a)')"
yval 'a: 1\n\t# a tab-indented comment\nb: 2\n'
expect "02.12 tab-indented comment-only line is ignored" '{"a":1,"b":2}' "$(jx "$R" 'JSON.stringify(j.value)')"
expect "02.12b the tab-indented comment is collected with its line" '[2|a tab-indented comment]' "[$(jx "$R" 'j.comments.map(c => c.line + "|" + c.text).join(",")')]"
ybad tab-then-content 2 'a: 1\n\tb: 2\n'
# RED proof: ytrim() of ci-yaml.cjs back to String.trim(): 02.10, 10b, 10c, 10f, 10g red; stripComment `[ \t]` back to `\s`: 10e red.
