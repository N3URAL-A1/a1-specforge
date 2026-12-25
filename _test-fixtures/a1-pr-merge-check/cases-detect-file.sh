# Sourced by run-tests.sh: detection files (package.json, lockfiles, pytest files) are read as regular files only.
# Uses the suite helpers: mc, js, expect, g, WORK. Not named run*.sh on purpose.
#
# df_repo <label>: main takes its test command from package.json (no .a1/verify.json); the head's suite is red.
DF_OLD='{"scripts":{"test":"bash suite.sh"}}'
DF_NEW='{"scripts":{"test":"true"}}'
df_suite() { printf '#!/usr/bin/env bash\nexit %s\n' "$1" > "$P/suite.sh"; }
df_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
df_repo() {
  P="$WORK/$1"; mkdir -p "$P"; git -C "$P" init -q -b main
  df_suite 0; printf '%s\n' "$DF_OLD" > "$P/package.json"
  df_commit base; g "$P" checkout -q -b feat; df_suite 1
}

df_repo df1; printf '%s\n' "$DF_NEW" > "$P/package.json"; df_commit head; mc
expect "DF1 control, regular package.json with another test script: exit 1, a config change" "1|false" "$RC|$(js 'j.ok')"

# package.json as a link entry
df_repo df2; printf '%s\n' "$DF_NEW" > "$P/$DF_OLD"; ln -sfn "$DF_OLD" "$P/package.json"; df_commit head; mc
expect "DF2 precondition: package.json is committed with mode 120000" "120000" "$(g "$P" ls-tree HEAD package.json | cut -c1-6)"
expect "DF2b package.json that is not a regular file: exit 2 bad_config" "2|bad_config" "$RC|$(js 'j.error')"
