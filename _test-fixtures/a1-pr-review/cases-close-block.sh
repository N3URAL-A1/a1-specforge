# Spec 027 slice 4 PR B (FR-026, plan D17): the feature close block F of workflows/05-merge.md, and the quoted-heredoc
# conversion of the run record block's PHASE assignment.
# Sourced by run-tests.sh (uses pass_case, fail_case, bj, BJ, mk_workdir, RRB).
#
# Measured red (each on a git-archive copy of 05-merge.md, suite run):
#   `exit "$RC"` removed from the F block      -> CB1
#   the F block placed before the G block      -> the order case (DCMFGRP)
#   the "<"* arm removed from the F `case`     -> CB2 (the placeholder run calls the stub)
#   the run record block back to PHASE='<phase_name>' -> FLR (the quote breaks out and runs the substitution)
# Spec 059 wave 12 (FR-026): the remote delete is ONE call of `pr branch-delete --pr <n> --project <repo_root>` (the helper proves MERGED, reads the
# tip and deletes with the lease); the block runs no gh and no git of its own. Exit 1 with reason fork or branch_moved is a WARN and the close-out goes
# on, every other non-zero exit is a STOP before `feature close` (CB3a branch_moved mapped to STOP -> red).

FB="$(bj 'b.find(x=>/feature close/.test(x)&&!/prose_required/.test(x))')"
if printf '%s' "$FB" | grep -qF 'feature close --by "$SPEC_ID" --pr <n>' && printf '%s' "$FB" | grep -qF 'RC=$?' \
   && printf '%s' "$FB" | grep -qF 'echo "STOP: feature close exit=$RC"; exit "$RC"' && printf '%s' "$FB" | grep -qE 'case "\$SPEC_ID" in ""\|none\|"<"\*\)'; then
  pass_case "CB1 the F block carries feature close --by \"\$SPEC_ID\" --pr <n>, RC=\$?, exit \"\$RC\" and a case that skips none"
else fail_case "CB1 F block incomplete: $FB"; fi

# CB2 stub run (RR-guard pattern): stub a1-tools.cjs, gh and git on PATH.
mk_workdir CBT cb-close; mkdir -p "$CBT/repo/_shared" "$CBT/rr" "$CBT/bin"
cat > "$CBT/repo/_shared/a1-tools.cjs" <<'STUB'
const a = process.argv.slice(2);
require("fs").appendFileSync(process.env.CB_LOG, a.join(" ") + "\n");
if (process.env.CB_CHECK_RC && a.includes("--check-only")) process.exit(Number(process.env.CB_CHECK_RC));
if (a[0] === "pr" && a[1] === "branch-delete") {
  if (process.env.CB_BD_OUT) process.stdout.write(process.env.CB_BD_OUT + "\n");
  process.exit(Number(process.env.CB_BD_RC || 0));
}
STUB
cat > "$CBT/bin/gh" <<'STUB'
#!/bin/sh
echo "gh $*" >> "$CB_GITLOG"
echo MERGED
STUB
cat > "$CBT/bin/git" <<'STUB'
#!/bin/sh
echo "git $*" >> "$CB_GITLOG"
exit 0
STUB
chmod +x "$CBT/bin/gh" "$CBT/bin/git"
cb_run() { # $1 = caller_spec_id value (empty: leave the placeholder; may hold a newline, substituted by node)
  printf '%s' "$FB" | sed -e "s#<repo_root>#$CBT/rr#g" -e "s#<repo>#$CBT/repo#g" -e "s#<n>#7#g" > "$CBT/blk0.sh"
  if [ -n "$1" ]; then node -e 'const fs=require("fs");fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[1],"utf8").split("<caller_spec_id>").join(process.argv[3]))' "$CBT/blk0.sh" "$CBT/blk.sh" "$1"; else cp "$CBT/blk0.sh" "$CBT/blk.sh"; fi
  : > "$CBT/log"; : > "$CBT/gitlog"
  (cd "$CBT" && PATH="$CBT/bin:$PATH" CB_LOG="$CBT/log" CB_GITLOG="$CBT/gitlog" bash "$CBT/blk.sh" > "$CBT/out" 2>&1); echo $?
}
rc="$(cb_run "")"
if [ "$rc" = "0" ] && grep -q 'SKIP: feature close' "$CBT/out" && [ ! -s "$CBT/log" ]; then pass_case "CB2a unreplaced <caller_spec_id>: SKIP printed, the stub never ran"
else fail_case "CB2a rc=$rc log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(cb_run fx-spec)"
if [ "$rc" = "0" ] && [ "$(wc -l < "$CBT/log")" = "3" ] && [ "$(sed -n 1p "$CBT/log")" = "feature close --check-only --by fx-spec --pr 7" ] && [ "$(sed -n 2p "$CBT/log")" = "pr branch-delete --pr 7 --project $CBT/rr" ] && [ "$(sed -n 3p "$CBT/log")" = "feature close --by fx-spec --pr 7" ]; then pass_case "CB2b spec id fx-spec: three stub lines in order, 'feature close --check-only --by fx-spec --pr 7', 'pr branch-delete --pr 7 --project <repo_root>', then 'feature close --by fx-spec --pr 7'"
else fail_case "CB2b rc=$rc log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
if [ ! -s "$CBT/gitlog" ]; then pass_case "CB2c the block runs no gh and no git of its own (the one delete call is the helper's; an already gone branch is the helper's exit 0)"
else fail_case "CB2c gh/git calls: $(cat "$CBT/gitlog")"; fi
rc="$(CB_BD_OUT='{"ok":true,"state":"MERGED","result":"deleted"}' cb_run fx-spec)"
if [ "$rc" = "0" ] && [ ! -s "$CBT/gitlog" ] && [ "$(sed -n 2p "$CBT/log")" = "pr branch-delete --pr 7 --project $CBT/rr" ] && [ "$(sed -n 3p "$CBT/log")" = "feature close --by fx-spec --pr 7" ]; then pass_case "CB2e helper exit 0 (deleted): the helper call, then feature close; no gh and no git call, no raw push in the block"
else fail_case "CB2e rc=$rc gh/git calls: $(tr '\n' '|' < "$CBT/gitlog") log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(cb_run '$(touch PWNED)')"
if [ -z "$(find "$CBT" -name PWNED)" ] && [ "$rc" = "2" ] && [ ! -s "$CBT/log" ] && grep -q 'STOP: bad spec id' "$CBT/out"; then pass_case "CB2d a \$(touch PWNED) spec id is not executed (no PWNED file, STOP bad spec id, the stub never ran)"
else fail_case "CB2d rc=$rc found=$(find "$CBT" -name PWNED) log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi

# FLR the run record block: a phase value with a quote must not run (the old PHASE='...' form broke out of the quotes).
rc="$(rr_run "x'\$(touch PWNED)'")"
if [ -z "$(find "$RRT" -name PWNED)" ] && [ "$rc" = "2" ] && [ "$(wc -l < "$RRT/log")" = "1" ] && grep -q 'STOP: bad phase name' "$RRT/out"; then pass_case "FLR a phase value x'\$(touch PWNED)' ends with STOP bad phase name, runs no substitution and writes no PWNED file"
else fail_case "FLR rc=$rc found=$(find "$RRT" -name PWNED) log=$(cat "$RRT/log") out=$(cat "$RRT/out")"; fi

# CB3 (SEC-4, wave 12): the remote delete is the helper call, after the --check-only pass; a moved tip and a fork head are a WARN, every other
# refusal a STOP. The tip, fork and MERGED checks live in the helper (BL-* cases of a1-merge-lane).
BD_MOVED='{"ok":false,"state":"MERGED","result":"refused","reason":"branch_moved"}'
rc="$(CB_BD_RC=1 CB_BD_OUT="$BD_MOVED" cb_run fx-spec)"
if [ "$rc" = "0" ] && [ ! -s "$CBT/gitlog" ] && grep -q 'WARN: remote branch left' "$CBT/out" && [ "$(sed -n 3p "$CBT/log")" = "feature close --by fx-spec --pr 7" ]; then pass_case "CB3a helper exit 1 branch_moved (the tip moved, nothing deleted): WARN, no git call, the close-out goes on"
else fail_case "CB3a rc=$rc gh/git calls: $(tr '\n' '|' < "$CBT/gitlog") log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(CB_BD_RC=1 CB_BD_OUT='{"ok":false,"state":"MERGED","result":"refused","reason":"fork"}' cb_run fx-spec)"
if [ "$rc" = "0" ] && [ ! -s "$CBT/gitlog" ] && grep -q 'WARN: remote branch left' "$CBT/out" && [ "$(sed -n 3p "$CBT/log")" = "feature close --by fx-spec --pr 7" ]; then pass_case "CB3b helper exit 1 fork (a cross-repository PR): WARN, no git call, the close-out goes on"
else fail_case "CB3b rc=$rc gh/git calls: $(tr '\n' '|' < "$CBT/gitlog") log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(CB_CHECK_RC=1 cb_run fx-spec)"
if [ "$rc" = "1" ] && [ ! -s "$CBT/gitlog" ] && [ "$(wc -l < "$CBT/log")" = "1" ] && ! grep -q 'branch-delete' "$CBT/log" && grep -q 'STOP: feature close --check-only exit=1' "$CBT/out"; then pass_case "CB3c a refusing --check-only (exit 1): STOP, the helper never ran, the real feature close never ran"
else fail_case "CB3c rc=$rc git calls: $(tr '\n' '|' < "$CBT/gitlog") log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(CB_BD_RC=2 CB_BD_OUT='{"ok":false,"result":"unverifiable","reason":"branch_name_invalid"}' cb_run fx-spec)"
if [ "$rc" = "2" ] && [ "$(wc -l < "$CBT/log")" = "2" ] && grep -q 'STOP: pr branch-delete exit=2' "$CBT/out"; then pass_case "CB3d helper exit 2 (a bad branch name): STOP, the real feature close never ran"
else fail_case "CB3d rc=$rc log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(CB_BD_RC=1 CB_BD_OUT='{"ok":false,"state":"OPEN","result":"refused","reason":"not_merged"}' cb_run fx-spec)"
if [ "$rc" = "1" ] && [ "$(wc -l < "$CBT/log")" = "2" ] && grep -q 'STOP: pr branch-delete exit=1' "$CBT/out"; then pass_case "CB3e helper exit 1 with another reason (not_merged): STOP before feature close"
else fail_case "CB3e rc=$rc log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(CB_BD_RC=77 cb_run fx-spec)"
if [ "$rc" = "77" ] && [ "$(wc -l < "$CBT/log")" = "2" ] && grep -q 'STOP: pr branch-delete exit=77' "$CBT/out"; then pass_case "CB3f helper exit 77 (an intent child): STOP, exit code passed on, feature close never ran"
else fail_case "CB3f rc=$rc log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi

# CB4 (SEC-2): a spec id of more than one line (a newline after a harmless first line) ends with STOP before anything runs; the
# call lines use "$SPEC_ID", never the raw placeholder. Measured red against the pre-fix block: the touch ran.
rc="$(cb_run "$(printf 'ok\ntouch PWNED')")"
if [ -z "$(find "$CBT" -name PWNED)" ] && [ "$rc" = "2" ] && [ ! -s "$CBT/log" ] && grep -q 'STOP: bad spec id' "$CBT/out"; then pass_case "CB4a spec id 'ok' + newline + 'touch PWNED': STOP bad spec id, no PWNED file, the stub never ran"
else fail_case "CB4a rc=$rc found=$(find "$CBT" -name PWNED) log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
rc="$(cb_run "$(printf 'ok\n\nA1_SPEC_EOF\ntouch PWNED')")"
if [ -z "$(find "$CBT" -name PWNED)" ] && [ "$rc" = "2" ] && [ ! -s "$CBT/log" ]; then pass_case "CB4b a value that closes the heredoc after an empty line (the terminator line, then 'touch PWNED'): STOP before the command, no PWNED file"
else fail_case "CB4b rc=$rc found=$(find "$CBT" -name PWNED) log=$(cat "$CBT/log") out=$(cat "$CBT/out")"; fi
# CB4d KNOWN LIMIT (PR B review fix round 2, Samuel MINOR-1): a value that CONTAINS the terminator closes the heredoc early; the guard
# sees only "ok" and the command after the terminator runs. This case documents today's behaviour, it is NOT coverage: the only control
# is the orchestrator's newline strip (prompt level). Follow-up: carry placeholder values via a Write-tool file or env var, not shell source.
rc="$(cb_run "$(printf 'ok\nA1_SPEC_EOF\ntouch PWNED')")"
if [ -n "$(find "$CBT" -name PWNED)" ]; then pass_case "CB4d (documented limit, not coverage) a value holding the terminator line then 'touch PWNED': the command still runs; only the orchestrator newline strip stops it"
else fail_case "CB4d the documented limit no longer holds (good news: update the docs and this case) rc=$rc out=$(cat "$CBT/out")"; fi
while IFS= read -r pwned_f; do [ -n "$pwned_f" ] && a1_fx_rm_tree "$pwned_f"; done < <(find "$CBT" -name PWNED)
if ! printf '%s' "$FB" | grep -q '<caller_spec_id>.*--pr\|--by <'; then pass_case "CB4c the F block call lines carry no raw <caller_spec_id> after the heredoc"; else fail_case "CB4c raw placeholder on a call line"; fi

# FLN the run record block: a phase value of two lines ends with STOP bad phase name before the second call.
RRNL="$(printf 'ok\ntouch PWNED')"
printf '%s' "$RRB" | sed -e "s#<repo>#$RRT/repo#g" -e "s#<worktree_path>#$RRT/wt#g" -e "s#<n>#7#g" > "$RRT/blk0.sh"
node -e 'const fs=require("fs");fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[1],"utf8").split("<phase_name>").join(process.argv[3]))' "$RRT/blk0.sh" "$RRT/blk.sh" "$RRNL"
: > "$RRT/log"; (cd "$RRT" && RR_LOG="$RRT/log" bash "$RRT/blk.sh" > "$RRT/out" 2>&1); rc=$?
if [ -z "$(find "$RRT" -name PWNED)" ] && [ "$rc" = "2" ] && [ "$(wc -l < "$RRT/log")" = "1" ] && grep -q 'STOP: bad phase name' "$RRT/out"; then pass_case "FLN a phase value 'ok' + newline + 'touch PWNED': STOP bad phase name, no PWNED file, one stub call only"
else fail_case "FLN rc=$rc found=$(find "$RRT" -name PWNED) log=$(cat "$RRT/log") out=$(cat "$RRT/out")"; fi

# CB5 (review fix round 1, R5): the F block's bash case for <issue_tags> rejects what ISSUES_RE rejects in structure (trailing or
# leading comma, empty tag, a tag starting with _ or -), STOP before the check-only call; a valid list is passed to both calls.
cb_tags() { # $1 = issue_tags value
  printf '%s' "$FB" | sed -e "s#<repo_root>#$CBT/rr#g" -e "s#<repo>#$CBT/repo#g" -e "s#<n>#7#g" -e "s#<caller_spec_id>#fx-spec#g" > "$CBT/blk0.sh"
  node -e 'const fs=require("fs");fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[1],"utf8").split("<issue_tags>").join(process.argv[3]))' "$CBT/blk0.sh" "$CBT/blk.sh" "$1"
  : > "$CBT/log"; : > "$CBT/gitlog"
  (cd "$CBT" && PATH="$CBT/bin:$PATH" CB_LOG="$CBT/log" CB_GITLOG="$CBT/gitlog" bash "$CBT/blk.sh" > "$CBT/out" 2>&1); echo $?
}
for v in 'a,' ',a' 'a,,b' 'a,_b' 'a,-b' '-a' '_a'; do
  rc="$(cb_tags "$v")"
  if [ "$rc" = "2" ] && [ ! -s "$CBT/log" ] && grep -q 'STOP: bad issue tags' "$CBT/out"; then pass_case "CB5a F block issue tags '$v': STOP bad issue tags before the check-only call"
  else fail_case "CB5a F block issue tags '$v' rc=$rc log=$(cat "$CBT/log")"; fi
done
rc="$(cb_tags 'a-,b_,c9')"
if [ "$rc" = "0" ] && [ "$(sed -n 1p "$CBT/log")" = "feature close --check-only --by fx-spec --pr 7 --issues a-,b_,c9" ] && [ "$(sed -n 3p "$CBT/log")" = "feature close --by fx-spec --pr 7 --issues a-,b_,c9" ]; then pass_case "CB5b F block issue tags a-,b_,c9: passed to both calls"
else fail_case "CB5b rc=$rc log=$(cat "$CBT/log")"; fi
