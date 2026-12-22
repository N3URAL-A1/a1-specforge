# Spec 061 (agent-blocked-stop-rule): every agents/*.md ends with the Block from _shared/spawn-policy.md S5.
# Sourced by run-tests.sh (uses ok, bad, plant, WORK, REPO_ROOT). No git here: the merge check runs this from a
# git archive snapshot. Every case compares exit code AND output: node exits 1 for a missing script file, so an
# exit code alone proves nothing. Planted defects are string edits of copies of the real files, one copy per case.
# Unreadable files are planted as directories, not with mode 000, so the cases also work as root.
#
# RED proof, measured 2026-12-22 (one edit of bin/check-agent-rules.cjs each, suite run, file restored):
#   judge(): duplicated line removed                     -> AR-F4a, AR-F4b, AR-F4c
#   judge(): missing line removed                        -> AR-F1, AR-F5, AR-F6
#   judge(): good = true                                 -> AR-F2, AR-F3, AR-F6, AR-F7, AR-F8, AR-F9a, AR-F9b, AR-F9c
#   judge(): endsWith with one newline before the text   -> AR-F9a
#   parseRoot(): unknown-argument throw removed          -> AR-E7a
#   parseRoot(): --root value check removed              -> AR-E7b
#   read(): catch returns ''                             -> AR-E4a, AR-E4b, AR-E6
#   markerLine(): only zero hits refused                 -> AR-E2
#   canonical(): marker order check removed              -> AR-E8
#   canonical(): empty-text check removed                -> AR-E3
#   canonical(): heading and paragraph check removed     -> AR-E9
#   agentFiles(): no-file check removed                  -> AR-E5
#   spawn-policy.md: self-check item removed             -> AR-S2

AR_CHK="$REPO_ROOT/bin/check-agent-rules.cjs"
AR_POLICY="$REPO_ROOT/_shared/spawn-policy.md"
AR_OPEN='<!-- a1-agent-rule:blocked -->'
AR_CLOSE='<!-- /a1-agent-rule:blocked -->'
AR_HEAD='## Blocked: stop and report'
# sha256 of the Block (heading, empty line, paragraph, final newline; 590 bytes), computed from the spec text
AR_SHA='1d23e9db0cf609fa170edad453acf64a1327799e134bb748be702645168ccac3'
AR_COUNT="$(ls "$REPO_ROOT"/agents/*.md | wc -l | tr -d ' ')"
AR_MARCO='agents/a1-marco-mapper.md'
AR_WALTER='agents/a1-walter-web-developer.md'

# ar_block <file>: the lines between the two marker lines
ar_block() { awk -v o="$AR_OPEN" -v c="$AR_CLOSE" '$0==c{f=0} f{print} $0==o{f=1}' "$1"; }

# ar_tree <name> -> AR_T: a copy of agents/ and spawn-policy.md
ar_tree() {
  AR_T="$WORK/$1"; a1_fx_rm_tree "$AR_T"; mkdir -p "$AR_T/_shared"
  cp -R "$REPO_ROOT/agents" "$AR_T/agents"; cp "$AR_POLICY" "$AR_T/_shared/spawn-policy.md"
}

# ar_plant <relative file> <js mutating s>: edit of one file of the current copy
ar_plant() { plant "$AR_T/$1" "$AR_T/$1" "$2"; }

ar_run() {
  AR_OUT="$(node "$AR_CHK" "$@" 2>"$WORK/ar-err")"; AR_RC=$?
  AR_ERR="$(cat "$WORK/ar-err")"
}

# ar_want <label> <rc> <exact stdout>: stderr must be empty
ar_want() {
  if [[ "$AR_RC" -eq "$2" && "$AR_OUT" == "$3" && -z "$AR_ERR" ]]; then ok "$1"
  else bad "$1 (rc=$AR_RC want=$2; out=$AR_OUT; err=$AR_ERR)"; fi
}

# ar_cannot <label> <stderr fragment>: exit 2, empty stdout, the reason on stderr
ar_cannot() {
  if [[ "$AR_RC" -eq 2 && -z "$AR_OUT" && "$AR_ERR" == *"$2"* ]]; then ok "$1"
  else bad "$1 (rc=$AR_RC want=2; out=$AR_OUT; err=$AR_ERR; wanted in err: $2)"; fi
}

# ---------- AR-S: the source text ----------
ar_opens="$(grep -cxF -- "$AR_OPEN" "$AR_POLICY")"; ar_closes="$(grep -cxF -- "$AR_CLOSE" "$AR_POLICY")"
ar_sum="$(ar_block "$AR_POLICY" | { sha256sum 2>/dev/null || shasum -a 256; } | awk '{print $1}')"
[[ "$ar_opens/$ar_closes/$ar_sum" == "1/1/$AR_SHA" ]] \
  && ok "AR-S1 each marker line once in spawn-policy.md, the text between them has the sha256 of the spec Block" \
  || bad "AR-S1 (open=$ar_opens close=$ar_closes sha=$ar_sum)"

ar_before="$(awk -v o="$AR_OPEN" '/^## Self-check before dispatch$/{f=0} /^## S5 /{f=1} $0==o{f=0} f{print}' "$AR_POLICY" | tr '\n' ' ')"
ar_items="$(awk '/^## Self-check before dispatch$/{f=1;next} /^## /{f=0} f&&/^- \[ \]/' "$AR_POLICY" | grep -c 'S5')"
ar_missing=''
for ar_s in 'not one of `agents/*.md`' 'must contain the S5 paragraph verbatim' 'Briefs of a1 agents do not repeat it'; do
  [[ "$ar_before" == *"$ar_s"* ]] || ar_missing="$ar_missing [$ar_s]"
done
[[ -z "$ar_missing" && "$ar_items" -eq 1 ]] \
  && ok "AR-S2 S5 has the brief instruction before the opening marker; exactly one self-check item names S5" \
  || bad "AR-S2 (missing:$ar_missing self-check items naming S5: $ar_items)"

# ---------- AR-R: the real tree (CI fails here when an agent file lacks or changes the Block) ----------
ar_run; ar_want "AR-R1 real tree: exit 0, count equals the shell count of agents/*.md" 0 "$AR_COUNT agent files, 0 findings"

# AR-R2 is independent of the Check: the last four lines of every file are an empty line plus the S5 text
{ echo; ar_block "$AR_POLICY"; } > "$WORK/ar-want-end"
ar_bad=''
for ar_f in "$REPO_ROOT"/agents/*.md; do
  { tail -n 4 "$ar_f" | cmp -s - "$WORK/ar-want-end" && [[ "$(grep -cxF -- "$AR_HEAD" "$ar_f")" -eq 1 ]]; } || ar_bad="$ar_bad ${ar_f##*/}"
done
[[ -z "$ar_bad" && "$AR_COUNT" -gt 0 ]] \
  && ok "AR-R2 every agents/*.md ends with an empty line plus the S5 text and has the heading once" \
  || bad "AR-R2 (files:$ar_bad)"

# ---------- AR-C, AR-F: findings on copies ----------
ar_tree ar-c0; ar_run --root "$AR_T"
ar_want "AR-C0 control: complete copy, exit 0, count equals the shell count of agents/*.md" 0 "$AR_COUNT agent files, 0 findings"

ar_tree ar-f1; ar_plant "$AR_MARCO" 's = s.slice(0, s.indexOf("\n\n## Blocked: stop and report\n")) + "\n";'
ar_run --root "$AR_T"; ar_want "AR-F1 Block removed: only that file, missing" 1 "$AR_MARCO: missing"

ar_tree ar-f2; ar_plant "$AR_MARCO" 's = s.replace("stays undone", "remains undone");'
ar_run --root "$AR_T"; ar_want "AR-F2 one word replaced: changed" 1 "$AR_MARCO: changed"

ar_tree ar-f3; ar_plant "$AR_MARCO" 's += "One more line.\n";'
ar_run --root "$AR_T"; ar_want "AR-F3 line after the Block: changed" 1 "$AR_MARCO: changed"

ar_tree ar-f4; ar_plant "$AR_MARCO" 's += s.slice(s.indexOf("\n## Blocked: stop and report\n"));'
ar_run --root "$AR_T"; ar_want "AR-F4a Block twice: duplicated" 1 "$AR_MARCO: duplicated"
ar_tree ar-f4b; ar_plant "$AR_MARCO" 's += "\n## Blocked: stop and report\n";'
ar_run --root "$AR_T"; ar_want "AR-F4b heading alone twice: duplicated" 1 "$AR_MARCO: duplicated"
ar_tree ar-f4c; ar_plant "$AR_MARCO" 's += "\nIf the permission system, a hook, a safety classifier or the sandbox refuses a tool call, stop that step.\n";'
ar_run --root "$AR_T"; ar_want "AR-F4c first sentence alone twice: duplicated" 1 "$AR_MARCO: duplicated"

ar_tree ar-f5; printf '# New agent\n' > "$AR_T/agents/a1-new-agent.md"
ar_run --root "$AR_T"; ar_want "AR-F5 new agent file without the Block: missing" 1 "agents/a1-new-agent.md: missing"

ar_tree ar-f6
ar_plant "$AR_WALTER" 's = s.replace("stays undone", "remains undone");'
ar_plant "$AR_MARCO" 's = s.slice(0, s.indexOf("\n\n## Blocked: stop and report\n")) + "\n";'
ar_run --root "$AR_T"; ar_want "AR-F6 two bad files: exactly two lines" 1 "$AR_MARCO: missing"$'\n'"$AR_WALTER: changed"

ar_tree ar-f7; ar_plant "$AR_MARCO" 's = s.replace(/\n/g, "\r\n");'
ar_run --root "$AR_T"; ar_want "AR-F7 whole file with CRLF: changed" 1 "$AR_MARCO: changed"

ar_tree ar-f8; ar_plant "_shared/spawn-policy.md" 's = s.replace("stays undone", "remains undone");'
ar_all="$(cd "$AR_T" && for f in agents/*.md; do echo "$f: changed"; done | LC_ALL=C sort)"
ar_run --root "$AR_T"; ar_want "AR-F8 one word changed in S5 only: every agent file changed ($AR_COUNT lines)" 1 "$ar_all"

ar_tree ar-f9a; ar_plant "$AR_MARCO" 's = s.replace("\n\n## Blocked: stop and report\n", "\n## Blocked: stop and report\n");'
ar_run --root "$AR_T"; ar_want "AR-F9a empty line before the Block removed: changed" 1 "$AR_MARCO: changed"
ar_tree ar-f9b; ar_plant "$AR_MARCO" 's = s.slice(0, -1);'
ar_run --root "$AR_T"; ar_want "AR-F9b final newline removed: changed" 1 "$AR_MARCO: changed"
ar_tree ar-f9c; ar_plant "$AR_MARCO" 's += "\n";'
ar_run --root "$AR_T"; ar_want "AR-F9c second final newline: changed" 1 "$AR_MARCO: changed"

# ---------- AR-E: the Check cannot judge, exit 2 ----------
ar_tree ar-e1; ar_plant "_shared/spawn-policy.md" 's = s.replace("<!-- /a1-agent-rule:blocked -->\n", "");'
ar_run --root "$AR_T"; ar_cannot "AR-E1 closing marker removed: exit 2 names the marker" "$AR_CLOSE"
ar_tree ar-e2; ar_plant "_shared/spawn-policy.md" 's += "<!-- a1-agent-rule:blocked -->\n";'
ar_run --root "$AR_T"; ar_cannot "AR-E2 opening marker twice: exit 2 names the marker" "$AR_OPEN"
ar_tree ar-e3; ar_plant "_shared/spawn-policy.md" 's = s.replace(/(<!-- a1-agent-rule:blocked -->\n)[\s\S]*?(<!-- \/a1-agent-rule:blocked -->)/, "$1$2");'
ar_run --root "$AR_T"; ar_cannot "AR-E3 nothing between the markers: exit 2" "empty canonical text"
ar_tree ar-e4a; a1_fx_rm_tree "$AR_T/_shared/spawn-policy.md"
ar_run --root "$AR_T"; ar_cannot "AR-E4a spawn-policy.md missing: exit 2" "cannot read _shared/spawn-policy.md"
ar_tree ar-e4b; a1_fx_rm_tree "$AR_T/_shared/spawn-policy.md"; mkdir "$AR_T/_shared/spawn-policy.md"
ar_run --root "$AR_T"; ar_cannot "AR-E4b a directory in place of spawn-policy.md: exit 2" "cannot read _shared/spawn-policy.md"
ar_tree ar-e5; a1_fx_rm_tree "$AR_T/agents"; mkdir "$AR_T/agents"
ar_run --root "$AR_T"; ar_cannot "AR-E5 empty agents/: exit 2" "no agent file"
ar_tree ar-e6; mkdir "$AR_T/agents/a1-x.md"
ar_run --root "$AR_T"; ar_cannot "AR-E6 directory agents/a1-x.md: exit 2 names it" "cannot read agents/a1-x.md"
ar_run --bogus; ar_cannot "AR-E7a unknown argument: exit 2" "unknown argument"
ar_run --root; ar_cannot "AR-E7b --root without a value: exit 2" "--root needs a directory"
ar_tree ar-e8; ar_plant "_shared/spawn-policy.md" 'const o = "<!-- a1-agent-rule:blocked -->", c = "<!-- /a1-agent-rule:blocked -->"; s = s.replace(o, "@@").replace(c, o).replace("@@", c);'
ar_run --root "$AR_T"; ar_cannot "AR-E8 closing marker before the opening one: exit 2" "closing marker before"
ar_tree ar-e9; ar_plant "_shared/spawn-policy.md" 's = s.replace("## Blocked: stop and report\n\n", "");'
ar_run --root "$AR_T"; ar_cannot "AR-E9 canonical text without a heading: exit 2" "heading and a paragraph"
