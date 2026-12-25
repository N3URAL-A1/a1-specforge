#!/usr/bin/env bash
# Cases for the host helper of the fix report (spec 065 Wave 1, FR-027, FR-028, FR-032): _shared/bin/outer-bug-report.cjs check, with the shared file rules of
# _shared/lib/bug-report-file.cjs and the git calls of bug-report-git.cjs. Sourced by run-tests.sh (uses case_start, check, check_rc, ok, bad, gm_has, SUITE_DIR,
# REPO_ROOT, OSBX_PATH, SCRIPT) BEFORE cases-path-trust.sh, which reuses rf_scene, rf_stub and the mutant helper. The helper is NOT wired into the hull yet (Wave 2),
# so no case here needs bwrap. Fixture homes, vaults and groups: a stub getent first on A1_OUTER_HOST_PATH, a vault below the case dir; no case reads the real home
# or the real vault. Every fixture report is neutral text.
#
# BF-1   a good report: exit 0, JSON found (BF-1b: the git pins equal OSBX_GIT_PINS of the hull)
# BF-2   no report: exit 3          BF-3  report is a link: 97 (BF-3b readReport itself)    BF-4  a folder below the root is a link: 97
# BF-5   a second hard link: 97 (BF-5b readReport itself)                   BF-6  a FIFO: 97, no hang (BF-6b readReport itself)
# BF-7   group-writable: 0 for the private group, 97 for a foreign group    BF-8  above 256 KB: 97          BF-9  wrong type: 97
# BF-10  A1_VAULT_ROOT unset, empty, relative: 97                           BF-11 root inside the work tree, another work tree, the git dir: 97
# BF-12  invalid ids: 97, also without a slug                               BF-13 no slug: 4, never the folder name; the roadmap of the head does not count
# BF-14  roadmap present but unreadable by git: 97, not 4
# BF-15  the report path, not only the root, is checked against the repository: a main work tree at project/<slug>, a linked work tree there,
#        a work tree at the fixes folder (each with the report inside): 97 vault_in_repo
# BF-16  an unexpected error (EIO on fstat, read, close) is a refusal: 97, cause report_read or internal, detail the code only, no stack, no host path
# BF-17  an empty value of any option, a --repo that is no directory: 97 usage
# BF-18  --repo a subfolder of a repository whose roadmap is at the root: the roadmap is found (ls-tree --full-tree)
# BF-19  the judge on the OPEN file: a 666 file refused by readReport alone; a file made writable between the chain check and the open: 97
# BF-20  --config-ref selects the roadmap of that commit, an unknown ref is 97 base_commit   BF-21 unsafe slug: 97   BF-22 unknown or repeated option: 97 usage
# BF-23  a repository without a merge-base: 97 base_commit
#
# Mutant arms (a copy of _shared/bin and _shared/lib with one change; the named label must go red):
#   O_NOFOLLOW removed -> BF-3b                 link count ignored -> BF-5               group rule reduced to the own primary group -> PT-6 (cases-path-trust.sh)
#   second-member check removed -> PT-5         work tree list reduced to the project -> BF-11b
#   second walk (the full report path) removed -> BF-15, BF-15c            ls-tree without --full-tree -> BF-18
#   judge removed in readReport -> BF-19        judge argument removed in the helper -> BF-19b      catch-all of main removed -> BF-16c
#   "no slug" answered with 97 -> BF-13         "no slug" answered with 3 -> BF-13
#   the .cjs check before node removed -> TW-6, TW-7 (cases-path-trust.sh); one closure entry removed -> TW-5 (verify-hull-twin.cjs)

RF_DRIVER="$SUITE_DIR/rf-driver.cjs"
RF_NODE="$(type -P node)"
RF_UID="$(id -u)"
RF_GID="$(id -g)"
RF_ID=2026-12-25-fx-report
RF_SHARED="$REPO_ROOT/_shared"   # a mutant arm points it at a copy
RF_ENV=()

rf_g() { git -C "$CASE/wt" -c commit.gpgsign=false -c user.name=t -c user.email=t@t "$@"; }

# rf_stub <primary gid the stub reports> [group line...]: $CASE/hostbin/getent serving $CASE/hostbin/passwd and $CASE/hostbin/group (RF_PASSWD_EXTRA: more accounts)
rf_stub() {
  local gid=$1; shift
  mkdir -p "$CASE/hostbin" || exit 2
  printf 'fxuser:x:%s:%s::%s:/bin/sh\n' "$RF_UID" "$gid" "$CASE/home" > "$CASE/hostbin/passwd"
  if [[ -n "${RF_PASSWD_EXTRA:-}" ]]; then printf '%s\n' "$RF_PASSWD_EXTRA" >> "$CASE/hostbin/passwd"; fi
  : > "$CASE/hostbin/group"
  if [[ $# -gt 0 ]]; then printf '%s\n' "$@" > "$CASE/hostbin/group"; fi
  cat > "$CASE/hostbin/getent" <<STUB
#!/bin/sh
d="$CASE/hostbin"
case "\$1" in passwd|group) ;; *) exit 2;; esac
if [ \$# -eq 1 ]; then cat "\$d/\$1"; exit 0; fi
out=\$(awk -F: -v k="\$2" '\$1 == k || \$3 == k' "\$d/\$1")
[ -n "\$out" ] || exit 2
echo "\$out"
STUB
  chmod 755 "$CASE/hostbin/getent" || exit 2
}

# rf_scene <name>: sets CASE: a repo $CASE/wt on main with a roadmap naming the project demo (RF_NOROAD=1: no roadmap), an empty vault, the stub getent with a private group
rf_scene() {
  case_start "$1"; unset RF_VAULT RF_IDARG RF_REPO; RF_ENV=()
  rf_g symbolic-ref HEAD refs/heads/main || exit 2
  if [[ -z "${RF_NOROAD:-}" ]]; then
    mkdir -p "$CASE/wt/docs/product" && printf -- '---\nproject: demo\n---\n# Roadmap\n' > "$CASE/wt/docs/product/ROADMAP.md" || exit 2
  else printf 'neutral\n' > "$CASE/wt/README.md" || exit 2; fi
  rf_g add -A && rf_g commit -q -m base || exit 2
  mkdir -p "$CASE/vault" && chmod 755 "$CASE/vault" || exit 2
  rf_stub "$RF_GID" "fxuser:x:$RF_GID:"
}

# rf_put <vault root> [slug]: the good report below the root with plain folders; sets RF_FILE
rf_put() {
  local root=$1 slug=${2:-demo} d
  d="$root/project/$slug/fixes"; mkdir -p "$d" || exit 2
  chmod 755 "$root" "$root/project" "$root/project/$slug" "$d" || exit 2
  RF_FILE="$d/$RF_ID.md"
  printf -- '---\ntype: bug-report\nbug_slug: fx-neutral\nstatus: fixed\n---\nNeutral fixture text.\n' > "$RF_FILE" && chmod 644 "$RF_FILE" || exit 2
}

# rf_check <helper args...>: the helper on $CASE/wt (RF_REPO), a cleared environment; vault $CASE/vault unless RF_VAULT is set ("-": not passed). stdout $CASE/out, stderr $CASE/err, RC
rf_check() {
  local v=() entry=("$RF_SHARED/bin/outer-bug-report.cjs")
  if [[ -n "${RF_FAULT:-}" ]]; then entry=("$RF_DRIVER" "$RF_SHARED" fault-main "$RF_FAULT"); fi
  [[ "${RF_VAULT-$CASE/vault}" = - ]] || v=("A1_VAULT_ROOT=${RF_VAULT-$CASE/vault}")
  timeout 60 env -i PATH=/usr/bin:/bin HOME="$CASE/home" LANG=C.UTF-8 A1_OUTER_HOST_PATH="$CASE/hostbin:/usr/bin:/bin" ${v[@]+"${v[@]}"} ${RF_ENV[@]+"${RF_ENV[@]}"} \
    "$RF_NODE" "${entry[@]}" check --repo "${RF_REPO-$CASE/wt}" --id "${RF_IDARG-$RF_ID}" "$@" >"$CASE/out" 2>"$CASE/err"
  RC=$?
}
# rf_json <js expression on j> [arg1 [arg2]]: true when the expression holds for the JSON in $CASE/out (process.argv[3] and [4] are the args)
rf_json() { node -e 'const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(eval(process.argv[2]) ? 0 : 1)' "$CASE/out" "$1" "${2:-}" "${3:-}"; }
# rf_refused <cause>: stderr carries bug_report_refused with this cause
rf_refused() { grep -q '"error":"bug_report_refused"' "$CASE/err" && grep -q "\"cause\":\"$1\"" "$CASE/err"; }
rf_refusal() { # <label> <cause>: exit 97 with the cause
  check "$1: exit 97, bug_report_refused, cause $2" "$([[ "$RC" -eq 97 ]] && rf_refused "$2"; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 300 "$CASE/err")"
}
rf_read() { timeout 20 node "$RF_DRIVER" "$RF_SHARED" read "$1" "$CASE/hostbin:/usr/bin:/bin" ${2:+"$2"} > "$CASE/out" 2>"$CASE/err"; RC=$?; }

rf_bf1() {
  rf_scene bf1; rf_put "$CASE/vault"
  rf_check --slug demo
  check_rc "BF-1 a good report below a plain vault: exit 0" 0
  check "BF-1a stdout says found, with the id and the slug" "$(rf_json 'j.status === "found" && j.slug === "demo" && j.id === process.argv[3]' "$RF_ID"; echo $?)" "out: $(head -c 200 "$CASE/out")"
  RF_IDARG="$RF_ID.md"; rf_check --slug demo
  check_rc "BF-1c the id with an optional .md names the same report" 0
  expect="$(bash -c '. "$1"; printf "%s\n" "${OSBX_GIT_PINS[@]}"' _ "$RF_SHARED/bin/outer-sandbox.sh" 2>/dev/null)"
  got="$(node -p 'require(process.argv[1] + "/lib/bug-report-git.cjs").GIT_PINS.join("\n")' "$RF_SHARED")"
  check "BF-1b the git pins of the helper are the OSBX_GIT_PINS of the hull, in the same order" "$([[ -n "$expect" && "$expect" = "$got" ]]; echo $?)" "hull: $expect" "helper: $got"
}
rf_bf1

rf_bf2() {
  rf_scene bf2
  rf_check --slug demo
  check_rc "BF-2 no report, no project folder: exit 3" 3
  check "BF-2a stdout says not_found" "$(rf_json 'j.status === "not_found"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
  rf_put "$CASE/vault" other
  rf_check --slug demo
  check_rc "BF-2b a report of another project does not count: exit 3" 3
}
rf_bf2

rf_bf3() {
  rf_scene bf3; rf_put "$CASE/vault"
  mv "$RF_FILE" "$CASE/vault/real.md" && ln -s "$CASE/vault/real.md" "$RF_FILE" || exit 2
  rf_check --slug demo
  rf_refusal "BF-3 the report is a link to a file in the vault" tool_path_link
  rf_read "$RF_FILE"
  check "BF-3b readReport alone refuses the link (O_NOFOLLOW), the file behind it is valid" "$(rf_json 'j.ok === false && j.reason === "report_link"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
}
rf_bf3

rf_bf4() {
  rf_scene bf4; rf_put "$CASE/vault"
  mv "$CASE/vault/project/demo" "$CASE/realproj" && ln -s "$CASE/realproj" "$CASE/vault/project/demo" || exit 2
  rf_check --slug demo
  rf_refusal "BF-4 a folder below the root is a link" tool_path_link
}
rf_bf4

rf_bf5() {
  rf_scene bf5; rf_put "$CASE/vault"
  ln "$RF_FILE" "$CASE/vault/second-name.md" || exit 2
  rf_check --slug demo
  rf_refusal "BF-5 a second hard link" report_hard_links
  rf_read "$RF_FILE"
  check "BF-5b readReport alone refuses the second link" "$(rf_json 'j.ok === false && j.reason === "report_hard_links"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
}
rf_bf5

rf_bf6() {
  rf_scene bf6; rf_put "$CASE/vault"
  mv "$RF_FILE" "$CASE/vault/was-file.md" && mkfifo "$RF_FILE" && chmod 644 "$RF_FILE" || exit 2
  rf_check --slug demo
  rf_refusal "BF-6 the report is a FIFO (no hang: the run ended inside the timeout)" report_not_regular
  rf_read "$RF_FILE"
  check "BF-6b readReport alone refuses the FIFO without blocking" "$(rf_json 'j.ok === false && j.reason === "report_not_regular"'; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")"
}
rf_bf6

rf_bf7() {
  rf_scene bf7; rf_put "$CASE/vault"; chmod 664 "$RF_FILE" || exit 2
  rf_check --slug demo
  check_rc "BF-7 a group-writable report (664) in the private group of the caller: exit 0" 0
  rf_stub "$((RF_GID + 4242))" "fxuser:x:$((RF_GID + 4242)):"   # the primary group of the caller is now another one: the group of the file is foreign
  rf_check --slug demo
  rf_refusal "BF-7b the same file, its group is not the primary group of the caller" tool_path_writable
  chmod 644 "$RF_FILE" || exit 2
  rf_check --slug demo
  check_rc "BF-7c control: 644 with a foreign group is fine, nothing is group-writable" 0
}
rf_bf7

rf_bf8() {
  rf_scene bf8; rf_put "$CASE/vault"
  head -c 262200 /dev/zero | tr '\0' 'a' >> "$RF_FILE" || exit 2
  rf_check --slug demo
  rf_refusal "BF-8 a report above 256 KB" report_too_large
}
rf_bf8

rf_bf9() {
  rf_scene bf9; rf_put "$CASE/vault"
  printf -- '---\ntype: note\nbug_slug: fx-neutral\nstatus: fixed\n---\nNeutral fixture text.\n' > "$RF_FILE" || exit 2
  rf_check --slug demo
  rf_refusal "BF-9 a wrong type in the frontmatter" report_type
}
rf_bf9

rf_bf10() {
  rf_scene bf10; rf_put "$CASE/vault"
  RF_VAULT=-; rf_check --slug demo;      rf_refusal "BF-10 A1_VAULT_ROOT is not set" vault_root
  RF_VAULT=;  rf_check --slug demo;      rf_refusal "BF-10b A1_VAULT_ROOT is empty" vault_root
  RF_VAULT=vault; rf_check --slug demo;  rf_refusal "BF-10c A1_VAULT_ROOT is relative" vault_root
}
rf_bf10

rf_bf11() {
  rf_scene bf11
  rf_put "$CASE/wt/.a1/learnings"; RF_VAULT="$CASE/wt/.a1/learnings"
  rf_check --slug demo
  rf_refusal "BF-11 the vault root lies inside the checked work tree" vault_in_repo
  rf_scene bf11b; rf_g worktree add -q -b other "$CASE/other-wt" || exit 2
  rf_put "$CASE/other-wt/.a1/learnings"; RF_VAULT="$CASE/other-wt/.a1/learnings"
  rf_check --slug demo
  rf_refusal "BF-11b the vault root lies inside ANOTHER work tree of the repository" vault_in_repo
  rf_scene bf11c; git init -q --separate-git-dir "$CASE/gitdir" "$CASE/wt2" || exit 2
  rf_put "$CASE/gitdir/vault"; RF_VAULT="$CASE/gitdir/vault"; RF_REPO="$CASE/wt2"
  rf_check --slug demo
  rf_refusal "BF-11c the vault root lies inside the git dir (a git dir outside the work tree)" vault_in_repo
}
rf_bf11

rf_bf12() {
  local id
  rf_scene bf12
  for id in ../x a/b "" x.postmortem x.postmortem.md -x; do
    RF_IDARG=$id; rf_check
    rf_refusal "BF-12 the invalid id $(printf '%q' "$id"), no --slug" bug_report_id
  done
}
rf_bf12

rf_bf13() {
  RF_NOROAD=1 rf_scene bf13; rf_put "$CASE/vault" wt   # the folder of the work tree is named wt: a report below that slug must NOT be found
  rf_check
  check_rc "BF-13 no roadmap at the merge-base and no --slug: exit 4, the folder name is never the slug" 4
  check "BF-13a stdout says no_slug" "$(rf_json 'j.status === "no_slug"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
  rf_put "$CASE/vault" demo; rf_check --slug demo
  check_rc "BF-13b with --slug the report is found: exit 0" 0
  RF_IDARG=2026-12-25-fx-other; rf_check --slug demo
  check_rc "BF-13c with --slug and no such report: exit 3" 3
  rf_scene bf13d; rf_put "$CASE/vault" demo
  RF_ENV=(GIT_DIR=/nonexistent/x GIT_WORK_TREE=/nonexistent/y GIT_CONFIG_GLOBAL=/nonexistent/z)
  rf_check
  check_rc "BF-13d roadmap at the base names demo, GIT_DIR and GIT_CONFIG_GLOBAL of the caller change nothing: exit 0" 0
  RF_ENV=(); rf_g checkout -q -b feature && printf -- '---\nproject: evil\n---\n# Roadmap\n' > "$CASE/wt/docs/product/ROADMAP.md" && rf_g commit -q -am "head names another project" || exit 2
  rf_put "$CASE/vault" evil; mv "$CASE/vault/project/demo" "$CASE/vault/was-demo" || exit 2
  rf_check
  check_rc "BF-13e the head names another project with a matching report: the base decides, exit 3" 3
}
rf_bf13

rf_bf14() {
  local h f
  rf_scene bf14; rf_put "$CASE/vault"
  h="$(rf_g rev-parse HEAD:docs/product/ROADMAP.md)"; f="$CASE/wt/.git/objects/${h:0:2}/${h:2}"
  [[ -f "$f" ]] || { bad "BF-14 setup: the loose object of the roadmap is not at $f"; return 0; }
  chmod 644 "$f" && printf 'not a git object\n' > "$f" || exit 2
  rf_check
  rf_refusal "BF-14 the roadmap is in the tree but git cannot read it: 97, not 4" roadmap_unreadable
}
rf_bf14

rf_bf15() {
  rf_scene bf15   # the main work tree itself lies at <vault>/project/<slug>, with the report committed in it
  mkdir -p "$CASE/vault/project" && mv "$CASE/wt" "$CASE/vault/project/demo" || exit 2
  RF_REPO="$CASE/vault/project/demo"; rf_put "$CASE/vault"
  git -C "$RF_REPO" add -A && git -C "$RF_REPO" -c commit.gpgsign=false -c user.name=t -c user.email=t@t commit -q -m report || exit 2
  rf_check --slug demo
  rf_refusal "BF-15 the main work tree lies at project/<slug> of the vault and holds the report" vault_in_repo
  rf_scene bf15b   # a linked work tree of the checked repository lies there
  rf_g worktree add -q -b other "$CASE/vault/project/demo" || exit 2
  rf_put "$CASE/vault"
  rf_check --slug demo
  rf_refusal "BF-15b a linked work tree lies at project/<slug> and holds the report" vault_in_repo
  rf_scene bf15c   # a linked work tree at the fixes folder
  mkdir -p "$CASE/vault/project/demo" && rf_g worktree add -q -b other2 "$CASE/vault/project/demo/fixes" || exit 2
  rf_put "$CASE/vault"
  rf_check --slug demo
  rf_refusal "BF-15c a linked work tree at the fixes folder holds the report" vault_in_repo
}
rf_bf15

rf_bf16() {
  rf_scene bf16; rf_put "$CASE/vault"
  RF_FAULT=read-eio rf_check --slug demo
  rf_refusal "BF-16 a read error (EIO) is a refusal" report_read
  check "BF-16a the detail is the error code only" "$(grep -q '"detail":"EIO"' "$CASE/err"; echo $?)" "err: $(head -c 300 "$CASE/err")"
  RF_FAULT=fstat-eio rf_check --slug demo
  rf_refusal "BF-16b an fstat error (EIO) is a refusal" report_read
  RF_FAULT=close-eio rf_check --slug demo
  rf_refusal "BF-16c an error that no check names (EIO on close) is a refusal with the cause internal" internal
  check "BF-16d it carries the code, no stack and no host path" "$(grep -q '"detail":"EIO"' "$CASE/err" && ! grep -q '    at ' "$CASE/err" && ! grep -qF "$CASE" "$CASE/err"; echo $?)" "err: $(head -c 400 "$CASE/err")"
  rf_read "$RF_FILE" read-eio
  check "BF-16e readReport alone answers report_read with the code instead of throwing" "$(rf_json 'j.ok === false && j.reason === "report_read" && j.detail === "EIO"'; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
}
rf_bf16

rf_bf17() {
  rf_scene bf17; rf_put "$CASE/vault"
  RF_REPO= rf_check --slug demo;                     rf_refusal "BF-17 an empty --repo" usage
  rf_check --slug "";                                rf_refusal "BF-17b an empty --slug" usage
  rf_check --slug demo --config-ref "";              rf_refusal "BF-17c an empty --config-ref" usage
  RF_IDARG= rf_check --slug demo;                    rf_refusal "BF-17d an empty --id" usage
  RF_REPO="$CASE/nowhere" rf_check --slug demo;      rf_refusal "BF-17e a --repo that does not exist" usage
  RF_REPO="$RF_FILE" rf_check --slug demo;           rf_refusal "BF-17f a --repo that is a file" usage
}
rf_bf17

rf_bf18() {
  rf_scene bf18; rf_put "$CASE/vault"
  mkdir -p "$CASE/wt/sub" && printf 'neutral\n' > "$CASE/wt/sub/note.txt" && rf_g add -A && rf_g commit -q -m sub || exit 2
  RF_REPO="$CASE/wt/sub"; rf_check
  check_rc "BF-18 --repo a subfolder, the roadmap is at the root of the repository: found, exit 0" 0
  check "BF-18a the slug comes from the roadmap at the root" "$(rf_json 'j.status === "found" && j.slug === "demo"'; echo $?)" "out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
}
rf_bf18

rf_bf19() {
  rf_scene bf19; rf_put "$CASE/vault"; chmod 666 "$RF_FILE" || exit 2
  rf_read "$RF_FILE"
  check "BF-19 readReport alone refuses a 666 file by the judge on the open file" "$(rf_json 'j.ok === false && j.reason === "tool_path_writable"'; echo $?)" "out: $(head -c 200 "$CASE/out")"
  rf_scene bf19b; rf_put "$CASE/vault"
  RF_FAULT=swap-writable rf_check --slug demo
  rf_refusal "BF-19b the file is made writable between the chain check and the open: the judge on the open file refuses" tool_path_writable
}
rf_bf19

rf_bf20() {
  local sha
  rf_scene bf20; rf_put "$CASE/vault"; rf_put "$CASE/vault" other
  rf_g checkout -q -b feature && printf -- '---\nproject: other\n---\n# Roadmap\n' > "$CASE/wt/docs/product/ROADMAP.md" && rf_g commit -q -am "another project" || exit 2
  sha="$(rf_g rev-parse HEAD)"
  rf_check
  check "BF-20 without --config-ref the merge-base decides: project demo" "$(rf_json 'j.status === "found" && j.slug === "demo"'; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
  rf_check --config-ref "$sha"
  check "BF-20a --config-ref selects the roadmap of that commit: project other" "$(rf_json 'j.status === "found" && j.slug === "other"'; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")" "err: $(head -c 200 "$CASE/err")"
  rf_check --config-ref 0123456789012345678901234567890123456789
  rf_refusal "BF-20b an unknown --config-ref" base_commit
}
rf_bf20

rf_bf21() {
  local slug
  rf_scene bf21; rf_put "$CASE/vault"
  for slug in ../x a/b .hidden; do
    rf_check --slug "$slug"
    rf_refusal "BF-21 the unsafe slug $(printf '%q' "$slug")" bug_report_slug
  done
}
rf_bf21

rf_bf22() {
  rf_scene bf22; rf_put "$CASE/vault"
  rf_check --bogus x;                          rf_refusal "BF-22 an unknown option" usage
  rf_check --slug demo --slug demo;            rf_refusal "BF-22b a repeated option" usage
  rf_check --slug;                             rf_refusal "BF-22c an option without a value" usage
}
rf_bf22

rf_bf23() {
  rf_scene bf23; rf_put "$CASE/vault"
  rf_g checkout -q --orphan lonely && rf_g commit -q -m "no common history" || exit 2
  rf_check
  rf_refusal "BF-23 HEAD and the default branch share no commit: no merge-base" base_commit
}
rf_bf23

# ---- mutant helper: a copy of _shared/bin and _shared/lib with one change; the case function runs against the copy ----
RF_MUT_N=0
# rf_mutant <name> <case fn> <label that must go red> <file below _shared> <anchor> <replacement>: the anchor must occur exactly once
rf_mutant() {
  local name=$1 fn=$2 want=$3 rel=$4 mdir out
  RF_MUT_N=$((RF_MUT_N + 1)); mk_workdir mdir "rf-mutant-$RF_MUT_N"
  mkdir -p "$mdir/_shared" && cp -R "$REPO_ROOT/_shared/bin" "$REPO_ROOT/_shared/lib" "$mdir/_shared/" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [file, anchor, to] = process.argv.slice(1);
    const text = fs.readFileSync(file, "utf8"); const n = text.split(anchor).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + anchor); process.exit(3); }
    fs.writeFileSync(file, text.replace(anchor, () => to));' "$mdir/_shared/$rel" "$5" "$6" 2>&1)" || { bad "RF mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$( RF_SHARED="$mdir/_shared"; "$fn" 2>&1 )"
  if gm_has "$out" FAIL "$want"; then ok "RF mutant $name: $want goes red"
  else bad "RF mutant $name: $want did not go red" "$(printf '%s\n' "$out" | head -8)"; fi
}
rf_mutant "O_NOFOLLOW removed" rf_bf3 BF-3b lib/bug-report-file.cjs 'fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK' 'fs.constants.O_RDONLY | fs.constants.O_NONBLOCK'
rf_mutant "link count ignored" rf_bf5 BF-5 lib/bug-report-file.cjs 'if (st.nlink !== 1)' 'if (false)'
rf_mutant "work tree list reduced to the project" rf_bf11 BF-11b lib/bug-report-git.cjs '[repo, workTree, gitDir, commonDir, ...main, ...trees]' '[repo]'
rf_mutant "no slug answered with 97" rf_bf13 BF-13 bin/outer-bug-report.cjs "answer(EXIT.noSlug, { status: 'no_slug' })" "answer(EXIT.refused, { status: 'no_slug' })"
rf_mutant "no slug answered with 3" rf_bf13 BF-13 bin/outer-bug-report.cjs "answer(EXIT.noSlug, { status: 'no_slug' })" "answer(EXIT.none, { status: 'no_slug' })"
rf_mutant "second walk (full report path) removed" rf_bf15 BF-15 lib/bug-report-file.cjs 'const full = walk(file, keys);' "const full = { place: 'outside' };"
rf_mutant "second walk (full report path) removed (fixes folder)" rf_bf15 BF-15c lib/bug-report-file.cjs 'const full = walk(file, keys);' "const full = { place: 'outside' };"
rf_mutant "ls-tree without --full-tree" rf_bf18 BF-18 lib/bug-report-git.cjs "'--full-tree', " ''
rf_mutant "judge removed in readReport" rf_bf19 BF-19 lib/bug-report-file.cjs "typeof opts.judge === 'function' ? opts.judge(st) : null" 'null'
rf_mutant "judge argument removed in the helper" rf_bf19 BF-19b bin/outer-bug-report.cjs 'readReport(file, { judge: (st) => judgeStat(st, identity) })' 'readReport(file, {})'
rf_mutant "catch-all of main removed" rf_bf16 BF-16c bin/outer-bug-report.cjs "e instanceof Refused ? e : new Refused('internal', errorCode(e))" 'e'
