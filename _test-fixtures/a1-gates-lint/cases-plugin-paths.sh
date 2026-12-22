# Spec 062 (plugin-path-resolution): the Check bin/check-plugin-paths.cjs and its five rules.
# Sourced by run-tests.sh (uses ok, bad, plant, WORK, REPO_ROOT). No git here: the merge check runs this from a
# git archive snapshot. Every case compares exit code AND output: node exits 1 for a missing script file, so an
# exit code alone proves nothing. Planted lines are literal copies of the lines this spec removes, or string edits
# of copies of the real files, one copy per case. Unreadable files are planted as directories.
#
# RED proof, measured 2026-12-22 (one edit of bin/check-plugin-paths.cjs each, suite run, file restored):
#   lineRules(): repo_meaning off                -> PP-C1, PP-D1b, PP-D1c, PP-D2a, PP-O1a, PP-O1b, PP-O2, PP-O3
#   lineRules(): cli_path off                    -> PP-D3a, PP-D3b, PP-D3c, PP-D3d
#   lineRules(): home_path off                   -> PP-D1b, PP-D1c, PP-D4a, PP-D4b, PP-D4c, PP-D4d
#   lineRules(): agent_type off                  -> PP-D5a, PP-D5b, PP-D5c, PP-D5e
#   pathsLineFindings(): returns []              -> PP-C1, PP-D1a..PP-D1f, PP-O1a, PP-O1b, PP-O2
#   applyExemptions(): every equal line open     -> PP-O1b
#   applyExemptions(): no stale entry            -> PP-O2, PP-O3
#   applyExemptions(): line text not compared    -> PP-O1c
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
pp_open_1="$PP_EXIT:$(pp_lineno "$PP_T/$PP_EXIT" 'ls-remote --heads origin'): open repo_meaning (066)"
pp_open_2="$PP_EXIT:$(pp_lineno "$PP_T/$PP_EXIT" 'push origin --delete'): open repo_meaning (066)"
PP_OPEN="$pp_open_v
$pp_open_1
$pp_open_2"
PP_COUNT="$(find "$PP_T" -type f -name '*.md' | wc -l | tr -d ' ')"
pp_run --root "$PP_T"
[[ $PP_RC -eq 0 && "$PP_OUT" == "$PP_OPEN
$PP_COUNT files, 0 findings" && -z "$PP_ERR" ]] \
  && ok "PP-C1 clean tree: exit 0, the three open lines, the file count of the shell" \
  || bad "PP-C1 (rc=$PP_RC out=$PP_OUT err=$PP_ERR)"

# ---------- PP-D: one planted line per rule, as a difference to the unplanted copy ----------
pp_tree pp-base
pp_with_line "$PP_T/$PP_CHECKLIST"
PP_BASE="$PP_T"
pp_run --root "$PP_BASE"
PP_BASE_RC=$PP_RC
printf '%s\n' "$PP_OUT" | sed '$d' | LC_ALL=C sort > "$WORK/pp-base.out"
PP_BASE_SUM="${PP_OUT##*$'\n'}"

# pp_case <name> -> PP_T: a fresh copy of the base tree
pp_case() { PP_T="$WORK/$1"; a1_fx_rm_tree "$PP_T"; cp -R "$PP_BASE" "$PP_T"; }

# pp_new <label> <expected new lines, may be empty>: nothing else appears or disappears
pp_new() {
  pp_run --root "$PP_T"
  printf '%s\n' "$PP_OUT" | sed '$d' | LC_ALL=C sort > "$WORK/pp-case.out"
  pp_add="$(LC_ALL=C comm -13 "$WORK/pp-base.out" "$WORK/pp-case.out")"
  pp_gone="$(LC_ALL=C comm -23 "$WORK/pp-base.out" "$WORK/pp-case.out")"
  pp_want="$(printf '%s' "$2" | LC_ALL=C sort)"
  pp_rc=1; [[ -n "$2" ]] || pp_rc=$PP_BASE_RC
  if [[ $PP_RC -eq $pp_rc && "$pp_add" == "$pp_want" && -z "$pp_gone" && "$PP_OUT" == *" findings" && -z "$PP_ERR" ]]; then ok "$1"
  else bad "$1 (rc=$PP_RC want=$pp_rc; new=$pp_add; gone=$pp_gone; err=$PP_ERR)"; fi
}

pp_case pp-c2
pp_append skills/a1-fix/_learning.md 'git -C <repo> diff; cat >> ~/.claude/skills/a1-fix/_learning.md'
pp_new "PP-C2 an old line in a _learning.md: no new finding, same file count" ''
[[ "${PP_OUT##*$'\n'}" == "$PP_BASE_SUM" ]] && ok "PP-C2b the summary line is unchanged" || bad "PP-C2b (${PP_OUT##*$'\n'} != $PP_BASE_SUM)"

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
pp_head="$(pp_lineno "$PP_T/$PP_WALTER" '## CORE PRINCIPLES')"
pp_run --root "$PP_T"
[[ $PP_RC -eq 1 && "$PP_OUT" == *"$PP_WALTER:$pp_head: paths_line"* && -z "$PP_ERR" ]] \
  && ok "PP-D1e agent with the Paths line below the heading: paths_line at the heading" \
  || bad "PP-D1e (rc=$PP_RC head=$pp_head out=$(printf '%s' "$PP_OUT" | grep -F "$PP_WALTER") err=$PP_ERR)"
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

# PP-D5: agent_type
pp_case pp-d5a; pp_append "$PP_CHECKLIST" 'Use the `Agent` tool with `subagent_type: "a1-reinhard-reviewer"`.'
pp_new "PP-D5a subagent_type without the plugin prefix: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5b; pp_append "$PP_CHECKLIST" 'Construct a follow-up brief and re-dispatch Alex with subagent_type
`a1-alex-architekt`, including the previous body.'
pp_new "PP-D5b the name on the next line: agent_type on the first one" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5c; pp_append "$PP_CHECKLIST" 'Spawn a1-specforge:a1-nobody.'
pp_new "PP-D5c a prefixed name the plugin does not ship: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"
pp_case pp-d5d; mkdir -p "$PP_T/skills/a1-checklist/agents"; echo 'x' > "$PP_T/skills/a1-checklist/agents/x-link.md"
pp_new "PP-D5d a new link stub: agent_type" "skills/a1-checklist/agents/x-link.md:1: agent_type"
pp_case pp-d5e; pp_append "$PP_CHECKLIST" 'See `agents/walter-link.md`; spawn a1-specforge:a1-<agent> as usual.'
pp_new "PP-D5e a text that names a link stub: agent_type" "$PP_CHECKLIST:$PP_N: agent_type"

# ---------- PP-O: the open lines ----------
# pp_exact <label> <exact stdout>: exit 1, nothing on stderr
pp_exact() {
  pp_run --root "$PP_T"
  if [[ $PP_RC -eq 1 && "$PP_OUT" == "$2" && -z "$PP_ERR" ]]; then ok "$1"
  else bad "$1 (rc=$PP_RC out=$PP_OUT err=$PP_ERR)"; fi
}

pp_mini pp-o1a; pp_append "$PP_EXIT" '   git -C <repo> fetch origin'
pp_exact "PP-O1a a third <repo> git line in 03-exit.md: that line only" "$PP_OPEN
$PP_EXIT:$PP_N: repo_meaning
$PP_COUNT files, 1 findings"
pp_mini pp-o1b; pp_append "$PP_EXIT" '   git -C <repo> ls-remote --heads origin <branch>'
pp_exact "PP-O1b a second copy of a listed line: one entry tolerates one line" "$PP_OPEN
$PP_EXIT:$PP_N: repo_meaning
$PP_COUNT files, 1 findings"
pp_mini pp-o1c; plant "$PP_T/$PP_EXIT" "$PP_T/$PP_EXIT" 's = s.replace("worktree list --status=active", () => "worktree list --status=active; git -C <repo> fetch");'
pp_exact "PP-O1c another <repo> line above the listed ones: only that line, the listed ones stay open" "$pp_open_v
$PP_EXIT:$(pp_lineno "$PP_T/$PP_EXIT" 'worktree list --status=active'): repo_meaning
$pp_open_1
$pp_open_2
$PP_COUNT files, 1 findings"
pp_mini pp-o2; plant "$PP_T/$PP_EXIT" "$PP_T/$PP_EXIT" 's = s.replace("git -C <repo> ls-remote", "git -C <project_root> ls-remote");'
pp_exact "PP-O2 one listed line corrected: stale_exemption" "$pp_open_v
$PP_EXIT:0: stale_exemption
$pp_open_2
$PP_COUNT files, 1 findings"
pp_mini pp-o3; pp_with_line "$PP_T/$PP_VERIFY"
pp_exact "PP-O3 the listed skill gets the Paths line: stale_exemption" "$PP_VERIFY:0: stale_exemption
$pp_open_1
$pp_open_2
$PP_COUNT files, 1 findings"

# ---------- PP-T: the real tree after the change of the text ----------
node "$PP_CHK" >"$WORK/pp-real.out" 2>"$WORK/pp-real.err"; pp_real_rc=$?
for pp_rule in repo_meaning cli_path home_path agent_type; do
  pp_hits="$(grep -E ": $pp_rule$" "$WORK/pp-real.out")"
  [[ ( $pp_real_rc -eq 0 || $pp_real_rc -eq 1 ) && "$(tail -n 1 "$WORK/pp-real.out")" == *" findings" && -z "$pp_hits" ]] \
    && ok "PP-T1 $pp_rule real tree: 0 findings" || bad "PP-T1 $pp_rule (rc=$pp_real_rc; $pp_hits)"
done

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
