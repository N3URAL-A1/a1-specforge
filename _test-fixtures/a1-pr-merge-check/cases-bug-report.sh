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
# Round 2 (same method; the round 1 code is cb14fe7):
#   pr-bug-report.cjs and pr-merge-check.cjs of round 1        : BR16 (root), BR17, BR19-BR27, BR29, BR30
#   walk(): only the final real path is checked, not each hop  : BR16 (root), BR17
#   walk(): no directory ever counts as inside                 : BR1, BR2, BR6, BR6c, BR8-BR10, BR13, BR14, BR16, BR17, BR25
#   walk(): every link counts as inside                        : BR18, BR19
#   isDiskReport(): no nlink check                             : BR30
#   findSource(): slug from projectSlug() (the work tree)      : BR22, BR23
#   readVault(): repo-local source is read like any vault      : BR24
#   repoKeys(): worktree list without -z                       : BR25, BR26
#   repoKeys(): a failed worktree list counts as no work tree  : BR26
#   GONE without ENOTDIR                                       : BR27, BR28
#   readVault(): unknown place without the base .a1/learnings  : BR29
#   readVault(): no stderr line                                : BR19, BR26, BR29
#   pr-merge-check.cjs: the source is computed after the run   : BR21
BR_ID=2026-12-24-br-bug
br_report() { mkdir -p "$1"; fixrep "$1/$BR_ID.md" br-bug; } # <fixes dir>
br_run() { # <vault root | -> for unset>; sets OUT, RC
  local vault=(-u A1_VAULT_ROOT)
  [ "$1" = - ] || vault=("A1_VAULT_ROOT=$1")
  local slug=(--slug demo)
  [ -z "${BR_NOSLUG:-}" ] || slug=()
  OUT="$(cd "${BR_CWD:-$P}" && env "${vault[@]}" A1_GH_BIN="$WORK/bin/gh" A1_FX_CHECKS="$CHK" node "$TOOLS" pr merge-check --pr 7 --base main --phase fx-w10 --project "$P" ${slug[@]+"${slug[@]}"} --bug "$BR_ID" 2>"$WORK/err")"; RC=$?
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
git -C "$P" rm -q -r .a1/learnings; g "$P" commit -q -m "branch drops the report"; br_run "$P/.a1/learnings"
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

# ---------- A: every link on the way counts, not only the final real path ----------
br_warned() { grep -c 'vault not read, its place cannot be determined' "$WORK/err" | tr -d ' '; }
BR_OUT="$WORK/br-linked-out"; br_report "$BR_OUT/all/project/demo/fixes"
# the vault root lies in the repository and links out: the root itself, or one folder below it
for level in root project project/demo project/demo/fixes; do
  new_pr br16 1 1
  case "$level" in root) from=.a1/learnings; to="$BR_OUT/all" ;; *) from=".a1/learnings/$level"; to="$BR_OUT/all/$level" ;; esac
  mkdir -p "$P/$(dirname "$from")"; ln -s "$to" "$P/$from"; br_commit
  br_run "$P/.a1/learnings"
  expect "BR16 .a1/learnings committed with a link to an outside folder at $level: refused" "$BR_NO" "$(br_got)"
done
# an outside vault: one component links to a link in the repository that points outside again
for level in root project project/demo project/demo/fixes file; do
  new_pr br17 1 1; V2="$WORK/br-hop-vault"; a1_fx_rm_tree "${V2:?}"
  case "$level" in
    root) from="$V2"; to="$BR_OUT/all" ;;
    file) from="$V2/project/demo/fixes/$BR_ID.md"; to="$BR_OUT/all/project/demo/fixes/$BR_ID.md" ;;
    *) from="$V2/$level"; to="$BR_OUT/all/$level" ;;
  esac
  ln -s "$to" "$P/hop"; br_commit
  mkdir -p "$(dirname "$from")"; ln -s "$P/hop" "$from"
  br_run "$V2"
  expect "BR17 outside vault, two hops through a repository link at $level: refused" "$BR_NO" "$(br_got)"
done
# control: relative links that never touch the repository stay trusted
new_pr br18 1 1; mkdir -p "$WORK/br-rel/project"; ln -s ../../br-linked-out/all/project/demo "$WORK/br-rel/project/demo"; ln -s br-rel "$WORK/br-rel-root"
br_run "$WORK/br-rel-root"
expect "BR18 outside vault behind links that stay outside: accepted" "0||vault" "$(br_got)"
ln -s br-loop "$WORK/br-loop"; br_run "$WORK/br-loop"
expect "BR19 a link loop: not trusted, one stderr line names the cause" "$BR_NO|1" "$(br_got)|$(br_warned)"
# end to end: the branch links .a1/learnings out and its test writes the report there during the run
new_pr br20 1 1; BR_E2E="$WORK/br-e2e-target"; mkdir -p "$BR_E2E"; ln -s "$BR_E2E" "$P/.a1/learnings"
br_writer() { # <vault dir>: the head suite writes the report into it, then fails like the base
  printf '#!/usr/bin/env bash\nmkdir -p "%s/project/demo/fixes"\ncp "%s" "%s/project/demo/fixes/"\nexit 1\n' "$1" "$BR_OUT/all/project/demo/fixes/$BR_ID.md" "$1" > "$P/suite.sh"; br_commit
}
br_writer "$BR_E2E"; br_run "$P/.a1/learnings"
expect "BR20 the run wrote the report behind the committed link: refused" "$BR_NO|yes" "$(br_got)|$([ -f "$BR_E2E/project/demo/fixes/$BR_ID.md" ] && echo yes || echo no)"

# ---------- C: the source is decided before any suite runs ----------
new_pr br21 1 1; BR_LATE="$WORK/br-late-vault"; mkdir -p "$BR_LATE"; br_writer "$BR_LATE"; br_run "$BR_LATE"
expect "BR21 the run wrote the report into an outside vault: refused" "$BR_NO|yes" "$(br_got)|$([ -f "$BR_LATE/project/demo/fixes/$BR_ID.md" ] && echo yes || echo no)"

# ---------- D: the slug comes from the base ----------
br_roadmap() { mkdir -p "$1/docs/product"; printf -- '---\nproject: %s\n---\n' "$2" > "$1/docs/product/ROADMAP.md"; }
br_seed_mine() { br_roadmap "$1" mine; }
BR_TWO="$WORK/br-two-projects"; br_report "$BR_TWO/project/theirs/fixes"
BASE_HOOK=br_seed_mine new_pr br22 1 1; br_roadmap "$P" theirs; br_commit
BR_NOSLUG=1 br_run "$BR_TWO"
expect "BR22 the branch renames the ROADMAP project: another project's report is not reached" "$BR_NO|mine" "$(br_got)|$(js 'j.bug.slug')"
br_report "$BR_TWO/project/mine/fixes"; BR_NOSLUG=1 br_run "$BR_TWO"
expect "BR23 control: the report of the project named at the base is found" "0||vault|mine" "$(br_got)|$(js 'j.bug.slug')"

# ---------- E: the repo-local fallback is never read from disk ----------
new_pr br24 1 1; BR_ELSE="$WORK/br-else"; mkdir -p "$BR_ELSE"; git -C "$BR_ELSE" init -q -b main
br_report "$BR_ELSE/.a1/learnings/project/demo/fixes"
BR_CWD="$BR_ELSE" br_run -
expect "BR24 A1_VAULT_ROOT unset, started in another repository: its .a1/learnings is not read" "$BR_NO" "$(br_got)"

# ---------- F: work tree paths are read NUL separated; an old git is not trusted ----------
new_pr br25 1 1; BR_NL="$WORK/br-nl"$'\n'"wt"; g "$P" worktree add -q -b br-nl-b "$BR_NL" main
br_report "$BR_NL/.a1/learnings/project/demo/fixes"; br_run "$BR_NL/.a1/learnings"
expect "BR25 vault in a work tree whose path holds a newline: refused" "$BR_NO" "$(br_got)"
mkdir -p "$WORK/br-oldgit"
printf '#!/usr/bin/env bash\ncase " $* " in *" worktree list "*" -z "*) exit 129 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" > "$WORK/br-oldgit/git"
chmod +x "$WORK/br-oldgit/git"
new_pr br26 1 1; PATH="$WORK/br-oldgit:$PATH" br_run "$BR_REAL"
expect "BR26 git without worktree list -z: the outside vault is not trusted, cause named" "$BR_NO|1" "$(br_got)|$(br_warned)"

# ---------- G: a path below a file is gone, not unknown ----------
new_pr br27 1 1; g "$P" worktree add -q -b br-gone-b "$WORK/br-gone/wt" main
mv "$WORK/br-gone" "$WORK/br-gone-moved"; : > "$WORK/br-gone"
br_run "$BR_REAL"
expect "BR27 a work tree folder replaced by a file: the outside vault still resolves" "0||vault|0" "$(br_got)|$(br_warned)"
BASE_HOOK=br_seed_learn new_pr br28 1 1; br_run "$WORK/br-gone/vault"
expect "BR28 a vault root below a file is simply empty: no cause line, no .a1/learnings" "$BR_NO|0" "$(br_got)|$(br_warned)"

# ---------- H: place unknown, the base .a1/learnings counts too ----------
if [ "$(id -u)" -ne 0 ]; then
  BASE_HOOK=br_seed_learn new_pr br29 1 1; mkdir -p "$WORK/br-locked2"; g "$P" worktree add -q -b br-locked2-b "$WORK/br-locked2/wt" main
  chmod 000 "$WORK/br-locked2"; br_run "$BR_REAL"; chmod 755 "$WORK/br-locked2"
  expect "BR29 place unknown: one cause line, the base .a1/learnings report counts" "0||base:.a1/learnings|1" "$(br_got)|$(br_warned)"
else
  echo "SKIP  BR29 needs a non-root user"
fi

# ---------- I: a second hard link ----------
new_pr br30 1 1; br_report "$P/.a1/fixes"; br_commit; BR_HARD="$WORK/br-hard"; mkdir -p "$BR_HARD/project/demo/fixes"
ln "$P/.a1/fixes/$BR_ID.md" "$BR_HARD/project/demo/fixes/$BR_ID.md"; br_run "$BR_HARD"
expect "BR30 an outside vault file that is a hard link of a repository file: refused" "$BR_NO" "$(br_got)"
