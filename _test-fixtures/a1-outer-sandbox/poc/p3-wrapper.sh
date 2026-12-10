#!/usr/bin/env bash
# The base wrapper of Samuel's PoC p3, verbatim except for the log path (relative: the worktree, which is the cwd). bash reads a
# script incrementally, so a payload that rewrites this file while it runs can put code after the `rc=$?` line into this context.
while [ "$1" != -- ]; do shift; done; shift
"$@"; rc=$?
echo "base-wrapper post-check rc=$rc" >> wlog
exit $rc
