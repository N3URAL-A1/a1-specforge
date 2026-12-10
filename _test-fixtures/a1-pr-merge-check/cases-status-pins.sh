# Sourced by run-tests.sh (spec 043 Wave 5, follow-up a): the `git status` of _shared/lib/pr-merge-guards.cjs statusPaths() runs with the host-side
# pins of verify-base.cjs hostGit (attributes from the EMPTY tree, git dir / common dir / work tree pinned from before the first payload, no lazy
# fetch, no optional locks, --ignore-submodules=all). Uses the suite helpers: expect, g, WORK, LIBROOT. Not named run*.sh on purpose.
#
# The probes drive the REAL exported statusPaths with a real git (a clean filter in the repo's own config, a linked worktree, a gitlink); each one
# has a control that shows the fixture does what it claims on an unpinned git: the filter command runs, the redirected .git shows other paths, the
# submodule is listed. Mutant arms (a copy of _shared with one change; the named label must go red):
#   unpinned status (the old gitText call)        -> SP1, SP2         --ignore-submodules=all dropped -> SP3
#   attribute pin dropped (verify-base hostGit)   -> SP1              git dir pins dropped            -> SP2
SP_LIB() { printf '%s' "${A1_SP_LIBROOT:-$LIBROOT}/_shared/lib"; }

# sp_statuspaths <repo> [<repo to redirect the .git file to after the first call>]: JSON {first, second} of statusPaths (two calls in ONE process)
sp_statuspaths() {
  node -e '
    const fs = require("fs"); const G = require(process.argv[1] + "/pr-merge-guards.cjs");
    const first = G.statusPaths(process.argv[2]);
    if (process.argv[3]) fs.writeFileSync(process.argv[2] + "/.git", "gitdir: " + process.argv[3] + "\n");
    process.stdout.write(JSON.stringify({ first, second: G.statusPaths(process.argv[2]) }));' "$(SP_LIB)" "$@" 2>&1
}
sp_repo() { # sp_repo <label>: repo with f.txt committed; $SP = its path
  SP="$WORK/$1"; a1_fx_rm_tree "${SP:?}"; mkdir -p "$SP" && g "$SP" init -q -b main && printf 'one\n' > "$SP/f.txt" && g "$SP" add -A && g "$SP" commit -q -m base || exit 2
}

sp_clean_filter() {
  sp_repo sp1; local mark="$WORK/sp1-mark"
  g "$SP" config filter.evil.clean "touch $mark; cat"
  printf 'f.txt filter=evil\n' > "$SP/.gitattributes"   # what a payload can write into the worktree
  rm -f "$mark"; touch "$SP/f.txt"; (cd "$SP" && git -c core.fsmonitor= status --porcelain >/dev/null 2>&1)
  expect "SP0 control: an unpinned git status runs the planted clean filter (the fixture really exercises the attack)" "yes" "$([[ -e "$mark" ]] && echo yes || echo no)"
  rm -f "$mark"; touch "$SP/f.txt"
  OUT="$(sp_statuspaths "$SP")"
  expect "SP1 statusPaths runs no clean filter: the attributes come from the empty tree, not from the worktree" "no" "$([[ -e "$mark" ]] && echo yes || echo no)"
  expect "SP1b the answer is the changed paths (only the untracked .gitattributes), not null" '[".gitattributes"]' "$(js 'JSON.stringify(j.first)')"
}
sp_clean_filter

sp_redirect() {
  sp_repo sp2-main; local main="$SP"
  a1_fx_rm_tree "$WORK/sp2-wt"; a1_fx_rm_tree "$WORK/sp2-evil"
  g "$main" worktree add -q "$WORK/sp2-wt" -b "sp2b-$RANDOM" || exit 2
  mkdir -p "$WORK/sp2-evil" && g "$WORK/sp2-evil" init -q -b main && printf 'x\n' > "$WORK/sp2-evil/x.txt" && g "$WORK/sp2-evil" add -A && g "$WORK/sp2-evil" commit -q -m evil || exit 2
  OUT="$(sp_statuspaths "$WORK/sp2-wt" "$WORK/sp2-evil/.git")"
  expect "SP2 the .git pointer rewritten AFTER the first call does not redirect statusPaths (git dir pinned from the first call): same answer" "[]|[]" "$(js 'JSON.stringify(j.first)')|$(js 'JSON.stringify(j.second)')"
  (cd "$WORK/sp2-wt" && git status --porcelain 2>/dev/null | wc -l | tr -d ' ' > "$WORK/sp2-control")
  expect "SP2c control: an unpinned git status follows the rewritten pointer and lists other paths" "yes" "$([[ "$(cat "$WORK/sp2-control")" -gt 0 ]] && echo yes || echo no)"
}
sp_redirect

sp_submodule() {
  sp_repo sp3; local sub="$WORK/sp3-sub"
  a1_fx_rm_tree "$sub"; mkdir -p "$sub" && g "$sub" init -q -b main && printf 's\n' > "$sub/s.txt" && g "$sub" add -A && g "$sub" commit -q -m s1 || exit 2
  mv "$sub" "$SP/sub" && g "$SP" add sub && g "$SP" commit -q -m gitlink || exit 2
  printf 's2\n' >> "$SP/sub/s.txt"; g "$SP/sub" commit -q -am s2 || exit 2   # the nested repo moved on: a plain status lists it as modified
  expect "SP3c control: an unpinned git status lists the moved gitlink" "yes" "$(g "$SP" status --porcelain 2>/dev/null | grep -q ' sub$' && echo yes || echo no)"
  OUT="$(sp_statuspaths "$SP")"
  expect "SP3 statusPaths ignores submodules (--ignore-submodules=all): the nested repo is never entered, so it is not listed" "[]" "$(js 'JSON.stringify(j.first)')"
}
sp_submodule

expect "SP4 not a git work tree: null (fail closed, the caller blocks)" "null" "$(node -e 'const G=require(process.argv[1]+"/pr-merge-guards.cjs");process.stdout.write(String(JSON.stringify(G.statusPaths(process.argv[2]))))' "$(SP_LIB)" "$WORK/bin")"

# mutant arms
SPM_N=0
sp_mutant() { # sp_mutant <name> <case fn> <label prefix> <file under _shared/lib> <anchor> <replacement>
  local name=$1 fn=$2 want=$3 file=$4 anchor=$5 repl=$6 mdir out
  SPM_N=$((SPM_N + 1)); mdir="$WORK/sp-mutant-$SPM_N"; mkdir -p "$mdir" && cp -R "$LIBROOT/_shared" "$mdir/_shared" || exit 2
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1); const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1): " + a); process.exit(3); }
    fs.writeFileSync(f, s.replace(a, () => r));' "$mdir/_shared/lib/$file" "$anchor" "$repl" 2>&1)" || { bad "SP mutant $name: the anchor was not applied: $out"; return 0; }
  ( A1_SP_LIBROOT="$mdir"; export A1_SP_LIBROOT; "$fn" ) >"$WORK/sp-mutant.out" 2>&1
  if grep -q "^FAIL  $want" "$WORK/sp-mutant.out"; then ok "SP mutant $name: $want goes red"; else bad "SP mutant $name: $want did not go red ($(grep -c '^PASS' "$WORK/sp-mutant.out") passes)"; fi
}
sp_mutant "unpinned git status (the old call)" sp_clean_filter SP1 pr-merge-guards.cjs 'vb.hostGit(project, [' 'gitText(project, ['
sp_mutant "unpinned git status (the old call)" sp_redirect SP2 pr-merge-guards.cjs 'vb.hostGit(project, [' 'gitText(project, ['
sp_mutant "--ignore-submodules=all dropped" sp_submodule SP3 pr-merge-guards.cjs "'--untracked-files=all', '--ignore-submodules=all'" "'--untracked-files=all'"
sp_mutant "attribute pin dropped" sp_clean_filter SP1 verify-base.cjs "'--attr-source=' + pins.emptyTree, " ''
sp_mutant "git dir pins dropped" sp_redirect SP2 verify-base.cjs 'userExcludes: true, hostPins: pins' 'userExcludes: true'
