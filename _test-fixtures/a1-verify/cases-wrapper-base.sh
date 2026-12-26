# Sourced by run-tests.sh after cases-wrapper-entries.sh: merge-base and HEAD are judged on their own, listings are limited.
# Uses wsetup, whead, wdisp, vrun, check, g, js, CMD_A, TOOLS and the ge_ helpers of cases-wrapper-entries.sh.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Red-making changes, each seen red:
#   judgedFilesChange: an unjudgeable base ends the run          -> 1-5, 8, 9, 9c, 11, 12a-12l, 13b, 14-15, 18-25c, 27b, 27c
#   judgedFilesChange: an empty diff returns no change           -> 8 (seen with the code of e4216e0)
#   judgedFilesChange: an unjudgeable HEAD is stepped over       -> 6, 6b, 9b, 9d, 9e (and GE21)
#   judgedFilesChange: any error is a verdict                    -> 10b
#   runVerify: no assertHeadGuards                               -> 7b
#   runVerify: the base branch is not passed on                  -> 24
#   unjudgedBaseText: the merge-base is not bound                -> 14e
#   unjudgedBaseText: the tip of the base branch is not bound    -> 14d, 24
#   unjudgedBaseText: HEAD is not bound                          -> 5, 5b, 5e, 11, 12a-12i, 12k, 12l, 20b, 21b, 22b, 23b, 25c, 27b, 27c
#   unjudgedBaseText: a guarded approval file is left out        -> 11, 20-22c
#   headWithoutApproval: a link counts as the approval file      -> 12k
#   headWithoutApproval: the approval file is bound              -> 1b, 2b, 3b, 4b, 5d, 12j, 23, 23d, 25b, 27
#   headWithoutApproval: the file at the git root is meant       -> 27, 27b
#   headWithoutApproval: runs of blanks are folded               -> 12l
#   the code of e4216e0 (run before the change)                  -> 8, 12a, 12h, 12i, 12k, 12l, 14, 14d, 18-22c, 23b, 23c, 24, 24b, 25, 25c, 27b, 27c
#   BUDGET.entries without a limit                               -> 9, 9b
#   GIT_OUTPUT_MAX_BYTES raised                                  -> 9c, 9d
#   covers: only the file itself counts                          -> 21, 21c
#   listRecords: a listing may end inside an entry               -> 16
#   listTree: a deep listing keeps every entry                   -> 9f, 17

gb_cfg() { printf '{"wrapper":{"dir":"bin","argv":["{wrapper_dir}/wrap"],"guard_paths":[%s]},"commands":[%s]}' "$1" "$CMD_A"; } # gb_cfg <guard_paths items>
GB_CFG="$(gb_cfg '"lib"')"
gb_ok() { mkdir -p "$P/lib"; printf 'w\n' > "$P/lib/w"; }
gb_abs() { gb_ok; ln -s /nowhere "$P/lib/a"; }
gb_cycle() { gb_ok; ln -s b "$P/lib/a"; ln -s a "$P/lib/b"; }
gb_many() { gb_ok; node -e 'const fs = require("fs"); for (let i = 0; i < 2001; i++) fs.symlinkSync("w", process.argv[1] + "/l" + i);' "$P/lib"; }
gb_setup() { WSETUP_HOOK="$2" wsetup "$1" "${3:-$GB_CFG}"; } # gb_setup <label> <hook for the base> [config]
gb_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
gb_repair() { g "$P" rm -q -- $(g "$P" ls-files -s -- lib | awk '$1 == "120000" { print $4 }'); gb_commit "remove the links"; } # the tracked links only
gb_review() { (cd "$P" && node "$TOOLS" disposition review "$1" --verdict upheld --reason "fixture: reviewed" --by "$2" >/dev/null 2>&1); g "$P" add -A; g "$P" commit -q --allow-empty -m review; }
GB_Q='j.verdict+"/"+j.reason+"/"+(j.wrapper_files.base_unjudged?"unjudged":"judged")+"/"+j.wrapper_files.dispositioned'
GB_RED="fail/wrapper_files_changed/unjudged/false"
gb_way_back() { # gb_way_back <case number> <what>: red without a disposition, passes with an upheld one
  vrun "$P" --base main
  check "GB$1 base unjudged, case $1: red, $2" 1 "$GB_Q" "$GB_RED"
  wdisp "$(js 'j.wrapper_files.fingerprint')"
  vrun "$P" --base main
  check "GB${1}b base unjudged, case ${1}b: an upheld disposition lets it pass, $2" 0 'j.verdict+"/"+j.wrapper_files.dispositioned' "pass/true"
}

gb_setup gb1 gb_abs; gb_repair; gb_way_back 1 "absolute link"
gb_setup gb2 gb_cycle; gb_repair; gb_way_back 2 "cycle"
gb_setup gb3 gb_many; gb_repair; gb_way_back 3 "too many links"

gb_setup gb4 gb_ok; GB_BRANCH="$(g "$P" rev-parse --abbrev-ref HEAD)"
g "$P" checkout -q main; ln -s /nowhere "$P/lib/a"; gb_commit "bring the link in"
g "$P" checkout -q -B "$GB_BRANCH"; g "$P" revert --no-edit HEAD >/dev/null
gb_way_back 4 "revert"

gb_setup gb5 gb_abs; gb_repair; vrun "$P" --base main; GB_FP1="$(js 'j.wrapper_files.fingerprint')"
printf 'other\n' > "$P/lib/w"; gb_commit "other content"; wdisp "$GB_FP1"; vrun "$P" --base main
check "GB5 base unjudged, case 5: a disposition for other guarded content does not count" 1 "$GB_Q" "$GB_RED"
GB_FP2="$(js 'j.wrapper_files.fingerprint')"
(cd "$P" && node "$TOOLS" disposition add --kind config_change --fingerprint "$GB_FP2" --reason "fixture: open" --by fx >/dev/null 2>&1); gb_commit open; vrun "$P" --base main
check "GB5b base unjudged, case 5b: an open disposition does not count" 1 "$GB_Q" "$GB_RED"
gb_review "$GB_FP2" fx; vrun "$P" --base main
check "GB5c base unjudged, case 5c: a self-reviewed disposition does not count" 1 "$GB_Q" "$GB_RED"
gb_review "$GB_FP2" reviewer; vrun "$P" --base main
check "GB5d control: base unjudged, case 5d: the upheld disposition counts" 0 'j.verdict+"/"+j.wrapper_files.dispositioned' "pass/true"
chmod +x "$P/lib/w"; g "$P" commit -q -am "mode of a guarded file"; vrun "$P" --base main
check "GB5e base unjudged, case 5e: a later change of a guarded entry makes the approval stale" 1 "$GB_Q" "$GB_RED"

gb_setup gb6 gb_abs; rm "$P/lib/a"; ln -s /elsewhere "$P/lib/a"; gb_commit "still absolute"; vrun "$P" --base main
check "GB6 base unjudged, case 6: base and HEAD unjudgeable is wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
wdisp "verify-config:.a1/verify.json:0123456789abcdef"; vrun "$P" --base main
check "GB6b base unjudged, case 6b: also with a disposition" 2 'j.error' "wrapper_unavailable"

gb_more() { gb_ok; printf 'b\n' > "$P/more"; }
gb_setup gb7 gb_more; whead "$(gb_cfg '"lib","more"')"; vrun "$P" --base main
check "GB7 control: base unjudged, case 7: added guard paths that can be judged: the config change is reported" 1 'j.reason' "verify_config_changed"
wdisp "$(js 'j.config_changed.fingerprint')"; rm "$P/more"; ln -s /nowhere "$P/more"; gb_commit "added guard path is an absolute link"; vrun "$P" --base main
check "GB7b base unjudged, case 7b: an added guard path that cannot be judged at HEAD, despite the upheld disposition" 2 'j.error' "wrapper_unavailable"

gb_linkdir() { mkdir -p "$P/real"; printf 'w\n' > "$P/real/w"; ln -s real "$P/d"; }
gb_setup gb8 gb_linkdir "$(gb_cfg '"d/w"')"; rm "$P/d"; gb_commit "remove the folder link"; vrun "$P" --base main
check "GB8 base unjudged, case 8: red, and the removed folder link is listed" 1 "$GB_Q+\"/\"+j.wrapper_files.paths" "$GB_RED/d"

gb_setup gb11 gb_abs "$(gb_cfg '"lib",".a1/dispositions.json"')"; gb_repair; vrun "$P" --base main
wdisp "$(js 'j.wrapper_files.fingerprint')"; vrun "$P" --base main
check "GB11 base unjudged, case 11: a guarded dispositions file counts every change, the approval entry too" 1 "$GB_Q" "$GB_RED"

# ---------- what the message of the run says about an approval ----------
gb_says() { # gb_says <label> <want>: the last run's message as none|exact, one word per ending it holds, and the record's approval field
  local out=""
  [[ "$ERR" == *"No approval is possible: a guarded path covers .a1/dispositions.json"*"no way through an approval"* ]] && out="$out none"
  [[ "$ERR" == *"exactly this state of the pull request and of the base branch"*"after any further change on either side it no longer applies and a new one is needed"* ]] && out="$out exact"
  [[ "$ERR" != *"lets the run pass"* ]] || out="$out hint"
  ge_is "$1" "$2" "${out# }/$(js 'j.wrapper_files.approval')"
}
gb_setup gb18 gb_abs; gb_repair; vrun "$P" --base main
gb_says "GB18 base unjudged, case 18: the message says what an approval covers" "exact hint/exact"
gb_setup gb19 gb_many; gb_repair; vrun "$P" --base main
gb_says "GB19 base unjudged, case 19: the same message when the limits are used up" "exact hint/exact"

# ---------- an approval holds for one state of the pull request and of the base branch ----------
GB_PASS="pass/null/unjudged/true"
gb_approved() { gb_setup "$1" "${2:-gb_abs}" "${3:-$GB_CFG}"; gb_repair; vrun "$P" --base main; wdisp "$(js 'j.wrapper_files.fingerprint')"; vrun "$P" --base main; } # gb_approved <label> [hook] [config]
gb_on_main() { local at; at="$(g "$P" rev-parse --abbrev-ref HEAD)"; g "$P" checkout -q main; printf '%s\n' "$1" > "$P/elsewhere"; gb_commit "main: $1"; g "$P" checkout -q "$at"; } # gb_on_main <text>
gb_approved gb23
check "GB23 control: base unjudged, case 23: the approved state passes" 0 "$GB_Q" "$GB_PASS"
printf 'more\n' >> "$P/README.md"; gb_commit "a file no guarded path names"; vrun "$P" --base main
check "GB23b base unjudged, case 23b: any further change in the pull request ends the approval" 1 "$GB_Q" "$GB_RED"
gb_says "GB23c base unjudged, case 23c: the message says why a new approval is needed" "exact hint/exact"
wdisp "$(js 'j.wrapper_files.fingerprint')"; vrun "$P" --base main
check "GB23d base unjudged, case 23d: a new approval for the new state passes" 0 "$GB_Q" "$GB_PASS"

gb_approved gb24; gb_on_main one; vrun "$P" --base main
check "GB24 base unjudged, case 24: a change on the base branch ends the approval before it is merged" 1 "$GB_Q" "$GB_RED"
g "$P" merge -q --no-edit main; vrun "$P" --base main
check "GB24b base unjudged, case 24b: and after it is merged into the pull request" 1 "$GB_Q" "$GB_RED"

gb_behind() { gb_abs; mkdir -p "$P/impl"; printf '0\n' > "$P/impl/x"; ln -s ../impl/x "$P/lib/t"; }
gb_setup gb25 gb_behind; g "$P" rm -q lib/a lib/t; printf '1\n' > "$P/impl/x"; gb_commit "remove the links, change what one named"; vrun "$P" --base main
check "GB25 base unjudged, case 25: a file guarded only through the base is listed" 1 "$GB_Q+\"/\"+j.wrapper_files.paths" "$GB_RED/impl/x,lib/a,lib/t"
wdisp "$(js 'j.wrapper_files.fingerprint')"; vrun "$P" --base main
check "GB25b control: base unjudged, case 25b: the approved state passes" 0 "$GB_Q" "$GB_PASS"
printf '2\n' > "$P/impl/x"; gb_commit "change it again"; vrun "$P" --base main
check "GB25c base unjudged, case 25c: a later change of that file ends the approval" 1 "$GB_Q" "$GB_RED"

# control: a base that can be judged keeps its rule, an approval covers the guarded files only
gb_setup gb26 gb_ok; printf 'other\n' > "$P/lib/w"; gb_commit "change a guarded file"; vrun "$P" --base main; wdisp "$(js 'j.wrapper_files.fingerprint')"
printf 'more\n' >> "$P/README.md"; gb_commit "a file no guarded path names"; gb_on_main one; vrun "$P" --base main
check "GB26 control: base judged, case 26: changes outside the guarded files keep the approval" 0 "$GB_Q" "pass/null/judged/true"

gb_blocked() { # gb_blocked <case> <guard_paths items> <what>: red with a committed upheld disposition, the message gives no approval hint
  gb_setup "gb$1" "${4:-gb_abs}" "$(gb_cfg "$2")"; g "$P" rm -q lib/a; gb_commit "remove the link"; vrun "$P" --base main
  gb_says "GB$1 base unjudged, case $1: no approval is possible, $3" "none/none"
  wdisp "$(js 'j.wrapper_files.fingerprint')"; vrun "$P" --base main
  check "GB${1}b base unjudged, case ${1}b: red with an upheld disposition, $3" 1 "$GB_Q" "$GB_RED"
  gb_says "GB${1}c base unjudged, case ${1}c: still no approval hint, $3" "none/none"
}
gb_to_store() { gb_abs; ln -s ../.a1/dispositions.json "$P/lib/d"; }
gb_blocked 20 '"lib",".a1/dispositions.json"' "the file itself"
gb_blocked 21 '"lib",".a1/"' "a folder above it"
gb_blocked 22 '"lib"' "a link to it" gb_to_store

# ---------- module: what the value binds ----------
gb_judge() { # gb_judge <what: state|fp> <project> <base> <head> <guard paths of base> [guard paths of HEAD] [tip of the base branch]
  node --max-old-space-size=512 -e '
    const W = require(process.argv[1] + "/_shared/lib/verify-wrapper.cjs");
    const [what, project, base, head, guards, headGuards, tip] = process.argv.slice(2);
    const policy = (list) => ({ guardPaths: list.split(","), dirs: [] });
    try {
      const c = W.judgedFilesChange(project, base, head, policy(guards), policy(headGuards || guards), tip);
      const state = c === null ? "null" : c.base_unjudged ? "unjudged:" + c.base_unjudged.replace(/.*(listed tree entries|bytes).*/s, "$1") : "change";
      process.stdout.write(what === "fp" && c !== null ? c.fingerprint : state);
    } catch (e) { process.stdout.write(String(e.reason || e.message)); }' "$REPO_ROOT" "$@" 2>&1
}
gb_differs() { if [[ "$2" == verify-config:* && "$3" == verify-config:* && "$2" != "$3" ]]; then ok "$1"; else bad "$1 ($2 / $3)"; fi; }
gb_head() { g "$D" checkout -q -B "h$1" "$GB_GOOD"; } # gb_head <n>: a fresh line on the repaired head

ge_new gbbind; ge_file lib/w; ge_file more; ge_file free; ge_file impl/x; ge_link ../impl/x lib/t; ge_link /nowhere lib/a; ge_seal; A="$SHA"
rm "$D/lib/a" "$D/lib/t"; ge_file lib/v; ge_link w lib/l; ge_seal; GB_GOOD="$SHA"
F1="$(gb_judge fp "$D" "$A" "$GB_GOOD" lib)"
ge_is "GB12 control: base unjudged, case 12: the same commits give the same value" "$F1" "$(gb_judge fp "$D" "$A" "$GB_GOOD" lib)"
gb_head 8; ge_file .a1/verify.json '{}'; ge_seal; gb_differs "GB12a base unjudged, case 12a: the configuration of HEAD, with it the guarded paths it declares" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 1; ge_file lib/new; ge_seal; gb_differs "GB12b base unjudged, case 12b: an added file" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 2; rm "$D/lib/v"; ge_seal; gb_differs "GB12c base unjudged, case 12c: a deleted file" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 3; mv "$D/lib/v" "$D/lib/u"; ge_seal; gb_differs "GB12d base unjudged, case 12d: a renamed file" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 4; chmod +x "$D/lib/w"; ge_seal; gb_differs "GB12e base unjudged, case 12e: a mode" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 5; rm "$D/lib/l"; ge_link v lib/l; ge_seal; gb_differs "GB12f base unjudged, case 12f: the target of a link" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 6; rm "$D/lib/l"; printf w > "$D/lib/l"; ge_seal; gb_differs "GB12g base unjudged, case 12g: the type of an entry" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"

gb_head 7; ge_file free moved; ge_seal; gb_differs "GB12h base unjudged, case 12h: a file no guarded path names" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 9; g "$D" update-index --add --cacheinfo "160000,$A,sub"; printf '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = all\n' > "$D/.gitmodules"; g "$D" add .gitmodules; g "$D" commit -q -m s; GB_S1="$(g "$D" rev-parse HEAD)"
g "$D" update-index --cacheinfo "160000,$GB_GOOD,sub"; g "$D" commit -q -m s2
gb_differs "GB12i base unjudged, case 12i: a submodule pointer git diff is told to ignore" "$(gb_judge fp "$D" "$A" "$GB_S1" lib)" "$(gb_judge fp "$D" "$A" "$(g "$D" rev-parse HEAD)" lib)"
g "$D" rm -q --cached sub
gb_head 10; ge_file .a1/dispositions.json '[]'; ge_seal; GB_S1="$SHA"
ge_is "GB12j control: base unjudged, case 12j: the approval entry itself is not part of the value" "$F1" "$(gb_judge fp "$D" "$A" "$GB_S1" lib)"
gb_head 11; mkdir -p "$D/.a1"; ln -s ../free "$D/.a1/dispositions.json"; ge_seal
gb_differs "GB12k base unjudged, case 12k: a link in the place of the approval file is part of it" "$F1" "$(gb_judge fp "$D" "$A" "$SHA" lib)"
gb_head 12; ge_file 'two  blanks'; ge_seal; GB_S1="$SHA"; g "$D" mv 'two  blanks' 'two blanks'; ge_seal
gb_differs "GB12l base unjudged, case 12l: names that differ only in the number of blanks" "$(gb_judge fp "$D" "$A" "$GB_S1" lib)" "$(gb_judge fp "$D" "$A" "$SHA" lib)"

# a project below the git root: the whole repository is bound, the approval file is the one of the project
ge_new gbsub; ge_file top; ge_file proj/lib/w; ge_link /nowhere proj/lib/a; ge_seal; A="$SHA"; rm "$D/proj/lib/a"; ge_seal; GB_GOOD="$SHA"
F2="$(gb_judge fp "$D/proj" "$A" "$GB_GOOD" lib)"
gb_head 1; ge_file proj/.a1/dispositions.json '[]'; ge_seal; ge_is "GB27 control: base unjudged, case 27: the approval file of a project below the git root is left out" "$F2" "$(gb_judge fp "$D/proj" "$A" "$SHA" lib)"
gb_head 2; ge_file .a1/dispositions.json '[]'; ge_seal; gb_differs "GB27b base unjudged, case 27b: the same name at the git root is bound" "$F2" "$(gb_judge fp "$D/proj" "$A" "$SHA" lib)"
gb_head 3; ge_file top moved; ge_seal; gb_differs "GB27c base unjudged, case 27c: a file outside the project is bound" "$F2" "$(gb_judge fp "$D/proj" "$A" "$SHA" lib)"
D="$GE/gbbind"; A="$(g "$D" rev-list --max-parents=0 HEAD)"; GB_GOOD="$(g "$D" rev-parse h1^)"

g "$D" checkout -q -B j "$A"; rm "$D/lib/a"; ge_seal; J="$SHA"
ge_is "GB13 control: base unjudged, case 13: the other base can be judged" "change" "$(gb_judge state "$D" "$J" "$GB_GOOD" lib)"
gb_differs "GB13b base unjudged, case 13b: never the value of a base that can be judged" "$F1" "$(gb_judge fp "$D" "$J" "$GB_GOOD" lib)"

g "$D" checkout -q -B b1 "$A"; ge_file free moved; ge_seal
gb_differs "GB14 base unjudged, case 14: a moved base with the same guarded content" "$F1" "$(gb_judge fp "$D" "$SHA" "$GB_GOOD" lib)"
gb_differs "GB14d base unjudged, case 14d: the same merge-base with a moved tip of the base branch" "$F1" "$(gb_judge fp "$D" "$A" "$GB_GOOD" lib lib "$SHA")"
gb_differs "GB14e base unjudged, case 14e: another merge-base with the same tip of the base branch" "$(gb_judge fp "$D" "$A" "$GB_GOOD" lib lib "$SHA")" "$(gb_judge fp "$D" "$SHA" "$GB_GOOD" lib lib "$SHA")"
g "$D" checkout -q -B b2 "$A"; ge_file lib/w moved; ge_seal
gb_differs "GB14b base unjudged, case 14b: guarded content differs at the base" "$F1" "$(gb_judge fp "$D" "$SHA" "$GB_GOOD" lib)"
g "$D" checkout -q -B b3 "$A"; ge_file impl/x moved; ge_seal
gb_differs "GB14c base unjudged, case 14c: content behind a link of the base that HEAD no longer has" "$F1" "$(gb_judge fp "$D" "$SHA" "$GB_GOOD" lib)"

ge_new gbwhole; ge_file real/w; ge_file free; ge_link real d; ge_seal; A="$SHA"; rm "$D/d"; ge_file d/w; ge_seal; GB_GOOD="$SHA"
F1="$(gb_judge fp "$D" "$A" "$GB_GOOD" d/w)"
g "$D" checkout -q -B b1 "$A"; ge_file real/w moved; ge_seal
gb_differs "GB15 base unjudged, case 15: content the base walk cannot name binds the whole base tree" "$F1" "$(gb_judge fp "$D" "$SHA" "$GB_GOOD" d/w)"

# ---------- module: listing limits and git failures ----------
gb_flat() { # gb_flat <count> <name padding>: the id of a tree with that many files of one blob, written without a work tree
  local blob; blob="$(printf x | g "$D" hash-object -w --stdin)"
  node -e 'const [n, pad, id] = process.argv.slice(1); for (let i = 0; i < Number(n); i++) process.stdout.write("100644 blob " + id + "\t" + "f".repeat(Number(pad)) + i + "\n");' "$1" "$2" "$blob" | g "$D" mktree
}
gb_big() { # gb_big <label> <count> <name padding>: SHA_OK has lib/a; SHA_BIG adds lib/l -> ../deep, deep = 40 folders above the big tree
  local tree i; ge_new "$1"; ge_file lib/a; ge_seal; SHA_OK="$SHA"
  tree="$(gb_flat "$2" "$3")"
  for i in $(seq 1 40); do tree="$(printf '040000 tree %s\td\n' "$tree" | g "$D" mktree)"; done
  g "$D" read-tree --prefix=deep/ "$tree"
  g "$D" update-index --add --cacheinfo "120000,$(printf ../deep | g "$D" hash-object -w --stdin),lib/l"
  SHA_BIG="$(g "$D" commit-tree -p "$SHA_OK" -m big "$(g "$D" write-tree)")"
}
gb_big gbentries 100001 1
ge_is "GB9 base unjudged, case 9: too many listed entries at the base" "unjudged:listed tree entries" "$(gb_judge state "$D" "$SHA_BIG" "$SHA_OK" lib)"
ge_is "GB9b base unjudged, case 9b: too many listed entries at HEAD" "wrapper_unavailable" "$(gb_judge state "$D" "$SHA_OK" "$SHA_BIG" lib)"
gb_big gbbytes 90000 150
ge_is "GB9c base unjudged, case 9c: a listing above the byte limit at the base" "unjudged:bytes" "$(gb_judge state "$D" "$SHA_BIG" "$SHA_OK" lib)"
ge_is "GB9d base unjudged, case 9d: a listing above the byte limit at HEAD" "wrapper_unavailable" "$(gb_judge state "$D" "$SHA_OK" "$SHA_BIG" lib)"
gb_big gbprobe 200000 1
ge_is "GB9e base unjudged, case 9e: 200000 files behind 40 folders end in a refusal with a 512 MB heap" "wrapper_unavailable" "$(gb_judge state "$D" "$SHA_OK" "$SHA_BIG" lib)"
gb_big gbfits 50000 1
ge_is "GB9f control: base unjudged, case 9f: a listing below both limits is judged" "change" "$(gb_judge state "$D" "$SHA_OK" "$SHA_BIG" lib)"

ge_new gbfail; ge_file lib/sub/a one; ge_seal; A="$SHA"; ge_file lib/sub/a two; ge_seal
GB_OBJ="$(g "$D" rev-parse "$A:lib")"; mv "$D/.git/objects/${GB_OBJ:0:2}/${GB_OBJ:2}" "$D/.git/moved-object"
ge_is "GB10 base unjudged, case 10: a git failure while reading the base is git_failed" "git_failed" "$(gb_judge state "$D" "$A" "$SHA" lib)"

# a git that ends a listing early and still exits 0
ge_new gbcut; ge_file lib/a one; ge_seal; A="$SHA"; ge_file lib/a two; ge_seal
mkdir -p "$GE/cut-bin"; GB_GIT="$(command -v git)"
printf '#!/bin/sh\ncase " $* " in *" ls-tree "*) "%s" "$@" | head -c 30; exit 0;; esac\nexec "%s" "$@"\n' "$GB_GIT" "$GB_GIT" > "$GE/cut-bin/git"; chmod +x "$GE/cut-bin/git"
ge_is "GB16 base unjudged, case 16: a cut-off listing is git_failed, never a shorter list" "git_failed" "$(PATH="$GE/cut-bin:$PATH" gb_judge state "$D" "$A" "$SHA" lib)"

# only the links of a deep listing are kept: 3100 folders without a link cost no further git read
ge_new gbdeep; GB_BLOB="$(printf x | g "$D" hash-object -w --stdin)"
node -e 'for (let i = 0; i < 3100; i++) process.stdout.write("100644 " + process.argv[1] + "\tlib/d" + i + "/f" + i + "\n");' "$GB_BLOB" | g "$D" update-index --add --index-info; g "$D" commit -q -m c; A="$(g "$D" rev-parse HEAD)"
ge_is "GB17 base unjudged, case 17: a folder with many folders and no link is judged" "null" "$(gb_judge state "$D" "$A" "$A" lib)"

# a git that fails once, on the first listing of the base: a second read would succeed
ge_new gbonce; ge_file lib/a one; ge_seal; A="$SHA"; ge_file lib/a two; ge_seal
mkdir -p "$GE/once-bin"; GB_GIT="$(command -v git)"; GB_ONCE="$GE/once-failed"
printf '#!/bin/sh\nfor a; do if [ "$a" = "%s:" ] && [ ! -e "%s" ]; then : > "%s"; exit 128; fi; done\nexec "%s" "$@"\n' "$A" "$GB_ONCE" "$GB_ONCE" "$GB_GIT" > "$GE/once-bin/git"; chmod +x "$GE/once-bin/git"
ge_is "GB10b base unjudged, case 10b: one failing git call on the base is git_failed, never a judgement" "git_failed|failed" "$(PATH="$GE/once-bin:$PATH" gb_judge state "$D" "$A" "$SHA" lib)|$([[ -e "$GB_ONCE" ]] && echo failed || echo unused)"
