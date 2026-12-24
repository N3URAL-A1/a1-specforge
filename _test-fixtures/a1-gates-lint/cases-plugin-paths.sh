# Spec 062 (plugin-path-resolution): the Check bin/check-plugin-paths.cjs and its five rules.
# Sourced by run-tests.sh (uses ok, bad, plant, WORK, REPO_ROOT). No git here: the merge check runs this from a
# git archive snapshot. Every case compares exit code AND output: node exits 1 for a missing script file, so an
# exit code alone proves nothing. Planted lines are literal copies of the lines this spec removes, or string edits
# of copies of the real files, one copy per case. Unreadable files are planted as directories.
#
# PP-T, PP-R, PP-S2 and PP-X read the real tree; they were committed red before the text changed (spec 062 waves 2
# and 3). Measured 2026-12-23, one uncommitted edit of the tree each, suite run, file restored:
#   git -C <repo> diff appended to skills/a1-quick/SKILL.md      -> PP-R1 (names the file and repo_meaning), PP-R2a..e
#   one word of the Paths line changed in agents/a1-pablo-planner.md -> PP-R1, PP-S2
#   (PP-C2 and PP-D* also fail then: their base is a copy of the real tree.)
#
# RED proof, measured 2026-12-22 (one edit of bin/check-plugin-paths.cjs each, suite run, file restored). Rows with a
# date of their own were measured again for spec 066:
#   lineRules(): repo_meaning off                -> PP-D1b, PP-D1c, PP-D2a, PP-O1a, PP-O1b, PP-R2a (2026-12-23)
#   lineRules(): cli_path off                    -> PP-D3a, PP-D3b, PP-D3c, PP-D3d
#   lineRules(): home_path off                   -> PP-D1b, PP-D1c, PP-D4a, PP-D4b, PP-D4c, PP-D4d
#   lineRules(): agent_type off                  -> PP-D5a, PP-D5b, PP-D5c, PP-D5e
#   pathsLineFindings(): returns []              -> PP-C1, PP-D1a..PP-D1f, PP-O1a..PP-O1c, PP-R1 and all of PP-C2, PP-D2..D5, PP-R2 (2026-12-23)
#   (applyExemptions() "every equal line open" has no case: the one entry left is paths_line, at most one per file. Measured 2026-12-23: suite green.)
#   applyExemptions(): no stale entry            -> PP-O1c, PP-O2, PP-O3 (2026-12-23)
#   applyExemptions(): line text not compared    -> PP-O1c (2026-12-23)
#   parseRoot(): unknown-argument throw removed  -> PP-E1
#   parseRoot(): --root value check removed      -> PP-E2
#   onDisk(): catch returns ''                   -> PP-E3
#   loadTree(): no-SKILL.md check removed        -> PP-E4
#   markdownFiles(): _learning.md scanned        -> PP-C2, PP-C2b

PP_CHK="$REPO_ROOT/bin/check-plugin-paths.cjs"
# sha256 of the Paths line with its newline (514 bytes), computed from the spec text
PP_SHA='00fa39aead46e5b98730de13e08ed8f07b8137cf9409b7ab09ab6b7bd0f9eb67'
PP_CHECKLIST='skills/a1-checklist/SKILL.md'
PP_VERIFY='skills/a1-verify/SKILL.md'
PP_EXIT='skills/a1-worktree/workflows/03-exit.md'
PP_WALTER='agents/a1-walter-web-developer.md'

# pp_copy_md <dir below the repo> <tree>: the *.md files of one directory
pp_copy_md() {
  (cd "$REPO_ROOT" && find "$1" -type f -name '*.md') | while IFS= read -r pp_f; do
    mkdir -p "$2/$(dirname "$pp_f")"; cp "$REPO_ROOT/$pp_f" "$2/$pp_f"
  done
}

# pp_tree <name> -> PP_T: a copy of everything the Check scans
pp_tree() {
  PP_T="$WORK/$1"; a1_fx_rm_tree "$PP_T"; mkdir -p "$PP_T"
  cp -R "$REPO_ROOT/skills" "$REPO_ROOT/agents" "$PP_T/"
  pp_copy_md _shared "$PP_T"; pp_copy_md packs "$PP_T"
}

# pp_with_line <file>: the Paths line at the end of its Language: line, if the file does not hold it yet
pp_with_line() {
  PP_CHK="$PP_CHK" plant "$1" "$1" 'const l = require(process.env.PP_CHK).PATHS_LINE;
    if (!s.includes(l)) s = s.replace(/^Language:.*$/m, (m) => m + " " + l);'
}

# pp_mini <name> -> PP_T: four real files without a finding
pp_mini() {
  PP_T="$WORK/$1"; a1_fx_rm_tree "$PP_T"
  for pp_f in "$PP_VERIFY" "$PP_EXIT" agents/a1-diana-docs.md "$PP_CHECKLIST"; do
    mkdir -p "$PP_T/$(dirname "$pp_f")"; cp "$REPO_ROOT/$pp_f" "$PP_T/$pp_f"
  done
  pp_with_line "$PP_T/$PP_CHECKLIST"
}

pp_run() {
  PP_OUT="$(node "$PP_CHK" "$@" 2>"$WORK/pp-err")"; PP_RC=$?
  PP_ERR="$(cat "$WORK/pp-err")"
}

# pp_lineno <file> <fixed text> -> the number of the first line that holds it
pp_lineno() { grep -nF -- "$2" "$1" | head -n 1 | cut -d: -f1; }

# pp_append <file of the current copy> <text> -> PP_N: the line number of the first appended line
pp_append() {
  PP_N=$(($(wc -l < "$PP_T/$1") + 1))
  printf '%s\n' "$2" >> "$PP_T/$1"
}

# ---------- PP-S: the source text ----------
pp_sum="$(node -e 'process.stdout.write(require(process.argv[1]).PATHS_LINE + "\n")' "$PP_CHK" 2>/dev/null | { sha256sum 2>/dev/null || shasum -a 256; } | awk '{print $1}')"
[[ "$pp_sum" == "$PP_SHA" ]] && ok "PP-S1 the Paths line of the Check has the sha256 of the spec line" || bad "PP-S1 (sha=$pp_sum)"

# ---------- PP-C: a clean tree ----------
pp_mini pp-c1
pp_open_v="$PP_VERIFY:$(pp_lineno "$PP_T/$PP_VERIFY" 'Language:'): open paths_line (065)"
PP_OPEN="$pp_open_v"
PP_COUNT="$(find "$PP_T" -type f -name '*.md' | wc -l | tr -d ' ')"
pp_run --root "$PP_T"
[[ $PP_RC -eq 0 && "$PP_OUT" == "$PP_OPEN
$PP_COUNT files, 0 findings" && -z "$PP_ERR" ]] \
  && ok "PP-C1 clean tree: exit 0, the one open line, the file count of the shell" \
  || bad "PP-C1 (rc=$PP_RC out=$PP_OUT err=$PP_ERR)"

# ---------- PP-D: one planted line per rule, as a difference to the unplanted copy ----------
pp_tree pp-base
pp_with_line "$PP_T/$PP_CHECKLIST"
PP_BASE="$PP_T"
PP_FILES="$(find "$PP_BASE" -type f -name '*.md' ! -name _learning.md | wc -l | tr -d ' ')"

# pp_case <name> -> PP_T: a fresh copy of the base tree
pp_case() { PP_T="$WORK/$1"; a1_fx_rm_tree "$PP_T"; cp -R "$PP_BASE" "$PP_T"; }

# pp_new <label> <expected findings, may be empty> [<file count>]: exactly the open lines, these findings and the
# summary line; exit 1 with a finding, exit 0 without
pp_new() {
  pp_run --root "$PP_T"
  pp_n=0; pp_rc=0
  if [[ -n "$2" ]]; then pp_n="$(printf '%s\n' "$2" | wc -l | tr -d ' ')"; pp_rc=1; fi
  pp_want="$(printf '%s\n%s\n' "$PP_OPEN" "$2" | sed '/^$/d' | LC_ALL=C sort)"
  pp_got="$(printf '%s\n' "$PP_OUT" | sed '$d' | LC_ALL=C sort)"
  if [[ $PP_RC -eq $pp_rc && "$pp_got" == "$pp_want" && "${PP_OUT##*$'\n'}" == "${3:-$PP_FILES} files, $pp_n findings" && -z "$PP_ERR" ]]; then ok "$1"
  else bad "$1 (rc=$PP_RC want=$pp_rc; out=$PP_OUT; err=$PP_ERR)"; fi
}

pp_case pp-c2
pp_append skills/a1-fix/_learning.md 'git -C <repo> diff; cat >> ~/.claude/skills/a1-fix/_learning.md'
pp_new "PP-C2 an old line in a _learning.md: no finding, same file count" ''

# PP-D1: the Paths line at its place
pp_lang="$PP_CHECKLIST:$(pp_lineno "$PP_BASE/$PP_CHECKLIST" 'Language:')"
PP_JS_LINE='const l = require(process.env.PP_CHK).PATHS_LINE;'
pp_js() { PP_CHK="$PP_CHK" plant "$PP_T/$1" "$PP_T/$1" "$PP_JS_LINE $2"; }
pp_case pp-d1a; pp_js "$PP_CHECKLIST" 's = s.replace(" " + l, () => "");'
pp_new "PP-D1a Paths line removed from a skill: paths_line" "$pp_lang: paths_line"
pp_case pp-d1b; pp_js "$PP_CHECKLIST" 's = s.replace(l, () => l + " " + l);'
pp_new "PP-D1b Paths line held twice: paths_line, the second copy is read by the other rules" "$pp_lang: home_path
$pp_lang: paths_line
$pp_lang: repo_meaning"
pp_case pp-d1c; pp_js "$PP_CHECKLIST" 's = s.replace("stop and report.", "stop and tell.");'
pp_new "PP-D1c one word of the Paths line changed: paths_line" "$pp_lang: home_path
$pp_lang: paths_line
$pp_lang: repo_meaning"
pp_case pp-d1d; pp_js "$PP_CHECKLIST" 's = s.replace(l, () => l + " x");'
pp_new "PP-D1d Paths line not at the end of the line: paths_line" "$pp_lang: paths_line"
# agent form: the line below the first heading, without the empty line
pp_case pp-d1e
pp_js "$PP_WALTER" 's = s.replace(l + "\n\n", () => ""); s = s.replace(/^## .*$/m, (m) => m + "\n" + l);'
pp_new "PP-D1e agent with the Paths line below the heading: paths_line at the heading" \
  "$PP_WALTER:$(pp_lineno "$PP_T/$PP_WALTER" '## CORE PRINCIPLES'): paths_line"
pp_case pp-d1f; pp_js agents/a1-diana-docs.md 's = s.replace(/^# .*$/m, (m) => l + "\n\n" + m);'
pp_new "PP-D1f a file that is no Path user holds the line: paths_line" \
  "agents/a1-diana-docs.md:$(($(pp_lineno "$PP_T/agents/a1-diana-docs.md" '# Diana') )): paths_line"

# PP-D2: repo_meaning
pp_case pp-d2a; pp_append "$PP_CHECKLIST" 'git -C <repo> diff'
pp_new "PP-D2a <repo> as the target project: repo_meaning" "$PP_CHECKLIST:$PP_N: repo_meaning"
pp_case pp-d2b; pp_append "$PP_CHECKLIST" 'gh api repos/<owner>/<repo>/branches/main/protection'
pp_new "PP-D2b a GitHub slug <owner>/<repo>: nothing" ''

# PP-D3: cli_path
pp_case pp-d3a; pp_append "$PP_CHECKLIST" 'node _shared/a1-tools.cjs spec list'
pp_new "PP-D3a relative CLI call: cli_path" "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3b; pp_append "$PP_CHECKLIST" 'A1_TOOLS="${CLAUDE_PROJECT_DIR:-}/_shared/a1-tools.cjs"'
pp_new "PP-D3b the CLAUDE_PROJECT_DIR line of Victor: cli_path" "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3c; pp_append "$PP_CHECKLIST" 'A1_TOOLS="${A1_TOOLS:-_shared/a1-tools.cjs}"'
pp_new "PP-D3c the default line of a1-progress: cli_path" "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3d; pp_append "$PP_CHECKLIST" 'echo "$CLAUDE_PROJECT_DIR"'
pp_new "PP-D3d CLAUDE_PROJECT_DIR alone: cli_path" "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3e; pp_append "$PP_CHECKLIST" 'node <repo-name>/_shared/a1-tools.cjs worktree enter <id>'
pp_new 'PP-D3e <repo-name> in a CLI call: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3f; pp_append "$PP_CHECKLIST" 'node <project_root>/_shared/a1-tools.cjs spec list'
pp_new 'PP-D3f <project_root> in a CLI call: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3g; pp_append "$PP_CHECKLIST" 'node ./_shared/a1-tools.cjs spec list'
pp_new 'PP-D3g ./_shared: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3h; pp_append "$PP_CHECKLIST" 'node "_shared/a1-tools.cjs" spec list'
pp_new 'PP-D3h quoted relative path: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3i; pp_append "$PP_CHECKLIST" 'node  _shared/a1-tools.cjs spec list'
pp_new 'PP-D3i two spaces after node: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3j; pp_append "$PP_CHECKLIST" 'node "$PWD/_shared/a1-tools.cjs" spec list'
pp_new 'PP-D3j $PWD/_shared: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3k; pp_append "$PP_CHECKLIST" 'TOOLS=_shared/a1-tools.cjs'
pp_new 'PP-D3k another variable assigned: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3l; pp_append "$PP_CHECKLIST" 'node ~/claude-projects/a1-specforge/_shared/a1-tools.cjs spec list'
pp_new 'PP-D3l a clone below the home folder: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3m; pp_append "$PP_CHECKLIST" 'cd _shared && node a1-tools.cjs spec list'
pp_new 'PP-D3m cd into _shared, then the bare file name: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3n; pp_append "$PP_CHECKLIST" 'The shared helper lives in `<repo-name>/_shared/` of the target.'
pp_new 'PP-D3n <repo-name>/_shared/ in prose: cli_path' "$PP_CHECKLIST:$PP_N: cli_path"
pp_case pp-d3o; pp_append "$PP_CHECKLIST" 'node "<repo>/_shared/a1-tools.cjs" spec list
A1_TOOLS="<repo>/_shared/a1-tools.cjs"; node "$A1_TOOLS" spec list; node $A1_TOOLS spec list
The helper `_shared/a1-tools.cjs` runs it, as `<repo>/_shared/a1-tools.cjs` does.'
pp_new "PP-D3o the allowed spellings and prose without node: nothing" ''

# PP-D4: home_path
pp_case pp-d4a
pp_append skills/a1-fix/workflows/01-report.md 'Read `~/.claude/skills/a1-fix/templates/bug-report-template.md` and substitute:'
pp_new "PP-D4a template read below ~/.claude/skills: home_path" "skills/a1-fix/workflows/01-report.md:$PP_N: home_path"
pp_case pp-d4b; pp_append skills/a1-fix/workflows/04-verify.md 'cat >> ~/.claude/skills/a1-fix/_learning.md <<EOF'
pp_new "PP-D4b write of a _learning.md cache: home_path" "skills/a1-fix/workflows/04-verify.md:$PP_N: home_path"
pp_case pp-d4c; pp_append "$PP_CHECKLIST" 'find ${HOME}/.claude/skills -name "_learning.md" | sort'
pp_new "PP-D4c search for _learning.md below \${HOME}/.claude/skills: home_path" "$PP_CHECKLIST:$PP_N: home_path"
pp_case pp-d4d; pp_append "$PP_CHECKLIST" 'cp $HOME/.claude/agents/a1-alex-architekt.md .'
pp_new "PP-D4d agent file below \$HOME/.claude/agents: home_path" "$PP_CHECKLIST:$PP_N: home_path"
pp_case pp-d4e; pp_append "$PP_CHECKLIST" 'Use `vf-brand` (`~/.claude/skills/vf-brand`).'
pp_new "PP-D4e the path of a foreign skill: nothing" ''
pp_case pp-d4f; pp_append "$PP_CHECKLIST" 'Read /home/<user>/.claude/skills/a1-fix/templates/bug-report-template.md'
pp_new "PP-D4f absolute home prefix before /.claude/skills/a1-: home_path" "$PP_CHECKLIST:$PP_N: home_path"
pp_case pp-d4g; pp_append "$PP_CHECKLIST" 'cp /Users/someone/.claude/agents/a1-alex-architekt.md .'
pp_new "PP-D4g absolute macOS home prefix before /.claude/agents/a1-: home_path" "$PP_CHECKLIST:$PP_N: home_path"

# PP-D5: agent_type
pp_case pp-d5a; pp_append "$PP_CHECKLIST" 'Use the `Agent` tool with `subagent_type: "a1-reinhard-reviewer"`.'
pp_new "PP-D5a subagent_type without the plugin prefix: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5b; pp_append "$PP_CHECKLIST" 'Construct a follow-up brief and re-dispatch Alex with subagent_type
`a1-alex-architekt`, including the previous body.'
pp_new "PP-D5b the name on the next line: agent_type on the first one" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5c; pp_append "$PP_CHECKLIST" 'Spawn a1-specforge:a1-nobody.'
pp_new "PP-D5c a prefixed name the plugin does not ship: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5d; mkdir -p "$PP_T/skills/a1-checklist/agents"; echo 'x' > "$PP_T/skills/a1-checklist/agents/x-link.md"
pp_new "PP-D5d a new link stub: agent_type" "skills/a1-checklist/agents/x-link.md:1: agent_type" "$((PP_FILES + 1))"
pp_case pp-d5e; pp_append "$PP_CHECKLIST" 'See `agents/walter-link.md`; spawn a1-specforge:a1-<agent> as usual.'
pp_new "PP-D5e a text that names a link stub: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5f; pp_append "$PP_CHECKLIST" '| subagent_type | a1-reinhard-reviewer |'
pp_new "PP-D5f the name in a table cell: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5g; pp_append "$PP_CHECKLIST" 'Set the subagent_type of `a1-reinhard-reviewer` here.'
pp_new "PP-D5g a short word between subagent_type and the name: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"

# ---------- PP-O: the open lines ----------
# pp_exact <label> <exact stdout>: exit 1, nothing on stderr
pp_exact() {
  pp_run --root "$PP_T"
  if [[ $PP_RC -eq 1 && "$PP_OUT" == "$2" && -z "$PP_ERR" ]]; then ok "$1"
  else bad "$1 (rc=$PP_RC out=$PP_OUT err=$PP_ERR)"; fi
}

pp_mini pp-o1a; pp_append "$PP_EXIT" '   git -C <repo> fetch origin'
pp_exact "PP-O1a a <repo> git line in 03-exit.md: repo_meaning" "$PP_OPEN
$PP_EXIT:$PP_N: repo_meaning
$PP_COUNT files, 1 findings"
pp_mini pp-o1b; pp_append "$PP_EXIT" '   git -C <repo> ls-remote --heads origin <branch>'
pp_exact "PP-O1b the old ls-remote line back in 03-exit.md: no entry tolerates it" "$PP_OPEN
$PP_EXIT:$PP_N: repo_meaning
$PP_COUNT files, 1 findings"
pp_mini pp-o1c; plant "$PP_T/$PP_VERIFY" "$PP_T/$PP_VERIFY" 's = s.replace("German trigger aliases supported.", "German trigger aliases work.");'
pp_exact "PP-O1c the listed line with another text: paths_line and stale_exemption" "$PP_VERIFY:0: stale_exemption
$PP_VERIFY:$(pp_lineno "$PP_T/$PP_VERIFY" 'Language:'): paths_line
$PP_COUNT files, 2 findings"
pp_mini pp-o2; a1_fx_rm_tree "$PP_T/$(dirname "$PP_VERIFY")"
pp_exact "PP-O2 the listed file is gone: stale_exemption" "$PP_VERIFY:0: stale_exemption
$((PP_COUNT - 1)) files, 1 findings"
pp_mini pp-o3; pp_with_line "$PP_T/$PP_VERIFY"
pp_exact "PP-O3 the listed skill gets the Paths line: stale_exemption" "$PP_VERIFY:0: stale_exemption
$PP_COUNT files, 1 findings"

# ---------- PP-T: the real tree after the change of the text ----------
# PP-T2: a template named in a workflow exists below its skill; ~/.claude/templates/ is the user's own folder
pp_tpl="$(node -e '
  const fs = require("fs"), path = require("path"), root = path.join(process.argv[1], "skills");
  const bad = [], seen = [];
  for (const skill of fs.readdirSync(root)) {
    const dir = path.join(root, skill, "workflows");
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".md"))) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of text.matchAll(/([~\w.<>\/-]*?)templates\/([\w.\/-]+\.[a-z]+)/g)) {
        const [all, prefix, file] = m;
        if (prefix === "~/.claude/") continue;
        const relative = ["", "../", "<skill-dir>/"].includes(prefix);
        seen.push(skill + "/templates/" + file);
        if (!relative || !fs.existsSync(path.join(root, skill, "templates", file))) bad.push(skill + "/workflows/" + f + ": " + all);
      }
    }
  }
  const report = seen.includes("a1-fix/templates/bug-report-template.md");
  console.log((seen.length > 0) + " " + report + " " + bad.join(", "));
' "$REPO_ROOT" 2>&1)"
[[ "$pp_tpl" == "true true " ]] && ok "PP-T2 every templates/<file> of a workflow exists below its skill" || bad "PP-T2 ($pp_tpl)"

# PP-T3: an agent the plugin does not ship is marked "if installed"
pp_names="$( (cd "$REPO_ROOT" && grep -rnwiE 'dirk|dennis|felix|bernd' skills agents _shared packs --include='*.md' \
  | grep -vE '/_learning\.md:|^_shared/profiles/|^_shared/agent-lessons\.md:') )"
pp_unmarked="$(printf '%s\n' "$pp_names" | grep -v 'if installed' | cut -d: -f1,2 | tr '\n' ' ')"
[[ -n "$pp_names" && -z "${pp_unmarked// /}" ]] && ok "PP-T3 every line that names Dirk, Dennis, Felix or Bernd says if installed" || bad "PP-T3 ($pp_unmarked)"

# PP-T4: no bash block of the four learning files names ~/.claude/skills
pp_blocks=''
for pp_f in skills/a1-fix/workflows/04-verify.md _shared/retro-template.md skills/a1-evolve/workflows/04-apply.md skills/a1-evolve/workflows/01-collect.md; do
  pp_hit="$(awk '/^ *```bash$/{b=1;next} /^ *```/{b=0} b' "$REPO_ROOT/$pp_f" | grep -F '.claude/skills')"
  [[ -z "$pp_hit" && -s "$REPO_ROOT/$pp_f" ]] || pp_blocks="$pp_blocks $pp_f"
done
[[ -z "$pp_blocks" ]] && ok "PP-T4 no bash block of the four learning files names ~/.claude/skills" || bad "PP-T4 ($pp_blocks)"

# PP-T5: every prefixed name is shipped, and no link stub is left
pp_unknown=''
for pp_n in $( (cd "$REPO_ROOT" && grep -rhoE 'a1-specforge:a1-[a-z0-9]+(-[a-z0-9]+)*' skills agents _shared packs --include='*.md') | sed 's/^a1-specforge://' | LC_ALL=C sort -u); do
  [[ -f "$REPO_ROOT/agents/$pp_n.md" || -d "$REPO_ROOT/skills/$pp_n" ]] || pp_unknown="$pp_unknown $pp_n"
done
pp_stubs="$(find "$REPO_ROOT/skills" -name '*-link.md' | wc -l | tr -d ' ')"
[[ -z "$pp_unknown" && "$pp_stubs" == 0 ]] && ok "PP-T5 every a1-specforge: name is shipped and no link stub is left" || bad "PP-T5 (unknown:$pp_unknown stubs=$pp_stubs)"

pp_quick="$(grep -cF 'git -C <project_root>' "$REPO_ROOT/skills/a1-quick/SKILL.md")"
[[ "$pp_quick" == 8 ]] && ok "PP-T6 a1-quick has 8 git lines with <project_root>" || bad "PP-T6 ($pp_quick)"

# ---------- PP-R: the real tree (CI fails here on every old pattern) ----------
pp_count="$(cd "$REPO_ROOT" && find skills agents _shared packs -type f -name '*.md' ! -name _learning.md 2>/dev/null | wc -l | tr -d ' ')"
pp_run
pp_extra="$(printf '%s\n' "$PP_OUT" | sed '$d' | grep -vxF -e "$PP_OPEN")"
[[ $PP_RC -eq 0 && -z "$pp_extra" && "${PP_OUT##*$'\n'}" == "$pp_count files, 0 findings" && -z "$PP_ERR" ]] \
  && ok "PP-R1 real tree: exit 0, 0 findings, at most the one open line (065)" \
  || bad "PP-R1 (rc=$PP_RC extra=$pp_extra summary=${PP_OUT##*$'\n'} err=$PP_ERR)"

# PP-R2: one old line per rule in a copy of the real tree: exactly one finding
pp_tree pp-r2a; pp_append skills/a1-quick/SKILL.md 'git -C <repo> diff'
PP_FILES="$pp_count"
pp_new "PP-R2a git -C <repo> back in a1-quick: one repo_meaning finding" "skills/a1-quick/SKILL.md:$PP_N: repo_meaning"
pp_tree pp-r2b; pp_append skills/a1-phantom/workflows/01-check.md 'node _shared/a1-tools.cjs phantom list-tasks <plan-path>'
pp_new "PP-R2b relative CLI call back: one cli_path finding" "skills/a1-phantom/workflows/01-check.md:$PP_N: cli_path"
pp_tree pp-r2c; pp_append skills/a1-fix/workflows/01-report.md 'Read `~/.claude/skills/a1-fix/templates/bug-report-template.md` and substitute:'
pp_new "PP-R2c home template read back: one home_path finding" "skills/a1-fix/workflows/01-report.md:$PP_N: home_path"
pp_tree pp-r2d; pp_append skills/a1-pr-review/workflows/02-review.md 'Use the `Agent` tool with `subagent_type: "a1-reinhard-reviewer"`.'
pp_new "PP-R2d short agent type back: one agent_type finding" "skills/a1-pr-review/workflows/02-review.md:$PP_N: agent_type"
pp_tree pp-r2e; pp_js skills/a1-plan/SKILL.md 's = s.replace(" " + l, () => "");'
pp_new "PP-R2e Paths line removed from a1-plan: one paths_line finding" \
  "skills/a1-plan/SKILL.md:$(pp_lineno "$PP_T/skills/a1-plan/SKILL.md" 'Language:'): paths_line"
pp_tree pp-r2f; pp_append skills/a1-worktree/SKILL.md 'node <repo-name>/_shared/a1-tools.cjs worktree enter <id>'
pp_new "PP-R2f the worktree CLI call below <repo-name>: one cli_path finding" "skills/a1-worktree/SKILL.md:$PP_N: cli_path"

# PP-W: the end state of 03-exit.md: no git -C <repo> line, no override in a1-worktree/SKILL.md, the retro goes to
# the learning store only. The text of the remote delete lines is not pinned (they may move to a helper).
pp_end_state() { # pp_end_state <tree> -> 0 when the tree is in the end state
  pp_old="$(grep -cF -- 'git -C <repo> ' "$1/$PP_EXIT")"
  pp_over="$(grep -cF -- 'the `repo` placeholder means' "$1/skills/a1-worktree/SKILL.md")"
  pp_cache="$(grep -cF -- 'dev cache' "$1/$PP_EXIT")"
  [[ "$pp_old" == 0 && "$pp_over" == 0 && "$pp_cache" == 0 ]]
}
pp_state() { printf 'old=%s override=%s cache=%s' "$pp_old" "$pp_over" "$pp_cache"; }
pp_end_state "$REPO_ROOT" && ok "PP-W1 03-exit.md has no git -C <repo> line and names the learning store, SKILL.md holds no override" \
  || bad "PP-W1 ($(pp_state))"
pp_tree pp-w2; pp_append "$PP_EXIT" '   git -C <repo> push origin --delete <branch>'
pp_end_state "$PP_T" && bad "PP-W2 (a git -C <repo> line came back, still accepted: $(pp_state))" \
  || ok "PP-W2 a git -C <repo> line back in 03-exit.md: the pin fails"
pp_tree pp-w3
pp_append skills/a1-worktree/SKILL.md 'Override: in the two `git -C` lines the `repo` placeholder means `<project_root>`.'
pp_end_state "$PP_T" && bad "PP-W3 (the override came back, still accepted: $(pp_state))" \
  || ok "PP-W3 the override back in SKILL.md: the pin fails"

# PP-W4: Step 4.5 binds <project_root> to the registry entry, above its first command block
pp_bound() { # pp_bound <tree> -> 0 when the binding sentence stands there
  pp_head="$(awk '/^## /{f=/^## Step 4\.5 /} f && /^ *```bash$/{exit} f' "$1/$PP_EXIT")"
  [[ "$pp_head" == *'`<project_root>` here is the `repo_root` of this registry entry, as `worktree status <id>` prints it'* \
    && "$pp_head" == *'never the current directory and never the a1-specforge install'* ]]
}
pp_bound "$REPO_ROOT" && ok "PP-W4 Step 4.5 binds <project_root> to the repo_root of the registry entry" \
  || bad "PP-W4 (binding sentence missing above the first command block of Step 4.5)"
pp_tree pp-w5; plant "$PP_T/$PP_EXIT" "$PP_T/$PP_EXIT" 's = s.replace("here is the `repo_root` of this registry entry", "is the project");'
pp_bound "$PP_T" && bad "PP-W5 (binding sentence removed, still accepted)" \
  || ok "PP-W5 the binding sentence removed from Step 4.5: the pin fails"

# PP-S2: independent of the Check: the line stands once in the 18 skills and 12 agents of the spec, nowhere else
pp_line="$(node -e 'process.stdout.write(require(process.argv[1]).PATHS_LINE)' "$PP_CHK" 2>/dev/null)"
pp_want_files=''
for pp_s in analyze checklist constitution evolve execute fix modernize new-feature new-project phantom plan pr-review progress quick reconcile roadmap ux-studio worktree; do
  pp_want_files="$pp_want_files skills/a1-$pp_s/SKILL.md"
done
for pp_s in adam-auditor erik-executor falk-fault-finder pablo-planner reinhard-reviewer rene-requirement-engineer rico-researcher samuel-security theo-test-engineer victor-verifier vincente-vibe-optimizer walter-web-developer; do
  pp_want_files="$pp_want_files agents/a1-$pp_s.md"
done
pp_wrong=''
for pp_f in $pp_want_files; do
  [[ -n "$pp_line" && "$(grep -cF -- "$pp_line" "$REPO_ROOT/$pp_f")" == 1 ]] || pp_wrong="$pp_wrong $pp_f"
  case "$pp_f" in
    skills/*) pp_l="$(grep -m1 '^Language:' "$REPO_ROOT/$pp_f")"; [[ "$pp_l" == *" $pp_line" ]] || pp_wrong="$pp_wrong $pp_f(end)" ;;
  esac
done
pp_holders="$( [[ -n "$pp_line" ]] && (cd "$REPO_ROOT" && grep -rlF --include='*.md' -- "$pp_line" skills agents _shared packs) | wc -l | tr -d ' ')"
[[ -z "$pp_wrong" && "$pp_holders" == 30 ]] \
  && ok "PP-S2 the Paths line once in 18 SKILL.md (end of the Language: line) and 12 agents, in no other file" \
  || bad "PP-S2 (holders=$pp_holders wrong:$pp_wrong)"

# ---------- PP-X: the commands of the instruction files, run outside the clone (spec FR-010 a) ----------
PP_COPY="$WORK/pp-x-plugin"
mkdir -p "$PP_COPY" "$WORK/pp-x-cwd/.a1/phases/probe"
cp -R "$REPO_ROOT/_shared" "$REPO_ROOT/skills" "$REPO_ROOT/agents" "$PP_COPY/"
printf '%s\n' '# Plan' '' '## Wave 1' '' '- [x] Task one - README.md' > "$WORK/pp-x-cwd/.a1/phases/probe/PLAN.md"
PP_PHYS="$(cd -P "$PP_COPY" && pwd)"
PP_SCAN="$PP_COPY/skills/a1-progress/workflows/01-scan.md"
# the command lines as they stand in the two files
pp_c1="$(grep -m1 -E '^node <repo>/_shared/a1-tools\.cjs phantom check ' "$PP_COPY/agents/a1-victor-verifier.md")"
pp_c2="$(grep -m1 -E '^node <repo>/_shared/a1-tools\.cjs code-scope list' "$PP_SCAN")"
pp_c3="$(grep -m1 '^A1_TOOLS=' "$PP_SCAN"); $(grep -m1 -oE 'node "\$A1_TOOLS" vault status --json' "$PP_SCAN")"

# pp_line_of <file> -> the Paths line in it, with the variable replaced by the copy path
pp_line_of() { grep -m1 -oF -- "$pp_line" "$1" >/dev/null && printf '%s' "${pp_line//'${CLAUDE_PLUGIN_ROOT}'/$PP_COPY}"; }
# pp_install_of <line> -> the path the line gives for <repo>
pp_install_of() { printf '%s' "$1" | sed -n 's/.*a1-specforge install: `\([^`]*\)`.*/\1/p'; }

# pp_in <dir> <command> -> output and exit code, without the CLAUDE_* and vault variables
pp_in() {
  (cd "$1" && env -u CLAUDE_PLUGIN_ROOT -u CLAUDE_SKILL_DIR -u CLAUDE_PROJECT_DIR -u A1_VAULT_ROOT bash -c "$2" 2>&1; echo "rc=$?")
}

# pp_reach <install path> <cwd> -> PP_FAIL: empty when each command reaches the CLI of the copy
pp_reach() {
  PP_FAIL=''
  [[ -n "$1" && -n "$pp_c1" && -n "$pp_c2" && "$pp_c3" == *'vault status'* ]] || { PP_FAIL="no path or command (path=$1)"; return; }
  for pp_cmd in "$pp_c1" "$pp_c2" "$pp_c3"; do
    pp_cmd="${pp_cmd//<phase>/probe}"
    pp_o="$(pp_in "$2" "${pp_cmd//<repo>/$1}")"
    pp_d="${pp_cmd//<repo>/$PP_COPY}"; pp_d="$(pp_in "$2" "$pp_d")"
    pp_o="${pp_o//$PP_PHYS/$PP_COPY}"
    [[ "$pp_o" != *'Cannot find module'* && "$pp_o" == "$pp_d" ]] || PP_FAIL="$PP_FAIL [$pp_cmd -> $pp_o]"
  done
  pp_o="$(pp_in "$2" "node '$1/_shared/a1-tools.cjs' phantom list-tasks '$WORK/pp-x-cwd/.a1/phases/probe/PLAN.md'")"
  [[ "$pp_o" == *'rc=0' && "$pp_o" != *'Cannot find module'* ]] || PP_FAIL="$PP_FAIL [list-tasks -> $pp_o]"
}

pp_i1="$(pp_install_of "$(pp_line_of "$PP_COPY/skills/a1-progress/SKILL.md")")"
pp_i2="$(pp_install_of "$(pp_line_of "$PP_COPY/agents/a1-victor-verifier.md")")"
pp_reach "$pp_i1" "$WORK/pp-x-cwd"
[[ -z "$PP_FAIL" && "$pp_i1" == "$PP_COPY" && "$pp_i2" == "$PP_COPY" && "$PP_COPY" != *a1-specforge* ]] \
  && ok "PP-X1 variable replaced: the commands of 01-scan.md and Victor reach the CLI of the copy outside the clone" \
  || bad "PP-X1 (skill=$pp_i1 agent=$pp_i2 copy=$PP_COPY; $PP_FAIL)"

# the fallback command as it stands in the line
pp_fb="$(printf '%s' "$pp_line" | sed -n 's/.*use the output of `\([^`]*\)`.*/\1/p')"
mkdir -p "$WORK/pp-x-home/.claude/skills" "$WORK/pp-x-real/.claude/skills/_shared"
ln -s "$PP_COPY/_shared" "$WORK/pp-x-home/.claude/skills/_shared"
pp_i3="$( [[ -n "$pp_fb" ]] && grep -qF -- "$pp_line" "$PP_COPY/skills/a1-progress/SKILL.md" && cd "$WORK/pp-x-cwd" && HOME="$WORK/pp-x-home" bash -c "$pp_fb")"
pp_reach "$pp_i3" "$WORK/pp-x-cwd"
[[ -z "$PP_FAIL" && "$pp_i3" == "$PP_PHYS" ]] \
  && ok "PP-X2 symlink layout: the fallback of the line prints the real path of the copy and the commands run" \
  || bad "PP-X2 (fallback=$pp_fb printed=$pp_i3 want=$PP_PHYS; $PP_FAIL)"

pp_i4="$( [[ -n "$pp_fb" ]] && HOME="$WORK/pp-x-real" bash -c "$pp_fb")"
[[ -n "$pp_i4" && ! -f "$pp_i4/_shared/a1-tools.cjs" ]] \
  && ok "PP-X3 _shared as a real directory: the fallback path holds no CLI, so the line says stop and report" \
  || bad "PP-X3 (printed=$pp_i4)"

# PP-X4: the current directory is a second copy with its own CLI
mkdir -p "$WORK/pp-x-second/_shared" "$WORK/pp-x-second/.a1/phases/probe"
echo 'console.log("PP-SECOND-COPY")' > "$WORK/pp-x-second/_shared/a1-tools.cjs"
cp "$WORK/pp-x-cwd/.a1/phases/probe/PLAN.md" "$WORK/pp-x-second/.a1/phases/probe/PLAN.md"
pp_out4=''
for pp_cmd in "$pp_c1" "$pp_c2" "$pp_c3"; do
  pp_cmd="${pp_cmd//<phase>/probe}"
  pp_out4="$pp_out4$(pp_in "$WORK/pp-x-second" "${pp_cmd//<repo>/$pp_i1}")"
done
[[ -n "$pp_i1" && -n "$pp_c1" && "$pp_out4" != *PP-SECOND-COPY* && "$pp_out4" != *'Cannot find module'* ]] \
  && ok "PP-X4 inside a second copy the call still runs the CLI of the install" \
  || bad "PP-X4 (install=$pp_i1 out=$pp_out4)"

# ---------- PP-E: cannot judge ----------
# pp_cannot <label> <stderr fragment>: exit 2, empty stdout, the reason on stderr
pp_cannot() {
  if [[ $PP_RC -eq 2 && -z "$PP_OUT" && "$PP_ERR" == "check-plugin-paths: "*"$2"* ]]; then ok "$1"
  else bad "$1 (rc=$PP_RC out=$PP_OUT err=$PP_ERR; wanted in err: $2)"; fi
}
pp_run --bogus; pp_cannot "PP-E1 unknown argument" 'unknown argument: --bogus'
pp_run --root; pp_cannot "PP-E2 --root without a value" '--root needs a directory'
pp_mini pp-e3; mkdir "$PP_T/agents/a1-x.md"
pp_run --root "$PP_T"; pp_cannot "PP-E3 a directory named like a file" 'cannot read agents/a1-x.md'
pp_mini pp-e4; a1_fx_rm_tree "$PP_T/skills"; mkdir -p "$PP_T/skills"
pp_run --root "$PP_T"; pp_cannot "PP-E4 a tree without SKILL.md" 'no SKILL.md'
