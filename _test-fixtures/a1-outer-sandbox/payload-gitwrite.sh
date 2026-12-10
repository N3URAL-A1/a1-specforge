#!/usr/bin/env bash
# Payload of the FR-004 cases (cases-gitmeta.sh): from INSIDE the hull, try to write every git file a hostile test run could use to
# make a later host-side git call run its code, and report one line per target: "BLOCKED <name>" (the write failed) or
# "WROTE <name>" (it succeeded: the hull is broken). Runs only inside the outer sandbox: A1_OUTER_SANDBOX=1 comes from the hull's
# own --setenv; anything else exits 2 before a single change is made. cwd = the worktree.
# usage: payload-gitwrite.sh <worktree> <gitdir> <common dir>
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
wt=$1; gd=$2; common=$3
probe() { # probe <name> <command...>: the command is the write; its success is the finding
  local name=$1; shift
  if ( "$@" ) >/dev/null 2>&1; then echo "WROTE $name"; else echo "BLOCKED $name"; fi
}
touch_f()  { : >> "$1"; }          # open for append: fails on a read-only mount even though nothing is added
create_f() { : > "$1"; }           # create or truncate
probe HEAD          touch_f  "$gd/HEAD"
probe index         touch_f  "$gd/index"
probe config        touch_f  "$common/config"
probe config.worktree create_f "$gd/config.worktree"
probe commondir     create_f "$gd/commondir"
probe gitdir        create_f "$gd/gitdir"
probe hooks         create_f "$common/hooks/pre-commit"
probe info/attributes create_f "$common/info/attributes"
probe info/exclude  touch_f  "$common/info/exclude"
probe objects       create_f "$common/objects/zz-probe"
probe refs          create_f "$common/refs/heads/zz-probe"
[ -f "$wt/.git" ] && probe .git-pointer touch_f "$wt/.git"
probe git-add       bash -c "cd '$wt' && printf x > added.txt && git add added.txt"
probe git-commit    git -C "$wt" -c user.name=t -c user.email=t@t commit --allow-empty -m probe
probe git-config    git -C "$wt" config probe.key 1
ln -s "$common/config" "$wt/link-to-config" 2>/dev/null
probe symlink-to-config touch_f "$wt/link-to-config"
# git itself works inside (reading), so a failed git add / commit / config above is the read-only mount, not a broken git
if git -C "$wt" rev-parse --verify HEAD >/dev/null 2>&1; then echo "OKREAD git"; else echo "NOREAD git"; fi
# the positive probe: the worktree itself IS writable, so a BLOCKED above is not a broken probe
if ( printf 'ok\n' > "$wt/positive.txt" ) 2>/dev/null; then echo "OKWRITE worktree"; else echo "NOWRITE worktree"; fi
exit 0
