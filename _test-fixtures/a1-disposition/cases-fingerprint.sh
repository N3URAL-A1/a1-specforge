#!/usr/bin/env bash
# Sourced by run-tests.sh: `disposition fingerprint --kind config_change`. Not a suite of its own: the name does not match run*.sh.
# Uses the helpers of run-tests.sh: dis, js, expect, G, R, OUT, RC, ERR, WORK, TOOLS, LIB, REPO_N.
# The expected fingerprints come from a REAL `verify run --base` (config_changed.fingerprint) in the same repository.

fpj() { dis fingerprint --kind config_change "$@"; }
# fp_repo <base verify.json | -> <head verify.json | ->: base commit (tag base) and head commit; "-" = no verify.json on that side
fp_repo() {
  REPO_N=$((REPO_N + 1)); R="$WORK/r$REPO_N"; mkdir -p "$R/.a1"
  git -C "$R" -c init.defaultBranch=main init -q || return 1
  printf 'x\n' > "$R/file.txt"; printf '#!/bin/sh\nexec "$@"\n' > "$R/w.sh"
  [[ "$1" == "-" ]] || printf '%s\n' "$1" > "$R/.a1/verify.json"
  G add -A && G commit -q -m base && G tag base
  if [[ "$2" == "-" ]]; then rm -f "$R/.a1/verify.json"; else printf '%s\n' "$2" > "$R/.a1/verify.json"; fi
  printf 'y\n' >> "$R/file.txt"; G add -A && G commit -q -m head
}
# run_fp: config_changed.fingerprint of the real run against base
run_fp() { node "$TOOLS" verify run --project "$R" --base base --no-cache 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).config_changed.fingerprint)}catch(_e){console.log("no-run-fingerprint")}})'; }
# tree_state: every path of the repository (.git included) with the content hash of every file
tree_state() { (cd "$R" && { find . -print | LC_ALL=C sort; find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum; }) | sha256sum | cut -d' ' -f1; }
CFG_A='{"commands":[{"id":"a","argv":["true"]}]}'
CFG_B='{"commands":[{"id":"b","argv":["true"]}]}'
FPRE='^verify-config:\.a1/verify\.json:[0-9a-f]{16}$'

# ---------- P1: changed config, same value as the real run ----------
fp_repo "$CFG_A" "$CFG_B"
touch -t 200001010000 "$R/.a1/verify.json" # stat-dirty index entry: a refreshing git call (git status) would rewrite .git/index
BEFORE="$(tree_state)"; fpj --base base; AFTER="$(tree_state)"
expect "P1 exit 0, one JSON line" "0|1" "$RC|$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')"
expect "P1 key order" "ok,kind,file,base_ref,merge_base,head,changed,fields,fingerprint,inputs,dirty,dirty_files" "$(js 'Object.keys(j).join()')"
expect "P1 ok, kind, file, base_ref" "true|config_change|.a1/verify.json|base" "$(js '[j.ok,j.kind,j.file,j.base_ref].join("|")')"
expect "P1 merge_base and head are the two commits" "$(G rev-parse base)|$(G rev-parse HEAD)" "$(js 'j.merge_base+"|"+j.head')"
expect "P1 changed commands, clean tree" "true|commands|false" "$(js 'j.changed+"|"+j.fields.join()+"|"+j.dirty')"
P1FP="$(js 'j.fingerprint')"
expect "P2 read-only: paths and contents of the tree and .git unchanged" "$BEFORE" "$AFTER"
expect "P3 the value equals config_changed.fingerprint of verify run --base" "$(run_fp)" "$P1FP"
expect "P3 and it is a verify-config fingerprint (count 1)" 1 "$([[ "$P1FP" =~ $FPRE ]] && echo 1 || echo 0)"

# ---------- P4: dirty work tree and index: committed state only ----------
printf '{"commands":[]}\n' > "$R/.a1/verify.json"; fpj --base base
expect "P4 work tree edit: dirty true, same fingerprint, hint names the committed state" "true|$P1FP|1" "$(js 'j.dirty+"|"+j.fingerprint+"|"+(/committed state only/.test(j.hint)?1:0)')"
G add .a1/verify.json; fpj --base base
expect "P4 staged edit: dirty true, same fingerprint" "true|$P1FP" "$(js 'j.dirty+"|"+j.fingerprint')"
G reset -q --hard; printf 'z\n' >> "$R/file.txt"; fpj --base base
expect "P4 a dirty OTHER file does not make it dirty, no hint" "false|0" "$(js 'j.dirty+"|"+("hint" in j?1:0)')"

# ---------- P5: no change; the default base is origin/main ----------
fpj --base HEAD
expect "P5 no change: exit 0, changed false, fingerprint null, no fields" "0|false|null|0" "$RC|$(js 'j.changed+"|"+j.fingerprint+"|"+j.fields.length')"
G update-ref refs/remotes/origin/main "$(G rev-parse base)"; fpj
expect "P5 without --base: origin/main, same fingerprint" "origin/main|$P1FP" "$(js 'j.base_ref+"|"+j.fingerprint')"

# ---------- P5b: the base branch moved on after the fork: the merge-base judges, not the tip of the base ref ----------
FORK="$(G rev-parse base)"; G branch -q feature; G checkout -q -- file.txt; G checkout -q base
printf '{"commands":[{"id":"c","argv":["true"]}]}\n' > "$R/.a1/verify.json"; G commit -q -am "base moves"; G branch -q moved; G checkout -q feature; fpj --base moved
expect "P5b merge_base is the fork point, not the tip" "$FORK" "$(js 'j.merge_base')"
expect "P5b same fingerprint and fields as against the fork point" "$P1FP|commands" "$(js 'j.fingerprint+"|"+j.fields.join()')"

# ---------- P6: config added, removed, wrapper bootstrap ----------
fp_repo - "$CFG_A"; fpj --base base
expect "P6 added: fields" "true|added" "$(js 'j.changed+"|"+j.fields.join()')"
expect "P6 added: equals the run" "$(run_fp)" "$(js 'j.fingerprint')"
printf '%s\n' "$CFG_A" > "$R/untracked"; G rm -q .a1/verify.json; G commit -q -m drop; mkdir -p "$R/.a1"; cp "$R/untracked" "$R/.a1/verify.json"; fpj --base base
expect "P6b an untracked verify.json that HEAD does not have: dirty" "true|false" "$(js 'j.dirty+"|"+j.changed')"
fp_repo "$CFG_A" -; fpj --base base
expect "P7 removed: fields" "true|removed" "$(js 'j.changed+"|"+j.fields.join()')"
expect "P7 removed: equals the run" "$(run_fp)" "$(js 'j.fingerprint')"
fp_repo "$CFG_A" '{"wrapper":{"argv":["env"],"guard_paths":["w.sh"]},"commands":[{"id":"a","argv":["true"]}]}'; fpj --base base
P8FP="$(js 'j.fingerprint')"
expect "P8 wrapper bootstrap: equals the run (covers the wrapper files)" "$(run_fp)" "$P8FP"
PLAIN="$(node -e 'const vb=require(process.argv[1]+"/verify-base.cjs");const g=(r)=>vb.gitPinned(process.argv[2],["show",r+":.a1/verify.json"]);console.log(vb.configChange(g("base"),g("HEAD")).fingerprint)' "$LIB" "$R")"
expect "P8 and it is not the plain configChange value (count 1)" 1 "$([[ "$PLAIN" =~ $FPRE && "$PLAIN" != "$P8FP" ]] && echo 1 || echo 0)"

# ---------- P9: refusals: exit 2, nothing on stdout ----------
fpj --base nope-ref
expect "P9 unresolved base: exit 2, no stdout, base_unresolved" "2|0|1" "$RC|${#OUT}|$(printf '%s' "$ERR" | grep -c '^disposition: base_unresolved: ')"
fpj --base
expect "P9 trailing --base: exit 2, needs a value" "2|1" "$RC|$(printf '%s' "$ERR" | grep -c -e '--base needs a value')"
for bad_args in "--kind fidelity" "--kind suite_removed" "" "--kind config_change --skip" "--kind config_change stray"; do
  # shellcheck disable=SC2086
  dis fingerprint $bad_args
  expect "P9 usage '$bad_args': exit 2, no stdout" "2|0" "$RC|${#OUT}"
done
dis fingerprint --kind fidelity
expect "P9 another kind: the error names config_change (count 1)" 1 "$(printf '%s' "$ERR" | grep -c 'config_change')"

# ---------- P10: usage and help ----------
OUT="$(node "$TOOLS" disposition 2>&1 >/dev/null)"
expect "P10 usage names fingerprint (count 1)" 1 "$(printf '%s\n' "$OUT" | grep -c 'a1-tools disposition fingerprint --kind config_change')"
expect "P10 --help names fingerprint (count 1)" 1 "$(node "$TOOLS" --help 2>&1 | grep -c 'a1-tools disposition fingerprint --kind config_change \[--base <ref>\]')"

# ---------- P11: only the top level of a work tree ----------
# tn: the command run from <dir> without --project
tn() { OUT="$(cd "$1" && node "$TOOLS" disposition fingerprint --kind config_change --base base 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
top_refused() { expect "$1: exit 2, no stdout, not_top_level with the top path" "2|0|1" "$RC|${#OUT}|$(printf '%s' "$ERR" | grep -c "^disposition: not_top_level: .* use --project $(cd "$R" && pwd -P)$")"; }
fp_repo "$CFG_A" "$CFG_B"; mkdir -p "$R/sub"; printf 'dirty\n' > "$R/file.txt"
fpj --base base --project "$R/sub"; top_refused "P11 subdirectory, dirty root file"
tn "$R/sub"; top_refused "P11 cwd in a subdirectory without --project"
mkdir -p "$R/sub/.a1"; printf '%s\n' "$CFG_A" > "$R/sub/.a1/verify.json"; G add -A; G commit -q -m sub
fpj --base base --project "$R/sub"; top_refused "P11 subdirectory with its own .a1/verify.json"
ln -s "$R" "$WORK/top-link-$REPO_N"; fpj --base base --project "$WORK/top-link-$REPO_N"
expect "P11 a top level reached through a link is accepted" "0|true" "$RC|$(js 'j.changed')"
G worktree add -q "$WORK/wt-$REPO_N" HEAD; tn "$WORK/wt-$REPO_N"
expect "P11 the root of a linked worktree is accepted" "0|true" "$RC|$(js 'j.changed')"

# ---------- P12: dirty without git status and without filters ----------
fp_repo "$CFG_A" "$CFG_B"
MARK="$WORK/filter-ran-$REPO_N"
G config filter.mark.clean "touch '$MARK'; cat"
printf '*.json filter=mark\n' > "$R/.git/info/attributes"
touch -t 200001010000 "$R/.a1/verify.json"; fpj --base base
expect "P12 a configured clean filter does not run; the untouched file is clean" "0|false|0" "$RC|$(js 'j.dirty')|$([[ -e "$MARK" ]] && echo 1 || echo 0)"
rm -f "$R/.git/info/attributes"
for flag in assume-unchanged skip-worktree; do
  G update-index "--$flag" .a1/verify.json; printf '{"commands":[]}\n' > "$R/.a1/verify.json"; fpj --base base
  expect "P12 an edit hidden by $flag is dirty" "true|.a1/verify.json" "$(js 'j.dirty+"|"+j.dirty_files.join()')"
  G update-index "--no-$flag" .a1/verify.json; G checkout -q -- .a1/verify.json
done
printf '{"commands":[]}\n' > "$R/.a1/verify.json"; G add .a1/verify.json; G show HEAD:.a1/verify.json > "$R/.a1/verify.json"; fpj --base base
expect "P12 index differs, work tree equals HEAD: dirty" "true" "$(js 'j.dirty')"
G reset -q --hard
cp "$R/.a1/verify.json" "$R/copy.json"; rm -f "$R/.a1/verify.json"; fpj --base base
expect "P12 missing file: dirty" "true" "$(js 'j.dirty')"
ln -s ../copy.json "$R/.a1/verify.json"; fpj --base base
expect "P12 a link with the same content: dirty" "true" "$(js 'j.dirty')"
fp_repo "$CFG_A" -; mkdir -p "$R/.a1"; printf '%s\n' "$CFG_A" > "$R/.a1/verify.json"; G add .a1/verify.json; rm -f "$R/.a1/verify.json"; fpj --base base
expect "P12 an index entry that HEAD does not have (no file): dirty" "true|.a1/verify.json" "$(js 'j.dirty+"|"+j.dirty_files.join()')"

# ---------- P13: inputs[] and the detection / bootstrap cases ----------
PKG_A='{"scripts":{"test":"true"}}'
PKG_B='{"scripts":{"test":"true #2"}}'
# fp_pkg <base package.json | -> <head package.json>: no verify.json on either side
fp_pkg() {
  fp_repo - -
  G reset -q --hard base; [[ "$1" == "-" ]] || printf '%s\n' "$1" > "$R/package.json"
  G add -A; G commit -q --allow-empty -m pkg-base; G tag -f base >/dev/null
  printf '%s\n' "$2" > "$R/package.json"; G add -A; G commit -q -m pkg-head
}
fp_repo "$CFG_A" "$CFG_B"; fpj --base base
expect "P13 a verify.json change reads only verify.json" ".a1/verify.json" "$(js 'j.inputs.join()')"
printf '%s\n' "$PKG_A" > "$R/package.json"; fpj --base base
expect "P13 a file that is no input does not make it dirty" "false" "$(js 'j.dirty')"
fp_pkg "$PKG_A" "$PKG_B"; fpj --base base
expect "P13 changed package.json script: autodetect" "true|autodetect" "$(js 'j.changed+"|"+j.fields.join()')"
expect "P13 changed package.json script: equals the run" "$(run_fp)" "$(js 'j.fingerprint')"
expect "P13 package.json decides: it is an input, the pytest files are never read" "1|0" "$(js '(j.inputs.includes("package.json")?1:0)+"|"+(j.inputs.includes("pytest.ini")?1:0)')"
printf '%s\n' "$PKG_A" > "$R/package.json"; fpj --base base
expect "P13 an edited package.json is dirty" "true|package.json" "$(js 'j.dirty+"|"+j.dirty_files.join()')"
fp_pkg - "$PKG_A"; fpj --base base
expect "P13 base without any command, head with package.json: forced" "true|commands" "$(js 'j.changed+"|"+j.fields.join()')"
expect "P13 forced: equals the run" "$(run_fp)" "$(js 'j.fingerprint')"
expect "P13 forced: the base detection read package.json and the pytest files" "1|1" "$(js '(j.inputs.includes("package.json")?1:0)+"|"+(j.inputs.includes("pytest.ini")?1:0)')"
printf 'x\n' > "$R/pytest.ini"; fpj --base base
expect "P13 an untracked pytest file the detection reads is dirty" "true|pytest.ini" "$(js 'j.dirty+"|"+j.dirty_files.join()')"
fp_repo - '{}'; fpj --base base
expect "P13 added config without any command: exit 2, no stdout, no_test_command" "2|0|1" "$RC|${#OUT}|$(printf '%s' "$ERR" | grep -c '^disposition: no_test_command: ')"
fp_repo "$CFG_A" '{"wrapper":{"argv":["env"],"guard_paths":["w.sh"]},"commands":[{"id":"a","argv":["true"]}]}'; fpj --base base
expect "P13 bootstrap: the guarded wrapper file is an input" ".a1/verify.json,w.sh" "$(js 'j.inputs.join()')"
printf '# swapped\n' >> "$R/w.sh"; fpj --base base
expect "P13 bootstrap: an edited wrapper file is dirty" "true|w.sh" "$(js 'j.dirty+"|"+j.dirty_files.join()')"

# ---------- P14: a partial clone is never filled and a missing object is never "file absent" ----------
fp_repo "$CFG_A" "$CFG_B"; SRC="$R"
G config uploadpack.allowFilter true
R="$WORK/partial-$REPO_N"
git clone -q --filter=blob:none "file://$SRC" "$R" 2>/dev/null
G tag -f base origin/main~1 >/dev/null 2>&1
printf '#!/bin/sh\ntouch "%s"\nexec git-upload-pack "$@"\n' "$WORK/upload-ran-$REPO_N" > "$WORK/upload-$REPO_N.sh"; chmod +x "$WORK/upload-$REPO_N.sh"
G config remote.origin.uploadpack "$WORK/upload-$REPO_N.sh"
nobj() { find "$R/.git/objects" -type f | wc -l | tr -d ' '; }
expect "P14 precondition: the base verify.json blob is not in the clone" 1 "$([[ -n "$(G rev-list --objects --missing=print HEAD | grep "^?$(git -C "$SRC" rev-parse base:.a1/verify.json)")" ]] && echo 1 || echo 0)"
N0="$(nobj)"; fpj --base base
expect "P14 exit 2, no stdout, missing_object" "2|0|1" "$RC|${#OUT}|$(printf '%s' "$ERR" | grep -c '^disposition: missing_object: ')"
expect "P14 object count unchanged and upload-pack not started" "$N0|0" "$(nobj)|$([[ -e "$WORK/upload-ran-$REPO_N" ]] && echo 1 || echo 0)"

# ---------- P15: verify.json changed AND the commands come from the detection: the value binds both ----------
# Red without the binding (verify-detect-binding.cjs): P15 fields / input / new value; without the `sel.detected` line in
# disposition-fingerprint.cjs: "P15 package.json is an input", "P15 an edited package.json is dirty".
fp_pkg "$PKG_A" "$PKG_A"; printf '{"timeout_ms":600000}\n' > "$R/.a1/verify.json"; G add -A; G commit -q -m cfg; fpj --base base
expect "P15 fields name verify.json and the detection" "true|added,autodetect" "$(js 'j.changed+"|"+j.fields.join()')"
expect "P15 equals the run" "$(run_fp)" "$(js 'j.fingerprint')"
expect "P15 package.json is an input" "1" "$(js 'j.inputs.includes("package.json")?1:0')"
P15FP="$(js 'j.fingerprint')"
printf '%s\n' "$PKG_B" > "$R/package.json"; fpj --base base
expect "P15 an edited package.json is dirty" "true|package.json" "$(js 'j.dirty+"|"+j.dirty_files.join()')"
G add -A; G commit -q -m swap; fpj --base base
expect "P15 a committed script change gives a new value" "1|$(run_fp)" "$([[ "$(js 'j.fingerprint')" != "$P15FP" ]] && echo 1 || echo 0)|$(js 'j.fingerprint')"
fp_repo - -; G reset -q --hard base; printf '[pytest]\n' > "$R/pytest.ini"; G add -A; G commit -q -m pytest-base; G tag -f base >/dev/null
printf '{"timeout_ms":600000}\n' > "$R/.a1/verify.json"; G add -A; G commit -q -m cfg; fpj --base base
expect "P15 pytest detection: fields, and the pytest files are inputs" "added,autodetect|1" "$(js 'j.fields.join()+"|"+(j.inputs.includes("pytest.ini")?1:0)')"
P15FP="$(js 'j.fingerprint')"; printf '%s\n' "$PKG_A" > "$R/package.json"; G add -A; G commit -q -m pkg-takes-over; fpj --base base
expect "P15 package.json taking over from pytest gives a new value" "1" "$([[ "$(js 'j.fingerprint')" != "$P15FP" ]] && echo 1 || echo 0)"

# ---------- P16: a detection file that is not a regular file is bad_config, as in the run ----------
# Red with gitSource reading through git show again (verify-detect-file.cjs unused): P16.
fp_pkg "$PKG_A" "$PKG_B"; G show HEAD:package.json > "$R/real.json"; ln -sfn real.json "$R/package.json"; G add -A; G commit -q -m link; fpj --base base
expect "P16 exit 2, no stdout, bad_config naming package.json" "2|0|1" "$RC|${#OUT}|$(printf '%s' "$ERR" | grep -c '^disposition: bad_config: package.json at [0-9a-f]* is not a regular file')"
