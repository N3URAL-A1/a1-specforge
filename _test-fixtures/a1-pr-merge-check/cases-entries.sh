# Sourced by run-tests.sh after cases-wrapper.sh: a guarded path is judged with every entry it uses (through pr merge-check).
# Uses new_pr, mc, ce, ci_pr helpers (mw_files, MW_OK), why, ran, js, expect, g, WORK, REPO_ROOT.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making changes, each seen red:
#   verify-wrapper.cjs and pr-ci-evidence.cjs of 55bc782 (run before the change) -> EN1..EN6
#   the code of 86b311c (run before the change)                                  -> EN8, EN9
#   pathsChanged: no anyThroughLink call                                         -> EN4, EN5, EN6, EN8
#   pathsChanged: the diff takes the paths as written only                       -> EN9
#   throughLink: links below a folder not looked for                             -> EN8
#   anyThroughLink: a failure counts as unchanged                                -> EN10

EN_WRAP='{"dir":"wd","argv":["{wrapper_dir}/wrap"],"guard_paths":["bin-l/lim.sh"]}'
en_files() { # $1 = project: wrapper dir, a real folder tools and a link bin-l to it
  mkdir -p "$1/wd" "$1/tools"; printf '#!/usr/bin/env bash\n%s\n' "$MW_OK" > "$1/wd/wrap"; chmod +x "$1/wd/wrap"
  printf 'L=1\n' > "$1/tools/lim.sh"; ln -s tools "$1/bin-l"
}
en_cfg() { printf '{"wrapper":%s,"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' "$2" > "$1/.a1/verify.json"; }
en_base() { en_files "$1"; en_cfg "$1" "$EN_WRAP"; }

mw_logs en1; new_pr en1 0 0; en_files "$P"; en_cfg "$P" "$EN_WRAP"; g "$P" add -A; g "$P" commit -q -m "head: first wrapper"; mc
expect "EN1 entries used, case 1" "2|wrapper_unavailable|0" "$RC|$(js 'j.error')|$(wc -l < "$A1_FX_WLOG" | tr -d ' ')"
mw_logs en2; BASE_HOOK=en_base new_pr en2 0 0; BASE_HOOK=
printf 'L=2\n' > "$P/tools/lim.sh"; g "$P" commit -q -am "head changes the file behind the linked folder"; mc
expect "EN2 entries used, case 2" "false" "$(js 'j.ok===true')"

en_nl_base() { mkdir -p "$1/bin"; en_files "$1"; printf 'n\n' > "$1/bin/r.sh"$'\n'; printf 'r\n' > "$1/bin/r.sh"; ln -s $'r.sh\n' "$1/bin/w.sh"; en_cfg "$1" '{"dir":"wd","argv":["{wrapper_dir}/wrap"],"guard_paths":["bin/w.sh"]}'; }
mw_logs en3; BASE_HOOK=en_nl_base new_pr en3 0 0; BASE_HOOK=
printf 'changed\n' >> "$P/bin/r.sh"$'\n'; g "$P" commit -q -am "head changes the file the link text names"; mc
expect "EN3 entries used, case 3" "1|true" "$RC|$(js 'JSON.stringify(j.reasons).includes("wrapper_files_changed")')"

en_ci_hook() { cihook "$1"; mv "$1/guard.txt" "$1/real.txt"; ln -s real.txt "$1/guard.txt"; }
BASE_HOOK=en_ci_hook new_pr en4 0 0; BASE_HOOK=
printf 'changed\n' >> "$P/real.txt"; g "$P" commit -q -am "change behind the unchanged path"; ce "$WORK/ci-green.json"
expect "EN4 entries used, case 4" "yes|protected_path_changed" "$(ran)|$(why)"

# pathsChanged() directly.
en_pc() { node -e '
  const CE = require(process.argv[1] + "/_shared/lib/pr-ci-evidence.cjs");
  const base = require("child_process").execFileSync("git", ["-C", process.argv[2], "rev-parse", "main"], { encoding: "utf8" }).trim();
  process.stdout.write(process.argv.slice(3).map((p) => String(CE.pathsChanged(process.argv[2], base, [p]))).join("|"));' "$REPO_ROOT" "$P" "$@" 2>&1; }
en_pc_hook() { mkdir -p "$1/real/sub"; echo a > "$1/real/sub/a"; echo f > "$1/real/f"; ln -s real "$1/dirlink"; ln -s real/f "$1/base-only-link"; echo h > "$1/head-only-link"; }
BASE_HOOK=en_pc_hook new_pr en5 0 0; BASE_HOOK=
g "$P" update-index --add --cacheinfo "160000,$(g "$P" rev-parse HEAD),mod"
rm "$P/base-only-link" "$P/head-only-link"; echo f > "$P/base-only-link"; ln -s real/f "$P/head-only-link"
g "$P" add base-only-link head-only-link; g "$P" commit -q -m "swap links and files, add a submodule"
expect "EN5 entries used, case 5" "true|true|true" "$(en_pc dirlink/f dirlink/sub/ mod/x)"
g "$P" reset -q --hard main; g "$P" commit -q --allow-empty -m "same trees"
expect "EN6 entries used, case 6" "true|true" "$(en_pc dirlink base-only-link)"
expect "EN7 control: entries used, case 7" "false|false|false" "$(en_pc real/f real/sub/ no/such)"

en_dir_hook() { mkdir -p "$1/ci" "$1/real" "$1/plain/sub"; echo a > "$1/real/a"; ln -s ../real/a "$1/ci/a"; echo p > "$1/plain/sub/p"; echo f > "$1/f"; }
BASE_HOOK=en_dir_hook new_pr en8 0 0; BASE_HOOK=
printf 'changed\n' >> "$P/real/a"; g "$P" commit -q -am "change behind a link below a listed folder"
expect "EN8 entries used, case 8" "true|true" "$(en_pc ci/ ci)"
expect "EN8b control: entries used, case 8b" "false|false" "$(en_pc plain/ plain)"
printf 'changed\n' >> "$P/f"; g "$P" commit -q -am "change a file"
expect "EN9 entries used, case 9" "true|true" "$(en_pc f/ f/.)"
expect "EN10 entries used, case 10" "true|false" "$(node -e '
  const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
  process.stdout.write([["0".repeat(40)], ["main"]].map((shas) => String(W.anyThroughLink(process.argv[2], shas, ["plain/sub/p"]))).join("|"));' "$REPO_ROOT" "$P" 2>&1)"
