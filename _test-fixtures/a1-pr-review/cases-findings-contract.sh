# Spec 054 (roadmap 033-review-dedupe-verify) FR-001, FR-005, FR-006, FR-007, FR-012: the text contract of the BLOCKER evidence check.
# Cases FC1-FC15 over 02-review.md (2.2, 2.2b, 2.3e, 2.3f, 2.3a, 2.4, 2.6, 2.6b), 05-merge.md, SKILL.md and the two agent files.
# Sourced by run-tests.sh after cases-review-record.sh (uses pass_case, fail_case, sec, fence_of, REV, MRG, SK, mk_workdir).
#
# Red proof 2026-12-15: on the unchanged texts every FC case fails (the sections 2.3e/2.3f and the fields do not exist).
# Measured red (one edit each on a scratch copy of the text, suite run):
#   "once per reviewer per head sha" dropped from 2.3f        -> FC8a
#   "No second re-prompt for the same head" dropped            -> FC8b
#   a second subagent_type line added to 02-review.md          -> FC8c
#   2.3a moved before 2.3e                                     -> FC11a
#   the "never removes, lowers, accepts or waives" sentence dropped -> FC10c
#   an extra placeholder (<author_note>) added to the template -> FC5b
#   the 2.4 prose restored to "write to .tmp, then mv"         -> RV7 (cases-review-record.sh)

FC_AGT_R="$SK/../agents/a1-reinhard-reviewer.md"
FC_AGT_S="$SK/../agents/a1-samuel-security.md"
FC_SKILL="$SK/a1-pr-review/SKILL.md"
fc_has() { printf '%s' "$1" | grep -qF -- "$2"; }

FC_S22="$(sec "$REV" '### 2.2 ')"
FC_S22B="$(sec "$REV" '### 2.2b')"
FC_S23="$(sec "$REV" '### 2.3 ')"
FC_S23E="$(sec "$REV" '### 2.3e')"
FC_S23F="$(sec "$REV" '### 2.3f')"
FC_S23A="$(sec "$REV" '### 2.3a')"
FC_S24="$(sec "$REV" '### 2.4 ')"
FC_S26="$(sec "$REV" '### 2.6 ')"
FC_S26B="$(sec "$REV" '### 2.6b')"
FC_S21B="$(sec "$REV" '### 2.1b')"
FC_AGT_R_CONTRACT="$(sed -n '/^## Output Contract A/,/^## Output Contract B/p' "$FC_AGT_R")"
FC_NEED='Every BLOCKER needs `evidence`'

# FC1-FC4: the schema lines (FR-001)
if fc_has "$FC_S22" '"evidence"' && fc_has "$FC_S22" '"class"' && fc_has "$FC_S22" "$FC_NEED" && fc_has "$FC_S22" '1-20 lines' && fc_has "$FC_S22" '80 characters'; then
  pass_case "FC1 the 2.2 Reinhard brief lists evidence (1-20 lines) and class (80 characters) and requires evidence on every BLOCKER"
else fail_case "FC1 2.2 brief lacks the evidence/class fields or the BLOCKER rule"; fi
if fc_has "$FC_S22B" '`evidence`' && fc_has "$FC_S22B" '`class`' && fc_has "$FC_S22B" "$FC_NEED" && fc_has "$FC_S22B" '1-20 lines'; then
  pass_case "FC2 the 2.2b Samuel brief lists evidence and class and requires evidence on every BLOCKER"
else fail_case "FC2 2.2b Samuel brief lacks the evidence/class fields or the BLOCKER rule"; fi
if fc_has "$FC_AGT_R_CONTRACT" '"evidence"' && fc_has "$FC_AGT_R_CONTRACT" '"class"' && fc_has "$FC_AGT_R_CONTRACT" "$FC_NEED" \
   && fc_has "$(cat "$FC_AGT_S")" '"evidence"' && fc_has "$(cat "$FC_AGT_S")" '"class"' && fc_has "$(cat "$FC_AGT_S")" "$FC_NEED"; then
  pass_case "FC3 Reinhard's Output Contract A and Samuel's JSON block list evidence and class and require evidence on every BLOCKER"
else fail_case "FC3 an agent contract lacks evidence/class or the BLOCKER rule"; fi
if fc_has "$(cat "$FC_AGT_S")" '[THEORETICAL]` finding is never a BLOCKER'; then pass_case "FC3b Samuel: a [THEORETICAL] finding is never a BLOCKER"
else fail_case "FC3b Samuel lacks the [THEORETICAL] never-BLOCKER rule"; fi
if fc_has "$FC_S22" '{"file": "...", "line": 42, "title": "...", "detail": "..."' && fc_has "$FC_AGT_R_CONTRACT" '"file": "path/to/file.ts", "line": 42, "title": "...", "detail": "..."' \
   && fc_has "$FC_S22B" '{file, line, title, detail' && fc_has "$FC_S22" 'optional' && fc_has "$FC_AGT_R_CONTRACT" 'optional'; then
  pass_case "FC4 the old {file, line, title, detail} keys remain and the new fields are optional (a1-analyze reads the same contract)"
else fail_case "FC4 old keys missing or the new fields are not marked optional"; fi

# FC5: the fixed re-prompt template (FR-005)
FC_TPL="$(node -e 'const m=/```[a-z]*\n([\s\S]*?)\n```/.exec(process.argv[1]);process.stdout.write(m?m[1]:"")' "$FC_S23F")"
if fc_has "$FC_TPL" '<title>' && fc_has "$FC_TPL" '<file>:<line>' && fc_has "$FC_TPL" '<reasons>' && fc_has "$FC_TPL" 'corrected' && fc_has "$FC_TPL" 'kept' \
   && fc_has "$FC_TPL" 'withdrawn' && fc_has "$FC_TPL" 'lower severity'; then
  pass_case "FC5a the template lists title, file:line, reasons and the four answers (corrected, kept, withdrawn, lower severity)"
else fail_case "FC5a template incomplete: $FC_TPL"; fi
FC_PH="$(printf '%s' "$FC_TPL" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=[...new Set((s.match(/<[A-Za-z_:]+>/g)||[]))].filter(x=>!["<head_sha>","<title>","<file>","<line>","<reasons>","<file>:<line>"].includes(x));process.stdout.write(a.join(","))})')"
if [ -n "$FC_TPL" ] && [ -z "$FC_PH" ]; then pass_case "FC5b the template carries no argument beyond head, title, file:line and reasons"
else fail_case "FC5b the template carries extra placeholders: [$FC_PH]"; fi

# FC6: same-head reuse skips the check and the re-prompt (edge case)
if fc_has "$FC_S21B" 'skip 2.2, 2.3e, 2.3f and 2.3a'; then pass_case "FC6 2.1b: a same-head reuse skips 2.2, 2.3e, 2.3f and 2.3a (no check, no re-prompt)"
else fail_case "FC6 2.1b does not skip 2.3e/2.3f on reuse"; fi

# FC7: invalid replacement block
if fc_has "$FC_S23E" 'one 2.3 retry' && fc_has "$FC_S23E" 'RESTORE the previous block'; then pass_case "FC7 an invalid replacement block gets the one 2.3 retry, then the previous block is RESTORED (round 1)"
else fail_case "FC7 2.3e lacks the invalid-replacement path"; fi

# FC8: one re-prompt per reviewer per head, SendMessage, no new spawn (FR-005, SC-006)
if fc_has "$FC_S23F" 'once per reviewer per head sha' && fc_has "$FC_S23F" 'SendMessage'; then pass_case "FC8a 2.3f: at most once per reviewer per head sha, by SendMessage"
else fail_case "FC8a 2.3f lacks the once-per-head limit or SendMessage"; fi
if fc_has "$FC_S23F" 'No second re-prompt for the same head'; then pass_case "FC8b 2.3f: no second re-prompt for the same head"
else fail_case "FC8b 2.3f lacks the no-second-re-prompt sentence"; fi
if [ "$(grep -c 'subagent_type' "$REV")" = "2" ] && fc_has "$FC_S23F" 'no new spawn'; then pass_case "FC8c 02-review.md keeps its 2 subagent_type lines and 2.3f names no new spawn (SC-006)"
else fail_case "FC8c subagent_type count is $(grep -c 'subagent_type' "$REV") (baseline 2) or 2.3f lacks 'no new spawn'"; fi

# FC9: the 2.3a fail rule names the final block (FR-006, FR-007)
if fc_has "$FC_S23A" 'final `blocker` array' && fc_has "$FC_S23A" 'unverified'; then pass_case "FC9 2.3a: fail when the final blocker array of Reinhard's block is non-empty, an unverified BLOCKER included"
else fail_case "FC9 2.3a does not name the final block and the unverified BLOCKER"; fi
# FC9b: a verified BLOCKER Reinhard dropped (2.3e dropped_blockers[], source reinhard) is restored by 2.4, so it makes the verdict fail
if fc_has "$FC_S23A" 'dropped_blockers[]' && fc_has "$FC_S23A" 'source: "reinhard"' && fc_has "$FC_S23A" 'is `fail` when'; then pass_case "FC9b 2.3a: fail also when the last 2.3e run reported a dropped_blockers[] entry with source reinhard"
else fail_case "FC9b 2.3a lacks the dropped_blockers[] / source reinhard fail clause"; fi

# FC10: unverified BLOCKERs are BLOCKERs, no step lowers one (FR-006)
if fc_has "$FC_S26B" 'an unverified BLOCKER counts as a BLOCKER'; then pass_case "FC10a 2.6b: an unverified BLOCKER counts as a BLOCKER in the round record"
else fail_case "FC10a 2.6b does not count unverified BLOCKERs"; fi
if fc_has "$FC_S23E" 'An unverified BLOCKER blocks like any other'; then pass_case "FC10b 2.3e: an unverified BLOCKER blocks like any other"
else fail_case "FC10b 2.3e lacks the blocks-like-any-other sentence"; fi
if fc_has "$FC_S23E" 'No automatic step removes, lowers, accepts or waives a BLOCKER'; then pass_case "FC10c 2.3e: no automatic step removes, lowers, accepts or waives a BLOCKER"
else fail_case "FC10c 2.3e lacks the no-auto-waive sentence"; fi

# FC11: heading order and the unchanged 2.3a command (FR-007)
FC_ORDER="$(node -e '
  const t=require("fs").readFileSync(process.argv[1],"utf8").split("\n");
  const want=["### 2.3 ","### 2.3e","### 2.3f","### 2.3a","### 2.4 "]; const at=want.map((w)=>t.findIndex((l)=>l.startsWith(w)));
  process.stdout.write(at.every((i,k)=>i>=0&&(k===0||i>at[k-1]))?"ok":"bad:"+at.join(","));' "$REV")"
if [ "$FC_ORDER" = "ok" ]; then pass_case "FC11a heading order: 2.3 parse, 2.3e check, 2.3f re-prompt, 2.3a verdict, 2.4 persist"
else fail_case "FC11a heading order $FC_ORDER"; fi
FC_B23A_LINE='(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs pr review-record --head <head_sha> --verdict <pass|fail> --phase pr-<n>); RC=$?'
if printf '%s\n' "$(fence_of "$FC_S23A")" | grep -qxF -- "$FC_B23A_LINE"; then pass_case "FC11b the 2.3a command line is byte-identical to the pre-054 line"
else fail_case "FC11b 2.3a command line changed: $(fence_of "$FC_S23A")"; fi

# FC12: stub run of the 2.3e block (RV5 pattern): exit 0 continue, exit 1 branch printed, exit 2 STOP
FC_B23E="$(fence_of "$FC_S23E")"
mk_workdir FCT fc-check; mkdir -p "$FCT/repo/_shared" "$FCT/wt"
cat > "$FCT/repo/_shared/a1-tools.cjs" <<'STUB'
require("fs").appendFileSync(process.env.FC_LOG, process.argv.slice(2).join(" ") + "\n");
process.stdout.write('{"ok":true,"mode":"check","status":"verified"}\n');
process.exit(Number(process.env.FC_RC || 0));
STUB
fc_run() { # $1 = stub exit code, $2 = replacement for <samuel_args>
  printf '%s' "$FC_B23E" | sed -e "s#<worktree_path>#$FCT/wt#g" -e "s#<repo>#$FCT/repo#g" -e "s#<n>#7#g" -e "s#<head_sha>#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa#g" \
    -e "s#<BASE_SHA>#bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb#g" -e "s#<previous_args>##g" -e "s#<samuel_args>#${2:-}#g" > "$FCT/blk.sh"
  : > "$FCT/log"; (cd "$FCT" && FC_LOG="$FCT/log" FC_RC="$1" bash "$FCT/blk.sh" > "$FCT/out" 2>&1); echo $?
}
rc="$(fc_run 0)"
if [ "$rc" = "0" ] && grep -q 'go to 2.3a' "$FCT/out" && grep -qF 'pr findings --check --worktree' "$FCT/log" && grep -qF -- '--phase pr-7' "$FCT/log" \
   && grep -qF -- '--head aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --base bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' "$FCT/log" \
   && grep -qF -- "--reinhard $FCT/wt/.a1-review/input-reinhard-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json" "$FCT/log" && ! grep -qF -- '--samuel' "$FCT/log"; then
  pass_case "FC12a check exit 0: the block continues (go to 2.3a); the call carries the literal head, base, input file, --phase and no --samuel"
else fail_case "FC12a rc=$rc log=$(cat "$FCT/log") out=$(cat "$FCT/out")"; fi
rc="$(fc_run 1 "--samuel \"$FCT/wt/.a1-review/input-samuel-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json\"")"
if [ "$rc" = "0" ] && grep -q 'unverified -> 2.3f' "$FCT/out" && grep -q 'invalid -> 2.3' "$FCT/out" && grep -qF -- '--samuel' "$FCT/log"; then
  pass_case "FC12b check exit 1: the block prints the branch (invalid -> 2.3 retry, unverified -> 2.3f) and passes --samuel when given"
else fail_case "FC12b rc=$rc log=$(cat "$FCT/log") out=$(cat "$FCT/out")"; fi
rc="$(fc_run 2)"
if [ "$rc" = "2" ] && grep -q 'STOP' "$FCT/out"; then pass_case "FC12c check exit 2: STOP with the same exit code"
else fail_case "FC12c rc=$rc out=$(cat "$FCT/out")"; fi

# FC13-FC15: report, SKILL.md, 05-merge (FR-012)
if fc_has "$FC_S26" 'source_counts' && fc_has "$FC_S26" 'merged_count' && fc_has "$FC_S26" '(title, file:line, reasons)' && fc_has "$FC_S26" 'unverified'; then
  pass_case "FC13 2.6 names the per-source counts, the merged count and each unverified BLOCKER (title, file:line, reasons)"
else fail_case "FC13 2.6 lacks the per-source counts, merged count or unverified BLOCKER lines"; fi
if grep -qF 'pr findings --write' "$FC_SKILL" && ! grep -qF 'via the CLI' "$FC_SKILL"; then pass_case "FC14 SKILL.md names pr findings --write and no longer says the JSON is written via the CLI"
else fail_case "FC14 SKILL.md lacks pr findings --write or keeps the via-the-CLI claim"; fi
FC_PRE="$(sed -n '/^Preconditions:/,/^## 5.1/p' "$MRG")"
if fc_has "$FC_PRE" 'An unverified BLOCKER is a BLOCKER' && fc_has "$FC_PRE" 'never accepted'; then pass_case "FC15a 05-merge precondition: an unverified BLOCKER is a BLOCKER, never accepted"
else fail_case "FC15a 05-merge precondition lacks the unverified-BLOCKER sentence"; fi
if grep -qF '{id: pr-blocker-evidence, verdict:' "$MRG" && grep -qF 'caught:' "$MRG"; then pass_case "FC15b 05-merge names the retro attribution of gate pr-blocker-evidence"
else fail_case "FC15b 05-merge lacks the pr-blocker-evidence retro attribution"; fi

# 2.4 and 2.3 supporting cases
if fc_has "$FC_S23" '.a1-review/input-<source>-<head_sha>.json'; then pass_case "FC16 2.3 writes each parsed block to .a1-review/input-<source>-<head_sha>.json"
else fail_case "FC16 2.3 does not name the input files"; fi
if fc_has "$FC_S24" 'pr findings --write' && fc_has "$FC_S24" '"reinhard+samuel"' && fc_has "$FC_S24" 'never dropped'; then pass_case "FC17 2.4 persists through pr findings --write and keeps unverified BLOCKERs (never dropped)"
else fail_case "FC17 2.4 lacks the --write command or the never-dropped rule"; fi

# ---- review round 1 (PR #264): previous-block comparison, loop guard, sanitised placeholders, trimmed duplicates ----
# Red proof: on the round-0 texts (HEAD 49e02f7 of SKILL.md and 02-review.md) FC7, FC18-FC22, FC23b and FC24 fail (10 red, 166 passed);
# FC23a passes there already and guards against a second statement. Measured red (one edit each on a scratch copy of the text):
#   the template line "Every entry not listed above stays exactly as in your previous block." dropped -> FC18
#   the .prev.json / --previous- / RESTORE sentence dropped from 2.3f -> FC19a; from the 2.3e retry bullet -> FC19b
#   <previous_args> dropped from the 2.3e block or from the 2.4 block -> FC19c
#   the loop-guard wording ("when not yet sent for this head") dropped -> FC20
#   the sanitising sentence dropped -> FC21; dropped_blockers/withdrawn_blockers dropped from 2.6 -> FC22
#   "blocks like any other" repeated in 2.3f -> FC23a; "stays a BLOCKER" re-added in SKILL.md -> FC23b; fix-then-merge sentence back in 2.4 -> FC24
FC_TPL_LINE='Every entry not listed above stays exactly as in your previous block.'
if printf '%s\n' "$FC_TPL" | grep -qxF -- "$FC_TPL_LINE"; then pass_case "FC18 the 2.3f template carries the line that every unlisted entry stays as in the previous block"
else fail_case "FC18 template lacks the unlisted-entries line"; fi
if fc_has "$FC_S23F" '.prev.json' && fc_has "$FC_S23F" '--previous-<source>' && fc_has "$FC_S23F" 'RESTORE' && fc_has "$FC_S23F" 'dropped_blockers' && fc_has "$FC_S23F" 'withdrawn_blockers'; then
  pass_case "FC19a 2.3f: keep the previous block as .prev.json, pass it with --previous-<source>, RESTORE it on an invalid replacement, the command reports dropped/withdrawn"
else fail_case "FC19a 2.3f lacks the previous-block handling"; fi
if fc_has "$FC_S23E" '.prev.json' && fc_has "$FC_S23E" 'RESTORE'; then pass_case "FC19b the 2.3e JSON-only retry keeps the previous block as .prev.json and RESTOREs it when the replacement stays invalid"
else fail_case "FC19b 2.3e retry bullet lacks the .prev.json / RESTORE rule"; fi
if fc_has "$FC_B23E" '<previous_args>' && fc_has "$(fence_of "$FC_S24")" '<previous_args>'; then pass_case "FC19c the 2.3e check and the 2.4 write both take <previous_args>"
else fail_case "FC19c <previous_args> missing from the 2.3e or the 2.4 block"; fi
if fc_has "$FC_S23E" 'when not yet sent for this head' && fc_has "$FC_B23E" 'unverified -> 2.3f (when not yet sent for this head), else 2.3a'; then pass_case "FC20 2.3e loop guard: unverified goes to 2.3f only when it was not yet sent for this head, else to 2.3a"
else fail_case "FC20 2.3e lacks the loop guard"; fi
if fc_has "$FC_S23F" 'newlines and backticks removed' && fc_has "$FC_S23F" '200 characters'; then pass_case "FC21 2.3f: <title> and <file> are filled with newlines and backticks removed, cut to 200 characters"
else fail_case "FC21 2.3f lacks the placeholder sanitising sentence"; fi
if fc_has "$FC_S26" 'dropped_blockers' && fc_has "$FC_S26" 'withdrawn_blockers'; then pass_case "FC22 2.6 reports dropped and withdrawn BLOCKERs from the command output"
else fail_case "FC22 2.6 lacks dropped_blockers / withdrawn_blockers"; fi
FC_ALL_TXT="$(cat "$SK"/a1-pr-review/workflows/*.md "$FC_SKILL")"
if [ "$(printf '%s\n' "$FC_ALL_TXT" | grep -cF 'blocks like any other')" = "1" ]; then pass_case "FC23a the 'blocks like any other' rule is written once in the skill"
else fail_case "FC23a 'blocks like any other' occurs $(printf '%s\n' "$FC_ALL_TXT" | grep -cF 'blocks like any other') times"; fi
if [ "$(printf '%s\n' "$FC_ALL_TXT" | grep -cF 'stays a BLOCKER')" = "0" ]; then pass_case "FC23b no second statement 'stays a BLOCKER' (SKILL.md, 2.3f, Failure modes point to 2.3e)"
else fail_case "FC23b 'stays a BLOCKER' occurs $(printf '%s\n' "$FC_ALL_TXT" | grep -cF 'stays a BLOCKER') times"; fi
if ! fc_has "$FC_S24" 'fix-then-merge'; then pass_case "FC24 2.4 does not repeat the fix-then-merge rule of 05-merge"
else fail_case "FC24 2.4 repeats the fix-then-merge rule"; fi
