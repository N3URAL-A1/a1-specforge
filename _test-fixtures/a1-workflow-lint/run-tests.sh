#!/usr/bin/env bash
# Fixture: workflow-lint.cjs — pipeline exit-propagation linter (Wave 3 of
# spec 007-retro-gate-id-validator). `node a1-tools.cjs workflow lint` scans
# skills/*/workflows/*.md for lines inside ```bash fenced blocks where a
# command is piped into a parser and the PIPELINE's status (not the first
# command's) is then tested.
#
# Why this suite is fixture-based, not repo-based: measured 2026-09-11/12, the
# live repo has ZERO true positives — the 01-collect.md snippet was corrected
# the same morning the defect was found, and the only remaining pipe-with-||
# line (03-verify.md:140) is a legitimate value-default idiom, not a swallowed
# exit status. A naive "pipe on a line with ||" matcher produces exactly one
# finding against the real repo and it is a FALSE POSITIVE. So RED proof here
# comes from committed snippet fixtures under snippets/, one minimal markdown
# file per case — see CONVENTIONS.md's RED-proof section (FR-007).
#
# Every case names, in its own fixture file, the single production-code
# change that turns it red (wave plan's W1-W8 table).

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"
SNIPPETS="$REPO_ROOT/_test-fixtures/a1-workflow-lint/snippets"

pass=0
fail=0
results=()

ok()  { results+=("PASS  $1"); pass=$((pass + 1)); }
bad() { results+=("FAIL  $1"); fail=$((fail + 1)); }

# ---------- W1: the 2026-09-11 snippet -> flagged ----------
# Red-making change: removing the `$?`-after-pipe predicate.
caseW1() {
  local work out rc file_ok line_ok
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w1-piped-dollar-question.md" "$work/skills/a1-fake/workflows/01-collect.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  file_ok="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.some(f=>f.file.endsWith('01-collect.md'))));
  " "$out" 2>&1)"
  line_ok="$(node -e "
    const j=JSON.parse(process.argv[1]);
    const f=j.findings.find(x=>x.file.endsWith('01-collect.md'));
    process.stdout.write(String(!!(f && typeof f.line === 'number')));
  " "$out" 2>&1)"
  if [[ $rc -eq 1 && "$file_ok" == "true" && "$line_ok" == "true" ]]; then
    ok "W1 verbatim 2026-09-11 snippet is flagged, exit 1, finding names file+line"
  else
    bad "W1 verbatim 2026-09-11 snippet (rc=$rc file_ok=$file_ok line_ok=$line_ok out=$out)"
  fi
}

# ---------- W2: corrected capture-then-check form -> not flagged (SC-006) ----------
# Red-making change: widening the matcher to any pipe near a status test.
caseW2() {
  local work out rc flagged
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w2-corrected-capture-then-check.md" "$work/skills/a1-fake/workflows/01-collect.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  flagged="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.length > 0));
  " "$out" 2>&1)"
  if [[ $rc -eq 0 && "$flagged" == "false" ]]; then
    ok "W2 corrected capture-then-check form is not flagged (SC-006)"
  else
    bad "W2 corrected form (rc=$rc flagged=$flagged out=$out)"
  fi
}

# ---------- W3: value-default `|| echo 0` not flagged ----------
# Red-making change: dropping the value-defaulting predicate. Must fail ALONE
# (W1 stays green) if this regresses.
caseW3() {
  local work out rc flagged
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w3-value-default-not-flagged.md" "$work/skills/a1-fake/workflows/03-verify.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  flagged="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.length > 0));
  " "$out" 2>&1)"
  if [[ $rc -eq 0 && "$flagged" == "false" ]]; then
    ok "W3 value-default idiom is not flagged"
  else
    bad "W3 value-default idiom (rc=$rc flagged=$flagged out=$out)"
  fi
}

# ---------- W4: `|| exit` after a pipe -> flagged ----------
# Red-making change: implementing only the `$?` form.
caseW4() {
  local work out rc flagged
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w4-pipe-then-exit.md" "$work/skills/a1-fake/workflows/02-cluster.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  flagged="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.some(f=>f.file.endsWith('02-cluster.md'))));
  " "$out" 2>&1)"
  if [[ $rc -eq 1 && "$flagged" == "true" ]]; then
    ok "W4 '|| exit' after a pipe is caught (non-\$? status-testing form)"
  else
    bad "W4 pipe-then-exit (rc=$rc flagged=$flagged out=$out)"
  fi
}

# ---------- W5: prose immunity ----------
# Red-making change: scanning the whole file instead of fenced blocks only.
caseW5() {
  local work out rc flagged
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w5-prose-immunity.md" "$work/skills/a1-fake/workflows/01-collect.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  flagged="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.length > 0));
  " "$out" 2>&1)"
  if [[ $rc -eq 0 && "$flagged" == "false" ]]; then
    ok "W5 prose describing the bug (outside a fenced block) is not flagged"
  else
    bad "W5 prose immunity (rc=$rc flagged=$flagged out=$out)"
  fi
}

# ---------- W6: real repo scans clean -> 0 ----------
# Red-making change: any matcher that flags 03-verify.md:140.
caseW6() {
  local out rc
  out="$(node "$TOOLS" workflow lint --root "$REPO_ROOT" 2>/dev/null)"; rc=$?
  if [[ $rc -eq 0 ]]; then
    ok "W6 real repo scans clean (exit 0, no false positive on 03-verify.md:140)"
  else
    bad "W6 real repo scan (rc=$rc out=$out)"
  fi
}

# ---------- W7: glob liveness of its own scan ----------
# Red-making change: a glob typo (e.g. singular "workflow") that returns 0
# files and exits 0 — the dead-glob class, self-applied. 64 files exist today;
# assert >= 60 so the case tolerates future file additions without pinning an
# exact count (see gate-ids R2's "never assert a live count" precedent).
caseW7() {
  local out rc scanned
  out="$(node "$TOOLS" workflow lint --root "$REPO_ROOT" 2>/dev/null)"; rc=$?
  scanned="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.scanned));
  " "$out" 2>&1)"
  if [[ $rc -eq 0 ]] && [[ "$scanned" =~ ^[0-9]+$ ]] && [[ "$scanned" -ge 60 ]]; then
    ok "W7 scan visited >= 60 files (scanned=$scanned)"
  else
    bad "W7 glob liveness (rc=$rc scanned=$scanned out=$out)"
  fi
}

# ---------- W8: hostile input (mandatory) ----------
# --root pointing at traversal / injection-shaped / oversized value must each
# exit 2, nothing executed, no hang.
caseW8() {
  local home canary rc1 rc2 rc3 work timed_out child_pid rc_file big
  mk_workdir home home; canary="$home/pwned"
  mk_workdir work work

  # (a) traversal-shaped --root that resolves to a real file, not a directory
  # (mirrors V9's "reach a distinct real branch" lesson: pick a target that
  # EXISTS so the guard under test, not a not-found check, produces the exit).
  mkdir -p "$work/sub/deeper"
  : > "$work/a-file"
  rc1=0
  node "$TOOLS" workflow lint --root "$work/sub/deeper/../../a-file" >/dev/null 2>&1 || rc1=$?

  # (b) injection-shaped value — must be treated as an inert string.
  rc2=0
  node "$TOOLS" workflow lint --root "; touch $canary" >/dev/null 2>&1 || rc2=$?

  # (c) oversized value (>= 10000 chars) — must fail fast, not hang.
  big="$(head -c 10005 /dev/zero | tr '\0' 'a')"
  rc_file="$work/oversized-rc.txt"
  (
    node "$TOOLS" workflow lint --root "/$big" >/dev/null 2>&1
    echo $? > "$rc_file"
  ) &
  child_pid=$!
  timed_out=0
  for _ in $(seq 1 50); do
    kill -0 "$child_pid" 2>/dev/null || break
    sleep 0.1
  done
  if kill -0 "$child_pid" 2>/dev/null; then
    timed_out=1
    kill -9 "$child_pid" 2>/dev/null
  fi
  wait "$child_pid" 2>/dev/null
  rc3="$(cat "$rc_file" 2>/dev/null || echo 124)"

  if [[ $rc1 -eq 2 && $rc2 -eq 2 && "$timed_out" -eq 0 && "$rc3" -eq 2 ]] && [[ ! -e "$canary" ]]; then
    ok "W8 hostile input: traversal/injection/oversized --root all rejected, nothing executed"
  else
    bad "W8 hostile input (rc1=$rc1 rc2=$rc2 rc3=$rc3 timed_out=$timed_out canary=$([[ -e $canary ]] && echo CREATED || echo absent))"
  fi
}

# ---------- W9: the REAL 2026-09-11 snippet, taken from git ----------
# SC-006 says the linter must flag "the exact snippet as committed on
# 2026-09-11". W1 used a RECONSTRUCTION built from the plan's prose
# ($?-after-pipe) and passed — while the linter did NOT flag the real thing,
# because the real pipeline spans three physical lines joined by backslash
# continuations: `| python3` on one line, `||` on the next. Line-local matching
# never saw both halves. Found by a1-victor-verifier on 2026-09-12, which
# fetched the file from git instead of trusting the fixture.
#
# This case uses the verbatim git extract. Red-making change: removing the
# joinContinuations() call in scanFileForFindings — the form the guard exists
# for goes unflagged again.
caseW9() {
  local work out rc found
  mk_workdir work work
  mkdir -p "$work/skills/a1-evolve/workflows"
  cp "$SNIPPETS/w9-real-2026-09-11-from-git.md" "$work/skills/a1-evolve/workflows/01-collect.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  found="$(node -e "
    const j=JSON.parse(process.argv[1]);
    process.stdout.write(String(j.findings.length));
  " "$out" 2>&1)"
  if [[ $rc -eq 1 && "$found" == "1" ]]; then
    ok "W9 the real backslash-continued 2026-09-11 snippet is flagged"
  else
    bad "W9 real 2026-09-11 snippet flagged (rc=$rc found=$found out=$out)"
  fi
}

# ---------- W10: a flag typo must not silently change the scan target ----------
# Measured 2026-09-12: `workflow lint --roo <path>` ignored the unrecognised
# flag, scanned the REAL repo's 64 files instead of the intended target, and
# exited 0 — a green run over the wrong input. parseFlags collects unknown
# tokens in `_` without complaining, and this command takes no positionals, so
# nothing caught it. It was the only command in the facade behaving that way
# (learnings roots / retro validate / quick stats all exit 1).
#
# Red-making change: removing the `flags._.length > 0` guard in cmdWorkflowLint.
caseW10() {
  local work rc_typo rc_ok scanned
  mk_workdir work work
  mkdir -p "$work/skills/a-fake/workflows"
  printf '# no bash fence here\n' > "$work/skills/a-fake/workflows/01-x.md"

  # A typo'd flag must fail, not fall back to the repo root.
  rc_typo=0
  node "$TOOLS" workflow lint --roo "$work" >/dev/null 2>&1 || rc_typo=$?
  # The correct flag must still work and scan the FIXTURE, not the repo.
  scanned="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null | node -e "
    let s=''; process.stdin.on('data',d=>s+=d).on('end',()=>{
      try { process.stdout.write(String(JSON.parse(s).scanned)); }
      catch(e){ process.stdout.write('parse-error'); }
    });")"
  rc_ok=$?

  if [[ $rc_typo -eq 1 && "$scanned" == "1" ]]; then
    ok "W10 flag typo exits 1 instead of silently scanning the repo"
  else
    bad "W10 flag typo rejected (rc_typo=$rc_typo scanned=$scanned)"
  fi
}

# (02-execute.md is no longer a required vault-sync file since spec 027 slice 5; W12 below is the module-level
# sync_per_wave case for it.)
# ---------- W11-W14: rule vault-sync-step (spec 010, Wave 4, FR-008) ----------
# The plan names these W8-W10; W8-W10 were already taken by spec 007, so they
# are numbered W11-W14 here (W14 adds the third required file, 04-audit.md,
# which FR-008 lists alongside the other two).
#
# Each case copies the repo's real skills/ tree into a temp root, so the
# fixture tracks the live workflow text instead of a reconstruction of it.
# stripVaultSyncFence removes ONLY the ```bash fence that holds the vault sync
# call and puts a PROSE line in its place that spells the full call — so a rule
# that matched any line of the file instead of fenced lines would stay green on
# W12-W14, and is caught.

copySkills() {
  local work
  mk_workdir work work
  cp -R "$REPO_ROOT/skills" "$work/skills"
  printf '%s' "$work"
}

# Remove the fenced ```bash block containing `vault sync` from one file.
# Prints the number of fences removed (the cases require exactly 1, so a
# no-op strip cannot pass as a red case).
stripVaultSyncFence() {
  node -e '
    const fs = require("fs");
    const f = process.argv[1];
    const lines = fs.readFileSync(f, "utf8").split("\n");
    const out = []; let buf = null; let removed = 0;
    for (const l of lines) {
      const t = l.trim();
      if (buf === null && t === "```bash") { buf = [l]; continue; }
      if (buf !== null) {
        buf.push(l);
        if (t === "```") {
          if (buf.some((x) => /vault sync/.test(x))) {
            removed += 1;
            out.push("Prose only: `node <repo>/_shared/a1-tools.cjs vault sync <project-slug> --phases`");
          } else out.push(...buf);
          buf = null;
        }
        continue;
      }
      out.push(l);
    }
    if (buf !== null) out.push(...buf);
    fs.writeFileSync(f, out.join("\n"));
    process.stdout.write(String(removed));
  ' "$1"
}

# Prints "<vault_sync_checked> <n vault-sync-step findings> <basenames,...>".
vaultSyncSummary() {
  node -e "
    const j=JSON.parse(process.argv[1]);
    const v=j.findings.filter(f=>f.rule==='vault-sync-step');
    process.stdout.write(j.vault_sync_checked+' '+v.length+' '+v.map(f=>require('path').basename(f.file)).join(','));
  " "$1" 2>&1
}

# W11: unmodified skills copy -> exit 0, vault_sync_checked 2, no finding.
# Red-making change: an isSkillsTree() scope test that matches nothing
# (vault_sync_checked 0), or deleting the step from any one workflow file.
caseW11() {
  local work out rc sum
  work="$(copySkills)"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  sum="$(vaultSyncSummary "$out")"
  if [[ $rc -eq 0 && "$sum" == "2 0 " ]]; then
    ok "W11 repo skills copy: exit 0, vault_sync_checked 2, no vault-sync-step finding"
  else
    bad "W11 repo skills copy (rc=$rc summary='$sum')"
  fi
}

# W12-W14: fence removed from exactly one required file -> exit 1, exactly one
# vault-sync-step finding, naming that file. Red-making change (per case):
# dropping that file from REQUIRED_VAULT_SYNC_FILES turns exactly this case red
# while the other two stay green (W11 goes red too, on its count). Matching VAULT_SYNC_CALL_RE against every
# line instead of fenced lines turns all three red (the prose line matches).
vaultSyncCase() {
  local id="$1" rel="$2" work out rc removed sum base
  base="$(basename "$rel")"
  work="$(copySkills)"
  removed="$(stripVaultSyncFence "$work/$rel")"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  sum="$(vaultSyncSummary "$out")"
  # ${sum#* } drops vault_sync_checked: the count belongs to W11 alone, so a
  # shortened REQUIRED list turns only W11 and the case for the dropped file red.
  if [[ "$removed" == "1" && $rc -eq 1 && "${sum#* }" == "1 $base" ]]; then
    ok "$id fence removed from $base: exit 1, one vault-sync-step finding naming it"
  else
    bad "$id fence removed from $base (removed=$removed rc=$rc summary='$sum')"
  fi
}

# W12 (module level, spec 027 slice 5): a per-wave vault sync fence planted in 02-execute.md yields exactly one
# sync_per_wave finding naming it. checkReadingPath is called directly with the helpers exported by workflow-lint.cjs.
caseW12() {
  local work got
  work="$(copySkills)"
  printf '\n```bash\nnode <repo>/_shared/a1-tools.cjs vault sync <project-slug> --phases\n```\n' >> "$work/skills/a1-execute/workflows/02-execute.md"
  got="$(env -u A1_VAULT_ROOT node -e '
    const l=require(process.argv[1]);
    const r=require(process.argv[2]).checkReadingPath(process.argv[3],{extractBashFenceLines:l.extractBashFenceLines,VAULT_SYNC_CALL_RE:l.VAULT_SYNC_CALL_RE});
    const f=r.findings.filter(x=>x.rule==="sync_per_wave");
    process.stdout.write(f.length+" "+f.map(x=>require("path").basename(x.file)).join(","));
  ' "$REPO_ROOT/_shared/lib/workflow-lint.cjs" "$REPO_ROOT/_shared/lib/workflow-lint-read.cjs" "$work" 2>&1)"
  if [[ "$got" == "1 02-execute.md" ]]; then ok "W12 planted vault sync fence in 02-execute.md: one sync_per_wave finding"
  else bad "W12 planted fence in 02-execute.md (got '$got')"; fi
}
caseW13() { vaultSyncCase W13 skills/a1-execute/workflows/03-verify.md; }
caseW14() { vaultSyncCase W14 skills/a1-plan/workflows/04-audit.md; }

# ---------- W15/W16: the spec 017 per-wave gate block (wave 11) ----------
# W15: verbatim copy of the 2b-g block of skills/a1-execute/workflows/02-execute.md -> no finding.
# W16: the same block with a piped call whose status is tested via $? -> flagged.
# Red-making change (W16): removing the `$?`-after-pipe predicate. W15 turns red when the block
# gains a pipeline-status test (the shape the wiring must never use).
caseW15() {
  local work out rc n
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  cp "$SNIPPETS/w15-wave-gate-block-from-02-execute.md" "$work/skills/a1-fake/workflows/02-execute.md"
  n="$(grep -c 'a1-tools.cjs' "$work/skills/a1-fake/workflows/02-execute.md")"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  if [[ $rc -eq 0 && "$n" == "4" ]]; then
    ok "W15 per-wave gate block (4 calls) lints clean"
  else
    bad "W15 per-wave gate block (rc=$rc calls=$n out=$out)"
  fi
  a1_fx_rm_tree "${work:?}"
}

caseW16() {
  local work out rc
  mk_workdir work work
  mkdir -p "$work/skills/a1-fake/workflows"
  sed 's/--phase <phase_name>; RC=\$?/--phase <phase_name> | grep -v zzz; RC=$?/' "$SNIPPETS/w15-wave-gate-block-from-02-execute.md" > "$work/skills/a1-fake/workflows/02-execute.md"
  out="$(node "$TOOLS" workflow lint --root "$work" 2>/dev/null)"; rc=$?
  if [[ $rc -eq 1 && "$out" == *02-execute.md* ]]; then
    ok "W16 gate block with a piped call and a tested RC is flagged"
  else
    bad "W16 piped gate block (rc=$rc out=$out)"
  fi
  a1_fx_rm_tree "${work:?}"
}

. "$(dirname "${BASH_SOURCE[0]}")/cases-verify-scope.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-quiet-host.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-flow.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-flow-cli.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-parallel.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-verify-bg.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-budget.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-read.sh"

caseW1; caseW2; caseW3; caseW4; caseW5; caseW6; caseW7; caseW8; caseW9; caseW10
caseW11; caseW12; caseW13; caseW14; caseW15; caseW16
caseVS1; caseVS2; caseVS3; caseVS4; caseVS5; caseVS6; caseVS7; caseVS8
caseQH1; caseQH2; caseQH3; caseQH4; caseQH5; caseQH6; caseQH7
caseFL1; caseFL2; caseFL3; caseFL4; caseFL5; caseFL6; caseFL7; caseFL8; caseFL9; caseFL10; caseFL11
caseFL12; caseFL12b; caseFL13; caseFL14; caseFL15; caseFL16; caseFL17
caseFL18; caseFL18b; caseFL19; caseFL20; caseFL20b; caseFL20c; caseFL21
caseFC1; caseFC2; caseFC3; caseFC4; caseFC5; caseFC6
casePG1; casePG2; casePG3; casePG4; casePG5; casePG6; casePG7
caseVB1; caseVB2
caseBG1; caseBG2; caseBG3; caseBG4; caseBG5; caseBG6; caseBG7; caseBG8; caseBG9; caseBG10; caseBG11; caseBG12
caseBG13; caseBG14; caseBG15; caseCLI1
caseRD1; caseRD2; caseRD3; caseRD4; caseRD5; caseRD6; caseRD7; caseRD8; caseRD9
caseFB1; caseFB2; caseFB3; caseFB4; caseFB5; caseFB6
caseSP1; caseSP2; caseSP3; caseSP4; caseSP5; caseVR1
caseRP0; caseRP1; caseRP2; caseRP3; caseRP4; caseRP5; caseRP6; caseRP7; caseRP8

printf '%s\n' "${results[@]}"
echo "----"
echo "a1-workflow-lint: $pass passed, $fail failed"
[[ $fail -eq 0 ]] || exit 1
