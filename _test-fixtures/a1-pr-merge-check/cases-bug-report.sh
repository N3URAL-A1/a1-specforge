# shellcheck shell=bash
# Where the --bug report may come from (pr-bug-report.cjs): a vault inside the checked repository is never read from disk.
# Sourced by run-tests.sh (uses new_pr, expect, js, reasons, fixrep, g, WORK, TOOLS, CHK).
#
# Measured red (git-archive copy, one mutation each, suite run; cases that fail):
#   pr-merge-check.cjs as before this change (782641d): BR1, BR2, BR5-BR11, BR13-BR15 (BR3, BR4: only the missing bug field)
#   pr-bug-report.cjs placeOf(): every path counts as 'outside'                      : BR1, BR2, BR5, BR6, BR6b, BR6c, BR8-BR10, BR13-BR15
#   pr-bug-report.cjs isDiskReport(): no placeOf() on the report file                : BR10
#   pr-bug-report.cjs repoKeys(): only `project` (no work tree list, no main tree)   : BR13-BR15
#   pr-bug-report.cjs repoKeys(): an unreadable work tree is skipped like a missing one : BR15
#   pr-bug-report.cjs bugSource(): the base .a1/learnings path dropped               : BR6, BR6b, BR6c
#   base read at HEAD instead of the base sha, bug field written without --bug       : N3, BR1, BR3-BR5, BR9, BR12
BR_ID=2026-12-24-br-bug
br_report() { mkdir -p "$1"; fixrep "$1/$BR_ID.md" br-bug; } # <fixes dir>
br_run() { # <vault root | -> for unset>; sets OUT, RC
  local vault=(-u A1_VAULT_ROOT)
  [ "$1" = - ] || vault=("A1_VAULT_ROOT=$1")
  OUT="$(cd "$P" && env "${vault[@]}" A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 --slug demo --bug "$BR_ID" 2>"$WORK/err")"; RC=$?
}
br_got() { printf '%s|%s|%s' "$RC" "$(reasons)" "$(js 'j.bug.source')"; }
BR_NO="1|bug_unresolved|null"
br_commit() { g "$P" add -A; g "$P" commit -q -m "branch brings its report"; }

# ---------- the five cases of the finding ----------
new_pr br1 1 1; br_report "$P/.a1/learnings/project/demo/fixes"; br_commit
br_run "$P/.a1/learnings"
expect "BR1 hull env, report only on the PR branch under .a1/learnings: refused" "$BR_NO" "$(br_got)"
new_pr br2 1 1; br_report "$P/.a1/learnings/project/demo/fixes"
br_run "$P/.a1/learnings"
expect "BR2 hull env, report not committed: not accepted" "null|yes" "$(js 'j.bug.source+"|"+(j.reasons.some(r=>r.reason==="bug_unresolved")?"yes":"no")')"
new_pr br3 1 1; br_report "$P/.a1/fixes"; br_commit
br_run "$P/.a1/learnings"
expect "BR3 hull env, report only on the PR branch under .a1/fixes: refused" "$BR_NO" "$(br_got)"
mkdir -p "$WORK/br-empty-vault"
br_run "$WORK/br-empty-vault"
expect "BR4 separate empty vault, report only on the branch: refused" "$BR_NO" "$(br_got)"
P="$WORK/br1"; br_run -
expect "BR5 A1_VAULT_ROOT unset (repo-local fallback), report only on the branch: refused" "$BR_NO" "$(br_got)"

# ---------- the base counts ----------
br_seed_learn() { br_report "$1/.a1/learnings/project/demo/fixes"; }
BASE_HOOK=br_seed_learn new_pr br6 1 1; br_run "$P/.a1/learnings"
expect "BR6 report under .a1/learnings at the base, hull env: accepted" "0||base:.a1/learnings" "$(br_got)"
br_run -
expect "BR6b the same with A1_VAULT_ROOT unset: accepted" "0||base:.a1/learnings" "$(br_got)"
g "$P" rm -q -r .a1/learnings; g "$P" commit -q -m "branch drops the report"; br_run "$P/.a1/learnings"
expect "BR6c the vault folder is gone on the branch, the base still counts" "0||base:.a1/learnings" "$(br_got)"
br_seed_fixes() { br_report "$1/.a1/fixes"; }
BASE_HOOK=br_seed_fixes new_pr br7 1 1; br_run "$P/.a1/learnings"
expect "BR7 report under .a1/fixes at the base, hull env: accepted" "0||base:.a1/fixes" "$(br_got)"

# ---------- untracked and gitignored ----------
br_ignore() { printf '.a1/learnings/\n' > "$1/.gitignore"; }
BASE_HOOK=br_ignore new_pr br8 1 1; br_report "$P/.a1/learnings/project/demo/fixes"
br_run "$P/.a1/learnings"
expect "BR8 untracked and gitignored report (no dirty_tree to stop it): refused" "$BR_NO" "$(br_got)"

# ---------- links ----------
new_pr br9 1 1; br_report "$P/.a1/learnings/project/demo/fixes"; br_commit
ln -s "$P/.a1/learnings" "$WORK/br-root-link"
br_run "$WORK/br-root-link"
expect "BR9 vault root outside that links into the repository: refused" "$BR_NO" "$(br_got)"
BR_EXT="$WORK/br-link-vault"; mkdir -p "$BR_EXT/project/demo/fixes"
ln -s "$P/.a1/learnings/project/demo/fixes/$BR_ID.md" "$BR_EXT/project/demo/fixes/$BR_ID.md"
br_run "$BR_EXT"
expect "BR10 report file in an outside vault that links into the repository: refused" "$BR_NO" "$(br_got)"

# ---------- a real outside vault stays as it was ----------
BR_REAL="$WORK/br-real-vault"; br_report "$BR_REAL/project/demo/fixes"
new_pr br11 1 1; br_run "$BR_REAL"
expect "BR11 real outside vault: accepted" "0||vault" "$(br_got)"
mc
expect "BR12 without --bug the report carries no bug field" "false" "$(js '"bug" in j')"

# ---------- other work trees of the repository ----------
g "$P" worktree add -q -b br-other "$WORK/br-other-wt" main
br_report "$WORK/br-other-wt/.a1/learnings/project/demo/fixes"
br_run "$WORK/br-other-wt/.a1/learnings"
expect "BR13 vault inside another work tree of the repository: refused" "$BR_NO" "$(br_got)"
new_pr br14 1 1; BR_MAIN="$P"; g "$P" checkout -q main; g "$P" worktree add -q "$WORK/br14-wt" feat
br_report "$BR_MAIN/.a1/learnings/project/demo/fixes"
P="$WORK/br14-wt"; br_run "$BR_MAIN/.a1/learnings"
expect "BR14 linked work tree checked, vault inside the main work tree: refused" "$BR_NO" "$(br_got)"
# a work tree whose place cannot be determined (no search permission): the disk is not trusted
if [ "$(id -u)" -ne 0 ]; then
  new_pr br15 1 1; mkdir -p "$WORK/br-locked"; g "$P" worktree add -q -b br-locked-b "$WORK/br-locked/wt" main
  chmod 000 "$WORK/br-locked"; br_run "$BR_REAL"; chmod 755 "$WORK/br-locked"
  expect "BR15 a work tree that cannot be read: the outside vault is not trusted" "$BR_NO" "$(br_got)"
else
  echo "SKIP  BR15 needs a non-root user"
fi
