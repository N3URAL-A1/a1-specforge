#!/usr/bin/env bash
# CLI cases C1-C16 (plus sub-cases) for `pr findings --check|--write` (_shared/lib/pr-findings.cjs, FR-004, FR-010).
# Sourced by run-tests.sh; the command under test is `pf` (lib.sh).
#
# Contract under test (plan "Command contract", Wave 4 decisions):
#   check  stdout {ok, mode:"check", status:"verified"|"unverified"|"invalid", head_sha, blockers_checked, unverified, sources,
#          unverified_list:[{source,index,title,file,line,reasons}], reasons:[]}; exit 0 all BLOCKERs verified, 1 an unverified
#          BLOCKER or an invalid block, 2 usage / hostile input / git failure / head_mismatch.
#   write  validates, checks, merges and writes <wt>/.a1-review/findings.json (schema_version 2) atomically; exit 0 written
#          (also with unverified BLOCKERs), 1 invalid block (nothing written), 2 refusal or usage (nothing written).
#   A verified BLOCKER carries verification "verified" and NO verification_reasons; MAJOR/MINOR carry no verification field.

# cli_eq <label> <got> <want>
cli_eq() {
  if [[ "$2" == "$3" ]]; then pass_case "$1"; else fail_case "$1"; printf '        got:  %s\n        want: %s\n' "$2" "$3"; fi
}

# cli_ino <file>: inode number (portable, no stat flags).
cli_ino() { node -e 'process.stdout.write(String(require("fs").statSync(process.argv[1]).ino))' "$1"; }

# jv <json> <js expression over j>: prints the value (objects as JSON).
jv() {
  node -e 'const j = JSON.parse(process.argv[1]); const v = (new Function("j", "return " + process.argv[2]))(j);
    console.log(typeof v === "object" ? JSON.stringify(v) : String(v));' "$1" "$2" 2>&1
}

# --- fixture repo: base (lib/a.cjs, 20 lines) and head (adds lib/b.cjs) -----------------------------------------------
fx_repo "$WORK/cli-repo"
cli_a=""
for ((i = 1; i <= 20; i++)); do cli_a+="  alpha_$i();"$'\n'; done
fx_put "lib/a.cjs" "$cli_a"
fx_commit "base"
CLI_BASE="$FX_SHA"
fx_put "lib/b.cjs" $'beta();\n'
fx_commit "head"
CLI_HEAD="$FX_SHA"
CLI_REPO="$FX_DIR"
CLI_IN="$WORK/cli-in"
mkdir -p "$CLI_IN"

# cli_wt <name>: a fresh clone of the fixture repo (HEAD is the head commit); prints the path.
cli_wt() {
  local d="$WORK/cli-wt-$1"
  git clone -q "$CLI_REPO" "$d" 2>/dev/null || fx_die "clone for $1"
  printf '%s' "$d"
}

# cli_run <command...>: CLI_OUT (stdout), CLI_ERR (stderr), CLI_RC.
cli_run() {
  CLI_OUT="$("$@" 2>"$WORK/cli-err")"
  CLI_RC=$?
  CLI_ERR="$(cat "$WORK/cli-err")"
}

# cli_stage <worktree> <file>: review fix round 1 (SEC-6): every input file must sit directly in <worktree>/.a1-review.
# Copies the file (a symlink stays a symlink, a directory is copied) there under its own name and prints the new path.
# A worktree whose .a1-review is a symlink is not staged (the test wants the CLI to see the outside path).
cli_stage() {
  local wt="$1" f="$2" d
  d="$wt/.a1-review"
  if [[ -L "$d" ]]; then printf '%s' "$f"; return; fi
  mkdir -p "$d"
  cp -P -R "$f" "$d/" 2>/dev/null
  printf '%s' "$d/$(basename "$f")"
}

# cli_pf <mode> <worktree> <reinhard-file> [extra args...]: every argument below $CLI_IN is staged into the worktree first.
cli_pf() {
  local mode="$1" wt="$2" rf="$3" a
  shift 3
  local args=()
  for a in "$rf" "$@"; do
    if [[ "$a" == "$CLI_IN/"* ]]; then args+=("$(cli_stage "$wt" "$a")"); else args+=("$a"); fi
  done
  cli_run pf "--$mode" --worktree "$wt" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "${args[0]}" "${args[@]:1}"
}

R_OK='{"summary":"R sum","blocker":[{"title":"Alpha bug","file":"lib/a.cjs","line":5,"detail":"d","evidence":"alpha_5();"}],"major":[{"title":"Maj","file":"lib/a.cjs","line":9,"detail":"m"}],"minor":[{"title":"Min","file":"lib/a.cjs","line":11}]}'
R_BAD='{"summary":"R bad","blocker":[{"title":"Ghost bug","file":"lib/a.cjs","line":5,"detail":"d","evidence":"nonexistent();"}],"major":[],"minor":[]}'
fx_block "$CLI_IN/r-ok.json" "$R_OK"
fx_block "$CLI_IN/r-bad.json" "$R_BAD"

echo "== C1: every BLOCKER verified -> exit 0, verification verified, no reasons, MAJOR/MINOR unannotated"
W="$(cli_wt c1)"
cli_pf check "$W" "$CLI_IN/r-ok.json"
cli_eq "C1 check exit 0" "$CLI_RC" "0"
cli_eq "C1 check status" "$(jv "$CLI_OUT" 'j.status + "/" + j.ok + "/" + j.mode')" "verified/true/check"
cli_eq "C1 check counts" "$(jv "$CLI_OUT" 'j.blockers_checked + "/" + j.unverified + "/" + j.unverified_list.length + "/" + j.head_sha')" "1/0/0/$CLI_HEAD"
cli_eq "C1 check sources" "$(jv "$CLI_OUT" 'j.sources')" '{"reinhard":{"blocker":1,"major":1,"minor":1},"samuel":null}'
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C1 write exit 0" "$CLI_RC" "0"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C1 BLOCKER verified without reasons" "$(jv "$F" 'j.blocker[0].verification + "/" + ("verification_reasons" in j.blocker[0])')" "verified/false"
cli_eq "C1 MAJOR and MINOR carry no verification" "$(jv "$F" '("verification" in j.major[0]) + "/" + ("verification" in j.minor[0]) + "/" + ("verification_reasons" in j.major[0])')" "false/false/false"

echo "== C2: one unverified BLOCKER -> check exit 1 with unverified_list; write still writes (exit 0)"
W="$(cli_wt c2)"
cli_pf check "$W" "$CLI_IN/r-bad.json"
cli_eq "C2 check exit 1" "$CLI_RC" "1"
cli_eq "C2 check status" "$(jv "$CLI_OUT" 'j.status + "/" + j.ok + "/" + j.blockers_checked + "/" + j.unverified')" "unverified/false/1/1"
cli_eq "C2 unverified_list" "$(jv "$CLI_OUT" 'j.unverified_list')" '[{"source":"reinhard","index":0,"title":"Ghost bug","file":"lib/a.cjs","line":5,"reasons":["evidence_not_found"]}]'
cli_pf write "$W" "$CLI_IN/r-bad.json"
cli_eq "C2 write exit 0 with an unverified BLOCKER" "$CLI_RC" "0"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C2 written BLOCKER unverified with reasons" "$(jv "$F" 'j.blocker[0].verification + "/" + j.blocker[0].verification_reasons')" "unverified/evidence_not_found"
fx_block "$CLI_IN/s-bad.json" '{"summary":"S bad","blocker":[{"title":"Samuel ghost","file":"lib/a.cjs","line":15,"evidence":"nothing_here();"}],"major":[],"minor":[]}'
cli_pf check "$W" "$CLI_IN/r-ok.json" --samuel "$CLI_IN/s-bad.json"
cli_eq "C2b Samuel BLOCKER checked too" "$(jv "$CLI_OUT" 'j.blockers_checked + "/" + j.unverified + "/" + j.unverified_list[0].source')" "2/1/samuel"
cli_eq "C2b exit 1" "$CLI_RC" "1"

echo "== C3: an invalid block -> exit 1 status invalid, nothing written in write mode"
W="$(cli_wt c3)"
fx_block "$CLI_IN/r-line0.json" '{"summary":"x","blocker":[{"title":"t"},{"title":"u","file":"lib/a.cjs","line":0}],"major":[],"minor":[]}'
cli_pf check "$W" "$CLI_IN/r-line0.json"
cli_eq "C3 check exit 1" "$CLI_RC" "1"
cli_eq "C3 check status invalid" "$(jv "$CLI_OUT" 'j.status + "/" + j.ok')" "invalid/false"
cli_eq "C3 reason names the entry" "$(jv "$CLI_OUT" 'j.reasons[0].source + "/" + j.reasons[0].array + "/" + j.reasons[0].index + "/" + j.reasons[0].field + "/" + j.reasons[0].reason')" "reinhard/blocker/1/line/line_not_positive_int"
cli_pf write "$W" "$CLI_IN/r-line0.json"
cli_eq "C3 write exit 1" "$CLI_RC" "1"
if [[ ! -e "$W/.a1-review/findings.json" && ! -e "$W/.a1-review/.gitignore" ]]; then pass_case "C3 write left nothing behind (no findings.json, no .gitignore)"; else fail_case "C3 write left files"; fi
fx_block "$CLI_IN/r-notjson.json" 'this is not json'
cli_pf check "$W" "$CLI_IN/r-notjson.json"
cli_eq "C3b not JSON: exit 1 json_invalid" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + j.reasons[0].reason')" "1/invalid/json_invalid"
cli_pf check "$W" "$CLI_IN/r-ok.json" --samuel "$CLI_IN/r-notjson.json"
cli_eq "C3c Samuel block invalid: exit 1, source samuel" "$CLI_RC/$(jv "$CLI_OUT" 'j.status + "/" + j.reasons[0].source')" "1/invalid/samuel"
cli_pf write "$W" "$CLI_IN/r-ok.json" --samuel "$CLI_IN/r-notjson.json"
if [[ "$CLI_RC" == "1" && ! -e "$W/.a1-review/findings.json" && ! -e "$W/.a1-review/.gitignore" ]]; then pass_case "C3c write with an invalid Samuel block writes nothing"; else fail_case "C3c write rc=$CLI_RC"; fi

echo "== C4: hostile or unreadable input files -> exit 2"
W="$(cli_wt c4)"
mkdir -p "$CLI_IN/a-dir"
cli_pf check "$W" "$CLI_IN/a-dir"
cli_eq "C4a directory as --reinhard" "$CLI_RC" "2"
ln -sf "$CLI_IN/r-ok.json" "$CLI_IN/r-link.json"
cli_pf check "$W" "$CLI_IN/r-link.json"
cli_eq "C4b symlink as --reinhard" "$CLI_RC" "2"
head -c 1048577 /dev/zero | tr '\0' ' ' > "$CLI_IN/r-big.json"
cli_pf check "$W" "$CLI_IN/r-big.json"
cli_eq "C4c file over 1 MiB" "$CLI_RC" "2"
cli_pf check "$W" "$CLI_IN/does-not-exist.json"
cli_eq "C4d missing file" "$CLI_RC" "2"
cli_pf check "$W" "$CLI_IN/r-ok.json" --samuel "$CLI_IN/a-dir"
cli_eq "C4e directory as --samuel" "$CLI_RC" "2"
cli_pf write "$W" "$CLI_IN/r-link.json"
if [[ "$CLI_RC" == "2" && ! -e "$W/.a1-review/findings.json" && ! -e "$W/.a1-review/.gitignore" ]]; then pass_case "C4f write refuses a symlinked input and writes nothing"; else fail_case "C4f rc=$CLI_RC"; fi
head -c 1048576 /dev/zero | tr '\0' ' ' > "$CLI_IN/r-edge.json"
cli_pf check "$W" "$CLI_IN/r-edge.json"
cli_eq "C4g exactly 1 MiB is read (then it is not JSON: exit 1)" "$CLI_RC" "1"

echo "== C5: usage errors -> exit 2"
W="$(cli_wt c5)"
cli_run pf --check --write --worktree "$W" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5a both modes" "$CLI_RC" "2"
cli_run pf --worktree "$W" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5b no mode" "$CLI_RC" "2"
cli_pf check "$W" "$CLI_IN/r-ok.json" --bogus x
cli_eq "C5c unknown flag" "$CLI_RC" "2"
cli_run pf --check --worktree "$W" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard
cli_eq "C5d missing value" "$CLI_RC" "2"
cli_run pf --check --worktree "$W" --head "$CLI_HEAD" --base "$CLI_BASE"
cli_eq "C5e missing --reinhard" "$CLI_RC" "2"
cli_run pf --check --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5f missing --worktree" "$CLI_RC" "2"
cli_run pf --check --worktree "$W" --head "$CLI_HEAD" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5g missing --base" "$CLI_RC" "2"
cli_run pf --check --worktree "cli-wt-c5" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5h relative --worktree" "$CLI_RC" "2"
cli_run pf --check --worktree "$WORK/no-such-worktree" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5i worktree that does not exist" "$CLI_RC" "2"
cli_run pf --check --check --worktree "$W" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C5j repeated mode flag" "$CLI_RC" "2"
cli_pf check "$W" "$CLI_IN/r-ok.json" --reinhard "$CLI_IN/r-bad.json"
cli_eq "C5k a value flag given twice" "$CLI_RC" "2"
cli_eq "C5 usage reason on stdout" "$(jv "$CLI_OUT" 'j.ok + "/" + j.reason')" "false/duplicate_flag"

echo "== C6: git failure -> exit 2"
W="$(cli_wt c6)"
cli_run pf --check --worktree "$W" --head "$CLI_HEAD" --base "1111111111111111111111111111111111111111" --reinhard "$(cli_stage "$W" "$CLI_IN/r-ok.json")"
cli_eq "C6 unknown --base commit" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/git_failure"
cli_run pf --check --worktree "$WORK" --head "$CLI_HEAD" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C6b worktree that is no repository" "$CLI_RC" "2"

echo "== C7: write produces the schema v2 shape"
W="$(cli_wt c7)"
cli_pf write "$W" "$CLI_IN/r-ok.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C7 keys" "$(jv "$F" 'Object.keys(j).sort()')" '["blocker","head_sha","major","merged_count","minor","schema_version","source_counts","summary"]'
cli_eq "C7 values" "$(jv "$F" 'j.schema_version + "/" + j.head_sha + "/" + j.summary + "/" + j.merged_count')" "2/$CLI_HEAD/R sum/0"
cli_eq "C7 source_counts" "$(jv "$F" 'j.source_counts')" '{"reinhard":{"blocker":1,"major":1,"minor":1},"samuel":null}'
cli_eq "C7 entries tagged with their source" "$(jv "$F" 'j.blocker[0].source + "/" + j.major[0].source + "/" + j.minor[0].source')" "reinhard/reinhard/reinhard"
cli_eq "C7 stdout names the file" "$(jv "$CLI_OUT" 'j.ok + "/" + j.mode + "/" + j.path')" "true/write/$W/.a1-review/findings.json"
assert_no_loss "$W/.a1-review/findings.json" "$CLI_IN/r-ok.json" && pass_case "C7 no BLOCKER lost" || fail_case "C7 no BLOCKER lost"

echo "== C8: source_counts counts each source's blocks BEFORE merging"
W="$(cli_wt c8)"
fx_block "$CLI_IN/r-c8.json" '{"summary":"R","blocker":[{"title":"B1","file":"lib/a.cjs","line":5,"evidence":"alpha_5();"},{"title":"B2","file":"lib/a.cjs","line":12,"evidence":"alpha_12();"}],"major":[{"title":"M1","file":"lib/a.cjs","line":9}],"minor":[]}'
fx_block "$CLI_IN/s-c8.json" '{"summary":"S","blocker":[{"title":"S1","file":"./lib/a.cjs","line":5,"evidence":"alpha_5();"},{"title":"S2","file":"lib/a.cjs","line":9,"evidence":"alpha_9();"}],"major":[],"minor":[]}'
cli_pf write "$W" "$CLI_IN/r-c8.json" --samuel "$CLI_IN/s-c8.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C8 source_counts before the merge" "$(jv "$F" 'j.source_counts')" '{"reinhard":{"blocker":2,"major":1,"minor":0},"samuel":{"blocker":2,"major":0,"minor":0}}'
cli_eq "C8 merged_count, final length (Reinhard MAJOR + Samuel BLOCKER ends as a BLOCKER), sources" "$(jv "$F" 'j.merged_count + "/" + j.blocker.length + "/" + j.major.length + "/" + j.blocker.map((e) => e.source).join(",")')" "2/3/0/reinhard+samuel,reinhard,reinhard+samuel"
cli_eq "C8 merged BLOCKER carries the verification of the merge" "$(jv "$F" 'j.blocker[0].verification + "/" + j.blocker[0].merged_from.length')" "verified/2"
assert_no_loss "$W/.a1-review/findings.json" "$CLI_IN/r-c8.json" "$CLI_IN/s-c8.json" && pass_case "C8 no BLOCKER lost" || fail_case "C8 no BLOCKER lost"

echo "== C9: Samuel not run -> Reinhard's block alone, source_counts.samuel null, no merge"
W="$(cli_wt c9)"
cli_pf write "$W" "$CLI_IN/r-c8.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C9 samuel null, no merge" "$(jv "$F" 'JSON.stringify(j.source_counts.samuel) + "/" + j.merged_count + "/" + j.blocker.length')" "null/0/2"

echo "== C10: summary order is Reinhard's, then Samuel's, joined by a blank line"
W="$(cli_wt c10)"
cli_pf write "$W" "$CLI_IN/r-c8.json" --samuel "$CLI_IN/s-c8.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C10 summary" "$(jv "$F" 'JSON.stringify(j.summary)')" '"R\n\nS"'
fx_block "$CLI_IN/s-nosum.json" '{"blocker":[],"major":[],"minor":[]}'
W="$(cli_wt c10b)"
cli_pf write "$W" "$CLI_IN/r-c8.json" --samuel "$CLI_IN/s-nosum.json"
F="$(cat "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C10b a source without a summary adds no blank lines" "$(jv "$F" 'JSON.stringify(j.summary)')" '"R"'

echo "== C11: a symlinked .a1-review is refused, the target stays untouched"
W="$(cli_wt c11)"
mkdir -p "$WORK/c11-elsewhere"
ln -s "$WORK/c11-elsewhere" "$W/.a1-review"
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C11 exit 2, refused as input_path_invalid (the input is not below a real .a1-review)" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/input_path_invalid"
if [[ -z "$(ls -A "$WORK/c11-elsewhere")" && -L "$W/.a1-review" ]]; then pass_case "C11 symlink target empty, link intact"; else fail_case "C11 target was written"; fi
W="$(cli_wt c11b)"
mkdir -p "$W/.a1-review"
ln -s "$WORK/c11b-victim" "$W/.a1-review/.gitignore"
cli_pf write "$W" "$CLI_IN/r-ok.json"
if [[ "$CLI_RC" == "2" && ! -e "$WORK/c11b-victim" && ! -e "$W/.a1-review/findings.json" ]]; then pass_case "C11b symlinked .gitignore refused, nothing written through it"; else fail_case "C11b rc=$CLI_RC victim=$(ls "$WORK/c11b-victim" 2>&1)"; fi
W="$(cli_wt c11c)"
printf 'x' > "$WORK/c11c-file"
ln -s "$WORK/c11c-file" "$W/.a1-review"
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C11c .a1-review as a link to a file: exit 2" "$CLI_RC" "2"

echo "== C12: a symlinked findings.json is refused, the link and its target stay as they are"
W="$(cli_wt c12)"
mkdir -p "$W/.a1-review"
printf 'ORIGINAL' > "$WORK/c12-target"
ln -s "$WORK/c12-target" "$W/.a1-review/findings.json"
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C12 exit 2" "$CLI_RC" "2"
if [[ -L "$W/.a1-review/findings.json" && "$(cat "$WORK/c12-target")" == "ORIGINAL" ]]; then pass_case "C12 link intact, target unchanged"; else fail_case "C12 link replaced or target changed"; fi
W="$(cli_wt c12b)"
mkdir -p "$W/.a1-review/findings.json"
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C12b findings.json as a directory: exit 2" "$CLI_RC" "2"

echo "== C13: a non-hex --head is refused, nothing written"
W="$(cli_wt c13)"
for bad in "XYZ" "${CLI_HEAD:0:39}" "$(printf '%s' "$CLI_HEAD" | tr a-f A-F)" "${CLI_HEAD}0" ""; do
  cli_run pf --write --worktree "$W" --head "$bad" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
  if [[ "$CLI_RC" == "2" && ! -e "$W/.a1-review" ]]; then pass_case "C13 head '${bad:0:12}' refused"; else fail_case "C13 head '${bad:0:12}' rc=$CLI_RC"; fi
done
cli_run pf --write --worktree "$W" --head "$CLI_HEAD" --base "XYZ" --reinhard "$CLI_IN/r-ok.json"
if [[ "$CLI_RC" == "2" && ! -e "$W/.a1-review" ]]; then pass_case "C13 non-hex --base refused"; else fail_case "C13 base rc=$CLI_RC"; fi

echo "== C14: --head must equal HEAD of the worktree (head_mismatch)"
W="$(cli_wt c14)"
cli_run pf --write --worktree "$W" --head "$CLI_BASE" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C14 exit 2 head_mismatch" "$CLI_RC/$(jv "$CLI_OUT" 'j.reason')" "2/head_mismatch"
if [[ ! -e "$W/.a1-review" ]]; then pass_case "C14 nothing written"; else fail_case "C14 wrote on a head mismatch"; fi
cli_run pf --check --worktree "$W" --head "2222222222222222222222222222222222222222" --base "$CLI_BASE" --reinhard "$CLI_IN/r-ok.json"
cli_eq "C14b unknown commit as --head: exit 2" "$CLI_RC" "2"

echo "== C15: atomic write: an existing file is replaced whole, no stray temp file"
W="$(cli_wt c15)"
mkdir -p "$W/.a1-review"
printf 'OLD CONTENT THAT IS NOT JSON' > "$W/.a1-review/findings.json"
cli_pf write "$W" "$CLI_IN/r-ok.json"
cli_eq "C15 exit 0" "$CLI_RC" "0"
cli_eq "C15 old content gone, valid JSON" "$(jv "$(cat "$W/.a1-review/findings.json")" 'j.schema_version')" "2"
cli_eq "C15 directory holds only .gitignore, findings.json and the staged input (no temp file)" "$(ls -A "$W/.a1-review" | tr '\n' ' ')" ".gitignore findings.json r-ok.json "
ino_before="$(cli_ino "$W/.a1-review/findings.json")"
cli_pf write "$W" "$CLI_IN/r-bad.json"
cli_eq "C15 a second write replaces the first" "$(jv "$(cat "$W/.a1-review/findings.json")" 'j.summary')" "R bad"
if [[ "$ino_before" != "$(cli_ino "$W/.a1-review/findings.json")" ]]; then pass_case "C15 replaced by rename (new inode), not rewritten in place"; else fail_case "C15 same inode: the file was rewritten in place"; fi

echo "== C16: the written file passes the 2.1b reuse predicate (untracked, real file, head_sha equal)"
W="$(cli_wt c16)"
cli_pf write "$W" "$CLI_IN/r-ok.json"
one_liner="$(grep -o "node -e '[^']*' \"<worktree_path>/.a1-review/findings.json\"" "$REPO_ROOT/skills/a1-pr-review/workflows/02-review.md" | head -n 1)"
if [[ -n "$one_liner" ]]; then pass_case "C16 2.1b one-liner found in 02-review.md"; else fail_case "C16 2.1b one-liner not found"; fi
one_js="$(printf '%s' "$one_liner" | sed "s/^node -e '//; s/' \"<worktree_path>.*\$//")"
FH="$(node -e "$one_js" "$W/.a1-review/findings.json" 2>/dev/null)"
cli_eq "C16 head_sha read by the 2.1b one-liner" "$FH" "$CLI_HEAD"
if [[ -d "$W/.a1-review" && ! -L "$W/.a1-review" && -f "$W/.a1-review/findings.json" && ! -L "$W/.a1-review/findings.json" ]] \
   && env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "$W" ls-files -o -- .a1-review/findings.json | grep -qx '.a1-review/findings.json' \
   && ! env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "$W" ls-files --error-unmatch -- ':(icase).a1-review/findings.json' >/dev/null 2>&1; then
  pass_case "C16 real file, untracked, not tracked in any spelling"
else
  fail_case "C16 reuse predicate failed"
fi
