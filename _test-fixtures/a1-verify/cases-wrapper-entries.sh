# Sourced by run-tests.sh after cases-wrapper-head.sh: a guarded path is judged with every entry it uses.
# Uses wsetup, wstubs-free helpers, whead, wcommit_head and the suite helpers (vrun, check, ok, bad, g, WORK, REPO_ROOT, P).
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making changes, each seen red:
#   verify-wrapper.cjs of 55bc782 (run before the change)      -> 1, 1b, 2, 3, 4, 5, 5b, 5c, 6, 6b, 7, 8, 9, 10, 20, 21
#   the code of 86b311c (run before the change)                -> 30, 31, 32, 33, 35, 36, 37, 38, 39, 40, 41b, 41c, 42, 43, 45
# One rule of verify-guard-paths.cjs removed:
#   followLink: an unjudgeable link is stepped over            -> 5c (and WE3)
#   followLink: no SYMLINK_DEPTH check                         -> 7
#   followLink: no check of the state set                      -> 6b
#   judgeEntry: links below a folder not judged                -> 5, 5b, 5c, 31, 32, 34, 39
#   classifyLink: no LINK_TEXT_MAX_BYTES check                 -> 30
#   BUDGET.segments / .links / .git without a limit            -> 31 / 32 / 33
#   effectiveGuardPaths: no plain form added                   -> 35, 36, 37
#   exactText accepts any bytes                                -> 38, 39
#   judgeEntry: a link name that is not UTF-8 is not refused   -> 39
#   showPrefix trims all blanks                                -> 40
#   stepUp: what ".." leaves need not be a folder              -> 41b, 41c
# One rule of wrapperFilesChange (verify-wrapper.cjs) removed:
#   no mode in any entry                                       -> 42, 43, 45
#   a link's mode alone does not mark the entry                -> 45
#   an added file never carries its mode                       -> 46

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

# ---------- round 2 ----------
ge_change() { # ge_change <project dir> <base> <head> <guard path...>: the changed paths as JSON ('null' = none) or the refusal reason
  node -e '
    const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
    const [project, base, head, ...guardPaths] = process.argv.slice(2);
    try { const c = W.wrapperFilesChange(project, base, head, W.effectiveGuardPaths(project, { guardPaths, dirs: [] }, [base, head])); process.stdout.write(JSON.stringify(c && c.paths)); } catch (e) { process.stdout.write(String(e.reason || e.message)); }' "$REPO_ROOT" "$@" 2>&1
}
ge_cfp() { # ge_cfp <project dir> <base> <head> <guard path...>: the change fingerprint
  node -e '
    const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
    const [project, base, head, ...guardPaths] = process.argv.slice(2);
    process.stdout.write(W.wrapperFilesChange(project, base, head, W.effectiveGuardPaths(project, { guardPaths, dirs: [] }, [base, head])).fingerprint);' "$REPO_ROOT" "$@" 2>&1
}
ge_many() { node -e 'const fs = require("fs"); for (let i = 0; i < Number(process.argv[4]); i++) fs.symlinkSync(process.argv[2], process.argv[1] + "/l" + i); ' "$@"; } # ge_many <dir> <link text> <unused> <count>
ge_quick() { # ge_quick <label> <expected> <project dir> <sha> <guard path...>: the result, and it took less than 60 s
  local label="$1" want="$2" t0=$SECONDS got; shift 2
  got="$(ge_list "$@")"
  ge_is "$label" "$want/quick" "$got/$([[ $((SECONDS - t0)) -lt 60 ]] && echo quick || echo "slow:$((SECONDS - t0))s")"
}

# Long link texts and names that are not UTF-8 are written into the index only: not every file system takes them.
ge_index() { g "$D" update-index --add --cacheinfo "$1,$(printf '%s' "$2" | g "$D" hash-object -w --stdin),$3"; } # ge_index <mode> <content> <path>
ge_index_seal() { g "$D" commit -q -m c; SHA="$(g "$D" rev-parse HEAD)"; }
ge_dots() { printf './%.0s' $(seq 1 "$1"); }

ge_new longtext; ge_file f; g "$D" add -A; ge_index 120000 "$(ge_dots 2048)f" w; ge_index_seal
ge_quick "GE30 entries used, case 30" "wrapper_unavailable" "$D" "$SHA" w
ge_new longtext-ok; ge_file f; g "$D" add -A; ge_index 120000 "$(ge_dots 2000)f" w; ge_index_seal
ge_is "GE30b control: entries used, case 30b" '["f","w"]' "$(ge_list "$D" "$SHA" w)"

ge_new segments; ge_file t; g "$D" add -A
GE_BLOB="$(printf '%s' "$(ge_dots 2000)../t" | g "$D" hash-object -w --stdin)"
for n in $(seq 1 101); do printf '120000 %s\tlib/l%s\n' "$GE_BLOB" "$n"; done | g "$D" update-index --add --index-info; ge_index_seal
ge_quick "GE31 entries used, case 31" "wrapper_unavailable" "$D" "$SHA" lib

ge_new links; ge_file t; mkdir -p "$D/lib"; ge_many "$D/lib" ../t - 2001; ge_seal
ge_quick "GE32 entries used, case 32" "wrapper_unavailable" "$D" "$SHA" lib

ge_new gitcalls; node -e 'const fs = require("fs"); for (let i = 0; i < 3100; i++) { fs.mkdirSync(process.argv[1] + "/d" + i); fs.writeFileSync(process.argv[1] + "/d" + i + "/f", String(i)); }' "$D"; ge_seal
ge_quick "GE33 entries used, case 33" "wrapper_unavailable" "$D" "$SHA" $(node -e 'process.stdout.write(Array.from({ length: 3100 }, (_, i) => "d" + i + "/f").join(" "))')

ge_new links-ok; ge_file t; mkdir -p "$D/lib"; ge_many "$D/lib" ../t - 1000; ge_seal
ge_quick "GE34 control: entries used, case 34" '["lib","t"]' "$D" "$SHA" lib

ge_new slash-link; ge_file real/f; ge_file other/f; ge_link real lib; ge_seal; A="$SHA"; rm "$D/lib"; ge_link other lib; ge_seal
ge_is "GE35 entries used, case 35" '["lib"]' "$(ge_change "$D" "$A" "$SHA" lib/)"
ge_new slash-file; ge_file w.sh one; ge_seal; A="$SHA"; ge_file w.sh two; ge_seal
ge_is "GE36 entries used, case 36" '["w.sh"]' "$(ge_change "$D" "$A" "$SHA" w.sh/)"
ge_new slash-dot; ge_file lib/a one; ge_seal; F1="$(ge_fp "$D" "$SHA" lib/.)"; ge_file lib/a two; ge_seal
[[ "$F1" != "$(ge_fp "$D" "$SHA" lib/.)" ]] && ok "GE37 entries used, case 37" || bad "GE37 entries used, case 37: $F1"

ge_new nonutf; ge_index 100644 x $'r\xff'; ge_index 120000 $'r\xff' w; ge_index_seal
ge_is "GE38 entries used, case 38" "wrapper_unavailable" "$(ge_list "$D" "$SHA" w)"
ge_new nonutf-two; ge_file a; ge_file b; g "$D" add -A; ge_index 120000 ../a $'lib/l\xe8'; ge_index 120000 ../b $'lib/l\xe9'; ge_index_seal
ge_is "GE39 entries used, case 39" "wrapper_unavailable" "$(ge_list "$D" "$SHA" lib)"
ge_new utf-real; ge_file $'r\xef\xbf\xbd'; ge_link $'r\xef\xbf\xbd' w; ge_seal
ge_is "GE39b control: entries used, case 39b" $'["r\xef\xbf\xbd","w"]' "$(ge_list "$D" "$SHA" w)"

ge_new blank; ge_file " proj/impl/w"; ge_link impl " proj/bin"; ge_link impl/w " proj/x"; ge_seal
ge_is "GE40 entries used, case 40" '["impl/w","x"]' "$(ge_list "$D/ proj" "$SHA" x)"

ge_new dots-gone; ge_file real.sh; ge_file sub/x; ge_link sub/../real.sh w; ge_seal; A="$SHA"
ge_is "GE41 control: entries used, case 41" '["real.sh","w"]' "$(ge_list "$D" "$A" w)"
rm "$D/sub/x"; rmdir "$D/sub"; ge_seal
ge_is "GE41b entries used, case 41b" "wrapper_unavailable|wrapper_unavailable" "$(ge_change "$D" "$A" "$SHA" w)|$(ge_change "$D" "$SHA" "$A" w)"
ge_file sub; ge_seal
ge_is "GE41c entries used, case 41c" "wrapper_unavailable" "$(ge_list "$D" "$SHA" w)"

ge_new mode-link; ge_file w.sh start; ge_file other.sh; ge_seal; A="$SHA"; printf 'other.sh' > "$D/w.sh"; ge_seal; H1="$SHA"
rm "$D/w.sh"; ge_link other.sh w.sh; ge_seal
F1="$(ge_cfp "$D" "$A" "$H1" w.sh)"
[[ "$F1" != "$(ge_cfp "$D" "$A" "$SHA" w.sh)" ]] && ok "GE42 entries used, case 42" || bad "GE42 entries used, case 42: $F1"
ge_new mode-exec; ge_file w.sh one; ge_seal; A="$SHA"; ge_file w.sh two; ge_seal; H1="$SHA"; chmod +x "$D/w.sh"; ge_seal
F1="$(ge_cfp "$D" "$A" "$H1" w.sh)"
[[ "$F1" != "$(ge_cfp "$D" "$A" "$SHA" w.sh)" ]] && ok "GE43 entries used, case 43" || bad "GE43 entries used, case 43: $F1"
ge_is "GE43b control: entries used, case 43b" "verify-config:.a1/verify.json:06d5f1df840d7609" "$F1"
ge_new mode-both; ge_file a; ge_file b; ge_link a w; ge_seal; A="$SHA"; rm "$D/w"; ge_link b w; ge_seal
ge_is "GE45 entries used, case 45" "verify-config:.a1/verify.json:df6d0f8214351165" "$(ge_cfp "$D" "$A" "$SHA" w)"
ge_new added-exec; ge_file keep; ge_seal; A="$SHA"; ge_file x.sh one; ge_seal; H1="$SHA"; chmod +x "$D/x.sh"; ge_seal
gb="$(ge_cfp "$D" "$A" "$H1" x.sh)"
[[ "$gb" == verify-config:* && "$gb" != "$(ge_cfp "$D" "$A" "$SHA" x.sh)" ]] && ok "GE46 entries used, case 46" || bad "GE46 entries used, case 46: $gb"
ge_new to-folder; ge_file w.sh one; ge_seal; A="$SHA"; rm "$D/w.sh"; ge_file w.sh/in two; ge_seal
ge_is "GE44 control: entries used, case 44" "verify-config:.a1/verify.json:e8e6c2880aef4712" "$(ge_cfp "$D" "$A" "$SHA" w.sh)"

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
