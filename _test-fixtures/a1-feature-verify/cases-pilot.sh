# shellcheck shell=bash
# Cases P-*: the committed a1-specforge feature map (.a1/verify/feature-map.json), spec 033 Wave 4 (FR-014, edge cases
# "side effects on real data" and "worktrees"). Sourced by run-tests.sh. The map is the REAL committed file; the run is the
# REAL `verify feature --all --no-cache` in a git-initialised copy of the tree (no .git needed in the source, so the case also
# runs on a git-archive snapshot).
#
# Measured red 2026-12-02 (one change per run):
#   pilot entry `touch`es a file in the repo (the P-readonly-control plants exactly this)       : P-readonly-control (detector fires), P-readonly when present in the map
#   pilot entry sets A1_VAULT_ROOT to a sentinel and runs `vault lint`-style writer subcommand   : P-readonly (sentinel not empty)
#   one pilot entry's expect.stdout pattern changed to text the command does not print            : P-all-pass (stdout_mismatch)
#   one pilot entry loses expect.stdout (or is titled weak again)                                  : P-strong
#   the primary module of any pilot entry replaced by `throw` (40 entries, one at a time)         : P-mutation (the entry must fail; a survivor is named)
#   feature-map.json untracked or listed in .gitignore                                            : P-tracked
#   a group added to the dispatcher without a map entry                                           : P-current (`verify map check` exit 1)

PWORK="$WORK/pilot"
a1_fx_rm_tree "${PWORK:?}"; mkdir -p "$PWORK/tree" "$PWORK/sentinel"
(cd "$REPO_ROOT" && tar --exclude=./.git --exclude=./node_modules --exclude=./.a1/phases --exclude=./.a1/verify-cache --exclude=./.a1/learnings -cf - .) | tar -xf - -C "$PWORK/tree"
git -C "$PWORK/tree" init -q -b main
g "$PWORK/tree" add -A
g "$PWORK/tree" commit -q -m pilot
PMAP="$PWORK/tree/.a1/verify/feature-map.json"

# state <dir>: tracked + untracked + ignored state of the tree (what a write would change)
pstate() { git -C "$1" status --porcelain --ignored; }
pfeature() { OUT="$(cd "$1" && A1_VAULT_ROOT="$2" node "$TOOLS" verify feature --all --no-cache 2>"$WORK/err")"; RC=$?; }

[[ -s "$PMAP" ]] && ok "P-map present in the committed tree" || bad "P-map: $PMAP missing"

before="$(pstate "$PWORK/tree")"
pfeature "$PWORK/tree" "$PWORK/sentinel"
check "P-all-pass: every pilot entry passes (exit 0, no failed or unrunnable entry)" "$RC+'|'+j.ok+'|'+j.features.filter(f=>f.status!=='pass').map(f=>f.id+':'+f.status+':'+f.reason).join(',')" "0|true|"
after="$(pstate "$PWORK/tree")"
[[ "$before" == "$after" ]] && ok "P-readonly: git status --porcelain --ignored unchanged after the run" || bad "P-readonly: the run changed the tree: $(diff <(echo "$before") <(echo "$after") | head -5)"
[[ -z "$(ls -A "$PWORK/sentinel")" ]] && ok "P-readonly: sentinel vault stays empty" || bad "P-readonly: sentinel vault not empty: $(ls -A "$PWORK/sentinel")"

# P-readonly-control: the detector above fires on a planted writing entry (so the green case above is not a blind check)
cp -R "$PWORK/tree" "$PWORK/ctl"
node -e 'const fs=require("fs");const f=process.argv[1];const m=JSON.parse(fs.readFileSync(f,"utf8"));
  m.features[0]={...m.features[0],reach:["bash","-c","touch .a1/pilot-leak"],expect:{exit:0}};fs.writeFileSync(f,JSON.stringify(m,null,2)+"\n");' "$PWORK/ctl/.a1/verify/feature-map.json"
cbefore="$(pstate "$PWORK/ctl")"
pfeature "$PWORK/ctl" "$PWORK/sentinel"
cafter="$(pstate "$PWORK/ctl")"
[[ "$cbefore" != "$cafter" ]] && ok "P-readonly-control: a planted writing entry changes the state the detector compares" || bad "P-readonly-control: detector blind to a write"

# P-mutation (PR #158 review rounds 1 and 2): the invariant is "an entry's `paths` list only .cjs modules whose replacement by
# `throw new Error("broken")` makes THAT entry fail". Checked for EVERY (entry, module) pair by corpus/pilot-mutation.cjs (private copies of the
# tree, real `verify feature <id>`). Exit 1 = entry failed; exit 2 = the runner itself crashed on the broken module (a shared module the runner
# loads): counted as detected. A survivor (exit 0) is a test failure and is named.
t0=$SECONDS
MUTRES="$(node "$CORPUS/pilot-mutation.cjs" "$LIBROOT" "$TOOLS" "$PMAP" "$PWORK/tree" "$WORK/pilot-mut" 6 2>"$WORK/mut.err")"
OUT="$MUTRES"; MUT_SECONDS=$((SECONDS - t0))
check "P-mutation: every .cjs module of every entry's paths breaks that entry (survivors named; runner crashes accepted explicitly; ${MUT_SECONDS}s)" "j.survivors.join(' ')+'|'+(j.pairs>=200)+'|'+(j.entry_failed+j.runner_crashed===j.pairs)" "|true|true"
check "P-mutation: the load_only pairs are reported apart ($(node -e 'const j=JSON.parse(process.argv[1]);process.stdout.write(j.path_pairs+" path pairs, "+j.load_only_pairs+" load_only pairs")' "$MUTRES")) and every one fails through the CLI's load step" "(j.load_only_pairs>=70)+'|'+(j.load_only_failed===j.load_only_pairs)+'|'+(j.path_pairs+j.load_only_pairs===j.pairs)" "true|true|true"

# P-strong: every entry carries a stdout pattern (no help-only probe is left), none is titled weak, none is still proposed
OUT="$(node -e 'const m=require(process.argv[1]);process.stdout.write(JSON.stringify({bare:m.features.filter(f=>!f.expect||f.expect.stdout===undefined).map(f=>f.id),weak:m.features.filter(f=>/weak/.test(f.title)).map(f=>f.id),proposed:m.features.filter(f=>f.proposed).length}))' "$PMAP")"
check "P-strong: every entry has a stdout pattern; none is titled weak; none is still proposed" "j.bare.length+'|'+j.weak.length+'|'+j.proposed" "0|0|0"

# P-inputs (PR #158 review round 2): entries that read non-.cjs inputs list them, so a change there selects the entry under --affected
OUT="$(node -e '
  const m=require(process.argv[1]); const { pathMatches } = require(process.argv[2]+"/_shared/lib/verify-feature-map.cjs");
  const sel=(id,f)=>pathMatches.length>=0 && m.features.find(e=>e.id===id).paths.some(g=>pathMatches(g,f));
  process.stdout.write(JSON.stringify([sel("workflow","skills/a1-verify/SKILL.md"), sel("workflow","agents/a1-victor-verifier.md"), sel("gates","_shared/gates-registry.md"), sel("workflow","README.md")]));' "$PMAP" "$LIBROOT")"
[[ "$OUT" == "[true,true,true,false]" ]] && ok "P-inputs workflow lists skills/** and agents/**, gates lists the registry; an unrelated file selects nothing" || bad "P-inputs got $OUT"

# P-current: the map is in step with the dispatcher
OUT="$(cd "$PWORK/tree" && node "$TOOLS" verify map check 2>/dev/null)"; RC=$?
check "P-current: verify map check exit 0, nothing stale or missing" "$RC+'|'+j.stale.length+'|'+j.missing.length" "0|0|0"

# P-tracked: the map travels with every worktree (needs the real repo; absent in a git-archive snapshot)
if git -C "$REPO_ROOT" rev-parse --git-dir >/dev/null 2>&1 && [[ "$(git -C "$REPO_ROOT" rev-parse --show-toplevel)" == "$(cd "$REPO_ROOT" && pwd -P)" ]]; then
  git -C "$REPO_ROOT" ls-files --error-unmatch .a1/verify/feature-map.json >/dev/null 2>&1; r1=$?
  git -C "$REPO_ROOT" check-ignore -q .a1/verify/feature-map.json; r2=$?
  [[ $r1 -eq 0 && $r2 -eq 1 ]] && ok "P-tracked: feature-map.json is tracked and not ignored" || bad "P-tracked: ls-files rc=$r1 (want 0), check-ignore rc=$r2 (want 1)"
else
  ok "P-tracked: not applicable without a .git at the repo root (git-archive snapshot)"
fi
