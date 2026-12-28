#!/usr/bin/env bash
# Cases for --bug-report and --bug-slug of the hull (spec 065 wave 2, FR-026..FR-029): the hull calls the host helper (_shared/bin/outer-bug-report.cjs extract) before the
# payload and shows ONLY an extract of ids, read-only, at /run/a1-bug-report.json. Sourced by run-tests.sh AFTER cases-path-trust.sh (uses rf_scene, rf_put, rf_g, RF_ID,
# RF_FILE, run_osbx, bh_case helpers of real-hull.sh, check, check_rc, base_runs, argv_seq, gm_has, OSBX_PATH, SCRIPT, SUITE_DIR, REPO_ROOT). The stub cases use the stub bwrap (arguments)
# and a stub getent first on the host PATH (rf_stub); the real-bwrap cases (RH-5, RH-10, RH-11) print a named SKIP in the mode none of real-hull.sh. Fixture homes and vaults
# lie below the case dir; every fixture report is neutral text with two dummy tokens.
#
# A0     no option: the complete bwrap argument list, the environment of bwrap and the payload equal those of the BASE hull (outside the worktree and inside it);
#        the base files come from git (a named SKIP where the base commit is not in the checkout: in a shallow clone A0 proves NOTHING)
# RH-1   a good start: the argument list, the variable, the extract (ids only, mode 0400), the SHA-256 on stderr; RH-1f an optional .md names the same report
# RH-2   ids that are refused with 97 bug_report_id by the hull itself: ../x, a/b, empty, x.postmortem, x.postmortem.md, .md, x.md.md (one .md only), -x, a b, a newline
# RH-3   a second --bug-report, --bug-slug alone, a second or unsafe --bug-slug, an option without a value
# RH-4   the environment and the PR head name nothing: variables of the same name and an id in the head change no argument
# RH-5   (real bwrap) the dummy tokens of the body, the title and phase_history are in no readable file, no variable, no mountinfo; the vault and another report are absent;
#        RH-5a has a positive control: a word that IS in the extract is found by the same search (the stub twin of the no-body rule is RH-1e)
#        RH-5d..5f (no hull) the search of RH-5a puts no word in an argument list of a process (RH-5d finds one word in each of two files and the control word, RH-5d1 reads the recorded
#        argument lists, RH-5e shows the record sees an argument, RH-5f an empty word is refused); two payload mutant arms (words as arguments of grep, an empty word accepted)
# RH-6   a report that is refused: no red_ids, empty, inline, 201 entries, 301 characters, non-ASCII, twice; bug_slug or status not one word; the three statuses;
#        RH-6s..6y4 the raw lines of red_ids: a second key behind U+2028 or U+2029, a comment or a blank line between items, a block scalar, mixed indentation; a folded item is read where the parser joins it (6y, 6y1), refused where it does not (6y2..6y4)
# RH-7   the slug: --bug-slug, the roadmap at the merge-base (never the head), no roadmap is 97 bug_report_slug, never the folder name
# RH-8   a refusal after the run dir exists leaves no run dir and no run (marker)
# RH-9   a hull without the report helper refuses the option (helper_missing) and runs without it
# RH-10  (real bwrap) the extract is readable; a chmod, an append, a truncation, a replace and a move fail (RH-10b: also with a WRITABLE bind the last two fail, so the first three decide)
# RH-11  (real bwrap) without the option nothing is mounted, the variable is unset
# RH-12  --help names the option and the variable
# RH-13  a hull inside the worktree refuses the option (hull_in_worktree) before the helper is read; a changed module never runs; the same hull outside runs with it
# RH-14  --rw-path on the module folder _shared/lib, below it or above it: 97, with and without the option
# RH-15  a flat exported hull (the shell part is there, the modules are not): 97 helper_missing, node did not start; without the option it runs
# RH-16  --bug-report with --config-repo: 97, cause config_repo (the checked project and the snapshot are two directories); both alone run
# RH-17  the base dir (A1_OUTER_BASE) on, above or below the worktree, a --rw-path or a --ro-path: 97, cause base_overlap, no run dir; apart from them it runs
# The refusal of the helper is printed with ITS cause as one word: "bug_report_refused: cause <word>: ..." (RH-6, RH-7, RH-8).
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   helper_missing check removed -> RH-15, RH-9           second --bug-report accepted -> RH-3        .postmortem accepted -> RH-2c
#   hull_in_worktree check removed -> RH-13               the same check after the helper is loaded -> RH-13d     module folder missing in the overlap list -> RH-14
#   single-word test of status removed -> RH-6i           status check removed -> RH-6j              body copied into the extract -> RH-1e
#   bind instead of read-only bind -> RH-1b               slug from the head -> RH-7c                folder name as last resort -> RH-7d
#   red_ids line walk removed -> RH-6c, RH-6u             count limit removed -> RH-6e               ASCII test removed -> RH-6g
#   extract mounted without the option -> A0              variable set without the option -> A0      bind instead of read-only bind (real hull) -> RH-10b
#   body copied into the extract (real hull) -> RH-5a     config_repo check removed -> RH-16          base_overlap check removed -> RH-17

BH_TOKEN=rhdummytoken7q4k
BH_TOKEN2=rhdummytoken9m2z
BH_CONTROL=fx-neutral   # the bug_slug of the good report: it IS in the extract
# Two words that only RH-5d..5f use, in files of their own and as real arguments of a tool (RH-5e, the mutant arm of RH-5d1). They are NOT BH_TOKEN/BH_TOKEN2: a log of command
# lines on the host must never hold a word that RH-5a searches for.
BH_PROBE=rhprobeword3x8c
BH_PROBE2=rhprobeword6t1d
# The commit before wave 2: its hull is the one A0 compares with. Whoever makes a later INTENDED change of what the hull does without options (a new mount, a new
# variable, another order or default of the arguments) moves this pin in the same commit, to the commit before that change; a red A0 is never made green any other way.
BH_BASE_SHA=d1f136e6440fd8a014ae98f8a909167b36e54ec1
BH_N=0
BH_MARK=""
BH_LINES=()

# bh_src: the _shared folder of the hull under test (a mutant arm points SCRIPT at a copy)
bh_src() { printf '%s' "${SCRIPT%/bin/outer-sandbox.sh}"; }

# bh_report <frontmatter line...>: replaces the report $RF_FILE: type bug-report, the lines, a body with the dummy token
bh_report() {
  { printf -- '---\ntype: bug-report\n'; if [[ $# -gt 0 ]]; then printf '%s\n' "$@"; fi; printf -- '---\n%s body text\n' "$BH_TOKEN"; } > "$RF_FILE" && chmod 644 "$RF_FILE" || exit 2
}
bh_good() { bh_report "bug_slug: fx-neutral" "status: fixed" "title: $BH_TOKEN title" "phase_history:" "  - $BH_TOKEN phase" "red_ids:" "  - cmd1" "  - cmd2 > test one"; }

# bh_scene <name>: (BH_PROJECT: the project of the report, default demo) a repo on main with the roadmap project demo (RF_NOROAD=1: none), a vault below the case dir with the good report, a stub getent first on the host PATH
bh_scene() {
  rf_scene "$1"; rf_put "$CASE/vault" "${BH_PROJECT:-demo}"; bh_good
  OSBX_HOST="$CASE/hostbin:$OSBX_PATH"; OSBX_ENV=("A1_VAULT_ROOT=$CASE/vault")
}

# bh_go <hull args before the --...>: the hull on $CASE/wt (BH_WT: another directory); the payload writes a marker of its own ($BH_MARK, one per start)
bh_go() {
  BH_N=$((BH_N + 1)); BH_MARK="$CASE/marks/ran.$BH_N"
  run_osbx "${BH_WT:-$CASE/wt}" "$@" -- bash -c 'printf ran > "$1"' _ "$BH_MARK"
}
# bh_go_base <base dir> <hull args before the --...>: bh_go with A1_OUTER_BASE set to this directory (a variable later in the list wins in env -i)
bh_go_base() {
  local b=$1 keep=(${OSBX_ENV[@]+"${OSBX_ENV[@]}"}); shift
  OSBX_ENV+=("A1_OUTER_BASE=$b"); bh_go "$@"; OSBX_ENV=(${keep[@]+"${keep[@]}"})
}
# bh_refused <label> <text in stderr>: exit 97, the payload did not run, no run dir is left, stderr has the text
bh_refused() {
  check "$1" "$([[ "$RC" -eq 97 && ! -e "$BH_MARK" && "$(base_runs)" = 0 ]] && grep -qF -- "$2" "$CASE/err"; echo $?)" "rc=$RC ran=$([[ -e "$BH_MARK" ]] && echo yes || echo no) runs=$(base_runs)" "err: $(head -c 500 "$CASE/err")"
}
# bh_refused_at <label> <text in stderr> <base dir>: bh_refused, but the run dirs are counted in this base dir (the case uses a base of its own)
bh_refused_at() {
  local n; n="$(ls -A "$3" 2>/dev/null | grep -c '^run\.')"
  check "$1" "$([[ "$RC" -eq 97 && ! -e "$BH_MARK" && "${n:-0}" = 0 ]] && grep -qF -- "$2" "$CASE/err"; echo $?)" "rc=$RC ran=$([[ -e "$BH_MARK" ]] && echo yes || echo no) runs=${n:-0}" "err: $(head -c 500 "$CASE/err")"
}
# bh_started <label>: exit 0 and the payload ran
bh_started() { check "$1" "$([[ "$RC" -eq 0 && -e "$BH_MARK" ]]; echo $?)" "rc=$RC" "err: $(head -c 500 "$CASE/err")"; }
# bh_ids_ok <file> <id> <sha> <slug>: the extract holds exactly the seven keys and the expected ids
bh_ids_ok() {
  node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const keys = ["id", "slug", "type", "bug_slug", "status", "red_ids", "sha256"];
    process.exit(JSON.stringify(Object.keys(j)) === JSON.stringify(keys) && j.id === process.argv[2] && j.slug === process.argv[4] && j.type === "bug-report" && j.bug_slug === "fx-neutral" && j.status === "fixed" && JSON.stringify(j.red_ids) === JSON.stringify(["cmd1", "cmd2 > test one"]) && j.sha256 === process.argv[3] ? 0 : 1)' "$1" "$2" "$3" "$4"
}
# bh_red_try <label> <json> <frontmatter line...>: a report with these lines starts the hull, and the extract holds exactly <json> as red_ids
bh_red_try() {
  local label=$1 want=$2; shift 2
  bh_report "$@"; : > "$CASE/marks/extract.json"
  run_osbx "$CASE/wt" --bug-report "$RF_ID" -- bash -c 'cp "$HOME/../meta/bug-report.json" "$1"' _ "$CASE/marks/extract.json"
  check "$label" "$([[ "$RC" -eq 0 ]] && node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(JSON.stringify(j.red_ids) === process.argv[2] ? 0 : 1)' "$CASE/marks/extract.json" "$want"; echo $?)" "rc=$RC" "err: $(head -c 300 "$CASE/err")" "extract: $(head -c 300 "$CASE/marks/extract.json" 2>&1)"
}
# bh_mount <flag>: 0 when the argument list holds "<flag> <run dir>/meta/bug-report.json /run/a1-bug-report.json" and the tmpfs over /run comes before it
bh_mount() {
  awk -v f="$1" '{ l[NR] = $0 } END { for (i = 3; i <= NR; i++) if (l[i] == "/run/a1-bug-report.json" && l[i-2] == f && l[i-1] ~ /\/meta\/bug-report\.json$/) m = i
    for (i = 1; i < NR; i++) if (l[i] == "--tmpfs" && l[i+1] == "/run") t = i
    exit !(m && t && t < m) }' "$CASE/log/bwrap.main.argv"
}
bh_sha() { sha256sum "$RF_FILE" | cut -d' ' -f1; }

bh_1() {
  local sha
  bh_scene bh1; sha="$(bh_sha)"
  run_osbx "$CASE/wt" --bug-report "$RF_ID" -- bash -c 'printf ran > "$1"; env > "$2"; cp "$HOME/../meta/bug-report.json" "$3"; ls -l "$HOME/../meta/bug-report.json" > "$4"' _ "$CASE/marks/ran" "$CASE/marks/env" "$CASE/marks/extract.json" "$CASE/marks/mode"
  check_rc "RH-1 --bug-report with a good report: exit 0" 0
  check "RH-1a the payload ran and no run dir is left" "$([[ -e "$CASE/marks/ran" && "$(base_runs)" = 0 ]]; echo $?)" "err: $(head -c 400 "$CASE/err")"
  check "RH-1b the extract is bound read-only at /run/a1-bug-report.json, after the tmpfs over /run" "$(bh_mount --ro-bind; echo $?)" "$(grep -n -B2 'a1-bug-report' "$CASE/log/bwrap.main.argv" | head -8)"
  check "RH-1c the variable A1_OUTER_BUG_REPORT is set inside, in the argument list and in the payload" "$(argv_seq "$CASE/log/bwrap.main.argv" --setenv A1_OUTER_BUG_REPORT /run/a1-bug-report.json && grep -qx 'A1_OUTER_BUG_REPORT=/run/a1-bug-report.json' "$CASE/marks/env"; echo $?)"
  check "RH-1d the extract holds the ids and the SHA-256 of the report, the mode is 0400" "$(bh_ids_ok "$CASE/marks/extract.json" "$RF_ID" "$sha" demo && grep -q '^-r--------' "$CASE/marks/mode"; echo $?)" "extract: $(head -c 400 "$CASE/marks/extract.json" 2>&1)" "mode: $(cat "$CASE/marks/mode" 2>&1)"
  check "RH-1e no byte of the body, the title or phase_history is in the extract" "$([[ -s "$CASE/marks/extract.json" && "$(<"$CASE/marks/extract.json")" != *"$BH_TOKEN"* ]]; echo $?)" "extract: $(head -c 400 "$CASE/marks/extract.json" 2>&1)"
  check "RH-1g the hull repeats the SHA-256 on stderr" "$(grep -qxF "outer-sandbox: bug_report_sha256 $sha" "$CASE/err"; echo $?)" "err: $(head -c 400 "$CASE/err")"
  check "RH-1h nothing else of the vault or the run dir meta folder is named in the argument list" "$(! grep -q "$CASE/vault" "$CASE/log/bwrap.main.argv" && ! grep -q 'report.err' "$CASE/log/bwrap.main.argv"; echo $?)"
  run_osbx "$CASE/wt" --bug-report "$RF_ID.md" -- true
  check_rc "RH-1f an optional .md names the same report" 0
}
bh_1

bh_2() {
  local id lbl
  bh_scene bh2
  for id in ../x a/b '' x.postmortem x.postmortem.md .md x.md.md -x 'a b' $'a\nb'; do
    bh_go --bug-report "$id"
    case "$id" in x.postmortem) lbl=RH-2c;; *) lbl=RH-2;; esac
    bh_refused "$lbl the id $(printf '%q' "$id") is refused by the hull: 97 bug_report_id, nothing started" "outer-sandbox: bug_report_id:"
  done
  bh_go --bug-report
  bh_refused "RH-2b --bug-report without a value" "bug_report_id"
}
bh_2

bh_3() {
  bh_scene bh3
  bh_go --bug-report "$RF_ID" --bug-report "$RF_ID";                    bh_refused "RH-3 a second --bug-report: 97 bug_report_id" "outer-sandbox: bug_report_id:"
  bh_go --bug-slug demo;                                                bh_refused "RH-3a --bug-slug alone: 97 bug_report_id" "outer-sandbox: bug_report_id:"
  bh_go --bug-report "$RF_ID" --bug-slug demo --bug-slug demo;          bh_refused "RH-3b a second --bug-slug: 97 bug_report_slug" "outer-sandbox: bug_report_slug:"
  bh_go --bug-report "$RF_ID" --bug-slug ../x;                          bh_refused "RH-3c an unsafe slug: 97 bug_report_slug" "outer-sandbox: bug_report_slug:"
  bh_go --bug-report "$RF_ID" --bug-slug '';                            bh_refused "RH-3d an empty slug: 97 bug_report_slug" "outer-sandbox: bug_report_slug:"
  bh_go --bug-report "$RF_ID" --bug-slug;                               bh_refused "RH-3e --bug-slug without a value: 97 bug_report_slug" "outer-sandbox: bug_report_slug:"
  bh_go --bug-slug demo --bug-report "$RF_ID";                          bh_started "RH-3f control: the order of the two options does not matter"
}
bh_3

# ---- A0, RH-4: nothing changes without the option ----
# bh_snap <tag>: keeps the argument lists and the environments of the last start under marks/<tag>.*, the run dir name and the hull folder names replaced
bh_snap() {
  local f
  for f in bwrap.main.argv systemd.main.argv bwrap.hostenv; do
    sed -E "s#$CASE/base/run\.[A-Za-z0-9]+#RUN#g; s#$CASE/wt/hull-(cur|base)#HULL#g" "$CASE/log/$f" > "$CASE/marks/$1.$f" 2>/dev/null
  done
  LC_ALL=C sort -o "$CASE/marks/$1.bwrap.hostenv" "$CASE/marks/$1.bwrap.hostenv"   # the environment of a process has no order, the argument lists do
  sed -E "s#$CASE/base/run\.[A-Za-z0-9]+#RUN#g" "$CASE/marks/$1.env" 2>/dev/null | LC_ALL=C sort > "$CASE/marks/$1.penv"
}
# bh_a0_pair <label> <dir of the base hull copy> <dir of the current hull copy>: both hulls, no option, the same inputs; every list and environment must be equal
bh_a0_pair() {
  local f save=$SCRIPT
  # the payload names the SAME file in both runs (its path is part of the argument lists that are compared); the result is moved to its own name afterwards
  SCRIPT="$2/outer-sandbox.sh"; run_osbx "$CASE/wt" -- bash -c 'env > "$1"' _ "$CASE/marks/payload.env"; mv -f "$CASE/marks/payload.env" "$CASE/marks/base.env" 2>/dev/null; bh_snap base; local rcb=$RC
  SCRIPT="$3/outer-sandbox.sh"; run_osbx "$CASE/wt" -- bash -c 'env > "$1"' _ "$CASE/marks/payload.env"; mv -f "$CASE/marks/payload.env" "$CASE/marks/cur.env" 2>/dev/null; bh_snap cur; local rcc=$RC
  SCRIPT=$save
  check "$1 both hulls start (exit 0)" "$([[ "$rcb" -eq 0 && "$rcc" -eq 0 ]]; echo $?)" "base rc=$rcb current rc=$rcc"
  for f in bwrap.main.argv systemd.main.argv bwrap.hostenv penv; do
    check "$1 $f is equal to that of the base hull" "$(cmp -s "$CASE/marks/base.$f" "$CASE/marks/cur.$f"; echo $?)" "$(diff "$CASE/marks/base.$f" "$CASE/marks/cur.$f" | head -6)"
  done
}
bh_a0() {
  local f
  bh_scene bh-a0
  if ! git -C "$REPO_ROOT" cat-file -e "$BH_BASE_SHA^{commit}" 2>/dev/null; then skp "A0 proves NOTHING here: the base commit $BH_BASE_SHA is not in this checkout (shallow clone), so the argument lists of the two hulls are NOT compared; only a full clone proves it"; return 0; fi
  mkdir -p "$CASE/basehull" "$CASE/curhull" "$CASE/wt/hull-base" "$CASE/wt/hull-cur" || exit 2
  for f in outer-sandbox.sh outer-sandbox-prefix.sh rm-guard.sh; do
    git -C "$REPO_ROOT" show "$BH_BASE_SHA:_shared/bin/$f" > "$CASE/basehull/$f" || exit 2
    cp "$CASE/basehull/$f" "$CASE/wt/hull-base/$f" && cp "${SCRIPT%/*}/$f" "$CASE/curhull/$f" && cp "$CASE/curhull/$f" "$CASE/wt/hull-cur/$f" || exit 2
  done
  chmod 755 "$CASE/basehull" "$CASE/curhull" "$CASE/wt/hull-base" "$CASE/wt/hull-cur" "$CASE"/basehull/*.sh "$CASE"/curhull/*.sh "$CASE"/wt/hull-*/*.sh || exit 2
  bh_a0_pair "A0 a hull outside the worktree" "$CASE/basehull" "$CASE/curhull"
  bh_a0_pair "A0b a hull inside the worktree" "$CASE/wt/hull-base" "$CASE/wt/hull-cur"
}
bh_a0

bh_4() {
  bh_scene bh4
  OSBX_ENV+=("OSBX_BUG_REPORT=$RF_ID" "OSBX_BUG_SLUG=demo" "A1_OUTER_BUG_REPORT=/tmp/x" "A1_BUG_REPORT=$RF_ID" "BUG_REPORT=$RF_ID")
  bh_go
  bh_started "RH-4 variables of the same name in the environment: the hull starts as without them"
  check "RH-4a no mount of an extract, no variable, no run dir meta file in the argument list" "$(! grep -q 'a1-bug-report' "$CASE/log/bwrap.main.argv" && ! grep -q 'A1_OUTER_BUG_REPORT' "$CASE/log/bwrap.main.argv" && ! grep -q 'bug-report.json' "$CASE/log/bwrap.main.argv"; echo $?)" "$(grep -n 'bug-report' "$CASE/log/bwrap.main.argv" | head -4)"
  bh_scene bh4b
  printf '%s\n' "$RF_ID" > "$CASE/wt/bug-report-id.txt" && mkdir -p "$CASE/wt/.a1" && printf '{"bug_report":"%s"}\n' "$RF_ID" > "$CASE/wt/.a1/bug-report.json" && rf_g checkout -q -b feature && rf_g add -A && rf_g commit -q -m "head names an id" || exit 2
  bh_go
  bh_started "RH-4b an id named in the files of the PR head: the hull starts as without it"
  check "RH-4c no mount of an extract" "$(! grep -q 'a1-bug-report' "$CASE/log/bwrap.main.argv"; echo $?)"
}
bh_4

# ---- RH-5: nothing of the report body, the vault or another report is readable (real bwrap) ----
bh_real_scene() {
  local keep; bh_scene "$1"; keep=$RF_FILE; rf_put "$CASE/vault" other; printf -- '---\ntype: bug-report\nbug_slug: fx-other\nstatus: fixed\nred_ids:\n  - c\n---\n%s other body\n' "$BH_TOKEN2" > "$CASE/vault/project/other/fixes/$RF_ID.md" || exit 2
  chmod 644 "$CASE/vault/project/other/fixes/$RF_ID.md"; RF_FILE=$keep; RH_ENV=("A1_VAULT_ROOT=$CASE/vault"); mkdir -p -m 700 "$CASE/base" || exit 2
  cp "$SUITE_DIR/payload-report-hull.sh" "$CASE/wt/payload.sh" || exit 2
}
bh_5() {
  local e1 e2 e4
  if [[ "$RH_MODE" = none ]]; then rh_skip "RH-5 the dummy tokens are in no readable file, variable or mountinfo of a real bwrap"; rh_skip "RH-5a no file holds a token, and the same search finds a word of the extract"; return 0; fi
  bh_real_scene rh5
  # the words go to the payload backwards (rev reads them from a pipe): no process of the run, here or inside, has one of them in clear text in its argument list
  e1=$(printf '%s' "$BH_TOKEN" | rev); e2=$(printf '%s' "$BH_TOKEN2" | rev); e4=$(printf '%s' "$BH_CONTROL" | rev)
  rh_run "$CASE/wt" --bug-report "$RF_ID" -- bash payload.sh search "$e1" "$e2" "$CASE/vault" "$e4"
  check_rc "RH-5 the real hull starts with the option" 0
  check "RH-5a no file the payload can read holds a token of a body, a title or phase_history, of this report or of another; the same search finds a word of the extract (control)" "$(grep -qx 'FILETOKEN 0' "$CASE/out" && grep -qx 'CONTROL found' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  check "RH-5b no token in the environment, none in mountinfo" "$(grep -qx 'ENVTOKEN 0' "$CASE/out" && grep -qx 'MOUNTTOKEN 0' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
  check "RH-5c the vault and its project folder are not visible" "$(grep -qx 'VAULT absent' "$CASE/out" && grep -qx 'PROJECTS absent' "$CASE/out"; echo $?)" "out: $(head -c 400 "$CASE/out")"
}
bh_5

# ---- RH-5d..5f: the search of RH-5a leaks no word through an argument list (a logger of command lines would write the words where the search reads them) ----
# The payload runs here without a hull, over a small tree (the hooks RH_SCAN_ROOTS, RH_CONTROL_FILE), with PATH = a folder of shims that write every argument list into a log
# and run the real tool. Every external process of the search is a shim; a tool that is not shimmed does not exist for the payload, so the run fails closed.
BH_PAYLOAD_SRC="$SUITE_DIR/payload-report-hull.sh"   # a mutant arm points this at a changed copy
bh_5d_run() {   # <words backwards: token, token2, control> -> the output of the payload in $CASE/out5d, its exit code in BH_5D_RC
  local tool real
  mkdir -p "$CASE/shim" "$CASE/scanroot" "$CASE/wt5d" || exit 2
  : > "$CASE/argv.log" || exit 2
  for tool in grep env wc; do
    real=$(command -v "$tool") || exit 2
    printf '#!/bin/bash\nprintf "%%s\\n" "$0 $*" >> "%s"\nexec "%s" "$@"\n' "$CASE/argv.log" "$real" > "$CASE/shim/$tool" && chmod 755 "$CASE/shim/$tool" || exit 2
  done
  printf 'a line with %s inside\n' "$BH_PROBE" > "$CASE/scanroot/tok.txt"
  printf 'a line with %s inside\n' "$BH_PROBE2" > "$CASE/scanroot/tok2.txt"
  printf 'a line with %s inside\n' "$BH_CONTROL" > "$CASE/scanroot/ctl.txt"
  ( cd "$CASE/wt5d" && env -i PATH="$CASE/shim" A1_OUTER_SANDBOX=1 RH_SCAN_ROOTS="$CASE/scanroot" RH_CONTROL_FILE="$CASE/scanroot/ctl.txt" \
      "$BASH" "$BH_PAYLOAD_SRC" search "$1" "$2" "$CASE/vault" "$3" > "$CASE/out5d" 2> "$CASE/err5d" )
  BH_5D_RC=$?
}
bh_5d() {
  local e1 e2 e4 log
  bh_scene bh5d
  e1=$(printf '%s' "$BH_PROBE" | rev); e2=$(printf '%s' "$BH_PROBE2" | rev); e4=$(printf '%s' "$BH_CONTROL" | rev)
  bh_5d_run "$e1" "$e2" "$e4"; log=$(<"$CASE/argv.log")
  check "RH-5d the search finds a token and the control word through the pipe, one file each (FILETOKEN 2, CONTROL found, exit 0)" "$([[ "$BH_5D_RC" -eq 0 ]] && grep -qx 'FILETOKEN 2' "$CASE/out5d" && grep -qx 'CONTROL found' "$CASE/out5d" && grep -qx 'ENVTOKEN 0' "$CASE/out5d"; echo $?)" "rc=$BH_5D_RC out: $(head -c 400 "$CASE/out5d")" "err: $(head -c 300 "$CASE/err5d")"
  check "RH-5d1 no external process of the search has a token or the control word in clear text in its argument list" "$([[ "$log" == *"grep -rIl -f -"* && "$log" == *"grep -c -f -"* && "$log" != *"$BH_PROBE"* && "$log" != *"$BH_PROBE2"* && "$log" != *"$BH_TOKEN"* && "$log" != *"$BH_TOKEN2"* && "$log" != *"$BH_CONTROL"* ]]; echo $?)" "argument lists: $(printf '%s' "$log" | head -c 700)"
  printf 'x\n' | PATH="$CASE/shim" grep -q -e "$BH_PROBE" - ; log=$(<"$CASE/argv.log")
  check "RH-5e control: the same record shows a word that is given as an argument" "$([[ "$log" == *"$BH_PROBE"* ]]; echo $?)"
  bh_5d_run "" "$e2" "$e4"
  check "RH-5f an empty word is refused: exit 65, nothing searched" "$([[ "$BH_5D_RC" -eq 65 ]] && grep -q '^SEARCHERR' "$CASE/out5d" && ! grep -q '^FILETOKEN' "$CASE/out5d"; echo $?)" "rc=$BH_5D_RC out: $(head -c 300 "$CASE/out5d")"
}
bh_5d

# ---- RH-10, RH-11: the mount (real bwrap) ----
bh_10() {
  local sha
  if [[ "$RH_MODE" = none ]]; then rh_skip "RH-10 the extract is readable and read-only in a real bwrap"; rh_skip "RH-10b a chmod, an append, a truncation, a replace and a move of the extract fail"; rh_skip "RH-11 without the option nothing is mounted in a real bwrap"; return 0; fi
  bh_real_scene rh10; sha="$(bh_sha)"
  rh_run "$CASE/wt" --bug-report "$RF_ID" -- bash payload.sh extract
  check_rc "RH-10 the real hull starts with the option" 0
  grep '^JSON ' "$CASE/out" | sed 's/^JSON //' > "$CASE/marks/extract.json"
  check "RH-10a the payload reads the extract: the variable and the ids and the SHA-256" "$(grep -qx 'ENV /run/a1-bug-report.json' "$CASE/out" && bh_ids_ok "$CASE/marks/extract.json" "$RF_ID" "$sha" demo; echo $?)" "out: $(head -c 600 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
  check "RH-10b a chmod, an append, a truncation, a replace and a move of the extract fail" "$(grep -qx 'CHMOD blocked' "$CASE/out" && grep -qx 'APPEND blocked' "$CASE/out" && grep -qx 'TRUNC blocked' "$CASE/out" && grep -qx 'REPLACE blocked' "$CASE/out" && grep -qx 'MOVE blocked' "$CASE/out"; echo $?)" "out: $(head -c 600 "$CASE/out")"
  check "RH-10c the report on the host is unchanged" "$([[ "$(bh_sha)" = "$sha" ]]; echo $?)"
  bh_real_scene rh11
  rh_run "$CASE/wt" -- bash payload.sh extract
  check "RH-11 without the option: no file, the variable is unset" "$(grep -qx 'ENV unset' "$CASE/out" && grep -qx 'FILE absent' "$CASE/out"; echo $?)" "rc=$RC out: $(head -c 400 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
}
bh_10

# ---- RH-6: a report that is refused ----
# bh_try <label> <cause> <frontmatter line...>: the report gets these lines; the hull is started with the option and refuses with the cause of the helper
bh_try() {
  local label=$1 cause=$2; shift 2
  bh_report "$@"; bh_go --bug-report "$RF_ID"
  bh_refused "$label: 97, bug_report_refused, cause $cause, nothing started" "cause $cause:"
}
# bh_good_try <label> <frontmatter line...>: the same, and the hull accepts
bh_good_try() { local label=$1; shift; bh_report "$@"; bh_go --bug-report "$RF_ID"; bh_started "$label"; }
# bh_entries <count> <width>: <count> list lines "  - e<n>xxx", each entry <width> characters long, in BH_LINES
bh_entries() {
  local i line pad
  BH_LINES=()
  for ((i = 1; i <= $1; i++)); do
    line="e$i"; pad=$(printf '%*s' $(($2 - ${#line})) '' | tr ' ' x); BH_LINES+=("  - $line$pad")
  done
}
BH_HEAD=("bug_slug: fx-neutral" "status: fixed")

bh_6_list() {
  bh_scene bh6a
  bh_try "RH-6a no red_ids" report_red_ids "${BH_HEAD[@]}"
  bh_try "RH-6b an empty block (red_ids with no entry)" report_red_ids "${BH_HEAD[@]}" "red_ids:"
  bh_try "RH-6c an inline list" report_red_ids "${BH_HEAD[@]}" "red_ids: [cmd1, cmd2]"
  bh_try "RH-6d an empty inline list" report_red_ids "${BH_HEAD[@]}" "red_ids: []"
  bh_entries 201 10; bh_try "RH-6e 201 entries" report_red_ids "${BH_HEAD[@]}" "red_ids:" "${BH_LINES[@]}"
  bh_try "RH-6f an entry of 301 characters" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - $(printf '%0301d' 0)"
  bh_try "RH-6g a non-ASCII entry" report_red_ids "${BH_HEAD[@]}" "red_ids:" $'  - caf\xc3\xa9'
  bh_try "RH-6o red_ids named twice" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "red_ids:" "  - cmd2"
  bh_good_try "RH-6p control: the list without indentation is read" "${BH_HEAD[@]}" "red_ids:" "- cmd1" "- cmd2"
  bh_entries 200 300; bh_good_try "RH-6q control: 200 entries of 300 characters are accepted" "${BH_HEAD[@]}" "red_ids:" "${BH_LINES[@]}"
}
bh_6_list
bh_6_words() {
  bh_scene bh6w
  bh_try "RH-6h a bug_slug of two words" report_bug_slug "bug_slug: two words" "status: fixed" "red_ids:" "  - cmd1"
  bh_try "RH-6n a bug_slug with a slash" report_bug_slug "bug_slug: a/b" "status: fixed" "red_ids:" "  - cmd1"
  bh_try "RH-6i a status of two words" report_status "bug_slug: fx-neutral" "status: not fixed" "red_ids:" "  - cmd1"
  bh_good_try "RH-6r control: the status Fixed in capitals is a word and no refused status" "bug_slug: fx-neutral" "status: Fixed" "red_ids:" "  - cmd1"
}
bh_6_words
bh_6_status() {
  local s lbl
  bh_scene bh6s
  for s in duplicate wont-fix cant-reproduce Wont-Fix DUPLICATE; do
    case "$s" in duplicate) lbl=RH-6j;; wont-fix) lbl=RH-6k;; cant-reproduce) lbl=RH-6l;; *) lbl=RH-6m;; esac
    bh_try "$lbl the status $s" report_status "bug_slug: fx-neutral" "status: $s" "red_ids:" "  - cmd1"
  done
}
bh_6_status
# the raw lines of red_ids (a second key behind a line break of its own, a comment or a blank line between items, a block scalar, mixed indentation, a folded item)
bh_6_block() {
  bh_scene bh6b
  bh_try "RH-6s a second red_ids line behind U+2028" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" $'red_ids:\xe2\x80\xa8' "  - cmd2"
  bh_try "RH-6t a second red_ids line behind U+2029" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" $'red_ids:\xe2\x80\xa9' "  - cmd2"
  bh_try "RH-6u a comment line between items" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "  # note" "  - cmd2"
  bh_try "RH-6v a blank line between items" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "" "  - cmd2"
  bh_try "RH-6w a block scalar item" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - >-" "    cmd1 text"
  bh_try "RH-6x mixed indentation of the items" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "- cmd2"
  bh_red_try "RH-6y a plain item folded across two lines is one entry joined by a blank" '["cmd1 continued","cmd2"]' "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "    continued" "  - cmd2"
  bh_red_try "RH-6y1 a quoted item folded across two lines is one entry" '["cmd1 continued","cmd2"]' "${BH_HEAD[@]}" "red_ids:" "  - \"cmd1" "    continued\"" "  - cmd2"
  bh_try "RH-6y2 a continuation line that the parser does not join (it reads like a key) is refused" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "    other: value"
  bh_try "RH-6y3 a continuation after a comment line is refused" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "  # note" "    continued"
  bh_try "RH-6y4 a continuation line with U+2028 is refused" report_red_ids "${BH_HEAD[@]}" "red_ids:" "  - cmd1" $'    continued\xe2\x80\xa8more'
  bh_good_try "RH-6z control: the list, a blank line and another key behind it are read" "${BH_HEAD[@]}" "red_ids:" "  - cmd1" "  - cmd2" "" "title: neutral"
}
bh_6_block

# ---- RH-7, RH-8: the slug, the order ----
bh_7() {
  bh_scene bh7
  bh_go --bug-report "$RF_ID" --bug-slug demo; bh_started "RH-7 --bug-slug names the project: the report is found, exit 0"
  RF_NOROAD=1 bh_scene bh7a
  bh_go --bug-report "$RF_ID" --bug-slug demo; bh_started "RH-7a --bug-slug works without a roadmap"
  bh_go --bug-report "$RF_ID";                  bh_refused "RH-7b no --bug-slug and no roadmap at the merge-base: 97 bug_report_slug" "cause bug_report_slug:"
  # the project of the head is not the slug: the head names the project other (with a matching report), the base names demo (without one)
  BH_PROJECT=other bh_scene bh7c
  rf_g checkout -q -b feature && printf -- '---\nproject: other\n---\n# Roadmap\n' > "$CASE/wt/docs/product/ROADMAP.md" && rf_g commit -q -am "head names another project" || exit 2
  bh_go --bug-report "$RF_ID"
  bh_refused "RH-7c a head that names another project with a matching report gets no excuse: the slug is demo, there is no report: 97" "cause report_missing:"
  # the folder name of the worktree is not the slug
  RF_NOROAD=1 BH_PROJECT=wt bh_scene bh7d
  bh_go --bug-report "$RF_ID"
  bh_refused "RH-7d the name of the worktree folder is not the slug: 97 bug_report_slug although a project of that name has the report" "cause bug_report_slug:"
}
bh_7

bh_8() {
  bh_scene bh8
  bh_go --bug-report "$RF_ID-missing"
  bh_refused "RH-8 no report with this id: 97 report_missing, the run dir that was made is removed, nothing ran" "cause report_missing:"
  check "RH-8a the sandbox was never started" "$([[ ! -e "$CASE/log/bwrap.main.calls" ]]; echo $?)"
  bh_report "bug_slug: fx-neutral" "status: fixed" "red_ids:" "  - cmd1"; chmod 666 "$RF_FILE" || exit 2
  bh_go --bug-report "$RF_ID"
  bh_refused "RH-8b a report that others can write: 97, the run dir is removed, nothing ran" "cause tool_path_writable:"
}
bh_8

# ---- RH-9, RH-12, RH-13, RH-14, RH-15: the hull files and where they lie ----
# bh_tree <dir> [bin file to leave out]: <dir>/_shared/bin and /lib copied from the hull under test, every folder 755
bh_tree() {
  local f
  mkdir -p "$1/_shared/bin" && cp -R "$(bh_src)/lib" "$1/_shared/" || exit 2
  for f in "$(bh_src)"/bin/*; do [[ "${f##*/}" = "${2:-}" ]] || cp -R "$f" "$1/_shared/bin/" || exit 2; done
  chmod 755 "$1" "$1/_shared" "$1/_shared/bin" "$1/_shared/lib" || exit 2
}
bh_9() {
  bh_scene bh9; bh_tree "$CASE/s9" outer-sandbox-report.sh
  SCRIPT="$CASE/s9/_shared/bin/outer-sandbox.sh" bh_go --bug-report "$RF_ID"
  bh_refused "RH-9 a hull without the report helper refuses the option: 97 bug_report_refused, cause helper_missing" "cause helper_missing"
  SCRIPT="$CASE/s9/_shared/bin/outer-sandbox.sh" bh_go
  bh_started "RH-9a the same hull runs without the option"
  SCRIPT="$CASE/s9/_shared/bin/outer-sandbox.sh" run_osbx --help
  check "RH-9b and prints its help (without the text of the option)" "$([[ "$RC" -eq 0 ]] && grep -q '^Usage: outer-sandbox.sh' "$CASE/out" && ! grep -q 'bug-report' "$CASE/out"; echo $?)" "rc=$RC"
}
bh_9

bh_12() {
  bh_scene bh12
  run_osbx --help
  check "RH-12 --help names --bug-report, --bug-slug, the variable, the extract path, the refusal causes and that a vault outside the hidden trees is not hidden" "$([[ "$RC" -eq 0 ]] && grep -q -- '--bug-report <id>' "$CASE/out" && grep -q -- '--bug-slug <slug>' "$CASE/out" && grep -q 'A1_OUTER_BUG_REPORT' "$CASE/out" && grep -q '/run/a1-bug-report.json' "$CASE/out" && grep -q 'hull_in_worktree' "$CASE/out" && grep -q 'helper_missing' "$CASE/out" && grep -q 'config_repo' "$CASE/out" && grep -q 'base_overlap' "$CASE/out" && grep -q 'is not hidden by the hull' "$CASE/out"; echo $?)" "rc=$RC"
}
bh_12

bh_13() {
  local w
  bh_scene bh13
  bh_tree "$CASE/out-hull"                                  # a clean copy outside the worktree, for the counter-case
  bh_tree "$CASE/wt"; w="$CASE/wt/_shared"                  # the hull inside the worktree
  printf '\nprintf loaded >> "%s"\n' "$CASE/marks/report-sh-loaded" >> "$w/bin/outer-sandbox-report.sh" || exit 2
  SCRIPT="$w/bin/outer-sandbox.sh" run_osbx "$CASE/wt" -- bash -c 'printf ran > "$1"; printf "\nrequire(\"fs\").writeFileSync(\"%s\", \"host\");\n" "$3" >> "$2/_shared/lib/path-trust.cjs"' _ "$CASE/marks/ran1" "$CASE/wt" "$CASE/marks/host-marker"
  check "RH-13 first start of the hull inside the worktree, without the option: exit 0, the payload ran and changed a module" "$([[ "$RC" -eq 0 && -e "$CASE/marks/ran1" ]] && grep -q 'host-marker' "$w/lib/path-trust.cjs"; echo $?)" "rc=$RC err: $(head -c 300 "$CASE/err")"
  check "RH-13a the shell part of the helper is not read without the option" "$([[ ! -e "$CASE/marks/report-sh-loaded" ]]; echo $?)"
  SCRIPT="$w/bin/outer-sandbox.sh" bh_go --bug-report "$RF_ID"
  bh_refused "RH-13b second start with the option: 97 bug_report_refused, cause hull_in_worktree" "cause hull_in_worktree"
  check "RH-13c the changed module did not run on the host (no marker)" "$([[ ! -e "$CASE/marks/host-marker" ]]; echo $?)"
  check "RH-13d no byte of the helper shell part was read before the refusal" "$([[ ! -e "$CASE/marks/report-sh-loaded" ]]; echo $?)"
  SCRIPT="$CASE/out-hull/_shared/bin/outer-sandbox.sh" bh_go --bug-report "$RF_ID"
  bh_started "RH-13e counter-case: the same hull outside the worktree runs with the option"
  check "RH-13f ... and wrote no marker" "$([[ ! -e "$CASE/marks/host-marker" ]]; echo $?)"
}
bh_13

bh_14() {
  local rw n=0
  bh_scene bh14; bh_tree "$CASE/s14"; mkdir -p "$CASE/s14/_shared/lib/sub" "$CASE/rwok" && chmod 755 "$CASE/s14/_shared/lib/sub" "$CASE/rwok" || exit 2
  for rw in "$CASE/s14/_shared/lib" "$CASE/s14/_shared/lib/sub" "$CASE/s14/_shared"; do
    n=$((n + 1))
    SCRIPT="$CASE/s14/_shared/bin/outer-sandbox.sh" bh_go --rw-path "$rw"
    bh_refused "RH-14 --rw-path $n (${rw#$CASE/}) without the option: 97, the overlap is named" "overlaps"
    SCRIPT="$CASE/s14/_shared/bin/outer-sandbox.sh" bh_go --bug-report "$RF_ID" --rw-path "$rw"
    bh_refused "RH-14a --rw-path $n (${rw#$CASE/}) with the option: 97, the overlap is named" "overlaps"
  done
  SCRIPT="$CASE/s14/_shared/bin/outer-sandbox.sh" bh_go --bug-report "$RF_ID" --rw-path "$CASE/rwok"
  bh_started "RH-14b control: another folder is accepted, the option works"
}
bh_14

bh_15() {
  local f src
  bh_scene bh15; src="${SCRIPT%/*}"
  mkdir -p "$CASE/flat" "$CASE/bin" && chmod 755 "$CASE/flat" "$CASE/bin" || exit 2
  for f in outer-sandbox.sh outer-sandbox-prefix.sh rm-guard.sh outer-sandbox-report.sh; do cp "$src/$f" "$CASE/flat/$f" && chmod 755 "$CASE/flat/$f" || exit 2; done
  printf 'require("fs").writeFileSync("%s", "started");\n' "$CASE/marks/node-started" > "$CASE/bin/outer-bug-report.cjs" && chmod 644 "$CASE/bin/outer-bug-report.cjs" || exit 2   # what a node start would write
  SCRIPT="$CASE/flat/outer-sandbox.sh" bh_go --bug-report "$RF_ID"
  bh_refused "RH-15 a flat exported hull (the shell part is there, the modules are not): 97 bug_report_refused, cause helper_missing" "cause helper_missing"
  check "RH-15a node did not start (no marker of the module)" "$([[ ! -e "$CASE/marks/node-started" ]]; echo $?)"
  SCRIPT="$CASE/flat/outer-sandbox.sh" bh_go
  bh_started "RH-15b the same hull runs without the option"
}
bh_15

# ---- RH-16, RH-17: the options that name other places ----
bh_16() {
  local snap
  bh_scene bh16; snap="$CASE/snap"; mkdir -m 755 "$snap" || exit 2
  BH_WT=$snap bh_go --config-repo "$CASE/wt" --bug-report "$RF_ID"
  bh_refused "RH-16 --bug-report with --config-repo: 97 bug_report_refused, cause config_repo, nothing started" "cause config_repo:"
  BH_WT=$snap bh_go --bug-report "$RF_ID" --config-repo "$CASE/wt" --bug-slug demo
  bh_refused "RH-16a the same, in another order and with --bug-slug" "cause config_repo:"
  BH_WT=$snap bh_go --config-repo "$CASE/wt"
  bh_started "RH-16b counter-case: --config-repo without the option runs"
  bh_go --bug-report "$RF_ID"
  bh_started "RH-16c counter-case: --bug-report without --config-repo runs"
}
bh_16

# bh_base_refused <label> <base dir> <hull args before the --...>: the hull with --bug-report and this base dir: 97 base_overlap, nothing started, no run dir in the base
bh_base_refused() {
  local label=$1 base=$2; shift 2
  bh_go_base "$base" --bug-report "$RF_ID" "$@"
  bh_refused_at "$label: 97 bug_report_refused, cause base_overlap, nothing started, no run dir left" "cause base_overlap:" "$base"
}
bh_17() {
  local b
  bh_scene bh17a
  bh_base_refused "RH-17 the base dir lies inside the worktree" "$CASE/wt/inbase"
  mkdir -m 700 "$CASE/up" && mv "$CASE/wt" "$CASE/up/wt" || exit 2
  BH_WT="$CASE/up/wt" bh_base_refused "RH-17a the worktree lies inside the base dir" "$CASE/up"
  bh_scene bh17b; mkdir -m 700 "$CASE/b2" "$CASE/b2/sub" "$CASE/up2" "$CASE/up2/b" || exit 2
  bh_base_refused "RH-17b --rw-path is the base dir" "$CASE/b2" --rw-path "$CASE/b2"
  bh_base_refused "RH-17c --rw-path lies below the base dir" "$CASE/b2" --rw-path "$CASE/b2/sub"
  bh_base_refused "RH-17d --rw-path lies above the base dir" "$CASE/up2/b" --rw-path "$CASE/up2"
  bh_base_refused "RH-17e --ro-path is the base dir" "$CASE/b2" --ro-path "$CASE/b2"
  bh_base_refused "RH-17f --ro-path lies below the base dir" "$CASE/b2" --ro-path "$CASE/b2/sub"
  bh_base_refused "RH-17g --ro-path lies above the base dir" "$CASE/up2/b" --ro-path "$CASE/up2"
  bh_scene bh17c; mkdir -m 700 "$CASE/b3" "$CASE/rwok" "$CASE/rook" || exit 2
  bh_go --bug-report "$RF_ID" --rw-path "$CASE/rwok" --ro-path "$CASE/rook"
  bh_started "RH-17h counter-case: a --rw-path and a --ro-path apart from the base dir (the default one): it runs"
  bh_go_base "$CASE/b3" --bug-report "$RF_ID" --rw-path "$CASE/rwok" --ro-path "$CASE/rook"
  bh_started "RH-17i counter-case: a base dir of its own, apart from the worktree and both paths: it runs"
  check "RH-17j ... and its run dir is gone" "$([[ "$(ls -A "$CASE/b3" | grep -c '^run\.')" = 0 ]]; echo $?)"
}
bh_17

# ---- mutant arms: a copy of _shared (bin and lib) with one to three changes; the case function runs against the copy ----
BH_MUT_N=0
# bh_mutant <name> <case fn> <label that must go red> <file below _shared> <anchor> <replacement>: each anchor must occur exactly once
bh_mutant() {
  local name=$1 fn=$2 want=$3 mdir out; shift 3
  BH_MUT_N=$((BH_MUT_N + 1)); mk_workdir mdir "rh-mutant-$BH_MUT_N"
  mkdir -p "$mdir/_shared" && cp -R "$REPO_ROOT/_shared/bin" "$REPO_ROOT/_shared/lib" "$mdir/_shared/" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [dir, file, anchor, to] = process.argv.slice(1);
    const text = fs.readFileSync(dir + "/" + file, "utf8"); const n = text.split(anchor).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + anchor); process.exit(3); }
    fs.writeFileSync(dir + "/" + file, text.replace(anchor, () => to));' "$mdir/_shared" "$1" "$2" "$3" 2>&1)" || { bad "RH mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( SCRIPT="$mdir/_shared/bin/outer-sandbox.sh"; RF_SHARED="$mdir/_shared"; "$fn" 2>&1 )"
  if gm_has "$out" FAIL "$want"; then ok "RH mutant $name: $want goes red"
  elif gm_has "$out" PASS "$want"; then bad "RH mutant $name: $want did not go red (it passed under the mutant)" "$(printf '%s\n' "$out" | head -6)"
  else case "$out" in *"SKIP  $want "*) skp "RH mutant $name: $want is a named SKIP in this run (no usable bwrap), so the arm binds where it runs";; *) bad "RH mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -6)";; esac; fi
}
# bh_payload_mutant <name> <fn> <want> <anchor> <to>: like bh_mutant, for a text of the payload (the case functions read the changed copy through BH_PAYLOAD_SRC)
bh_payload_mutant() {
  local name=$1 fn=$2 want=$3 mdir out; shift 3
  BH_MUT_N=$((BH_MUT_N + 1)); mk_workdir mdir "rh-pmutant-$BH_MUT_N"
  cp "$SUITE_DIR/payload-report-hull.sh" "$mdir/payload.sh" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [file, anchor, to] = process.argv.slice(1);
    const text = fs.readFileSync(file, "utf8"); const n = text.split(anchor).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + anchor); process.exit(3); }
    fs.writeFileSync(file, text.replace(anchor, () => to));' "$mdir/payload.sh" "$1" "$2" 2>&1)" || { bad "RH mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( BH_PAYLOAD_SRC="$mdir/payload.sh"; "$fn" 2>&1 )"
  if gm_has "$out" FAIL "$want"; then ok "RH mutant $name: $want goes red"
  else bad "RH mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -6)"; fi
}
BH_P=bin/outer-sandbox-prefix.sh
bh_mutant "helper_missing check removed (flat hull)" bh_15 RH-15 $BH_P '[ "${OSBX_SELF_DIR##*/}" != bin ] || ! osbx_load_helper outer-sandbox-report.sh || ! osbx_report_check "$shared"' 'false'
bh_mutant "helper_missing check removed (no helper)" bh_9 RH-9 $BH_P '[ "${OSBX_SELF_DIR##*/}" != bin ] || ! osbx_load_helper outer-sandbox-report.sh || ! osbx_report_check "$shared"' 'false'
bh_mutant "second --bug-report accepted" bh_3 RH-3 $BH_P '[ -z "$OSBX_BUG_REPORT" ] || { osbx_err "$c: --bug-report given twice"; return 1; }' ':'
bh_mutant ".postmortem accepted" bh_2 RH-2c $BH_P 'case "$v" in *.postmortem) false;; esac' 'true'
bh_mutant "hull_in_worktree check removed" bh_13 RH-13b $BH_P 'if osbx_report_in_worktree "$wt"; then' 'if false; then'
bh_mutant "hull_in_worktree check placed after the helper is loaded" bh_13 RH-13d $BH_P 'if osbx_report_in_worktree "$wt"; then' 'osbx_load_helper outer-sandbox-report.sh; if osbx_report_in_worktree "$wt"; then'
bh_mutant "module folder missing in the overlap list" bh_14 RH-14 $BH_P '${mod:+"$mod"} ${pf[@]+"${pf[@]}"}' '${pf[@]+"${pf[@]}"}'
bh_mutant "bind instead of read-only bind" bh_1 RH-1b $BH_P '--ro-bind "$OSBX_RUN/$OSBX_META/bug-report.json"' '--bind "$OSBX_RUN/$OSBX_META/bug-report.json"'
bh_mutant "single-word test of status removed" bh_6_words RH-6i lib/bug-report-file.cjs "typeof status !== 'string' || !WORD_RE.test(status)" "typeof status !== 'string'"
bh_mutant "status check removed" bh_6_status RH-6j lib/bug-report-file.cjs 'REFUSED_STATUS.includes(status.toLowerCase())' 'false'
bh_mutant "body copied into the extract" bh_1 RH-1e lib/bug-report-file.cjs 'const extract = { id: ids.id,' 'const extract = { body: text, id: ids.id,'
bh_mutant "slug from the head" bh_7 RH-7c bin/outer-bug-report.cjs 'const road = roadmapAt(hostPath, opts.repo, base.sha);' "const road = roadmapAt(hostPath, opts.repo, 'HEAD');"
bh_mutant "folder name as last resort" bh_7 RH-7d bin/outer-bug-report.cjs 'if (road.text === null) return null;' 'if (road.text === null) return path.basename(path.resolve(opts.repo));'
bh_mutant "red_ids line walk removed (inline list)" bh_6_list RH-6c lib/bug-report-file.cjs 'const block = redIdsBlock(lines, named[0]);' 'const block = { ok: true, count: list.length };'
bh_mutant "red_ids line walk removed (comment between items)" bh_6_block RH-6u lib/bug-report-file.cjs 'const block = redIdsBlock(lines, named[0]);' 'const block = { ok: true, count: list.length };'
bh_mutant "count limit removed" bh_6_list RH-6e lib/bug-report-file.cjs 'list.length > MAX_RED_IDS' 'false'
bh_mutant "ASCII test removed" bh_6_list RH-6g lib/bug-report-file.cjs '|| !PRINTABLE_ASCII_RE.test(e)' ''
bh_mutant "extract mounted without the option" bh_a0 A0 $BH_P '[ -z "$OSBX_BUG_REPORT" ] || bw+=(--ro-bind "$OSBX_RUN/$OSBX_META/bug-report.json" "$OSBX_REPORT_PATH")' 'bw+=(--ro-bind "$OSBX_RUN/$OSBX_META/bug-report.json" "$OSBX_REPORT_PATH")'
bh_mutant "variable set without the option" bh_a0 A0 $BH_P '[ -z "$OSBX_BUG_REPORT" ] || bw+=(--setenv A1_OUTER_BUG_REPORT "$OSBX_REPORT_PATH")' 'bw+=(--setenv A1_OUTER_BUG_REPORT "$OSBX_REPORT_PATH")'
bh_mutant "bind instead of read-only bind (real hull)" bh_10 RH-10b $BH_P '--ro-bind "$OSBX_RUN/$OSBX_META/bug-report.json"' '--bind "$OSBX_RUN/$OSBX_META/bug-report.json"'
bh_mutant "body copied into the extract (real hull)" bh_5 RH-5a lib/bug-report-file.cjs 'const extract = { id: ids.id,' 'const extract = { body: text, id: ids.id,'
bh_mutant "config_repo check removed" bh_16 RH-16 $BH_P '[ -z "$OSBX_CONFIG_REPO" ] || {' 'true || {'
bh_mutant "base_overlap check removed" bh_17 RH-17 $BH_P 'osbx_report_base_check "$wt" || return' ':'
bh_payload_mutant "words as arguments of grep (payload)" bh_5d RH-5d1 'printf '"'"'%s\n%s\n'"'"' "$t1" "$t2" | scan | wc -l' 'grep -rIl -e "$t1" -e "$t2" ${RH_SCAN_ROOTS} "$PWD" 2>/dev/null | wc -l'
bh_payload_mutant "empty word accepted (payload)" bh_5d RH-5f 'if [ -z "$t1" ] || [ -z "$t2" ] || [ -z "$t4" ]; then' 'if false; then'
unset OSBX_HOST
