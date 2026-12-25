# Part 01 — golden baseline (spec 006-specforge-kritis-profile, FR-008, SC-002).
#
# Three guards:
#   G  the 12 CLI scenarios equal their goldens from GOLDEN_COMMIT (SC-002:
#      no-profile behaviour of every touched CLI path stays byte-identical).
#   I  the call-site inventory recomputes the 30-subcommand grep (22 at plan
#      time + the 7 `profile` call sites Wave 8 wires in; spec 033 added
#      `verify map check`, a Phase 6 report-only step; a1-evolve 2026-12-03 added
#      `phantom check`, same kind) and asserts
#      set equality plus the exact count 22 (= 11 covered + 11 excluded).
#   P  every golden prompt file, stripped of `a1-profile:kritis` blocks,
#      equals its golden copy (prompts.allowed-diff lists the one exception).
#
# RED proof (quoted in STATUS.md / the wave report, run for real, not just
# asserted): mutation 1 — insert one line OUTSIDE a block in a copy of
# 02-specify.md turns its P case red. Mutation 2 — change `spec
# update-status`'s stdout wording on a git-archive snapshot turns the G
# spec-update-status case(s) red. Neither mutation is applied to the live
# tree by this part; both are exercised against throwaway copies inside a
# temp dir, so this part is self-proving without touching production code.

unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID

GOLDEN="$HERE/golden"
# shellcheck source=../golden/scenarios.sh
source "$GOLDEN/scenarios.sh"

# ---------- G: scenario count, then the 12 CLI scenarios ----------
# Count assert beside the equality asserts below (contract item 2): a
# scenario silently dropped from G_SCENARIOS must not go unnoticed just
# because every remaining scenario still compares equal.
if [[ "${#G_SCENARIOS[@]}" -eq 12 ]]; then
  ok "G scenario count: golden/scenarios.sh declares exactly 12 scenarios"
else
  bad "G scenario count: golden/scenarios.sh declares ${#G_SCENARIOS[@]} scenarios, expected 12"
fi
caseG() {
  local name="$1" fn="$2" work ext diffs="" leak="" hdr
  mk_workdir work w1k-gcase; g_need_dir work "$work"
  hdr="$(head -n 1 "$GOLDEN/$name.out")"
  if [[ "$hdr" != *"commit cb3fd99a6be44891d52b96cc4223f4897823e7c9"* ]]; then
    bad "G $name golden header does not name the golden commit: $hdr"
    a1_fx_rm_tree "$work"
    return
  fi
  "$fn" "$TOOLS" "$work/$name"
  leak="$(find "$G_HOME" -mindepth 1 2>/dev/null)"
  g_cleanup
  for ext in out err files; do
    tail -n +2 "$GOLDEN/$name.$ext" >"$work/golden.$ext"
    cp "$work/$name.$ext" "$work/current.$ext"
    if ! cmp -s "$work/golden.$ext" "$work/current.$ext"; then
      diffs="$diffs $ext"
      results+=("      --- $name.$ext: golden vs current")
      while IFS= read -r l; do results+=("      $l"); done \
        < <(diff "$work/golden.$ext" "$work/current.$ext" | head -n 12)
    fi
  done
  a1_fx_rm_tree "$work"
  if [[ -z "$diffs" && -z "$leak" ]]; then
    ok "G $name golden (out, err, files byte-identical; nothing left under HOME)"
  else
    bad "G $name golden (differs:${diffs:- none}; HOME leak: ${leak:-none})"
  fi
}
for entry in "${G_SCENARIOS[@]}"; do
  gname="${entry%%:*}"; gfn="${entry#*:}"
  caseG "$gname" "$gfn"
done

# ---------- G-mut: RED proof 2 — spec update-status wording mutation ----------
# Copies _shared/lib/spec.cjs (and its dependents' resolution via a full
# archive-tree copy, never the live tree) from GOLDEN_COMMIT into a scratch
# dir, changes ONE stdout-shaping literal, reruns the spec-update-status
# scenario against the mutated copy, and asserts the golden case would now
# fail. This proves the G case actually discriminates wording, not just
# shape — the named red-making change from the wave-plan brief.
caseGMutSpecUpdateStatus() {
  local mutroot work
  mk_workdir mutroot w1k-mut; g_need_dir mutroot "$mutroot"
  # No .git here (merge-check snapshot): the golden-commit spec.cjs is the
  # committed copy golden/spec.cjs.golden (capture.sh, drift-checked by P-prov).
  # It is laid over a scratch copy of the current _shared/ and the spec template
  # (spec init reads skills/a1-new-feature/templates), which supply the modules around it. The control run below proves the overlay reproduces the
  # golden, so a mutated overlay that merely crashes cannot pass for "caught".
  mkdir "$mutroot/_shared"
  cp -R "$REPO_ROOT/_shared/." "$mutroot/_shared/"
  mkdir -p "$mutroot/skills/a1-new-feature"
  cp -R "$REPO_ROOT/skills/a1-new-feature/templates" "$mutroot/skills/a1-new-feature/templates"
  cp "$GOLDEN/spec.cjs.golden" "$mutroot/_shared/lib/spec.cjs"
  mk_workdir work w1k-mutcase; g_need_dir work "$work"
  run_spec_update_status "$mutroot/_shared/a1-tools.cjs" "$work/ctl"
  g_cleanup
  tail -n +2 "$GOLDEN/spec-update-status.out" >"$work/golden.out"
  if ! cmp -s "$work/golden.out" "$work/ctl.out"; then
    bad "G-mut spec-update-status: control (unmutated golden spec.cjs over the current _shared) does not reproduce the golden — the overlay is incompatible, the mutation proof would be void (report, do not skip)"
    a1_fx_rm_tree "$mutroot"; a1_fx_rm_tree "$work"
    return
  fi
  # The mutation: rename the JSON key `status` to `STATUS_MUTATED` in
  # cmdSpecUpdateStatus's return object (the literal `    status: fm.status,`
  # line) — a single-token change to the command's own stdout shape, the
  # smallest possible wording mutation.
  if ! grep -qF '    status: fm.status,' "$mutroot/_shared/lib/spec.cjs"; then
    bad "G-mut spec-update-status: anchor line not found in GOLDEN_COMMIT's spec.cjs (mutation cannot be applied — report, do not skip)"
    a1_fx_rm_tree "$mutroot"
    return
  fi
  sed -E 's/^([[:space:]]*)status: fm\.status,$/\1STATUS_MUTATED: fm.status,/' \
    "$mutroot/_shared/lib/spec.cjs" >"$mutroot/_shared/lib/spec.cjs.new"
  mv "$mutroot/_shared/lib/spec.cjs.new" "$mutroot/_shared/lib/spec.cjs"
  run_spec_update_status "$mutroot/_shared/a1-tools.cjs" "$work/mut"
  g_cleanup
  if cmp -s "$work/golden.out" "$work/mut.out"; then
    bad "G-mut spec-update-status: mutated stdout wording (status -> STATUS_MUTATED) did NOT turn the golden comparison red — the guard proves nothing"
  else
    ok "G-mut spec-update-status: mutated stdout wording (status -> STATUS_MUTATED) turns the golden comparison red, as required"
  fi
  a1_fx_rm_tree "$mutroot"; a1_fx_rm_tree "$work"
}
caseGMutSpecUpdateStatus

# ---------- I: call-site inventory ----------
caseI() {
  # 22 at plan time; Wave 8 added 7 `profile` call sites (resolve, set,
  # ears-check, nfr-inject, threat-model-check, simulate-roles,
  # simulate-check); spec 027 slice 4 added `wave next-check` (the fenced
  # next-wave check in 05-implement.md); spec 033 `verify map`; a1-evolve 2026-12-03 `phantom check`
  # (06-verify.md, owner-side report-only). Any further growth is a finding, not a count to bump.
  local recomputed expected_count=30
  recomputed="$(cd "$REPO_ROOT" && grep -rhoE "a1-tools\.cjs [a-z-]+ [a-z-]+" skills/a1-new-feature | sort -u)"
  local recomputed_count
  recomputed_count="$(printf '%s\n' "$recomputed" | grep -c .)"
  if [[ "$recomputed_count" -ne "$expected_count" ]]; then
    bad "I inventory count: re-grepped $recomputed_count subcommands, expected $expected_count"
  else
    ok "I inventory count: re-grepped exactly $expected_count subcommands"
  fi

  # Set equality: every inventory.txt row's subcommand (text before the tab)
  # with the "a1-tools.cjs " prefix restored must equal the re-grepped set.
  local inv_subs
  inv_subs="$(grep -v '^#' "$GOLDEN/inventory.txt" | grep . | cut -f1 | sed 's/^/a1-tools.cjs /' | LC_ALL=C sort)"
  local regrepped_sorted
  regrepped_sorted="$(printf '%s\n' "$recomputed" | LC_ALL=C sort)"
  if [[ "$inv_subs" == "$regrepped_sorted" ]]; then
    ok "I inventory set equality: inventory.txt rows match the re-grepped set exactly"
  else
    bad "I inventory set equality: inventory.txt rows differ from the re-grepped set"
    results+=("      inventory.txt has, re-grep does not:")
    while IFS= read -r line; do [[ -n "$line" ]] && results+=("        $line"); done \
      < <(comm -23 <(printf '%s\n' "$inv_subs") <(printf '%s\n' "$regrepped_sorted"))
    results+=("      re-grep has, inventory.txt does not:")
    while IFS= read -r line; do [[ -n "$line" ]] && results+=("        $line"); done \
      < <(comm -13 <(printf '%s\n' "$inv_subs") <(printf '%s\n' "$regrepped_sorted"))
  fi

  # Every row must carry a disposition: covered:<scenario> (a golden exercises
  # it), excluded:<reason> (outside spec 006's code_scope) or, for the 7 call
  # sites Wave 8 wires in, profile:<fixture part> (a part of this very suite
  # exercises it — these have no CLI golden because the profile did not exist
  # at GOLDEN_COMMIT). No row may be left undisposed.
  local undisposed
  undisposed="$(grep -v '^#' "$GOLDEN/inventory.txt" | grep . | grep -vcE '	(covered|excluded|profile):')"
  if [[ "$undisposed" -eq 0 ]]; then
    ok "I inventory disposition: every row is covered:<x>, excluded:<x> or profile:<x>"
  else
    bad "I inventory disposition: $undisposed row(s) have none of covered:/excluded:/profile:"
  fi

  # Exactly 7 profile rows — the Wave 8 wiring, nothing more. This keeps the
  # new category as tight as the 11+11 assertion below keeps the old ones.
  local profile_count
  profile_count="$(grep -c '	profile:' "$GOLDEN/inventory.txt")"
  if [[ "$profile_count" -eq 7 ]]; then
    ok "I inventory profile rows: exactly 7 (the Wave 8 profile wiring)"
  else
    bad "I inventory profile rows: got $profile_count, want 7"
  fi

  # Exactly 10 covered + 12 excluded — the 22 pre-profile rows. Deliberately
  # unchanged by Wave 8: the profile rows carry profile: and are counted above.
  local covered_count excluded_count
  covered_count="$(grep -c '	covered:' "$GOLDEN/inventory.txt")"
  excluded_count="$(grep -c '	excluded:' "$GOLDEN/inventory.txt")"
  if [[ "$covered_count" -eq 10 && "$excluded_count" -eq 13 ]]; then
    ok "I inventory 10+13: $covered_count covered, $excluded_count excluded (spec 027 slice 4: wave next-check, wave checks replaces three rows; PR B: feature plan-steps added, code-scope release dropped for feature close; spec 033: verify map added as excluded; a1-evolve 2026-12-03: phantom check added as excluded)"
  else
    bad "I inventory 10+13: got $covered_count covered, $excluded_count excluded (want 10 and 13)"
  fi
}
caseI

# ---------- P: prompt goldens, stripped of a1-profile:kritis blocks ----------
PROMPT_FILES_REPO=(
  "skills/a1-new-feature/SKILL.md"
  "skills/a1-new-feature/workflows/02-specify.md"
  "skills/a1-new-feature/workflows/03-clarify.md"
  "skills/a1-new-feature/workflows/04.5-consistency-gate.md"
  "agents/a1-rene-requirement-engineer.md"
  "agents/a1-samuel-security.md"
)
# Count assert beside the equality asserts below (contract item 2).
if [[ "${#PROMPT_FILES_REPO[@]}" -eq 6 ]]; then
  ok "P prompt file count: exactly 6 golden prompt files declared"
else
  bad "P prompt file count: ${#PROMPT_FILES_REPO[@]} golden prompt files declared, expected 6"
fi
caseP() {
  local relpath="$1" base work allowed
  base="$(basename "$relpath")"
  mk_workdir work w1k-pcase; g_need_dir work "$work"
  if ! node "$HERE/fixtures/strip-blocks.cjs" "$REPO_ROOT/$relpath" >"$work/current.stripped" 2>"$work/strip.err"; then
    bad "P $base: strip-blocks refused the current file: $(cat "$work/strip.err")"
    a1_fx_rm_tree "$work"
    return
  fi
  cp "$GOLDEN/prompts/$base" "$work/golden.body"
  allowed="$GOLDEN/prompts.allowed-diff"
  # Direct compare FIRST: at Wave 1, the current tree has not made the
  # allowed W8 edit yet, so golden (raw) and current (stripped) must match
  # exactly with no allowance applied — the allowed-diff only comes into
  # play once a later wave actually makes that one documented change. Only
  # when the direct compare fails do we fall back to the allowed-diff, so a
  # file with no listed allowance (or one not yet exercised) is still
  # compared byte for byte, never silently waved through.
  if cmp -s "$work/golden.body" "$work/current.stripped"; then
    ok "P $base: stripped current equals golden (no allowance needed)"
    a1_fx_rm_tree "$work"
    return
  fi
  if [[ -f "$allowed" ]] && grep -q "^${base}	" "$allowed"; then
    if ! node "$GOLDEN/apply-prompts-allowed.cjs" "$allowed" "$base" \
         "$work/golden.body" "$work/current.stripped" "$work/golden.applied" "$work/current.applied" 2>"$work/apply.err"; then
      bad "P $base: apply-prompts-allowed.cjs refused: $(cat "$work/apply.err")"
      a1_fx_rm_tree "$work"
      return
    fi
    if cmp -s "$work/golden.applied" "$work/current.applied"; then
      ok "P $base: stripped current equals golden (prompts.allowed-diff applied)"
    else
      bad "P $base: stripped current differs from golden, even after prompts.allowed-diff"
      results+=("      $(diff "$work/golden.applied" "$work/current.applied" | head -n 8)")
    fi
  else
    bad "P $base: stripped current differs from golden, and no allowance is listed for it"
    results+=("      $(diff "$work/golden.body" "$work/current.stripped" | head -n 8)")
  fi
  a1_fx_rm_tree "$work"
}
for rel in "${PROMPT_FILES_REPO[@]}"; do
  caseP "$rel"
done

# ---------- P-allowed: the allowed-diff mechanism itself, simulated ----------
# caseP above never exercises apply-prompts-allowed.cjs for real (the direct
# compare passes today — the allowed edit has not landed yet). This proves
# the allowed-diff path works when the ONE documented change HAS landed: a
# simulated current SKILL.md with exactly the allowed line inserted still
# compares equal via prompts.allowed-diff.
casePAllowedSimulated() {
  local work
  mk_workdir work w1k-pallow; g_need_dir work "$work"
  sed '/  <projekt>"), "spec for <project>" (alias: "spec für <projekt>"), "feature pipeline",/a\
  "a1-new-feature", "erstelle eine Spezifikation" (German alias for "spec for <project>"),' \
    "$GOLDEN/prompts/SKILL.md" >"$work/simulated-current.alias"
  # Review fix M1: the second allowed addition, the unguarded resolve line and its blank.
  sed "/^\`a1-roadmap\`'s SKILL.md\.\$/a\\
\\
$(grep -F 'Profile resolve (every run' "$HERE/golden/prompts.allowed-diff" | cut -f4- | sed 's/[&/\\]/\\&/g')" \
    "$work/simulated-current.alias" >"$work/simulated-current.stripped"
  # Spec 024 (W7): the two further allowed SKILL.md insertions, written out literally here (not
  # read from prompts.allowed-diff, so the simulation stays independent of the file under test).
  sed -e '/^  - Agent$/a\
  - Skill' \
      -e '/^same id used for `code-scope stage`\/`release` in the Completion Gate below\.$/a\
Single definition (it supersedes the example): `workflows/00-roadmap-gate.md`, section `<spec-id>`.' \
      -e '/^| Projects using n3ural design system | /a\
| Projects using the Vodafone brand design system | `vf-brand` (`~/.claude/skills/vf-brand`) |' \
    "$work/simulated-current.stripped" >"$work/simulated-current.024"
  mv "$work/simulated-current.024" "$work/simulated-current.stripped"
  # Spec 027 slice 4 (FR-025/FR-026): the S-path table (the 12 lines after `loud when triaging.`) is
  # deleted and replaced by the plan-steps pointer, and the Completion Gate gains the feature-close
  # paragraph. Written out literally (not read from prompts.allowed-diff). `r FILE` is the portable
  # way to insert multi-line text with blank lines (GNU and BSD sed).
  cat >"$work/ins-steps.txt" <<'A1_INS_EOF'

At the end of triage (before Phase 1 for a clear S, otherwise after Discover)
run `node <repo>/_shared/a1-tools.cjs feature plan-steps <spec-path>` and
follow its `steps[]`. The list holds every fixed step and every conditional
step; a step with `when` runs when its phase workflow finds that condition
true. On S that is one Rene spawn on the reasoning tier (opus) for
Discover+Specify+Clarify, resumed via `SendMessage` for Gate C's dispatch and
for the single-wave plan (its `resume` list): no Vincente, no Diana, no Tobi.
Gate C, Gate 4.5, Scope-Claim, Isolation and the pr-review Reinhard run at
every size. When Rene's discovery shows the feature is not S, set
`spec set-size` and re-run `plan-steps`.

A1_INS_EOF
  cat >"$work/ins-close.txt" <<'A1_INS_EOF'

After the merge, `feature close --by <spec-id> --pr <n>` (called from
`a1-pr-review` `workflows/05-merge.md`) checks that the PR is MERGED and the
remote branch is gone, records every gate-log scope, exits the worktree,
advances `merge` and `origin-cleanup`, releases the scope, advances `docs/product` to `done`
(when it lists the id) and sets the spec `done`. When its output names `reservations_commit_pending`
or `product_commit_pending`, the skill commits those paths (push-cadence P3). A second call is a no-op; `--cleanup-only` cleans other clones.
A1_INS_EOF
  sed -e '/^loud when triaging\.$/,+12{/^loud when triaging\.$/!d;}' \
    "$work/simulated-current.stripped" >"$work/simulated-current.s1"
  sed -e "/^loud when triaging\\.\$/r $work/ins-steps.txt" \
      -e "/^transition\\.\$/r $work/ins-close.txt" \
    "$work/simulated-current.s1" >"$work/simulated-current.stripped"
  # Spec 027 slice 5 (FR-029/FR-030, 2026-11-23): the kritis pointer after the resolve line, the Marketing
  # Gate replaced by one pointer line, the Isolation body replaced by three lines, one hard-rule line.
  # Written out literally (not read from prompts.allowed-diff).
  cat >"$work/ins-kritis.txt" <<'A1_INS_EOF'
When it prints `kritis`, read `workflows/kritis.md` before Phase 1 and apply it to this run.
A1_INS_EOF
  cat >"$work/ins-market.txt" <<'A1_INS_EOF'

After `done`, a customer-visible A1//office feature goes to the global skill `a1-landing-feature`, which asks the publication questions.

A1_INS_EOF
  cat >"$work/ins-isol.txt" <<'A1_INS_EOF'

No feature code in the primary checkout: create the worktree with the `a1-worktree` skill before Wave 1 (never a raw git command).
Push, PR, squash merge and teardown run in `a1-pr-review` (`skills/a1-pr-review/workflows/05-merge.md`, then `feature close`).
Full convention, scope-claim order and push cadence: `_shared/parallel-spec-isolation.md`.
A1_INS_EOF
  cat >"$work/ins-hard.txt" <<'A1_INS_EOF'
- If `origin/main` is red for reasons unrelated to this feature: STOP, do not layer on top, report to Robert.
A1_INS_EOF
  sed -e '/^in the phase flow\.$/,/^## Isolation Gate (HARD RULE/{' \
      -e '/^in the phase flow\.$/b' \
      -e '/^## Isolation Gate (HARD RULE/b' \
      -e 'd' -e '}' \
    "$work/simulated-current.stripped" >"$work/simulated-current.s5a"
  sed -e '/^## Isolation Gate (HARD RULE/,/^`_shared\/parallel-spec-isolation\.md`\.$/{' \
      -e '/^## Isolation Gate (HARD RULE/b' \
      -e 'd' -e '}' \
    "$work/simulated-current.s5a" >"$work/simulated-current.s5b"
  sed -e "/^\\*\\*Profile resolve (every run/r $work/ins-kritis.txt" \
      -e "/^in the phase flow\\.\$/r $work/ins-market.txt" \
      -e "/^## Isolation Gate (HARD RULE/r $work/ins-isol.txt" \
      -e "/^  are GREEN\\. Never cherry-pick as a merge workaround/r $work/ins-hard.txt" \
    "$work/simulated-current.s5b" >"$work/simulated-current.stripped"
  # Spec 062 (2026-12-22) and spec 059 wave 12 (2026-12-25): golden lines change in place. Written out literally as old/new line pairs (not read
  # from prompts.allowed-diff).
  cat >"$work/repl.txt" <<'A1_INS_EOF'
Language: English-first; German trigger aliases supported.
Language: English-first; German trigger aliases supported. **Paths:** `<repo>` is the a1-specforge install: `${CLAUDE_PLUGIN_ROOT}`. If this shows a variable name instead of a path, use the output of `cd -P ~/.claude/skills/_shared/.. && pwd`. Put the absolute path in before you run a command or write a brief, also in files you read later. `_shared/...` means `<repo>/_shared/...`, `templates/...` means `<repo>/skills/<this skill>/templates/...`. `<project_root>` is the root of the project you work on. If `<repo>/_shared/a1-tools.cjs` does not exist, stop and report.
git -C <repo> ls-remote --heads origin <feature-branch>
git -C <project_root> ls-remote --heads origin <feature-branch>
| 1–3 | Rene | `~/.claude/agents/a1-rene-requirement-engineer.md` (see `agents/rene-link.md`) |
| 1–3 | Rene | `a1-specforge:a1-rene-requirement-engineer` |
| 5 | Code agents | Agent pool: read from target project's CLAUDE.md → Agent Workflow table. Fallbacks: a1-walter-web-developer, backend-bernd, a1-aik-ai-engineer, felix-flutter-engineer, a1-alex-architekt. **User confirms** per wave brief. |
| 5 | Code agents | Agent pool: read from target project's CLAUDE.md → Agent Workflow table. Fallbacks: a1-walter-web-developer, a1-aik-ai-engineer, a1-alex-architekt; backend-bernd and felix-flutter-engineer if installed, else a1-walter-web-developer. **User confirms** per wave brief. |
| **Origin cleanup** | remote branch deleted (see `a1-worktree` Step 4.5) | `code-scope stage --by <spec-id> --set origin-cleanup` |
| **Origin cleanup** | remote branch gone (`pr branch-delete`, see `a1-worktree` Step 4.5) | `code-scope stage --by <spec-id> --set origin-cleanup` |
Non-empty output → the remote branch still exists → **refuse** to advance to
Empty output permits the transition. Non-empty output → the branch still exists → **refuse** to advance to `origin-cleanup`/`done`. A merged PR: run
`origin-cleanup`/`done`. Route back to `a1-worktree`@@Q@@s Exit workflow (Step
`pr branch-delete --pr <n> --project <project_root>` (the one delete path, `a1-worktree` Step 4.5), then check again. No merged PR: the
4.5) to delete the remote branch first. Only empty output (or an explicit,
skill only reports the branch and leaves it. An abandoned feature leaves the pipeline with `spec update-status <spec-path> cancelled` plus
confirmed `git push origin --delete` having just run) permits the
`code-scope release --by <spec-id>` and needs neither stage. A branch merged without a PR, or with commits after the merge: new commits go into a new PR, or the user deletes the branch by hand; then `ls-remote` is empty and the gate opens.
A1_INS_EOF
  node -e '
    const fs = require("fs"), [file, list] = process.argv.slice(1);
    const pairs = fs.readFileSync(list, "utf8").split("\n").map((l) => l.split("@@Q@@").join(String.fromCharCode(39))); // the heredoc cannot hold a lone apostrophe: the lint counts quotes
    let lines = fs.readFileSync(file, "utf8").split("\n");
    for (let i = 0; i + 1 < pairs.length; i += 2) lines = lines.map((l) => (l === pairs[i] ? pairs[i + 1] : l));
    lines = lines.filter((l) => l !== "transition."); // spec 059 wave 12: the gate text lost its last golden line
    fs.writeFileSync(file, lines.join("\n"));
  ' "$work/simulated-current.stripped" "$work/repl.txt"
  cp "$GOLDEN/prompts/SKILL.md" "$work/golden.body"
  if ! node "$GOLDEN/apply-prompts-allowed.cjs" "$GOLDEN/prompts.allowed-diff" "SKILL.md" \
       "$work/golden.body" "$work/simulated-current.stripped" "$work/golden.applied" "$work/current.applied" 2>"$work/apply.err"; then
    bad "P-allowed SKILL.md: apply-prompts-allowed.cjs refused on a simulated post-W8 file: $(cat "$work/apply.err")"
  elif cmp -s "$work/golden.applied" "$work/current.applied"; then
    ok "P-allowed SKILL.md: a simulated post-W8 file (golden + exactly the allowed line) compares equal via prompts.allowed-diff"
  else
    bad "P-allowed SKILL.md: a simulated post-W8 file does NOT compare equal via prompts.allowed-diff (format mismatch)"
    results+=("      $(diff "$work/golden.applied" "$work/current.applied" | head -n 8)")
  fi
  a1_fx_rm_tree "$work"
}
casePAllowedSimulated

# ---------- P-replace: the replace operation refuses a row that does not match exactly once (spec 062) ----------
caseReplaceRefuses() {
  local work label body rc
  mk_workdir work w1k-prepl; g_need_dir work "$work"
  printf 'x.md\tmd\treplace\told\nx.md\tmd\twith\tnew\n' >"$work/rules"
  for label in "0:other" "1:old" "2:old\nold"; do
    body="${label#*:}"; printf "$body\n" >"$work/golden"
    node "$GOLDEN/apply-prompts-allowed.cjs" "$work/rules" x.md "$work/golden" "$work/golden" "$work/og" "$work/oc" 2>"$work/err"; rc=$?
    if [[ "${label%%:*}" == 1 ]]; then
      if [[ $rc -eq 0 && "$(cat "$work/og")" == "new" ]]; then ok "P-replace 1 match: the line is replaced"; else bad "P-replace 1 match: rc=$rc $(cat "$work/err")"; fi
    elif [[ $rc -eq 3 ]] && grep -q "occurs ${label%%:*} times" "$work/err"; then ok "P-replace ${label%%:*} matches: exit 3"
    else bad "P-replace ${label%%:*} matches: rc=$rc $(cat "$work/err")"; fi
  done
  printf 'x.md\tmd\treplace\told\n' >"$work/rules"; printf 'old\n' >"$work/golden"
  node "$GOLDEN/apply-prompts-allowed.cjs" "$work/rules" x.md "$work/golden" "$work/golden" "$work/og" "$work/oc" 2>"$work/err"; rc=$?
  if [[ $rc -eq 3 ]] && grep -q 'without a following with row' "$work/err"; then ok "P-replace without a with row: exit 3"; else bad "P-replace without with: rc=$rc $(cat "$work/err")"; fi
  a1_fx_rm_tree "$work"
}
caseReplaceRefuses

# ---------- P-mut: RED proof 1 — a line outside a block turns the prompt case red ----------
caseMutOutsideBlock() {
  local work
  mk_workdir work w1k-pmut; g_need_dir work "$work"
  cp "$REPO_ROOT/skills/a1-new-feature/workflows/02-specify.md" "$work/02-specify.md"
  # Mutation: one line inserted OUTSIDE any a1-profile:kritis block (there are
  # none yet in this file, so the whole file is "outside a block" today —
  # exactly the case the wave-plan RED proof names).
  { cat "$work/02-specify.md"; printf '%s\n' '<!-- mutation: a stray line outside any profile block -->'; } \
    >"$work/02-specify.mutated.md"
  node "$HERE/fixtures/strip-blocks.cjs" "$work/02-specify.mutated.md" >"$work/mutated.stripped"
  if cmp -s "$GOLDEN/prompts/02-specify.md" "$work/mutated.stripped"; then
    bad "P-mut 02-specify: a line inserted outside any block did NOT turn the golden comparison red — the guard proves nothing"
  else
    ok "P-mut 02-specify: a line inserted outside any block turns the golden comparison red, as required"
  fi
  a1_fx_rm_tree "$work"
}
caseMutOutsideBlock

# ---------- strip-blocks.cjs structural guards (unit-level, no golden needed) ----------
caseStripGuards() {
  local work injection_out
  mk_workdir work w1k-stripguard; g_need_dir work "$work"

  INJ_BLOCK_LINE='; rm -rf / #' # a1-fx-lint: allow hostile slug payload
  printf '%s\n' \
    '<!-- a1-profile:kritis -->' \
    '**KRITIS profile only** — skip this block unless the run profile is `kritis`.' \
    'body' \
    '<!-- /a1-profile:kritis -->' \
    'tail' >"$work/balanced.md"
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/balanced.md" >"$work/balanced.out" 2>/dev/null \
     && [[ "$(cat "$work/balanced.out")" == "tail" ]]; then
    ok "strip-blocks: balanced block with guard sentence strips cleanly to the tail line"
  else
    bad "strip-blocks: balanced block with guard sentence did not strip as expected"
  fi

  printf '%s\n' '<!-- a1-profile:kritis -->' 'body' '<!-- /a1-profile:kritis -->' >"$work/noguard.md"
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/noguard.md" >/dev/null 2>"$work/noguard.err"; then
    bad "strip-blocks: a block missing the guard sentence was accepted (must exit 2)"
  else
    ok "strip-blocks: a block missing the guard sentence is refused, exit 2 ($(cat "$work/noguard.err" | head -c 80))"
  fi

  printf '%s\n' '<!-- a1-profile:kritis -->' '**KRITIS profile only** — skip this block unless the run profile is `kritis`.' 'body' >"$work/unbalanced.md"
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/unbalanced.md" >/dev/null 2>"$work/unbalanced.err"; then
    bad "strip-blocks: an unbalanced open block was accepted (must exit 2)"
  else
    ok "strip-blocks: an unbalanced open block is refused, exit 2"
  fi

  printf '%s\n' \
    '<!-- a1-profile:kritis -->' \
    '**KRITIS profile only** — skip this block unless the run profile is `kritis`.' \
    '<!-- a1-profile:kritis -->' \
    '**KRITIS profile only** — skip this block unless the run profile is `kritis`.' \
    'inner' \
    '<!-- /a1-profile:kritis -->' \
    '<!-- /a1-profile:kritis -->' >"$work/nested.md"
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/nested.md" >/dev/null 2>"$work/nested.err"; then
    bad "strip-blocks: a nested open block was accepted (must exit 2)"
  else
    ok "strip-blocks: a nested open block is refused, exit 2"
  fi

  printf '%s\n' 'head' '<!-- /a1-profile:kritis -->' >"$work/closeonly.md"
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/closeonly.md" >/dev/null 2>"$work/closeonly.err"; then
    bad "strip-blocks: a close marker with no matching open was accepted (must exit 2)"
  else
    ok "strip-blocks: a close marker with no matching open is refused, exit 2"
  fi

  # Hostile (a): nonexistent file — exit 2, no crash/stack trace.
  if node "$HERE/fixtures/strip-blocks.cjs" "$work/does-not-exist.md" >/dev/null 2>"$work/missing.err"; then
    bad "strip-blocks: a nonexistent file was accepted (must exit 2)"
  else
    ok "strip-blocks: a nonexistent file is refused, exit 2"
  fi

  # Hostile (b): injection-shaped content inside a VALID block body is
  # treated as inert text and passes through the strip (never evaluated) —
  # the block is still removed as a whole, so none of it reaches stdout.
  printf '%s\n' \
    '<!-- a1-profile:kritis -->' \
    '**KRITIS profile only** — skip this block unless the run profile is `kritis`.' \
    "$INJ_BLOCK_LINE" \
    '$(echo pwned)' \
    '<script>alert(1)</script>' \
    '<!-- /a1-profile:kritis -->' \
    'tail' >"$work/injection.md"
  injection_out="$(node "$HERE/fixtures/strip-blocks.cjs" "$work/injection.md" 2>"$work/injection.err")"
  if [[ "$injection_out" == "tail" ]] && ! grep -q 'pwned\|rm -rf\|<script>' "$work/injection.err"; then
    ok "strip-blocks: injection-shaped block body is removed whole, never evaluated or echoed"
  else
    bad "strip-blocks: injection-shaped block body leaked into output (out: [$injection_out])"
  fi

  # Hostile (c): oversized block body (>= 10,000 chars) — must not hang or crash.
  {
    printf '%s\n' '<!-- a1-profile:kritis -->' \
      '**KRITIS profile only** — skip this block unless the run profile is `kritis`.'
    head -c 10000 /dev/zero | tr '\0' 'x'
    printf '\n%s\n%s\n' '<!-- /a1-profile:kritis -->' 'tail'
  } >"$work/oversized.md"
  if run_bounded 10 "$work/oversized.out" "$work/oversized.err" \
       -- node "$HERE/fixtures/strip-blocks.cjs" "$work/oversized.md" \
     && [[ "$(cat "$work/oversized.out")" == "tail" ]]; then
    ok "strip-blocks: a >= 10,000 char block body strips cleanly within 10s, no hang/crash"
  else
    bad "strip-blocks: a >= 10,000 char block body did not strip cleanly (timeout, crash, or wrong output)"
  fi

  a1_fx_rm_tree "$work"
}
caseStripGuards

# ---------- P-prov: the committed golden copies are what GOLDEN_COMMIT holds ----------
# Run-time cases (P, D, G-mut) read the committed copies and need no git. This
# guard keeps those copies honest. Two layers:
#   always   sha256 of every copy equals golden/provenance.sha256 (written by
#            capture.sh from git archive of GOLDEN_COMMIT) — works in a snapshot.
#   with .git  each copy is also byte-identical to git show GOLDEN_COMMIT:<path>.
# Without .git the second layer cannot run; the case then says so in its PASS
# line instead of passing silently. Red: edit one byte of a golden/prompts/ file
# (layer 1 and 2), or edit the file and the manifest together (layer 2 only).
caseProvenance() {
  local out rc git_state pairs rel
  pairs=""
  for rel in "${PROMPT_FILES_REPO[@]}"; do pairs="$pairs$rel=prompts/$(basename "$rel")"$'\n'; done
  pairs="${pairs}_shared/lib/spec.cjs=spec.cjs.golden"
  out="$(node -e '
    const fs = require("fs"), cp = require("child_process"), crypto = require("crypto"), path = require("path");
    const [golden, repo, commit] = process.argv.slice(1, 4), pairs = process.argv[4].split("\n");
    const man = new Map(fs.readFileSync(path.join(golden, "provenance.sha256"), "utf8").trim().split("\n").map((l) => { const m = /^([0-9a-f]{64})  (.+)$/.exec(l); return m ? [m[2], m[1]] : ["?", l]; }));
    const hasGit = cp.spawnSync("git", ["-C", repo, "rev-parse", "--git-dir"], { stdio: "ignore" }).status === 0
      && cp.spawnSync("git", ["-C", repo, "cat-file", "-e", commit + "^{commit}"], { stdio: "ignore" }).status === 0;
    const bad = []; let n = 0;
    if (man.size !== pairs.length) bad.push("manifest has " + man.size + " rows, expected " + pairs.length);
    for (const p of pairs) {
      const i = p.lastIndexOf("="), rel = p.slice(0, i), copy = p.slice(i + 1);
      let buf; try { buf = fs.readFileSync(path.join(golden, copy)); } catch (e) { bad.push(copy + ": unreadable"); continue; }
      n++;
      if (man.get(copy) !== crypto.createHash("sha256").update(buf).digest("hex")) bad.push(copy + ": sha256 differs from provenance.sha256");
      if (hasGit) {
        const r = cp.spawnSync("git", ["-C", repo, "show", commit + ":" + rel], { maxBuffer: 1 << 26 });
        if (r.status !== 0) bad.push(copy + ": git show failed: " + String(r.stderr).trim());
        else if (!r.stdout.equals(buf)) bad.push(copy + ": differs from git show " + commit.slice(0, 7) + ":" + rel);
      }
    }
    console.log((hasGit ? "git" : "nogit") + " " + n + (bad.length ? "\n" + bad.join("\n") : ""));
  ' "$GOLDEN" "$REPO_ROOT" cb3fd99a6be44891d52b96cc4223f4897823e7c9 "$pairs" 2>&1)"; rc=$?
  git_state="$(printf '%s\n' "$out" | head -n 1)"
  if [[ $rc -ne 0 || "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" -gt 1 ]]; then
    bad "P-prov golden copies: $(printf '%s' "$out" | tr '\n' ';')"
  elif [[ "$git_state" == "git 7" ]]; then
    ok "P-prov golden copies: 7 copies match provenance.sha256 and are byte-identical to git show GOLDEN_COMMIT"
  elif [[ "$git_state" == "nogit 7" ]]; then
    ok "P-prov golden copies: 7 copies match provenance.sha256; no .git (or GOLDEN_COMMIT absent) so the git-show layer was NOT run — provenance rests on the capture-time manifest"
  else
    bad "P-prov golden copies: unexpected checker output: $git_state"
  fi
}
caseProvenance
