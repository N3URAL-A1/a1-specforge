# Sourced by run-tests.sh after cases-wrapper-head.sh: a guarded path is judged with every entry it uses.
# Uses wsetup, wstubs-free helpers, whead, wcommit_head and the suite helpers (vrun, check, ok, bad, g, WORK, REPO_ROOT, P).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making changes, each seen red:
#   verify-wrapper.cjs of 55bc782 (run before the change)      -> 1, 1b, 2, 3, 4, 5, 5b, 6, 7, 8, 9, 10, 20, 21
#   followLink: an unjudgeable link is stepped over            -> 5c, 8b (and WE3)
#   followLink: no SYMLINK_DEPTH check                          -> 7
#   followLink: no check of the state set                       -> 6b
#   judgeEntry: links below a folder not judged                -> 5, 5b, 5c

GE="$WORK/ge"; mkdir -p "$GE"
ge_is() { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }
ge_new() { D="$GE/$1"; mkdir -p "$D"; git -C "$D" init -q -b main; } # ge_new <name>: sets D
ge_file() { mkdir -p "$(dirname "$D/$1")"; printf '%s\n' "${2:-x}" > "$D/$1"; }
ge_link() { mkdir -p "$(dirname "$D/$2")"; ln -s "$1" "$D/$2"; } # ge_link <text> <path>
ge_seal() { g "$D" add -A; g "$D" commit -q -m c; SHA="$(g "$D" rev-parse HEAD)"; }
ge_list() { # ge_list <project dir> <sha> <guard path...>: the effective list as JSON, or the refusal reason
  node -e '
    const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
    const [project, sha, ...guardPaths] = process.argv.slice(2);
    try { process.stdout.write(JSON.stringify(W.effectiveGuardPaths(project, { guardPaths, dirs: [] }, [sha]))); } catch (e) { process.stdout.write(String(e.reason || e.message)); }' "$REPO_ROOT" "$@" 2>&1
}
ge_fp() { # ge_fp <project dir> <sha> <guard path...>
  node -e '
    const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
    const [project, sha, ...guardPaths] = process.argv.slice(2);
    try { process.stdout.write(W.bootstrapFingerprint(project, sha, { guardPaths, dirs: [] }, "CFG")); } catch (e) { process.stdout.write(String(e.reason || e.message)); }' "$REPO_ROOT" "$@" 2>&1
}

ge_new folder; ge_file tools/w.sh; ge_link tools bin; ge_seal
ge_is "GE1 entries used, case 1" "wrapper_unavailable" "$(ge_list "$D" "$SHA" bin/w.sh)"
ge_is "GE1b entries used, case 1b" "wrapper_unavailable" "$(ge_fp "$D" "$SHA" bin/w.sh)"

ge_new submod; ge_file keep; g "$D" add -A; g "$D" commit -q -m a
g "$D" update-index --add --cacheinfo "160000,$(g "$D" rev-parse HEAD),sub"; g "$D" commit -q -m c; SHA="$(g "$D" rev-parse HEAD)"
ge_is "GE2 entries used, case 2" "wrapper_unavailable" "$(ge_list "$D" "$SHA" sub/w.sh)"
ge_is "GE2b entries used, case 2b" '["sub"]' "$(ge_list "$D" "$SHA" sub)"

ge_new chain; ge_file impl/w.sh; ge_link impl alias; ge_link ../alias/w.sh conf/first; ge_link first conf/second; ge_seal
ge_is "GE3 entries used, case 3" '["alias","alias/w.sh","conf/first","conf/second","impl/w.sh"]' "$(ge_list "$D" "$SHA" conf/second)"

ge_new dots; ge_file deep/er/keep; ge_file deep/w.sh; ge_link deep/er alias; ge_link ../alias/../w.sh conf/w; ge_seal
ge_is "GE4 entries used, case 4" '["alias","conf/w","deep/w.sh","w.sh"]' "$(ge_list "$D" "$SHA" conf/w)"

ge_new inner; ge_file impl/x; ge_file lib/own; ge_link ../impl/x lib/x; ge_seal
ge_is "GE5 entries used, case 5" '["impl/x","lib"]' "$(ge_list "$D" "$SHA" lib)"
F1="$(ge_fp "$D" "$SHA" lib)"; ge_file impl/x swapped; ge_seal
[[ "$F1" != "$(ge_fp "$D" "$SHA" lib)" ]] && ok "GE5b entries used, case 5b" || bad "GE5b entries used, case 5b: $F1"

ge_new inner-out; ge_file lib/own; ge_link /bin/true lib/x; ge_seal
ge_is "GE5c entries used, case 5c" "wrapper_unavailable" "$(ge_list "$D" "$SHA" lib)"

ge_new cycle; ge_link b a; ge_link a b; ge_seal
ge_is "GE6 entries used, case 6" "wrapper_unavailable" "$(ge_list "$D" "$SHA" a)"

GE6M="$(node -e 'const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs"); try { W.effectiveGuardPaths(process.argv[2], { guardPaths: ["a"], dirs: [] }, [process.argv[3]]); } catch (e) { process.stdout.write(e.message); }' "$REPO_ROOT" "$D" "$SHA" 2>&1)"
ge_is "GE6b entries used, case 6b" 'the guarded file "a" is a symlink that leads back to itself' "$GE6M"

ge_new deep; ge_file f; ge_link f l1; for n in 2 3 4 5 6; do ge_link "l$((n - 1))" "l$n"; done; ge_seal
ge_is "GE7 entries used, case 7" "wrapper_unavailable" "$(ge_list "$D" "$SHA" l6)"
ge_is "GE7b control: entries used, case 7b" '["f","l1","l2","l3","l4","l5"]' "$(ge_list "$D" "$SHA" l5)"

ge_new self; ge_file lib/own; ge_link . lib/me; ge_seal
ge_is "GE7c control: entries used, case 7c" '["lib"]' "$(ge_list "$D" "$SHA" lib)"

ge_new newline; ge_file bin/r.sh; printf 'n\n' > "$D/bin/r.sh"$'\n'; ge_link $'r.sh\n' bin/w.sh; ge_seal
ge_is "GE8 entries used, case 8" '["bin/r.sh","bin/r.sh\n","bin/w.sh"]' "$(ge_list "$D" "$SHA" bin/w.sh)"
ge_new newline-out; ge_link $'..\n' w; ge_seal
ge_is "GE8b control: entries used, case 8b" "wrapper_unavailable" "$(ge_list "$D" "$SHA" w)"

ge_new gitfail; ge_file w.sh; ge_seal
ge_is "GE9 entries used, case 9" "git_failed" "$(ge_list "$D" 0000000000000000000000000000000000000000 w.sh)"

ge_new subproj; ge_file tools/w.sh; ge_file proj/impl/w.sh; ge_link ../tools proj/bin; ge_seal
ge_is "GE10 entries used, case 10" "wrapper_unavailable" "$(ge_list "$D/proj" "$SHA" bin/w.sh)"
ge_is "GE10b control: entries used, case 10b" '["impl/w.sh"]' "$(ge_list "$D/proj" "$SHA" impl/w.sh)"

# Controls, pinned from 55bc782: list and fingerprint stay byte for byte.
ge_new regular; ge_file bin/w.sh one; ge_file lib/a a; ge_file lib/sub/b b; ge_file impl/real r; ge_link ../impl/real conf/link; ge_seal
ge_is "GE11 control: entries used, case 11" '["./bin/w.sh","conf/link","impl/real","lib/","no/such"]' "$(ge_list "$D" "$SHA" ./bin/w.sh conf/link lib/ no/such)"
ge_is "GE12 control: entries used, case 12" "verify-config:.a1/verify.json:aa1b07bc641953c3" "$(ge_fp "$D" "$SHA" ./bin/w.sh conf/link lib/ no/such)"

# ---------- through verify run --base ----------
ge_wrap_files() { mkdir -p "$P/wd" "$P/tools"; printf '#!/usr/bin/env bash\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n' > "$P/wd/w.sh"; chmod +x "$P/wd/w.sh"; printf 'L=1\n' > "$P/tools/lim.sh"; ln -s tools "$P/bin-l"; }
GE_CFG='{"wrapper":{"dir":"wd","argv":["{wrapper_dir}/w.sh"],"guard_paths":["bin-l/lim.sh"]},"commands":[{"id":"a","argv":["./bin/ok"]}]}'
WSETUP_HOOK=: wsetup ge20 '{"commands":[{"id":"a","argv":["./bin/ok"]}]}'
ge_wrap_files; whead "$GE_CFG"
vrun "$P" --base main
check "GE20 entries used, case 20" 2 'j.error' "wrapper_unavailable"
WSETUP_HOOK=ge_wrap_files wsetup ge21 "$GE_CFG"
printf 'L=2\n' > "$P/tools/lim.sh"; g "$P" commit -q -am "head changes the file behind the linked folder"
vrun "$P" --base main
check "GE21 entries used, case 21" 2 'j.error' "wrapper_unavailable"
