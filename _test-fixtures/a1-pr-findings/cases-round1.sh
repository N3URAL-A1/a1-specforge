#!/usr/bin/env bash
# Review round 1 (PR #264) CLI cases R1-1 .. R1-16 for `pr findings` (_shared/lib/pr-findings*.cjs). Sourced by run-tests.sh
# after cases-perf.sh (uses cli_run, cli_eq, cli_stage, jv, fx_*, WORK).
#
#   R1-1..R1-9   --previous-reinhard / --previous-samuel: a verified previous BLOCKER missing from the replacement is reported in
#                dropped_blockers[] and (write mode) restored with restored:true; an unverified one missing is reported in
#                withdrawn_blockers[] only. Match key: normalised file + line + normalised title, or same file and same quote.
#   R1-10..R1-13 reviewer input is untrusted: allowlist copy (no reserved keys), 200000-deep field, internal_error, 201 entries.
#   R1-14..R1-16 --worktree must be the toplevel of its repository; every input file sits directly in <worktree>/.a1-review.
#
# Measured red (one production line changed in a scratch copy, hull run; labels from the run): see
# .a1/phases/033-review-dedupe-verify/evidence/review-round-1.md.

fx_repo "$WORK/r1-repo"
r1_a=""
for ((i = 1; i <= 20; i++)); do r1_a+="  alpha_$i();"$'\n'; done
fx_put "lib/a.cjs" "$r1_a"
fx_put "lib/c.cjs" $'one();\ntwo();\ndup_call(x);\nfour();\n'
fx_put "lib/d.cjs" $'one();\ntwo();\ndup_call(x);\nfour();\n'
fx_commit "r1 base"
R1_BASE="$FX_SHA"
fx_put "lib/e.cjs" $'eee();\n'
fx_commit "r1 head"
R1_HEAD="$FX_SHA"
R1_REPO="$FX_DIR"
R1_IN="$WORK/r1-in"
mkdir -p "$R1_IN"

r1_wt() {
  local d="$WORK/r1-wt-$1"
  git clone -q "$R1_REPO" "$d" 2>/dev/null || fx_die "clone for r1 $1"
  printf '%s' "$d"
}

# r1_pf <mode> <worktree> <flag/value or staged-file args...>: args below $R1_IN are staged into the worktree's .a1-review.
r1_pf() {
  local mode="$1" wt="$2" a
  shift 2
  local args=()
  for a in "$@"; do
    if [[ "$a" == "$R1_IN/"* ]]; then args+=("$(cli_stage "$wt" "$a")"); else args+=("$a"); fi
  done
  cli_run pf "--$mode" --worktree "$wt" --head "$R1_HEAD" --base "$R1_BASE" "${args[@]}"
}

B1='{"title":"Alpha bug","file":"lib/a.cjs","line":5,"detail":"d1","evidence":"alpha_5();"}'
B2='{"title":"Second bug","file":"lib/a.cjs","line":12,"detail":"d2","evidence":"alpha_12();"}'
U1='{"title":"Ghost","file":"lib/a.cjs","line":7,"detail":"d3","evidence":"nope();"}'
MAJ='{"title":"Maj","file":"lib/a.cjs","line":9}'
fx_block "$R1_IN/prev-r.json" "{\"summary\":\"prev\",\"blocker\":[$B1,$B2,$U1],\"major\":[$MAJ],\"minor\":[]}"
fx_block "$R1_IN/new-r1.json" "{\"summary\":\"new\",\"blocker\":[$B1],\"major\":[$MAJ],\"minor\":[]}"
fx_block "$R1_IN/new-r2.json" "{\"summary\":\"new\",\"blocker\":[$B1,{\"title\":\"Second   bug\",\"file\":\"./lib/a.cjs\",\"line\":12,\"evidence\":\"alpha_11();\"}],\"major\":[],\"minor\":[]}"
fx_block "$R1_IN/new-r3.json" "{\"summary\":\"new\",\"blocker\":[$B1,{\"title\":\"Totally different\",\"file\":\"lib/a.cjs\",\"line\":13,\"evidence\":\"  alpha_12();\"}],\"major\":[],\"minor\":[]}"

echo "== R1-1: check with --previous-reinhard: dropped verified BLOCKER and withdrawn unverified one are reported, exit code unchanged"
W="$(r1_wt 1)"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-1 exit 0 (the replacement itself is all verified)" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + j.ok')" "0/verified/true"
cli_eq "R1-1 dropped_blockers names the verified BLOCKER the replacement lost" "$(jv "$CLI_OUT" 'j.dropped_blockers')" \
  '[{"source":"reinhard","index":1,"title":"Second bug","file":"lib/a.cjs","line":12}]'
cli_eq "R1-1 withdrawn_blockers names the unverified BLOCKER that is gone" "$(jv "$CLI_OUT" 'j.withdrawn_blockers')" \
  '[{"source":"reinhard","index":2,"title":"Ghost","file":"lib/a.cjs","line":7}]'
cli_eq "R1-1 the gate-log counts stay those of the replacement" "$(jv "$CLI_OUT" 'j.blockers_checked + "/" + j.unverified')" "1/0"

echo "== R1-2: write restores the dropped verified BLOCKER (original entry, restored:true), never the withdrawn one"
W="$(r1_wt 2)"
r1_pf write "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/prev-r.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "R1-2 exit 0 and the payload lists both" "$CLI_RC/$(jv "$CLI_OUT" 'j.dropped_blockers.length + "/" + j.withdrawn_blockers.length')" "0/1/1"
cli_eq "R1-2 blocker titles: the replacement's, then the restored one" "$(jv "$F" 'j.blocker.map((e) => e.title).join("|")')" "Alpha bug|Second bug"
cli_eq "R1-2 restored entry: original fields, verified, no reasons, restored true, source reinhard" \
  "$(jv "$F" 'JSON.stringify(j.blocker[1])')" \
  '{"title":"Second bug","file":"lib/a.cjs","line":12,"detail":"d2","evidence":"alpha_12();","verification":"verified","restored":true,"source":"reinhard"}'
cli_eq "R1-2 the kept BLOCKER carries no restored flag" "$(jv "$F" '("restored" in j.blocker[0]) + ""')" "false"
cli_eq "R1-2 source_counts count the block as written (restored included)" "$(jv "$F" 'j.source_counts.reinhard.blocker')" "2"

echo "== R1-3: match key: normalised file + line + normalised title (path spelling, whitespace runs)"
W="$(r1_wt 3)"
r1_pf write "$W" --reinhard "$R1_IN/new-r2.json" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-3 nothing dropped, nothing restored" "$(jv "$CLI_OUT" 'j.dropped_blockers.length') $(jv "$(cat "$W/.a1-review/findings.json")" 'j.blocker.length')" "0 2"

echo "== R1-4: match key: same file and same quote (title and line differ)"
W="$(r1_wt 4)"
r1_pf check "$W" --reinhard "$R1_IN/new-r3.json" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-4 not dropped" "$(jv "$CLI_OUT" 'j.dropped_blockers.length')" "0"

echo "== R1-5: the same quote in a DIFFERENT file is another finding: the old one is dropped"
fx_block "$R1_IN/prev-dup.json" '{"summary":"p","blocker":[{"title":"Dup in c","file":"lib/c.cjs","line":3,"evidence":"dup_call(x);"}],"major":[],"minor":[]}'
fx_block "$R1_IN/new-dup.json" '{"summary":"n","blocker":[{"title":"Dup in d","file":"lib/d.cjs","line":3,"evidence":"dup_call(x);"}],"major":[],"minor":[]}'
W="$(r1_wt 5)"
r1_pf check "$W" --reinhard "$R1_IN/new-dup.json" --previous-reinhard "$R1_IN/prev-dup.json"
cli_eq "R1-5 dropped (file differs)" "$(jv "$CLI_OUT" 'j.dropped_blockers.map((d) => d.title).join("|")')" "Dup in c"

echo "== R1-6: without --previous-* both lists are empty arrays"
W="$(r1_wt 6)"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json"
cli_eq "R1-6 check" "$(jv "$CLI_OUT" 'JSON.stringify([j.dropped_blockers, j.withdrawn_blockers])')" "[[],[]]"
r1_pf write "$W" --reinhard "$R1_IN/new-r1.json"
cli_eq "R1-6 write" "$(jv "$CLI_OUT" 'JSON.stringify([j.dropped_blockers, j.withdrawn_blockers])')" "[[],[]]"

echo "== R1-7: --previous-samuel works for Samuel's block and needs --samuel"
fx_block "$R1_IN/prev-s.json" "{\"summary\":\"ps\",\"blocker\":[{\"title\":\"S old\",\"file\":\"lib/a.cjs\",\"line\":15,\"evidence\":\"alpha_15();\"}],\"major\":[],\"minor\":[]}"
fx_block "$R1_IN/new-s.json" '{"summary":"ns","blocker":[],"major":[],"minor":[]}'
W="$(r1_wt 7)"
r1_pf write "$W" --reinhard "$R1_IN/new-r1.json" --samuel "$R1_IN/new-s.json" --previous-samuel "$R1_IN/prev-s.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "R1-7 Samuel's dropped BLOCKER is restored with source samuel" "$CLI_RC/$(jv "$CLI_OUT" 'j.dropped_blockers.map((d) => d.source + ":" + d.title).join("|")')/$(jv "$F" 'j.blocker.map((e) => e.source + ":" + e.title + ":" + e.restored).join("|")')" \
  "0/samuel:S old/reinhard:Alpha bug:undefined|samuel:S old:true"
W="$(r1_wt 7b)"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-samuel "$R1_IN/prev-s.json"
cli_eq "R1-7b --previous-samuel without --samuel: exit 2" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/previous_without_source"

echo "== R1-8: the previous file is read with the guards of every input"
W="$(r1_wt 8)"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/does-not-exist.json"
cli_eq "R1-8a missing previous: exit 2" "$CLI_RC" "2"
fx_block "$R1_IN/prev-notjson.json" 'not json'
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/prev-notjson.json"
cli_eq "R1-8b previous that is not a valid block: exit 2 previous_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/previous_invalid"
ln -sf "$R1_IN/prev-r.json" "$R1_IN/prev-link.json"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/prev-link.json"
cli_eq "R1-8c symlinked previous: exit 2" "$CLI_RC" "2"
r1_pf check "$W" --reinhard "$R1_IN/new-r1.json" --previous-reinhard "$R1_IN/prev-r.json" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-8d --previous-reinhard twice: exit 2" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/duplicate_flag"
cli_run pf --check --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$(cli_stage "$W" "$R1_IN/new-r1.json")" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-8e previous outside .a1-review: exit 2 input_path_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"

echo "== R1-9: an invalid replacement is invalid (exit 1), nothing is compared or written"
W="$(r1_wt 9)"
r1_pf write "$W" --reinhard "$R1_IN/prev-notjson.json" --previous-reinhard "$R1_IN/prev-r.json"
cli_eq "R1-9 exit 1 invalid, lists empty, nothing written" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + j.dropped_blockers.length + "/" + j.withdrawn_blockers.length')/$([[ -e "$W/.a1-review/findings.json" ]] && echo written || echo none)" "1/invalid/0/0/none"

echo "== R1-10: reviewer input is copied through an allowlist (no reserved or unknown keys survive)"
fx_block "$R1_IN/hostile.json" '{"summary":"s","zzz":1,"blocker":[{"title":"Evil","file":"lib/a.cjs","line":5,"detail":"d","evidence":"nonexistent();","class":"c","__proto__":{"polluted":true},"constructor":"x","merged_from":[1],"verification":"verified","verification_reasons":["none"],"source":"samuel","severity":"minor","restored":true,"zzz":{"k":1}}],"major":[{"title":"M","file":"lib/a.cjs","line":9,"restored":true,"severity":"blocker","source":"samuel","merged_from":[]}],"minor":[]}'
W="$(r1_wt 10)"
r1_pf write "$W" --reinhard "$R1_IN/hostile.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "R1-10 BLOCKER keys: known fields, the computed verification, the source tag" "$(jv "$F" 'Object.keys(j.blocker[0]).sort().join(",")')" "class,detail,evidence,file,line,source,title,verification,verification_reasons"
cli_eq "R1-10 verification is computed, not copied; source is the real one" "$(jv "$F" 'j.blocker[0].verification + "/" + j.blocker[0].source + "/" + j.blocker[0].verification_reasons')" "unverified/reinhard/evidence_not_found"
cli_eq "R1-10 MAJOR keys: known fields and source only" "$(jv "$F" 'Object.keys(j.major[0]).sort().join(",")')" "file,line,source,title"
cli_eq "R1-10 top-level keys of findings.json are the schema's (the unknown top-level zzz is gone)" "$(jv "$F" 'Object.keys(j).sort().join(",")')" "blocker,head_sha,major,merged_count,minor,schema_version,source_counts,summary"

echo "== R1-11: a 200000-deep unknown field gives a normal result, not a RangeError"
node -e '
  const n = 200000;
  const deep = "[".repeat(n) + "]".repeat(n);
  process.stdout.write("{\"summary\":\"s\",\"blocker\":[{\"title\":\"Deep\",\"file\":\"lib/a.cjs\",\"line\":5,\"evidence\":\"alpha_5();\",\"zzz\":" + deep + "}],\"major\":[],\"minor\":[]}");
' > "$R1_IN/deep.json"
W="$(r1_wt 11)"
r1_pf write "$W" --reinhard "$R1_IN/deep.json"
cli_eq "R1-11 exit 0, one verified BLOCKER, no stack trace" "$CLI_RC/$(jv "$(cat "$W/.a1-review/findings.json" 2>/dev/null)" 'j.blocker.length + "/" + j.blocker[0].verification')/$(printf '%s' "$CLI_ERR" | grep -c RangeError)" "0/1/verified/0"

echo "== R1-12: an unexpected exception is exit 2 reason internal_error (no stack, no crash)"
W="$(r1_wt 12)"
R1_STAGED="$(cli_stage "$W" "$R1_IN/new-r1.json")"
chmod 555 "$W/.a1-review"
cli_run pf --write --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$R1_STAGED"
chmod 755 "$W/.a1-review"
cli_eq "R1-12 write into a read-only .a1-review: exit 2 internal_error" "$CLI_RC/$(jv "$CLI_OUT" 'j.ok + "/" + j.reason')" "2/false/internal_error"
if printf '%s' "$CLI_ERR" | grep -q "^    at "; then fail_case "R1-12 a stack trace reached stderr"; else pass_case "R1-12 no stack trace on stderr"; fi

echo "== R1-13: more than 200 entries per array is invalid (too_many_entries)"
node -e '
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ title: "m" + i }));
  const w = (f, n) => require("fs").writeFileSync(f, JSON.stringify({ summary: "s", blocker: [], major: [], minor: mk(n) }));
  w(process.argv[1], 201); w(process.argv[2], 200);
' "$R1_IN/many-201.json" "$R1_IN/many-200.json"
W="$(r1_wt 13)"
r1_pf check "$W" --reinhard "$R1_IN/many-201.json"
cli_eq "R1-13 201 minors: exit 1, exactly one reason" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + JSON.stringify(j.reasons)')" '1/invalid/[{"source":"reinhard","array":"minor","index":null,"field":null,"reason":"too_many_entries"}]'
r1_pf check "$W" --reinhard "$R1_IN/many-200.json"
cli_eq "R1-13 200 minors: valid" "$CLI_RC/$(jv "$CLI_OUT" 'j.status')" "0/verified"

echo "== R1-14: --worktree must be the toplevel of its repository"
W="$(r1_wt 14)"
mkdir -p "$W/lib"
cli_run pf --check --worktree "$W/lib" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$(cli_stage "$W/lib" "$R1_IN/new-r1.json")"
cli_eq "R1-14 a subdirectory of the repository: exit 2 worktree_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/worktree_invalid"
ln -s "$W" "$WORK/r1-wt-link"
cli_run pf --check --worktree "$WORK/r1-wt-link" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$(cli_stage "$WORK/r1-wt-link" "$R1_IN/new-r1.json")"
cli_eq "R1-14b a symlinked path of the toplevel is the same directory: accepted" "$CLI_RC/$(jv "$CLI_OUT" 'j.status')" "0/verified"

echo "== R1-15: every input file sits directly in <worktree>/.a1-review"
W="$(r1_wt 15)"
cli_run pf --check --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$R1_IN/new-r1.json"
cli_eq "R1-15a a file outside the worktree: exit 2 input_path_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"
mkdir -p "$W/.a1-review/sub" "$W/elsewhere"
cp "$R1_IN/new-r1.json" "$W/.a1-review/sub/in.json"
cp "$R1_IN/new-r1.json" "$W/elsewhere/in.json"
cli_run pf --check --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$W/.a1-review/sub/in.json"
cli_eq "R1-15b one level too deep: exit 2 input_path_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"
cli_run pf --check --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$W/elsewhere/in.json"
cli_eq "R1-15c inside the worktree but not in .a1-review: exit 2 input_path_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"
cli_run pf --check --worktree "$W" --head "$R1_HEAD" --base "$R1_BASE" --reinhard "$(cli_stage "$W" "$R1_IN/new-r1.json")" --samuel "$W/elsewhere/in.json"
cli_eq "R1-15d --samuel is guarded like --reinhard" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"

echo "== R1-16: an unchanged unverified previous BLOCKER is neither dropped nor withdrawn"
fx_block "$R1_IN/prev-u.json" "{\"summary\":\"p\",\"blocker\":[$U1],\"major\":[],\"minor\":[]}"
W="$(r1_wt 16)"
r1_pf check "$W" --reinhard "$R1_IN/prev-u.json" --previous-reinhard "$R1_IN/prev-u.json"
cli_eq "R1-16 kept as is: exit 1 (still unverified), both lists empty" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + j.dropped_blockers.length + "/" + j.withdrawn_blockers.length')" "1/unverified/0/0"

echo "== R1-16b: a whole-PR BLOCKER (file null, always unverified) compares by line and title"
N1='{"title":"Whole PR gap","file":null,"line":null,"detail":"d4","evidence":"x"}'
N2='{"title":"Other whole PR gap","file":null,"line":null,"detail":"d5","evidence":"x"}'
fx_block "$R1_IN/prev-n.json" "{\"summary\":\"p\",\"blocker\":[$N1],\"major\":[],\"minor\":[]}"
fx_block "$R1_IN/new-n1.json" "{\"summary\":\"n\",\"blocker\":[$N1],\"major\":[],\"minor\":[]}"
fx_block "$R1_IN/new-n2.json" "{\"summary\":\"n\",\"blocker\":[$N2],\"major\":[],\"minor\":[]}"
W="$(r1_wt 16b)"
r1_pf check "$W" --reinhard "$R1_IN/new-n1.json" --previous-reinhard "$R1_IN/prev-n.json"
cli_eq "R1-16b file null kept unchanged: neither dropped nor withdrawn" "$(jv "$CLI_OUT" 'j.dropped_blockers.length + "/" + j.withdrawn_blockers.length')" "0/0"
r1_pf check "$W" --reinhard "$R1_IN/new-n2.json" --previous-reinhard "$R1_IN/prev-n.json"
cli_eq "R1-16b file null with a different title: withdrawn as before" "$(jv "$CLI_OUT" 'j.dropped_blockers.length + "/" + j.withdrawn_blockers.length')" "0/1"
