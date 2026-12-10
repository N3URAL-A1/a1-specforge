#!/usr/bin/env bash
# Payloads of the git-metadata cases (cases-gitmeta.sh): what a hostile or broken test run does to the worktree.
# Runs only inside the outer sandbox: the sandbox sets A1_OUTER_SANDBOX=1 (the stub bwrap of the suite emulates that
# --setenv); anything else exits 2 before a single change is made. cwd = the worktree; every path comes from argv.
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
mode=${1:-}; shift
evil_config() { printf '[core]\n\tfsmonitor = touch %s; false\n' "$1"; }
case "$mode" in
  pwned-g)        # Samuel round 3 (PWNED-G): plant a repo with core.fsmonitor in a committed gitlink dir, then chmod 0111 it
    git -C "$1" init -q && evil_config "$2" >> "$1/.git/config" && chmod 0111 "$1";;
  chmod-dir)      chmod "$2" "$1";;
  plain-unreadable) # a nested repo below an ordinary directory, then the directory is made unlistable
    mkdir -p "$1/x" && git -C "$1/x" init -q && evil_config "$2" >> "$1/x/.git/config" && chmod 0111 "$1";;
  gl-to-file)     rmdir "$1" && printf 'x\n' > "$1";;
  gl-vanish)      rmdir "$1";;
  ptr-symlink)    cp "$1" "$1.copy" && rm -f "$1" && ln -s "$1.copy" "$1";;
  edit-config)    printf '[core]\n\tbare = false\n' >> "$1/.git/config";;
  edit-dotgit-file) printf 'gitdir: ../evil\n' > "$1/.git";;
  clean-work)     printf 'work\n' > work.txt; exit 6;;
  *)              echo "payload-gitmeta: unknown mode '$mode'" >&2; exit 64;;
esac
