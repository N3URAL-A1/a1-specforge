# Sourced by run-tests.sh: a test file is read as a regular file only (exit 2 otherwise).
# Uses new_repo, head_commit, run_tf, change_src, fcount, expect, js, G, R, REPO_ROOT. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy):
#   readSource(): regular-file check removed                         -> T3, RF1, RF2, RF3, RF8
#   scan(): the type-change list is not scanned                        -> RF1, RF6
#   scan(): scanned counts type-changed tests too                      -> RF7
#   changedFiles(): submodule option removed                          -> RF9
#   scan(): testLike built from the added and modified files only     -> RF10
#   RF4, RF5 are controls.
rf_base() { G add -A && G commit -q -m base2 >/dev/null && G tag -f base >/dev/null; }
rf_refused() { expect "$1" "2||1" "$RC|$OUT|$(printf '%s' "$ERR" | grep -c 'not a regular file')"; }
rf_skip() { printf 'it.skip("x", () => {});\n' > "$R/$1"; }

new_repo; rf_skip tests/a.test.ts; rf_base; mkdir -p "$R/src"; mv "$R/tests/a.test.ts" "$R/src/body.txt"; ln -s ../src/body.txt "$R/tests/a.test.ts"; head_commit; run_tf
rf_refused "RF1 type change: read as a regular file only"
new_repo; mkdir -p "$R/src"; rf_skip src/body.txt; ln -s ../src/body.txt "$R/tests/b.test.ts"; head_commit; run_tf
rf_refused "RF2 added entry: read as a regular file only"
new_repo; G update-index --add --cacheinfo "160000,$(G rev-parse HEAD),tests/c.test.ts"; mkdir -p "$R/tests/c.test.ts"; G commit -q -m head >/dev/null; run_tf
rf_refused "RF3 submodule entry: refused"
new_repo; rf_skip tests/d.test.ts; head_commit; run_tf
expect "RF4 control: a regular test file is scanned as before" "1|1|skipped-test" "$RC|$(js 'j.scanned')|$(js 'j.findings.filter(f=>f.rule==="skipped-test")[0].rule')"
new_repo; mkdir -p "$R/src"; printf 'x\n' > "$R/src/body.txt"; ln -s ../src/body.txt "$R/tests/e.test.ts"; rf_base; change_src src/app.js; head_commit; run_tf
expect "RF5 control: an unchanged entry does not affect a later change" "0|0" "$RC|$(js 'j.scanned')"
new_repo; mkdir -p "$R/src"; printf 'x\n' > "$R/src/body.txt"; ln -s ../src/body.txt "$R/tests/f.test.ts"; rf_base; a1_fx_rm_tree "$R/tests/f.test.ts"; rf_skip tests/f.test.ts; head_commit; run_tf
expect "RF6 type change to a regular file: scanned" "1|1" "$RC|$(fcount skipped-test)"
new_repo; mkdir -p "$R/src"; printf 'x\n' > "$R/src/body.txt"; ln -s ../src/body.txt "$R/tests/g.test.ts"; rf_base; a1_fx_rm_tree "$R/tests/g.test.ts"; printf 'x\n' > "$R/tests/g.test.ts"; printf 'x\n' > "$R/tests/testutil.ts"; head_commit; run_tf
expect "RF7 a type change alone does not count as scanned" "1|no_scan|0" "$RC|$(js 'j.status')|$(js 'j.scanned')"
new_repo; mkdir -p "$R/src"; rf_skip src/body.txt; ln -s ../src/body.txt "$R/tests/h.test.ts"; head_commit
RF_GOT="$(node -e 'process.stdout.write(JSON.stringify(require(process.argv[1]).fullScan(process.argv[2])))' "$REPO_ROOT/_shared/lib/test-fidelity.cjs" "$R")"
expect "RF8 full scan: scan_limit" '{"limit":"scan_limit"}' "$RF_GOT"
new_repo; G update-index --add --cacheinfo "160000,$(G rev-parse HEAD),tests/i.test.ts"; mkdir -p "$R/tests/i.test.ts"; printf '[submodule "i"]\n\tpath = tests/i.test.ts\n\turl = ./i\n\tignore = all\n' > "$R/.gitmodules"; G add .gitmodules; G commit -q -m head >/dev/null; run_tf
rf_refused "RF9 an added submodule entry is listed whatever .gitmodules says"
new_repo; printf 'x\n' > "$R/tests/testutil.ts"; rf_base; mkdir -p "$R/src"; printf 'x\n' > "$R/src/body.txt"; a1_fx_rm_tree "$R/tests/testutil.ts"; ln -s ../src/body.txt "$R/tests/testutil.ts"; head_commit; run_tf
expect "RF10 a type-changed test-like file that no glob covers: no_scan" "1|no_scan|tests/testutil.ts" "$RC|$(js 'j.status')|$(js 'j.test_like.join()')"
