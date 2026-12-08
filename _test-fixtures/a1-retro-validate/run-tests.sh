#!/usr/bin/env bash
# Fixture: gate-ids.cjs — registry id parsing + alias resolution (Wave 1 of
# spec 007-retro-gate-id-validator). The CLI-level `retro validate` cases
# (V1-V9) land in this same suite file in Wave 2; this file for now covers
# only the pure parser module (R1-R6), consumed directly via `node -e`.
#
# Why this suite exists: a session that had just documented the four
# false-green test classes then shipped six guards-that-guard-nothing in
# three commits (2026-09-11, Reinhard, 18 mutations). Every case below names
# the single production-code change that turns it red — see the plan's Wave 1
# fixture table (007-retro-gate-id-validator-wave-plan.md).

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LIB="$REPO_ROOT/_shared/lib/gate-ids.cjs"
CORPUS="$REPO_ROOT/_test-fixtures/a1-retro-validate/corpus"
REGISTRY="$REPO_ROOT/_shared/gates-registry.md"

pass=0
fail=0
results=()

ok()  { results+=("PASS  $1"); pass=$((pass + 1)); }
bad() { results+=("FAIL  $1"); fail=$((fail + 1)); }

# Assert a node expression (with `gi` bound to the required module) prints the
# expected exact string. Module-not-found is deliberately NOT special-cased —
# in the RED phase (module absent) every case below fails via this same path,
# which is the RED artifact this wave is required to observe and report.
expect_json() {
  local label="$1" expr="$2" want="$3" got
  got="$(node -e "const gi=require('$LIB'); $expr" 2>&1)"
  if [[ "$got" == "$want" ]]; then ok "$label"
  else bad "$label (want=$want got=$got)"; fi
}

FIXTURE_REG="$CORPUS/fixture-registry.md"
FIXTURE_REG_ALIAS_TABLE="$CORPUS/fixture-registry-alias-as-table.md"

# ---------- R1: alias-list immunity (positive trap, carries FR-003) ----------
# The alias section in fixture-registry-alias-as-table.md is a 2-column table
# with real-looking ids (`beta-gate-old`, `lane-split-check`, `lane-split`) in
# it. parseRegistryIds must return the SAME six ids as the plain fixture and
# must not contain any alias-table string.
# Red-making change: replacing the header-anchored table span with a
# whole-file `^\| \`` scrape.
caseR1() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const fs=require('fs');
    const plain=gi.parseRegistryIds(fs.readFileSync('$FIXTURE_REG','utf8'));
    const trap=gi.parseRegistryIds(fs.readFileSync('$FIXTURE_REG_ALIAS_TABLE','utf8'));
    const sameAsPlain=JSON.stringify([...plain].sort())===JSON.stringify([...trap].sort());
    const leaked=['beta-gate-old','lane-split-check','lane-split'].filter(x=>trap.includes(x));
    process.stdout.write(sameAsPlain && leaked.length===0 ? 'clean' : 'LEAK:'+JSON.stringify({sameAsPlain,leaked,trap}));
  " 2>&1)"
  if [[ "$got" == "clean" ]]; then
    ok "R1 alias-list immunity: table-shaped alias section is not scraped"
  else
    bad "R1 alias-list immunity ($got)"
  fi
}

# ---------- R2: exact membership against the FIXTURE registry ----------
# Frozen expected list, compared as sorted JSON. Against the LIVE registry,
# assert PROPERTIES ONLY (never a count) per the plan's explicit instruction —
# the live table has grown from 31 to 32 rows already and will grow again.
# Red-making change: dropping the final table row from the parse span.
caseR2() {
  local got want
  # parseRegistryIds returns RAW table ids, unexpanded — the range row stays
  # a single string here; expandRangeIds (R3) is the only place it turns into
  # three ids. Frozen fixture list, four rows.
  want='["alpha-gate","beta-gate","gamma-gate","range-gate1..gate3"]'
  got="$(node -e "
    const gi=require('$LIB');
    const fs=require('fs');
    const ids=gi.parseRegistryIds(fs.readFileSync('$FIXTURE_REG','utf8'));
    process.stdout.write(JSON.stringify([...ids].sort()));
  " 2>&1)"
  if [[ "$got" == "$want" ]]; then
    ok "R2a exact membership against FIXTURE registry"
  else
    bad "R2a exact membership against FIXTURE registry (want=$want got=$got)"
  fi

  # Live registry: property assertions only — no count.
  local live
  live="$(node -e "
    const gi=require('$LIB');
    const fs=require('fs');
    const ids=gi.parseRegistryIds(fs.readFileSync('$REGISTRY','utf8'));
    const hasKnown=ids.includes('gate-1-build');
    const noAliasRhs=!ids.includes('lane-split-check') && !ids.includes('consistency-gate-4-5') && !ids.includes('full-regression-gate');
    process.stdout.write(hasKnown && noAliasRhs ? 'ok' : 'BAD:'+JSON.stringify({hasKnown,noAliasRhs}));
  " 2>&1)"
  if [[ "$live" == "ok" ]]; then
    ok "R2b live registry: known id present, no alias right-hand side present (no count asserted)"
  else
    bad "R2b live registry properties ($live)"
  fi
}

# ---------- R3: range expansion ----------
# Red-making change: deleting the expandRangeIds call, or widening it to
# accept any suffix.
caseR3() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const fs=require('fs');
    const text=fs.readFileSync('$FIXTURE_REG','utf8');
    const ids=gi.parseRegistryIds(text);
    const expanded=gi.expandRangeIds(ids);
    process.stdout.write(JSON.stringify({
      g3: gi.isRegisteredId('range-gate3', expanded),
      g9: gi.isRegisteredId('range-gate9', expanded),
    }));
  " 2>&1)"
  if [[ "$got" == '{"g3":true,"g9":false}' ]]; then
    ok "R3 range expansion: in-range true, out-of-range false"
  else
    bad "R3 range expansion ($got)"
  fi
}

# resolveGateId takes the SAME {literal, ranges} shape isRegisteredId does
# (post-fix contract — see R8). A minimal expanded fixture for R4/R5, which
# only care about literal membership: no ranges needed for those two ids.
EXPANDED_LANE_SPLIT='{literal: new Set(["lane-split"]), ranges: []}'

# ---------- R4: drift carries canonical ----------
# Red-making change: returning {status:'drift'} without the canonical field.
caseR4() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const r=gi.resolveGateId('lane-split-check', $EXPANDED_LANE_SPLIT);
    process.stdout.write(JSON.stringify({status:r.status, canonical:r.canonical}));
  " 2>&1)"
  if [[ "$got" == '{"status":"drift","canonical":"lane-split"}' ]]; then
    ok "R4 drift carries canonical"
  else
    bad "R4 drift carries canonical ($got)"
  fi
}

# ---------- R5: unknown != drift ----------
# isolation-gate is real and measured: present once in the live corpus, in
# neither the table nor KNOWN_ALIASES. Red-making change: collapsing unknown
# into drift, or defaulting canonical to the input.
caseR5() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const r=gi.resolveGateId('isolation-gate', $EXPANDED_LANE_SPLIT);
    process.stdout.write(JSON.stringify({status:r.status, hasCanonical:('canonical' in r)}));
  " 2>&1)"
  if [[ "$got" == '{"status":"unknown","hasCanonical":false}' ]]; then
    ok "R5 unknown status, no canonical field"
  else
    bad "R5 unknown != drift ($got)"
  fi
}

# ---------- R6: alias map is frozen ----------
# Red-making change: removing Object.freeze.
caseR6() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const frozen=Object.isFrozen(gi.KNOWN_ALIASES);
    const before=JSON.stringify(gi.KNOWN_ALIASES);
    try { gi.KNOWN_ALIASES['injected'] = 'x'; } catch (_e) { /* strict mode may throw */ }
    const after=JSON.stringify(gi.KNOWN_ALIASES);
    process.stdout.write(JSON.stringify({frozen, unchanged: before===after}));
  " 2>&1)"
  if [[ "$got" == '{"frozen":true,"unchanged":true}' ]]; then
    ok "R6 KNOWN_ALIASES is frozen and rejects writes"
  else
    bad "R6 KNOWN_ALIASES frozen ($got)"
  fi
}

# ---------- R7: KNOWN_ALIASES has exactly the three measured entries ----------
# Distinct from R6 (frozen-ness) — this pins the CONTENT, transcribed from the
# registry's bullet list. Red-making change: adding, removing, or mis-mapping
# any of the three entries.
caseR7() {
  local got want
  want='{"lane-split-check":"lane-split","consistency-gate-4-5":"gate-4.5-fr-consistency","full-regression-gate":"gate-1-build"}'
  got="$(node -e "
    const gi=require('$LIB');
    process.stdout.write(JSON.stringify(gi.KNOWN_ALIASES));
  " 2>&1)"
  if [[ "$got" == "$want" ]]; then
    ok "R7 KNOWN_ALIASES has exactly the three measured entries"
  else
    bad "R7 KNOWN_ALIASES content ($got)"
  fi
}

# ---------- R8: resolveGateId agrees with isRegisteredId on ranges ----------
# Found 2026-09-11 while registering `isolation-gate`: resolveGateId took a
# literal-only Set and never consulted ranges, so a real range-registered id
# like `modernize-g3` came back `unknown` from resolveGateId while
# isRegisteredId correctly said true for the exact same id and expanded
# input — a retro citing a real gate would have been told to add a row that
# already exists. R3 alone cannot see this: it only calls isRegisteredId, so
# a resolveGateId that silently ignores ranges left R3 green.
# Uses the FIXTURE registry's own range row (`range-gate1..gate3`) rather
# than the live registry's `modernize-g1..g6`, so this case does not depend
# on what Robert has or has not registered live.
# Red-making change: reverting resolveGateId's `ok` branch to test
# `expanded.literal.has(id)` directly instead of delegating to
# isRegisteredId(id, expanded) — range-registered ids report `unknown` again
# while out-of-range ids still correctly report `unknown`, so only the
# in-range half (range-gate3) flips.
caseR8() {
  local got
  got="$(node -e "
    const gi=require('$LIB');
    const fs=require('fs');
    const text=fs.readFileSync('$FIXTURE_REG','utf8');
    const expanded=gi.expandRangeIds(gi.parseRegistryIds(text));
    const inRange=gi.resolveGateId('range-gate3', expanded);
    const outOfRange=gi.resolveGateId('range-gate9', expanded);
    process.stdout.write(JSON.stringify({inRange: inRange.status, outOfRange: outOfRange.status}));
  " 2>&1)"
  if [[ "$got" == '{"inRange":"ok","outOfRange":"unknown"}' ]]; then
    ok "R8 resolveGateId agrees with isRegisteredId: range id is ok, out-of-range is unknown"
  else
    bad "R8 resolveGateId/isRegisteredId agreement on ranges ($got)"
  fi
}

# ---------- R9: code alias map vs registry prose must not drift ----------
# Invariant 1: the registry's bullet list is the human-owned copy, KNOWN_ALIASES
# is the machine copy. R7 pins the machine copy against a hardcoded literal, but
# nothing asserted the two copies AGREE — edit the registry bullets and every
# test stayed green (a1-reinhard-reviewer, 2026-09-12). Both are the same three
# pairs today; this case keeps them that way.
#
# Red-making change: adding, removing or re-targeting an entry on either side.
caseR9() {
  local got
  got="$(node -e "
    const fs=require('fs');
    const gi=require('$LIB');
    const txt=fs.readFileSync('$REPO_ROOT/_shared/gates-registry.md','utf8');
    const prose={};
    for (const m of txt.matchAll(/written \\\`([^\\\`]+)\\\` → correct id is \\\`([^\\\`]+)\\\`/g)) prose[m[1]]=m[2];
    const norm=(o)=>JSON.stringify(Object.keys(o).sort().map((k)=>[k,o[k]]));
    if (Object.keys(prose).length === 0) { process.stdout.write('no-prose-parsed'); }
    else { process.stdout.write(norm(prose)===norm(gi.KNOWN_ALIASES) ? 'agree' : 'DRIFT'); }
  " 2>&1)"
  if [[ "$got" == "agree" ]]; then
    ok "R9 KNOWN_ALIASES agrees with the registry's alias prose"
  else
    bad "R9 alias map vs registry prose ($got)"
  fi
}

caseR1; caseR2; caseR3; caseR4; caseR5; caseR6; caseR7; caseR8; caseR9

# ===========================================================================
# Wave 2 — `retro validate` CLI cases (V1-V9). These call the CLI, not the
# module directly, so they also exercise a1-tools.cjs dispatch wiring.
# Checked-in retro/registry fixture data is COPIED into mktemp -d before use
# (CONVENTIONS.md — original fixture files stay immutable).
# ===========================================================================

TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"
FIXTURE_LIVE_REGISTRY="$REPO_ROOT/_shared/gates-registry.md"

# ---------- V1: clean retro -> 0 ----------
# Red-making change: making membership fuzzy, or inverting the exit.
caseV1() {
  local work rc out drift
  mk_workdir work work
  cp "$CORPUS/retro-clean.md" "$work/retro.md"
  out="$(node "$TOOLS" retro validate "$work/retro.md" 2>/dev/null)"; rc=$?
  drift="$(node -e "console.log(JSON.parse(process.argv[1]).drift)" "$out" 2>/dev/null)"
  if [[ $rc -eq 0 && "$drift" == "0" ]]; then
    ok "V1 clean retro exits 0, drift:0"
  else
    bad "V1 clean retro (rc=$rc out=$out)"
  fi
}

# ---------- V2: lane-split-check -> 1 + canonical in stderr ----------
# Red-making change: dropping the canonical field from the message template.
# NOTE: the written id `lane-split-check` itself CONTAINS the substring
# `lane-split` — a `grep -q 'lane-split'` assertion would pass even if the
# canonical id were stripped from the message entirely (found while
# mutation-testing this very case: a mutation dropping ${r.canonical} left a
# naive substring check green). The exact word-boundary pattern below only
# matches the bare canonical id, never the id-as-written.
caseV2() {
  local work rc err
  mk_workdir work work
  cp "$CORPUS/retro-drift.md" "$work/retro.md"
  err="$(node "$TOOLS" retro validate "$work/retro.md" 2>&1 1>/dev/null)"; rc=$?
  if [[ $rc -eq 1 ]] && printf '%s' "$err" | grep -qE '`lane-split`'; then
    ok "V2 lane-split-check exits 1, stderr names canonical"
  else
    bad "V2 lane-split-check drift (rc=$rc err=$err)"
  fi
}

# ---------- V3: unregistered, no canonical -> 1 + invariant-7 text, no canonical ----------
# Uses `never-registered-gate` rather than the wave plan's original
# `isolation-gate` example: isolation-gate was registered in commit 26c398a
# before this wave started, so it now resolves `ok`, not `unknown` — reusing
# it here would make the case pass without ever entering the branch it names.
# Red-making change: collapsing unknown into drift (V2 stays green, V3 alone fails).
caseV3() {
  local work rc out err has_canonical
  mk_workdir work work
  cp "$CORPUS/retro-unknown.md" "$work/retro.md"
  out="$(node "$TOOLS" retro validate "$work/retro.md" 2>"$work/stderr.txt")"; rc=$?
  err="$(cat "$work/stderr.txt")"
  has_canonical="$(node -e "
    const j=JSON.parse(process.argv[1]);
    const e=j.entries.find(x=>x.id==='never-registered-gate');
    process.stdout.write(String(!!(e && 'canonical' in e)));
  " "$out")"
  if [[ $rc -eq 1 ]] && printf '%s' "$err" | grep -qi 'invariant 7' && [[ "$has_canonical" == "false" ]]; then
    ok "V3 unregistered-no-canonical exits 1, names invariant 7, no canonical field"
  else
    bad "V3 unregistered-no-canonical (rc=$rc has_canonical=$has_canonical err=$err)"
  fi
}

# ---------- V4: corpus replay (SC-001), FROZEN SNAPSHOT ----------
# Never assert a live-corpus count (numbers moved 4x while this plan was
# written — see corpus/snapshot-58-entries.md's provenance note for a 5th
# discrepancy found and reported during this wave). Assert the SET of
# flagged ids against the checked-in snapshot.
# Red-making change: any narrowing of the parser that misses the 2nd+ list
# item in a block (e.g. only reading the first `- {id: ...}` line).
caseV4() {
  local work out check
  mk_workdir work work
  cp "$CORPUS/snapshot-58-entries.md" "$work/snapshot.md"
  out="$(node "$TOOLS" retro validate "$work/snapshot.md" 2>/dev/null)"
  check="$(node -e "
    const j=JSON.parse(process.argv[1]);
    const expectedDrift=['lane-split-check','consistency-gate-4-5','full-regression-gate'];
    const flagged=j.entries.filter(e=>e.status!=='ok').map(e=>e.id);
    const flaggedSet=new Set(flagged);
    const onlyExpected=[...flaggedSet].every(id=>expectedDrift.includes(id));
    const allExpectedPresent=expectedDrift.every(id=>flaggedSet.has(id));
    const noValidFlagged=j.entries.every(e=>e.status==='ok' || expectedDrift.includes(e.id));
    process.stdout.write(JSON.stringify({
      valid: j.valid, drift: j.drift, unknown: j.unknown,
      onlyExpected, allExpectedPresent, noValidFlagged
    }));
  " "$out")"
  if [[ "$check" == '{"valid":47,"drift":11,"unknown":0,"onlyExpected":true,"allExpectedPresent":true,"noValidFlagged":true}' ]]; then
    ok "V4 corpus replay: flagged-id set matches frozen snapshot (47 valid / 11 drift / 0 unknown)"
  else
    bad "V4 corpus replay ($check)"
  fi

  # Property-only assertion against the LIVE store (never a count — the
  # numbers moved 42->47->48 while this plan was being written). Uses the
  # real vault if resolvable; skips gracefully if A1_VAULT_ROOT/the legacy
  # vault does not exist (e.g. a bare CI checkout with no vault).
  local vault liveCheck
  vault="${A1_VAULT_ROOT:-$HOME/N3URAL-Vault}/pattern/a1-learnings"
  if [[ -d "$vault" ]]; then
    liveCheck="$(node -e "
      const gi=require('$REPO_ROOT/_shared/lib/gate-ids.cjs');
      const fs=require('fs');
      const path=require('path');
      const text=fs.readFileSync('$FIXTURE_LIVE_REGISTRY','utf8');
      const expanded=gi.expandRangeIds(gi.parseRegistryIds(text));
      const dir='$vault';
      const files=fs.readdirSync(dir).filter(f=>f.endsWith('.md'));
      let everyFlaggedAbsent=true, everyUnflaggedPresent=true;
      for (const f of files) {
        const t=fs.readFileSync(path.join(dir,f),'utf8');
        const m=t.match(/^  - \{id: [a-zA-Z0-9._-]+/gm) || [];
        for (const line of m) {
          const id=line.replace(/^  - \{id: /,'');
          const registered=gi.isRegisteredId(id, expanded);
          const r=gi.resolveGateId(id, expanded);
          // property 1: every flagged (non-ok) id is absent from the registry
          if (r.status!=='ok' && registered) everyFlaggedAbsent=false;
          // property 2: every unflagged (ok) id is present in the registry
          if (r.status==='ok' && !registered) everyUnflaggedPresent=false;
        }
      }
      process.stdout.write(JSON.stringify({everyFlaggedAbsent, everyUnflaggedPresent}));
    " 2>&1)"
    if [[ "$liveCheck" == '{"everyFlaggedAbsent":true,"everyUnflaggedPresent":true}' ]]; then
      ok "V4b live store property: flagged<=>unregistered agreement holds (no count asserted)"
    else
      bad "V4b live store property ($liveCheck)"
    fi
  else
    ok "V4b live store property: skipped (no vault at $vault)"
  fi
}

# ---------- V5: registry mutation (SC-002) ----------
# Mutating `lane-split` -> `lane-split-x` in a COPIED registry must turn a
# previously-green retro red. Uses --registry to point at the mutated copy
# (see retro-validate.cjs header comment on why this flag exists).
# Red-making change: hardcoding any id list in the validator instead of
# reading the registry file.
caseV5() {
  local work rc_before rc_after out_before out_after
  mk_workdir work work
  cp "$FIXTURE_LIVE_REGISTRY" "$work/registry.md"
  cp "$CORPUS/retro-clean.md" "$work/retro.md"   # cites `lane-split`, among others

  out_before="$(node "$TOOLS" retro validate "$work/retro.md" --registry "$work/registry.md" 2>/dev/null)"
  rc_before=$?

  sed -i.bak 's/`lane-split`/`lane-split-x`/' "$work/registry.md"
  out_after="$(node "$TOOLS" retro validate "$work/retro.md" --registry "$work/registry.md" 2>/dev/null)"
  rc_after=$?

  if [[ $rc_before -eq 0 && $rc_after -eq 1 ]]; then
    ok "V5 registry mutation turns a green retro red (before=$rc_before after=$rc_after)"
  else
    bad "V5 registry mutation (before=$rc_before after=$rc_after out_before=$out_before out_after=$out_after)"
  fi
}

# ---------- V6: missing field -> 0, malformed -> 2 ----------
# Red-making change: treating unparseable as empty (the silent-discard defect).
caseV6() {
  local work rc_missing rc_malformed
  mk_workdir work work
  cp "$CORPUS/retro-missing-field.md" "$work/missing.md"
  cp "$CORPUS/retro-malformed.md" "$work/malformed.md"

  node "$TOOLS" retro validate "$work/missing.md" >/dev/null 2>&1; rc_missing=$?
  node "$TOOLS" retro validate "$work/malformed.md" >/dev/null 2>&1; rc_malformed=$?

  if [[ $rc_missing -eq 0 && $rc_malformed -eq 2 ]]; then
    ok "V6 missing field exits 0, malformed block exits 2 (asymmetry holds)"
  else
    bad "V6 missing/malformed asymmetry (missing_rc=$rc_missing malformed_rc=$rc_malformed)"
  fi
}

# ---------- V7: all three new registry rows are inside the parsed span ----------
# The parser is header-anchored and stops at the first blank line, so a row
# placed outside that span is invisible to the very tool that reads it. V7 first
# checked only `retro-gate-ids`; a1-reinhard-reviewer pointed out that
# `workflow-pipeline-exit` and `isolation-gate` had no equivalent coverage, so
# the named red-making change (a blank line ending the span early) was only
# guarded for one of three rows.
#
# Red-making change: inserting a blank line above any of the three rows, or
# moving a row below the table.
caseV7() {
  local got
  got="$(node -e "
    const fs=require('fs');
    const gi=require('$LIB');
    const ids=gi.parseRegistryIds(fs.readFileSync('$REPO_ROOT/_shared/gates-registry.md','utf8'));
    const need=['retro-gate-ids','workflow-pipeline-exit','isolation-gate'];
    const missing=need.filter((i)=>!ids.includes(i));
    process.stdout.write(missing.length ? 'missing:'+missing.join(',') : 'all-in-span');
  " 2>&1)"
  if [[ "$got" == "all-in-span" ]]; then
    ok "V7 all three new registry rows are inside the parsed table span"
  else
    bad "V7 registry rows in span ($got)"
  fi
}

# ---------- V8: workflow call sites are capture-then-check ----------
# Red-making change: re-introducing a piped invocation in any of the 5 files.
caseV8() {
  local files=(
    "$REPO_ROOT/_shared/retro-template.md"
    "$REPO_ROOT/skills/a1-execute/workflows/03-verify.md"
    "$REPO_ROOT/skills/a1-fix/workflows/04-verify.md"
    "$REPO_ROOT/skills/a1-new-feature/workflows/retro-prose.md"
    "$REPO_ROOT/skills/a1-evolve/workflows/04-apply.md"
  )
  local all_have_invocation=true
  local none_piped=true
  local missing=()
  local piped=()
  for f in "${files[@]}"; do
    if ! grep -q 'retro validate' "$f" 2>/dev/null; then
      all_have_invocation=false
      missing+=("$f")
    fi
    if grep -E 'retro validate.*\|' "$f" >/dev/null 2>&1; then
      none_piped=false
      piped+=("$f")
    fi
  done
  if [[ "$all_have_invocation" == "true" && "$none_piped" == "true" ]]; then
    ok "V8 all 5 touched files invoke retro validate, none piped"
  else
    bad "V8 workflow wiring (missing=${missing[*]:-none} piped=${piped[*]:-none})"
  fi
}

# ---------- V9: hostile input (mandatory) ----------
# Traversal, injection-shaped, and oversized retro-paths must each produce a
# REAL, checkable rejection — never just "did not crash". Learned this week:
# `../../etc` does not EXIST relative to a plain cwd, so a statSync-based
# existence check rejects it for the WRONG reason (not-found, not the guard
# under test) and an exit-code-only assertion cannot tell the difference —
# and separately, `[]` was once absorbed by an exact-match line above the new
# branch, so only whitespace-padded input actually exercised that guard. This
# case avoids both traps: the traversal sub-case targets a path that DOES
# resolve (mirroring caseJ's "real-but-relative" construction) but resolves
# to a DIRECTORY, not a file — reaching a distinct, real branch
# (`stat.isFile()`) rather than the not-found branch — and the assertion
# checks THAT specific stderr message, not a bare exit code.
caseV9() {
  local home canary rc1 rc2 rc3 err1 big work traversal_ok sub rc_file timed_out child_pid
  mk_workdir home home; canary="$home/pwned"
  mk_workdir work work

  # (a) path traversal reaching a REAL, EXISTING directory (not a file) via
  # a traversal-shaped relative path, run with cwd = a subdirectory so the
  # ".." segments are genuine and resolve on disk.
  mkdir -p "$work/sub/deeper" "$work/a-directory"
  rc1=0
  err1="$(cd "$work/sub/deeper" && node "$TOOLS" retro validate "../../a-directory" \
    2>&1 1>/dev/null)" || rc1=$?
  traversal_ok=false
  if [[ $rc1 -eq 2 ]] && printf '%s' "$err1" | grep -q 'not a regular file'; then
    traversal_ok=true
  fi

  # (b) injection-shaped input — must be treated as an inert string, never
  # evaluated. If it were ever passed to a shell, $canary would exist.
  rc2=0
  node "$TOOLS" retro validate "; touch $canary" >/dev/null 2>&1 || rc2=$?

  # (c) oversized value (>= 10000 chars) — must fail fast, not hang. No
  # portable timeout/gtimeout on stock macOS — bash watchdog (same pattern as
  # a1-quick's hostile-oversized-intent case): background + poll + kill.
  big="$(head -c 10005 /dev/zero | tr '\0' 'a')"
  rc_file="$work/oversized-rc.txt"
  (
    node "$TOOLS" retro validate "/$big" >/dev/null 2>&1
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

  if [[ "$traversal_ok" == "true" && $rc2 -eq 2 && "$timed_out" -eq 0 && "$rc3" -eq 2 ]] && [[ ! -e "$canary" ]]; then
    ok "V9 hostile input: traversal/injection/oversized all rejected, nothing executed"
  else
    sub="rc1=$rc1(traversal_ok=$traversal_ok) rc2=$rc2 rc3=$rc3 canary=$([[ -e $canary ]] && echo CREATED || echo absent)"
    bad "V9 hostile input ($sub)"
  fi
}


# ---------- V10: appended-entry files (the shape the real store has) ----------
# Regression case for the defect measured 2026-09-13: every fixture above has
# ONE frontmatter block with gates_fired inside it, so the validator's
# whole-file parseFrontmatter call was never asked to look past the first
# block. Real store files open with a `type: pattern` header that has NO
# gates_fired and append entries below as further `---` blocks -> the
# validator read the header, found nothing, took the legitimate exit-0 path,
# and reported success on all 34 gates_fired blocks in the live store.
#
# Red-making change: reading only candidates[0] instead of every block
# (the pre-fix behaviour) -> entries=[] and rc=0 instead of the 3 ids below.
caseV10() {
  local work rc out valid drift ids
  mk_workdir work work
  cp "$CORPUS/retro-appended-entries.md" "$work/retro.md"
  out="$(node "$TOOLS" retro validate "$work/retro.md" 2>/dev/null)"; rc=$?
  valid="$(node -e "console.log(JSON.parse(process.argv[1]).valid)" "$out" 2>/dev/null)"
  drift="$(node -e "console.log(JSON.parse(process.argv[1]).drift)" "$out" 2>/dev/null)"
  ids="$(node -e "console.log(JSON.parse(process.argv[1]).entries.map(e=>e.id).join(','))" "$out" 2>/dev/null)"
  if [[ $rc -eq 1 && "$valid" == "2" && "$drift" == "1" \
        && "$ids" == "plan-audit,gate-1-build,lane-split-check" ]]; then
    ok "V10 appended entries: all blocks parsed (valid=2 drift=1, ids in order)"
  else
    bad "V10 appended entries (rc=$rc valid=$valid drift=$drift ids=$ids)"
  fi
}

# ---------- V11: the live store is drift-free ----------
# Counterpart to V4b, which asserted an agreement property that held
# trivially while the validator saw zero entries. This one asserts a COUNT:
# the store must parse to >0 entries and 0 drift. It fails both if the
# validator goes blind again (entries drop to 0) and if a new retro writes an
# unregistered id.
caseV11() {
  local store total_entries total_drift out
  store="${A1_VAULT_ROOT:-$HOME/N3URAL-Vault}/pattern/a1-learnings"
  if [[ ! -d "$store" ]]; then
    ok "V11 live store drift-free (skipped: no store at $store)"
    return
  fi
  total_entries=0
  total_drift=0
  for f in "$store"/a1-*.md; do
    [[ -f "$f" ]] || continue
    out="$(node "$TOOLS" retro validate "$f" 2>/dev/null)"
    total_entries=$((total_entries + $(node -e "const d=JSON.parse(process.argv[1]);console.log(d.entries.length)" "$out" 2>/dev/null || echo 0)))
    total_drift=$((total_drift + $(node -e "console.log(JSON.parse(process.argv[1]).drift)" "$out" 2>/dev/null || echo 0)))
  done
  if [[ $total_entries -gt 0 && $total_drift -eq 0 ]]; then
    ok "V11 live store: $total_entries entries parsed, 0 drift"
  else
    bad "V11 live store (entries=$total_entries drift=$total_drift — 0 entries means the validator went blind)"
  fi
}

caseV1; caseV2; caseV3; caseV4; caseV5; caseV6; caseV7; caseV8; caseV9; caseV10; caseV11

# ===========================================================================
# Spec 017 Wave 1 — the registry gains an `invoke` column (last). The id parser
# and `retro validate` must be unaffected; the new cell parser must survive an
# escaped pipe, a stray pipe, an exemption suffix and `none`. Fixture:
# corpus/fixture-registry-invoke.md (frozen copy of fixture-registry.md plus the
# two columns). Each case names the production change that turns it red.
# Measured red 2026-10-20 (snapshot, one line reverted each):
#   parseRegistryRows() tail/notes split made left-positional -> I3, I6
#   parseInvokeCell() isRealDate() check dropped               -> I5
#   invokeMap() keyed by gate id instead of subcommand         -> I4, I7
#   parseInvokeCell() `none` no longer recognised              -> I3, I6
#   registry: `fix class-sweep` cell misspelled                -> I7
#   registry: a row loses a cell                               -> I6
# ===========================================================================

INVOKE_REG="$CORPUS/fixture-registry-invoke.md"

# I1. ids unchanged by the new columns. Red: parseRegistryIds reading the last cell as the id.
expect_json "I1 invoke column does not disturb the id list" \
  "const fs=require('fs'); const a=gi.parseRegistryIds(fs.readFileSync('$INVOKE_REG','utf8')); const b=gi.parseRegistryIds(fs.readFileSync('$FIXTURE_REG','utf8')); process.stdout.write(JSON.stringify(a)===JSON.stringify(b) && a.length===4 ? 'same4' : 'DIFF '+JSON.stringify(a))" \
  "same4"

# I2. retro validate against the invoke registry: clean retro 0, unknown id 1.
# Red: retro-validate reading registry cells positionally from the right.
caseI2() {
  local work rc1 rc2
  mk_workdir work retro-invoke
  cp "$CORPUS/retro-fixture-ids.md" "$work/retro.md"
  node "$TOOLS" retro validate "$work/retro.md" --registry "$INVOKE_REG" >/dev/null 2>&1; rc1=$?
  sed 's/id: beta-gate/id: beta-gate-unknown/' "$CORPUS/retro-fixture-ids.md" > "$work/retro2.md"
  node "$TOOLS" retro validate "$work/retro2.md" --registry "$INVOKE_REG" >/dev/null 2>&1; rc2=$?
  a1_fx_rm_tree "${work:?}"
  if [[ $rc1 -eq 0 && $rc2 -eq 1 ]]; then ok "I2 retro validate on the invoke registry: clean 0, planted unknown id 1"
  else bad "I2 retro validate on the invoke registry (clean=$rc1 planted=$rc2)"; fi
}
caseI2

# I3. cell parser: exact result per row. Red: splitRowCells without `\|`, or
# positional-from-the-left notes (the stray pipe in gamma-gate shifts every cell).
expect_json "I3 rowInvokes: kinds, subcommands, skills, exemption per fixture row (escaped pipe and stray pipe rows included)" \
  "const fs=require('fs'); const r=gi.rowInvokes(fs.readFileSync('$INVOKE_REG','utf8')); process.stdout.write(JSON.stringify(r.map(x=>[x.id,x.kind,x.subcommand||null,(x.skills||[]).join('+'),x.exemption?x.exemption.until:null,x.malformed])))" \
  '[["alpha-gate","command","alpha run","a1-new-feature+a1-fix",null,false],["beta-gate","command","beta run","a1-execute","2026-11-30",false],["gamma-gate","none",null,"",null,false],["range-gate1..gate3","none",null,"",null,false]]'

# I4. invokeMap: one entry per command row. Red: invokeMap keyed by gate id.
expect_json "I4 invokeMap is {subcommand -> gate id}" \
  "const fs=require('fs'); process.stdout.write(JSON.stringify(gi.invokeMap(fs.readFileSync('$INVOKE_REG','utf8'))))" \
  '{"alpha run":"alpha-gate","beta run":"beta-gate"}'

# I5. cell grammar edge cases on parseInvokeCell directly.
expect_json "I5 parseInvokeCell: external, empty, missing @, bad date, missing reason, two exemption suffixes" \
  "const k=(c)=>gi.parseInvokeCell(c).kind; process.stdout.write([k('external'),k(''),k('\`x y\` a1-fix'),k('none; unwired_until=2026-13-01; unwired_reason=r'),k('none; unwired_until=2026-11-30'),k('none; unwired_until=2026-11-30; unwired_reason=a; unwired_until=2026-11-30; unwired_reason=b')].join(','))" \
  "external,invalid,invalid,invalid,invalid,invalid"

# I6. the LIVE registry: every id row carries a parsable invoke cell, every
# row is well-formed, and the number of rows equals the number of ids (count assert).
# Red: any row added without an invoke cell, or a row with fewer cells than the header.
expect_json "I6 live registry: all rows have a valid invoke cell (rows == ids, 0 invalid, 0 malformed)" \
  "const fs=require('fs'); const t=fs.readFileSync('$REPO_ROOT/_shared/gates-registry.md','utf8'); const ids=gi.parseRegistryIds(t); const r=gi.rowInvokes(t); process.stdout.write([ids.length===r.length && ids.length>40, r.filter(x=>x.kind==='invalid').length, r.filter(x=>x.malformed||!x.hasInvokeColumn).length].join('/'))" \
  "true/0/0"

# I7. the three rows spec 017 adds exist and name their subcommand (FR-002 / wave 1 brief).
expect_json "I7 live registry carries test-fidelity, fix-class-sweep, pr-merge-check with their subcommands" \
  "const fs=require('fs'); const m=gi.invokeMap(fs.readFileSync('$REPO_ROOT/_shared/gates-registry.md','utf8')); process.stdout.write([m['test-fidelity'],m['fix class-sweep'],m['pr merge-check']].join(','))" \
  "test-fidelity,fix-class-sweep,pr-merge-check"

# ===========================================================================
# Spec 017 Wave 2 — `retro validate --gate-log` (FR-009) and `gates fired --log`.
# The logs are written by the REAL facade hook: a throwaway git repo is gated
# with `realpath-check run` and `schema-check run` (real subcommands, real
# fixtures), so the log lines are authentic, not hand-typed. The retro files are
# edits of the real corpus/retro-clean.md. `--enforced-since 2026-10-01` is the
# test escape hatch for ENFORCED_SINCE (the constant is the 017 release date, 2026-10-21). Each case names the production change that turns it red.
# Measured red 2026-10-20 (git-archive snapshot, one line reverted each):
#   retro-gatelog.cjs entryProblems(): `class !== deterministic` skip removed  -> L1 (prompt entry flagged)
#   retro-gatelog.cjs entryProblems(): no_log_line branch removed              -> L2
#   retro-gatelog.cjs entryProblems(): verdict comparison removed              -> L3
#   retro-gatelog.cjs checkRetroAgainstLog(): blocking-fail loop removed       -> L4a
#   retro-gatelog.cjs checkRetroAgainstLog(): `!named.has(id)` -> always true  -> L4b
#   retro-gatelog.cjs isLegacy(): always false                                 -> L5a
#   retro-gatelog.cjs isLegacy(): `day < since` -> `day <= since`              -> L5b, L5d (boundary day)
#   retro-gatelog.cjs retroVerdict(): error->fail mapping removed              -> L6a
#   retro-gatelog.cjs readGateLog(): chain check dropped (ok forced true)      -> L7b
#   retro-validate.cjs runGateLogCheck(): path value check removed             -> L8b, L8c (message)
#   retro-validate.cjs runGateLogCheck(): date value check removed             -> L8a
#   retro-gatelog.cjs firedYaml(): `caught` hard-coded false                   -> L9a
# ===========================================================================

mk_workdir GL_WORK retro-gatelog
SINCE=2026-10-01

gl_repo() { # gl_repo <name> <added-file> <content> -> repo dir with one extra commit
  local d="$GL_WORK/$1"
  mkdir -p "$d" && git -C "$d" init -q && git -C "$d" config user.email t@t.dev && git -C "$d" config user.name test || return 1
  echo seed > "$d/seed.txt"; git -C "$d" add -A; git -C "$d" commit -qm base
  mkdir -p "$d/$(dirname "$2")"; printf '%s\n' "$3" > "$d/$2"; git -C "$d" add -A; git -C "$d" commit -qm feat
  echo "$d"
}
gl_run() { (cd "$1" && shift && node "$TOOLS" "$@" >/dev/null 2>&1); } # run a gate inside a repo

# retro <out> <date> <entry>... — real retro-clean.md with another date and gates_fired block
gl_retro() {
  local out="$1" date="$2"; shift 2
  { sed -n '1,8p' "$CORPUS/retro-clean.md" | sed "s/^date: .*/date: $date/"
    for e in "$@"; do printf '  - %s\n' "$e"; done
    sed -n '12,$p' "$CORPUS/retro-clean.md"; } > "$out"
}
gl_validate() { # gl_validate <retro> <log> [extra flags] -> OUT RC ERR
  OUT="$(node "$TOOLS" retro validate "$1" --gate-log "$2" "${@:3}" 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
}
gl_js() { node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(String('"$1"'))' "$OUT" 2>&1; }
gl_check() { # gl_check <label> <want-rc> <js> <want>
  local got; got="$(gl_js "$3")"
  if [[ "$RC" -eq "$2" && "$got" == "$4" ]]; then ok "$1"; else bad "$1 (rc=$RC want=$2; got=$got want=$4; err=$ERR)"; fi
}

PASS_REPO="$(gl_repo pass src/util.js 'export const add = (a, b) => a + b;')" || exit 1
FAIL_REPO="$(gl_repo fail src/db.js "export const q = () => db.query('UPDATE users SET x=1');")" || exit 1
gl_run "$PASS_REPO" realpath-check run --phase r --diff-base HEAD~1 --project .
gl_run "$PASS_REPO" schema-check run --phase r --migrations "$REPO_ROOT/_test-fixtures/a1-schema-check/pass/migrations"
gl_run "$FAIL_REPO" realpath-check run --phase r --diff-base HEAD~1 --project .
gl_run "$PASS_REPO" schema-check run --phase e --migrations "$GL_WORK/no-such-dir"
PASS_LOG="$PASS_REPO/.a1/phases/r/gate-log.jsonl"
FAIL_LOG="$FAIL_REPO/.a1/phases/r/gate-log.jsonl"
ERR_LOG="$PASS_REPO/.a1/phases/e/gate-log.jsonl"

E_RP='{id: gate-0.7-realpath, verdict: pass, caught: false}'
E_SC='{id: gate-0.6-schema, verdict: pass, caught: false}'
E_PA='{id: plan-audit, verdict: pass, caught: false}'
E_BUILD='{id: gate-1-build, verdict: pass, caught: false}'

# L1 green: two deterministic entries match the log; the prompt entry (plan-audit) has no log line and is not checked.
gl_retro "$GL_WORK/l1.md" 2026-10-20 "$E_RP" "$E_SC" "$E_PA"
gl_validate "$GL_WORK/l1.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L1 retro matches the log (prompt entry unchecked): exit 0, checked, 2 lines, 0 problems" 0 \
  'j.gate_log.checked+"/"+j.gate_log.lines+"/"+j.gate_log.problems.length' "true/2/0"

# L2 an entry of a deterministic gate with no log line -> exit 1
gl_retro "$GL_WORK/l2.md" 2026-10-20 "$E_RP" "$E_SC" "$E_BUILD"
gl_validate "$GL_WORK/l2.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L2 gate-1-build in the retro, not in the log: exit 1 no_log_line naming it" 1 \
  'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "no_log_line:gate-1-build"

# L3 same id, other verdict -> exit 1
gl_retro "$GL_WORK/l3.md" 2026-10-20 '{id: gate-0.7-realpath, verdict: fail, caught: true}' "$E_SC"
gl_validate "$GL_WORK/l3.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L3 retro says fail, the log says pass: exit 1 verdict_mismatch" 1 \
  'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "verdict_mismatch:gate-0.7-realpath"

# L4 a blocking fail in the log that the retro leaves out -> exit 1; naming it with the log's verdict -> exit 0
gl_retro "$GL_WORK/l4a.md" 2026-10-20 "$E_PA"
gl_validate "$GL_WORK/l4a.md" "$FAIL_LOG" --enforced-since $SINCE
gl_check "L4a log holds fail of blocking gate-0.7-realpath, retro omits it: exit 1 missing_blocking_fail" 1 \
  'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "missing_blocking_fail:gate-0.7-realpath"
gl_retro "$GL_WORK/l4b.md" 2026-10-20 '{id: gate-0.7-realpath, verdict: fail, caught: true}'
gl_validate "$GL_WORK/l4b.md" "$FAIL_LOG" --enforced-since $SINCE
gl_check "L4b same log, retro names the gate with verdict fail: exit 0, 0 problems" 0 'j.gate_log.problems.length+"/"+j.gate_log.lines' "0/1"

# L5 legacy retros skip the check; the boundary day is enforced; the real constant is honoured
gl_retro "$GL_WORK/l5a.md" 2026-09-12 "$E_BUILD"
gl_validate "$GL_WORK/l5a.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L5a retro dated before ENFORCED_SINCE with a planted unlogged entry: exit 0, checked=false" 0 'j.gate_log.checked+"/"+j.gate_log.problems.length' "false/0"
gl_retro "$GL_WORK/l5b.md" 2026-10-01 "$E_BUILD"
gl_validate "$GL_WORK/l5b.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L5b retro dated ON the enforcement day is checked: exit 1" 1 'j.gate_log.checked+"/"+j.gate_log.problems.length' "true/1"
CONST="$(node -e 'process.stdout.write(require(process.argv[1]).ENFORCED_SINCE)' "$REPO_ROOT/_shared/lib/enforced-since.cjs")"
DAY_BEFORE="$(node -e 'const d=new Date(process.argv[1]+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()-1); process.stdout.write(d.toISOString().slice(0,10))' "$CONST")"
gl_retro "$GL_WORK/l5c.md" "$DAY_BEFORE" "$E_BUILD"
gl_validate "$GL_WORK/l5c.md" "$PASS_LOG"
gl_check "L5c without --enforced-since the code constant ($CONST) decides: the day before is legacy, exit 0" 0 'j.gate_log.checked' "false"
gl_retro "$GL_WORK/l5d.md" "$CONST" "$E_BUILD"
gl_validate "$GL_WORK/l5d.md" "$PASS_LOG"
gl_check "L5d a retro dated on the constant is checked: exit 1" 1 'j.gate_log.checked+"/"+j.gate_log.problems.length' "true/1"

# L6 a crashed gate (log verdict error, exit 2) reads as fail in the retro vocabulary
gl_retro "$GL_WORK/l6a.md" 2026-10-20 '{id: gate-0.6-schema, verdict: fail, caught: true}'
gl_validate "$GL_WORK/l6a.md" "$ERR_LOG" --enforced-since $SINCE
gl_check "L6a log says error, retro says fail: exit 0" 0 'j.gate_log.problems.length' "0"
gl_retro "$GL_WORK/l6b.md" 2026-10-20 "$E_SC"
gl_validate "$GL_WORK/l6b.md" "$ERR_LOG" --enforced-since $SINCE
gl_check "L6b log says error, retro says pass: exit 1 verdict_mismatch" 1 'j.gate_log.problems.map(p=>p.rule).join(",")' "verdict_mismatch"

# L7 a log that cannot be trusted is exit 2, never "nothing fired"
cp "$PASS_LOG" "$GL_WORK/tampered.jsonl"
node -e 'const fs=require("fs"),f=process.argv[1];const l=fs.readFileSync(f,"utf8").split("\n");l[0]=l[0].replace("\"pass\"","\"fail\"");fs.writeFileSync(f,l.join("\n"))' "$GL_WORK/tampered.jsonl"
gl_validate "$GL_WORK/l1.md" "$GL_WORK/tampered.jsonl" --enforced-since $SINCE
[[ $RC -eq 2 && -z "$OUT" && "$ERR" == *"not trustworthy"* ]] && ok "L7b first line edited (chain broken): exit 2, no report, message names the log" || bad "L7b (rc=$RC out=$OUT err=$ERR)"
gl_validate "$GL_WORK/l1.md" "$GL_WORK/no-such.jsonl" --enforced-since $SINCE
[[ $RC -eq 2 && "$ERR" == *"unreadable"* ]] && ok "L7a missing log: exit 2" || bad "L7a (rc=$RC err=$ERR)"

# L8 hostile flag values
gl_validate "$GL_WORK/l1.md" "$PASS_LOG" --enforced-since not-a-date
[[ $RC -eq 2 ]] && ok "L8a --enforced-since not a date: exit 2" || bad "L8a (rc=$RC)"
gl_validate "$GL_WORK/l1.md" "$(printf 'x\ny')" --enforced-since $SINCE
[[ $RC -eq 2 && "$ERR" == *"needs a plain path"* ]] && ok "L8b newline in --gate-log path: exit 2, usage message (not an internal error)" || bad "L8b (rc=$RC err=$ERR)"
OUT="$(node "$TOOLS" retro validate "$GL_WORK/l1.md" --gate-log 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
[[ $RC -eq 2 && "$ERR" == *"needs a plain path"* ]] && ok "L8c --gate-log without a value: exit 2, usage message" || bad "L8c (rc=$RC err=$ERR)"
gl_validate "$GL_WORK/l1.md" "$GL_WORK" --enforced-since $SINCE
[[ $RC -eq 2 ]] && ok "L8d --gate-log is a directory: exit 2" || bad "L8d (rc=$RC)"

# L9 `gates fired --log` prints the block the template tells the writer to paste; pasted, it validates
FIRED="$(node "$TOOLS" gates fired --log "$PASS_LOG" 2>&1)"; FRC=$?
WANT=$'gates_fired:\n  - {id: gate-0.7-realpath, verdict: pass, caught: false}\n  - {id: gate-0.6-schema, verdict: pass, caught: false}'
[[ $FRC -eq 0 && "$FIRED" == "$WANT" ]] && ok "L9 gates fired prints both gates with their last verdict (exact block)" || bad "L9 (rc=$FRC out=$FIRED)"
FIRED_F="$(node "$TOOLS" gates fired --log "$FAIL_LOG" 2>&1)"
[[ "$FIRED_F" == $'gates_fired:\n  - {id: gate-0.7-realpath, verdict: fail, caught: true}' ]] && ok "L9a a fail line prints verdict fail, caught true" || bad "L9a ($FIRED_F)"
{ sed -n '1,7p' "$CORPUS/retro-clean.md" | sed 's/^date: .*/date: 2026-10-20/'; printf '%s\n' "$FIRED"; sed -n '12,$p' "$CORPUS/retro-clean.md"; } > "$GL_WORK/l9.md"
gl_validate "$GL_WORK/l9.md" "$PASS_LOG" --enforced-since $SINCE
gl_check "L9b the pasted block validates against its own log: exit 0, 2 lines, 0 problems" 0 'j.valid+"/"+j.gate_log.lines+"/"+j.gate_log.problems.length' "2/2/0"
node "$TOOLS" gates fired --log "$GL_WORK/tampered.jsonl" >/dev/null 2>&1; FRC=$?
[[ $FRC -eq 2 ]] && ok "L9c gates fired on a tampered log: exit 2" || bad "L9c (rc=$FRC)"

# L10 without --gate-log nothing changes: no gate_log key, same exit as before
OUT="$(node "$TOOLS" retro validate "$GL_WORK/l2.md" 2>/dev/null)"; RC=$?
[[ $RC -eq 0 && "$(gl_js 'Object.prototype.hasOwnProperty.call(j,"gate_log")')" == "false" ]] && ok "L10 no --gate-log: exit 0, no gate_log key" || bad "L10 (rc=$RC out=$OUT)"

# L11 spec 017 review (M4): validating a retro must not poison the log it validates against.
# Measured red 2026-10-21: the call sites passed no --phase retro-<scope> (or --phase <scope>) -> L11c shows the loop.
LOOP_REPO="$(gl_repo loop src/db.js "export const q = () => db.query('UPDATE users SET x=1');")" || exit 1
gl_run "$LOOP_REPO" realpath-check run --phase r --diff-base HEAD~1 --project .
LOOP_LOG="$LOOP_REPO/.a1/phases/r/gate-log.jsonl"
gl_retro "$GL_WORK/lp-ok.md" 2026-10-20 '{id: gate-0.7-realpath, verdict: fail, caught: true}'
gl_retro "$GL_WORK/lp-bad.md" 2026-10-20 '{id: gate-0.7-realpath, verdict: fail, caught: true}' '{id: no-such-gate, verdict: pass, caught: false}'
lp_validate() { # lp_validate <retro> <scope-flag value>
  OUT="$(cd "$LOOP_REPO" && node "$TOOLS" retro validate "$1" --gate-log "$LOOP_LOG" --enforced-since $SINCE --phase "$2" 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
}
lp_validate "$GL_WORK/lp-bad.md" retro-r; BAD_RC=$RC
lp_validate "$GL_WORK/lp-ok.md" retro-r
[[ $BAD_RC -eq 1 && $RC -eq 0 ]] && ok "L11 a failed validation under --phase retro-r, then the fixed retro: exit 1 then exit 0 (no loop)" || bad "L11 (bad rc=$BAD_RC, fixed rc=$RC, err=$ERR)"
[[ "$(wc -l < "$LOOP_REPO/.a1/phases/retro-r/gate-log.jsonl" | tr -d ' ')" == "2" && "$(wc -l < "$LOOP_LOG" | tr -d ' ')" == "1" ]] && ok "L11b the two validations are logged under retro-r (2 lines); the validated log keeps its 1 line" || bad "L11b retro-r=$(wc -l < "$LOOP_REPO/.a1/phases/retro-r/gate-log.jsonl") r=$(wc -l < "$LOOP_LOG")"
lp_validate "$GL_WORK/lp-bad.md" r; lp_validate "$GL_WORK/lp-ok.md" r
[[ $RC -eq 1 && "$(gl_js 'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")')" == "missing_blocking_fail:retro-gate-ids" ]] && ok "L11c control: the same sequence under --phase r (the validated scope) loops: fixed retro still exit 1 missing_blocking_fail" || bad "L11c (rc=$RC out=$OUT)"

# L12 the five retro call sites carry the whole chain in ONE fenced block: gates fired -> retro validate --gate-log --phase retro-<scope>
WIRING="$(node -e '
  const fs=require("fs"), path=require("path"); const root=process.argv[1];
  const files=["skills/a1-execute/workflows/03-verify.md","skills/a1-fix/workflows/04-verify.md","skills/a1-new-feature/workflows/retro-prose.md","skills/a1-plan/workflows/04-audit.md","skills/a1-evolve/workflows/04-apply.md","_shared/retro-template.md"];
  const out=[];
  for (const f of files) {
    const t=fs.readFileSync(path.join(root,f),"utf8");
    const blocks=[...t.matchAll(/```bash\n([\s\S]*?)```/g)].map(m=>m[1]).filter(b=>/retro validate/.test(b));
    // retro-prose.md (a1-new-feature close-out, review round 2) validates against BOTH logs and names the defer flag; L15q runs it.
    const prose=f.endsWith("retro-prose.md");
    const good=blocks.filter(b=>prose
      ? /gates fired --log "\$L"/.test(b) && /retro validate "\$RETRO_FILE" --gate-log "\$SPEC_LOG" --gate-log "\$PR_LOG" --phase retro-\S+ --defer-to-machine \S+; RC=\$\?/.test(b)
      : /gates fired --log "\$GATE_LOG"; RC=\$\?/.test(b) && /retro validate "\$RETRO_FILE" --gate-log "\$GATE_LOG" --phase retro-\S+; RC=\$\?/.test(b));
    out.push(f.split("/").slice(-1)[0]+":"+blocks.length+"/"+good.length);
  }
  process.stdout.write(out.join(" "));' "$REPO_ROOT")"
[[ "$WIRING" == "03-verify.md:1/1 04-verify.md:1/1 retro-prose.md:1/1 04-audit.md:1/1 04-apply.md:1/1 retro-template.md:1/1" ]] && ok "L12 each of the 5 skill call sites and the template: one retro-validate block, all with gates fired + --gate-log + --phase retro-<scope>" || bad "L12 ($WIRING)"


# L13 spec 028 FR-016 (wave 2): several --gate-log values are read together (a run that crossed two scopes).
# Red-making changes: only the last --gate-log read (L13a, L13e); no dedupe by resolved path (L13c, L13d); a broken or
# missing second log skipped instead of exit 2 (L13f, L13g); a valueless second flag accepted (L13h).
ML_A="$(gl_repo mla src/util.js 'export const add = (a, b) => a + b;')" || exit 1
ML_B="$(gl_repo mlb src/util.js 'export const add = (a, b) => a + b;')" || exit 1
gl_run "$ML_A" schema-check run --phase s --migrations "$REPO_ROOT/_test-fixtures/a1-schema-check/pass/migrations"
gl_run "$ML_B" realpath-check run --phase r --diff-base HEAD~1 --project .
LOG_A="$ML_A/.a1/phases/s/gate-log.jsonl"; LOG_B="$ML_B/.a1/phases/r/gate-log.jsonl"
gl_retro "$GL_WORK/l13.md" 2026-10-20 "$E_RP" "$E_SC"
gl_validate "$GL_WORK/l13.md" "$LOG_A" --enforced-since $SINCE
gl_check "L13z control: only the schema log, the retro also names the realpath gate: exit 1 no_log_line:gate-0.7-realpath" 1 \
  'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "no_log_line:gate-0.7-realpath"
gl_validate "$GL_WORK/l13.md" "$LOG_A" --gate-log "$LOG_B" --enforced-since $SINCE
gl_check "L13a two logs (schema + realpath): exit 0, no no_log_line, lines 2 (1+1), 0 problems" 0 \
  'j.gate_log.checked+"/"+j.gate_log.lines+"/"+j.gate_log.problems.length' "true/2/0"
gl_validate "$GL_WORK/l13.md" "$LOG_B" --gate-log "$LOG_A" --enforced-since $SINCE
gl_check "L13b the same two logs in the other order: same result" 0 'j.gate_log.lines+"/"+j.gate_log.problems.length' "2/0"
gl_validate "$GL_WORK/l1.md" "$PASS_LOG" --gate-log "$PASS_LOG" --enforced-since $SINCE
gl_check "L13c the same path twice counts lines once (equals the single-log count of L1: 2, not 4)" 0 \
  'j.gate_log.checked+"/"+j.gate_log.lines+"/"+j.gate_log.problems.length' "true/2/0"
OUT="$(cd "$(dirname "$PASS_LOG")" && node "$TOOLS" retro validate "$GL_WORK/l1.md" --gate-log gate-log.jsonl --gate-log ./gate-log.jsonl --gate-log "$PASS_LOG" --enforced-since $SINCE 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
gl_check "L13d relative, ./relative and absolute spelling of one file read once (lines 2)" 0 'j.gate_log.lines' "2"
OUT="$(node "$TOOLS" retro validate "$GL_WORK/l13.md" "--gate-log=$LOG_A" "--gate-log=$LOG_B" --enforced-since $SINCE 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
gl_check "L13e --gate-log=<path> form repeated: both read (lines 2, 0 problems)" 0 'j.gate_log.lines+"/"+j.gate_log.problems.length' "2/0"
gl_validate "$GL_WORK/l13.md" "$LOG_A" --gate-log "$GL_WORK/tampered.jsonl" --enforced-since $SINCE
[[ $RC -eq 2 && -z "$OUT" && "$ERR" == *"not trustworthy"* ]] && ok "L13f a good log plus a chain-broken second log: exit 2, no report, message names the log" || bad "L13f (rc=$RC out=$OUT err=$ERR)"
gl_validate "$GL_WORK/l13.md" "$LOG_A" --gate-log "$GL_WORK/no-such.jsonl" --enforced-since $SINCE
[[ $RC -eq 2 && "$ERR" == *"unreadable"* ]] && ok "L13g a good log plus a missing second log: exit 2 unreadable" || bad "L13g (rc=$RC err=$ERR)"
OUT="$(node "$TOOLS" retro validate "$GL_WORK/l13.md" --gate-log "$LOG_A" --gate-log 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
[[ $RC -eq 2 && "$ERR" == *"needs a plain path"* ]] && ok "L13h a second --gate-log without a value: exit 2, usage message" || bad "L13h (rc=$RC err=$ERR)"
gl_retro "$GL_WORK/l13l.md" 2026-09-12 "$E_BUILD"
gl_validate "$GL_WORK/l13l.md" "$LOG_A" --gate-log "$LOG_B" --enforced-since $SINCE
gl_check "L13i legacy retro with two logs: checked=false, exit 0 (the skip path still works)" 0 'j.gate_log.checked' "false"

# L13j review round m3: records of several logs are ordered by ts (not by argv order) before the last verdict is taken.
# FAIL_LOG's realpath line was written after PASS_LOG's: the last verdict is fail whatever the flag order.
E_RPF='{id: gate-0.7-realpath, verdict: fail, caught: true}'
gl_retro "$GL_WORK/l13j.md" 2026-10-20 "$E_RPF"
gl_validate "$GL_WORK/l13j.md" "$PASS_LOG" --gate-log "$FAIL_LOG" --enforced-since $SINCE
gl_check "L13j two logs holding the same gate (pass at t1, fail at t2), older log first: the later ts wins, exit 0, 0 problems" 0 'j.gate_log.problems.length+""' "0"
gl_validate "$GL_WORK/l13j.md" "$FAIL_LOG" --gate-log "$PASS_LOG" --enforced-since $SINCE
gl_check "L13k the same two logs with the flags swapped: same result (the order of the flags does not decide)" 0 'j.gate_log.problems.length+""' "0"

# L14 spec 027 follow-up F-005 (+ review round 1): one gate-ROI carrier per run. A prose retro carries `retro_of: <spec>#<pr>` and
# no `gates_fired`; the machine entry written by `feature close` (derived from the same logs) carries the gates. The skip is bound
# to the run: --phase is retro-<spec> of the key, one --gate-log is .a1/phases/pr-<pr>/gate-log.jsonl with the key's pr, the key is
# one string, and every enforced block of the file is such a reference. REF_LOG holds a fail line of the blocking gate
# gate-0.7-realpath. Measured red 2026-11-24 (git archive scratch copy, one edit each; see the commit message for the full list):
#   `refs.length === enforced.length` -> `refs.length > 0`                         -> L14f
#   retroOfProblem() returns null (shape-only binding, round 1 finding)             -> L14a3, L14g, L14h, L14i, L14j, L14k
#   typeof key check removed                                                        -> L14k
#   forbidden machine keys not rejected in cmdRetroValidate                         -> L14l, L14m
REF_REPO="$(gl_repo ref src/db.js "export const q = () => db.query('UPDATE users SET x=1');")" || exit 1
gl_run "$REF_REPO" realpath-check run --phase pr-7 --diff-base HEAD~1 --project .
REF_LOG="$REF_REPO/.a1/phases/pr-7/gate-log.jsonl"
# Review round 2 (root cause B): the skip is an explicit caller decision, --defer-to-machine <spec>#<pr>, bound to the code_scope
# reservation of <spec> and to both realpath'd logs under the repo root (.a1/phases/<spec>/ and .a1/phases/pr-<pr>/).
for sp in fx-spec fx-nores fx-sym fix-bug1; do gl_run "$REF_REPO" realpath-check run --phase "$sp" --diff-base HEAD~1 --project .; done
SPEC_LOG="$REF_REPO/.a1/phases/fx-spec/gate-log.jsonl"
mkdir -p "$REF_REPO/.a1/phases/pr-9" && ln -s ../pr-7/gate-log.jsonl "$REF_REPO/.a1/phases/pr-9/gate-log.jsonl"   # a log that is a link to another log
ln -s pr-7 "$REF_REPO/.a1/phases/pr-10"                                                                            # a phase dir that is a link
node -e 'const r=n=>({type:"code_scope",paths:["src/"],by:n,at:"2026-11-24T00:00:00.000Z",stage:"implement"});
  require("fs").writeFileSync(process.argv[1]+"/.a1/reservations.json",JSON.stringify({reservations:[r("fx-spec"),r("fx-sym"),r("pr-7")]}))' "$REF_REPO"
rv() { # rv <retro> <phase> [--gate-log <log> ...]: run in REF_REPO under --phase <phase>; OUT RC ERR
  local f="$1" ph="$2"; shift 2
  OUT="$(cd "$REF_REPO" && node "$TOOLS" retro validate "$f" "$@" --enforced-since $SINCE --phase "$ph" 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
}
rvd() { # rvd <retro> <phase> [key]: both logs of fx-spec#7 and --defer-to-machine <key> (default fx-spec#7)
  rv "$1" "$2" --gate-log "$SPEC_LOG" --gate-log "$REF_LOG" --defer-to-machine "${3:-fx-spec#7}"
}
retro_ref() { # retro_ref <out> <retro_of-line> [extra frontmatter lines...] -> a prose retro block without gates_fired
  local out="$1" ref="$2"; shift 2
  { printf -- '---\ndate: 2026-10-20\ntask: L14 fixture\nproject: a1-specforge\nresult: fail\nissues: [x]\nevidence: fixture\n'
    [[ -n "$ref" ]] && printf '%s\n' "$ref"
    for l in "$@"; do printf '%s\n' "$l"; done
    printf 'one_line_learning: n/a\n---\n\nbody\n'; } > "$out"
}
rules() { gl_js 'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")'; }
retro_ref "$GL_WORK/l14a.md" 'retro_of: fx-spec#7'
rvd "$GL_WORK/l14a.md" retro-fx-spec
gl_check "L14a bound retro_of (phase retro-fx-spec, pr-7 log), no gates_fired, blocking fail in the log: exit 0, deferred" 0 \
  'j.gate_log.checked+"/"+j.gate_log.problems.length+"/"+JSON.stringify(j.gate_log.deferred)' 'true/0/{"retro_of":["fx-spec#7"],"failed_blocking":["gate-0.7-realpath"]}'
[[ "$ERR" == WARN:*gate-0.7-realpath* && "$(printf '%s\n' "$ERR" | grep -c '^WARN:')" == "1" ]] && ok "L14a2 the deferred blocking fail is printed as one WARN line on stderr" || bad "L14a2 (err=$ERR)"
retro_ref "$GL_WORK/l14fix.md" 'retro_of: nonexistent-spec#999999'
rv "$GL_WORK/l14fix.md" retro-fix-x --gate-log "$REF_LOG"
gl_check "L14a3 a1-fix style: retro_of nonexistent-spec#999999 under --phase retro-fix-x: exit 1 bad_retro_of AND missing_blocking_fail" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")+"/"+("deferred" in j.gate_log)' "bad_retro_of,missing_blocking_fail/false"
retro_ref "$GL_WORK/l14b.md" ''
rv "$GL_WORK/l14b.md" retro-fx-spec --gate-log "$REF_LOG"
gl_check "L14b control: neither key, same log: exit 1 missing_blocking_fail (today's behaviour)" 1 'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "missing_blocking_fail:gate-0.7-realpath"
for bad in 'retro_of: fx-spec' 'retro_of: fx-spec#' 'retro_of: #7' 'retro_of: fx spec#7' 'retro_of: fx-spec#7x' 'retro_of:'; do
  retro_ref "$GL_WORK/l14c.md" "$bad"
  rvd "$GL_WORK/l14c.md" retro-fx-spec
  [[ $RC -eq 1 && "$(gl_js 'j.gate_log.problems.map(p=>p.rule).sort().join(",")')" == "bad_retro_of,missing_blocking_fail" ]] && ok "L14c malformed key '$bad': exit 1 bad_retro_of + missing_blocking_fail, no skip" || bad "L14c '$bad' (rc=$RC out=$OUT)"
done
retro_ref "$GL_WORK/l14d.md" 'retro_of: fx-spec#7' 'gates_fired:' '  - {id: gate-0.7-realpath, verdict: pass, caught: false}'
rvd "$GL_WORK/l14d.md" retro-fx-spec
gl_check "L14d retro_of AND gates_fired (old shape): still enforced, wrong verdict: exit 1 verdict_mismatch" 1 'j.gate_log.problems.map(p=>p.rule+":"+p.id).join(",")' "verdict_mismatch:gate-0.7-realpath"
retro_ref "$GL_WORK/l14e.md" 'retro_of: fx-spec#7' 'gates_fired:' '  - {id: gate-0.7-realpath, verdict: fail, caught: true}'
rvd "$GL_WORK/l14e.md" retro-fx-spec
gl_check "L14e retro_of AND a correct gates_fired: exit 0, 0 problems, warning retro_of_with_gates_fired, nothing deferred" 0 \
  'j.gate_log.problems.length+"/"+JSON.stringify(j.gate_log.warnings)+"/"+("deferred" in j.gate_log)' '0/["retro_of_with_gates_fired"]/false'
# L14f binding (c): the gates block is consistent with the log (a prompt-class gate, no verdict check) but leaves out the blocking fail.
{ cat "$GL_WORK/l14a.md"; printf '\n'; sed -n '1,8p' "$CORPUS/retro-clean.md" | sed 's/^date: .*/date: 2026-10-20/'; printf '  - {id: plan-audit, verdict: pass, caught: false}\n'; sed -n '12,$p' "$CORPUS/retro-clean.md" | sed -n '1,3p'; } > "$GL_WORK/l14f.md"
rvd "$GL_WORK/l14f.md" retro-fx-spec
[[ $RC -eq 1 && "$(rules)" == "missing_blocking_fail:gate-0.7-realpath" && "$(gl_js '"deferred" in j.gate_log')" == "false" ]] && ok "L14f reference block + a consistent gates block that omits the blocking fail: exit 1 missing_blocking_fail only, nothing deferred (binding c)" || bad "L14f (rc=$RC out=$OUT)"
retro_ref "$GL_WORK/l14g.md" 'retro_of: other-spec#7'
rvd "$GL_WORK/l14g.md" retro-fx-spec
gl_check "L14g retro_of spec differs from --phase retro-<spec>: exit 1 bad_retro_of, missing_blocking_fail kept" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
retro_ref "$GL_WORK/l14h.md" 'retro_of: fx-spec#8'
rvd "$GL_WORK/l14h.md" retro-fx-spec
gl_check "L14h retro_of pr 8 but the log is pr-7: exit 1 bad_retro_of, missing_blocking_fail kept" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rvd "$GL_WORK/l14a.md" r
gl_check "L14i --phase is not retro-<spec>: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
NOPR_LOG="$FAIL_LOG"
retro_ref "$GL_WORK/l14j.md" 'retro_of: fx-spec#7'
rv "$GL_WORK/l14j.md" retro-fx-spec --gate-log "$SPEC_LOG" --gate-log "$NOPR_LOG" --defer-to-machine fx-spec#7
gl_check "L14j the log path is .a1/phases/r/, not pr-7: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
retro_ref "$GL_WORK/l14k.md" 'retro_of: [fx-spec#7]'
rvd "$GL_WORK/l14k.md" retro-fx-spec
gl_check "L14k a list value for retro_of: exit 1 bad_retro_of, no skip" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
# L14l/m: kind: machine and machine_record are written only by feature close; a prose retro that carries them is refused (F-003).
retro_ref "$GL_WORK/l14l.md" 'machine_record: fx-spec#7' 'kind: machine'
rv "$GL_WORK/l14l.md" retro-fx-spec --gate-log "$REF_LOG"
[[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L14l a block with kind: machine / machine_record: exit 1 forbidden_machine_keys" || bad "L14l (rc=$RC out=$OUT)"
retro_ref "$GL_WORK/l14m0.md" 'retro_of: fx-spec#7'
{ cat "$GL_WORK/l14m0.md"; printf '\nPasted:\n\n---\ndate: 2026-11-24\nkind: machine\nmachine_record: fx-spec#7\nretro_of: fx-spec#7\nprose_required: false\n---\n\nend\n'; } > "$GL_WORK/l14m.md"
rvd "$GL_WORK/l14m.md" retro-fx-spec
[[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L14m a pseudo head with retro_of pasted into the body after a blank line: exit 1 (no rc=0 with a forged key)" || bad "L14m (rc=$RC out=$OUT)"
OUT="$(cd "$REF_REPO" && node "$TOOLS" retro validate "$GL_WORK/l14m.md" --phase retro-fx-spec 2>/dev/null)"; RC=$?
[[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L14m2 the same without --gate-log: exit 1" || bad "L14m2 (rc=$RC out=$OUT)"
rv "$GL_WORK/l14a.md" retro-fx-spec --gate-log "$GL_WORK/tampered.jsonl" --defer-to-machine fx-spec#7
[[ $RC -eq 2 && "$ERR" == *"not trustworthy"* ]] && ok "L14n retro_of with a chain-broken log: exit 2 (the skip does not bypass the log read)" || bad "L14n (rc=$RC err=$ERR)"
rv "$GL_WORK/l14a.md" retro-fx-spec --gate-log "$GL_WORK/no-such.jsonl" --defer-to-machine fx-spec#7
[[ $RC -eq 2 && "$ERR" == *"unreadable"* ]] && ok "L14o retro_of with a missing log: exit 2" || bad "L14o (rc=$RC err=$ERR)"

# L15 review round 2 (repro files copied verbatim from the reviewers into corpus/retro-r2-*.md).
# Measured red 2026-11-24 (git archive scratch copy, one edit each; list in the commit message): see the L15 labels.
R2="$CORPUS/retro-r2"
# L15d/e (root cause A): a machine block hidden behind `---x` (d) or behind U+2028 line breaks (e) is seen by the store reader but not
# by the block parser. The raw-text ban sees every line, so both are refused with or without a log.
for c in d e; do
  rv "$R2-$c.md" retro-fx-spec --gate-log "$REF_LOG"
  [[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L15$c retro-r2-$c.md: exit 1 forbidden_machine_keys (one view of the file)" || bad "L15$c (rc=$RC out=$OUT)"
  OUT="$(node "$TOOLS" retro validate "$R2-$c.md" 2>/dev/null)"; RC=$?
  [[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L15${c}2 the same without --gate-log: exit 1" || bad "L15${c}2 (rc=$RC out=$OUT)"
done
printf -- '---\r\ndate: 2026-11-24\r\nretro_of: fx-spec#7\r\n---\r\n\r\nx\r\n\r\n---\r\ndate: 2020-01-01\r\nkind: machine\r\ngates_fired: []\r\n---\r\n' > "$GL_WORK/l15crlf.md"
rv "$GL_WORK/l15crlf.md" retro-fx-spec --gate-log "$REF_LOG"
[[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L15f CRLF / lone-CR line ends are normalised before the ban: exit 1" || bad "L15f (rc=$RC out=$OUT)"
printf -- '---\rdate: 2026-11-24\rretro_of: fx-spec#7\r---\r\rx\r\r---\rdate: 2020-01-01\rkind: machine\r---\r' > "$GL_WORK/l15cr.md"
rv "$GL_WORK/l15cr.md" retro-fx-spec --gate-log "$REF_LOG"
[[ $RC -eq 1 && "$OUT" == *forbidden_machine_keys* ]] && ok "L15f2 lone CR line ends: exit 1" || bad "L15f2 (rc=$RC out=$OUT)"
# L15g (E): a broken log keeps exit 2 precedence over the forbidden-keys exit 1.
rv "$R2-d.md" retro-fx-spec --gate-log "$GL_WORK/tampered.jsonl"
[[ $RC -eq 2 && "$ERR" == *"not trustworthy"* ]] && ok "L15g forbidden keys + a chain-broken log: exit 2 (the log trust check comes first)" || bad "L15g (rc=$RC out=$OUT err=$ERR)"
rv "$R2-d.md" retro-fx-spec --gate-log "$GL_WORK/no-such.jsonl"
[[ $RC -eq 2 && "$ERR" == *"unreadable"* ]] && ok "L15g2 forbidden keys + a missing log: exit 2" || bad "L15g2 (rc=$RC err=$ERR)"
# L15 (root cause B): the flag is the only way to a skip. f.md = a1-pr-review standalone (retro_of pr-7#7), g.md = a1-fix style
# (fix-bug1#7, two scopes), h.md = the documented single-log command.
retro_ref "$GL_WORK/l15none.md" 'retro_of: fx-spec#7'
rv "$GL_WORK/l15none.md" retro-fx-spec --gate-log "$SPEC_LOG" --gate-log "$REF_LOG"
gl_check "L15h retro_of without --defer-to-machine, bound-looking names and both logs: exit 1 bad_retro_of + missing_blocking_fail" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")+"/"+("deferred" in j.gate_log)' "bad_retro_of,missing_blocking_fail/false"
rv "$R2-f.md" retro-pr-7 --gate-log "$REF_LOG"
gl_check "L15i f.md (retro_of pr-7#7, standalone a1-pr-review) without the flag: exit 1 bad_retro_of + missing_blocking_fail" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rv "$R2-f.md" retro-pr-7 --gate-log "$REF_LOG" --defer-to-machine pr-7#7
gl_check "L15i2 f.md even WITH --defer-to-machine pr-7#7 and a reservation by pr-7 (a pr-<n> spec is no feature): exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rv "$R2-g.md" retro-fix-bug1 --gate-log "$REF_REPO/.a1/phases/fix-bug1/gate-log.jsonl" --gate-log "$REF_LOG"
gl_check "L15j g.md (a1-fix style fix-bug1#7, two scopes, no flag): exit 1 bad_retro_of + missing_blocking_fail" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rv "$R2-g.md" retro-fix-bug1 --gate-log "$REF_REPO/.a1/phases/fix-bug1/gate-log.jsonl" --gate-log "$REF_LOG" --defer-to-machine fix-bug1#7
gl_check "L15j2 g.md WITH the flag but no code_scope reservation for fix-bug1: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rv "$R2-h.md" retro-fx-spec --gate-log "$REF_LOG" --defer-to-machine fx-spec#7
gl_check "L15k h.md (single-log command, the flag given): exit 1 bad_retro_of (both logs are required)" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
rvd "$R2-h.md" retro-fx-spec
gl_check "L15k2 h.md with both logs and the flag, reservation present: exit 0, deferred" 0 'j.gate_log.problems.length+"/"+JSON.stringify(j.gate_log.deferred.retro_of)' '0/["fx-spec#7"]'
rvd "$R2-h.md" retro-fx-spec fx-spec#8
gl_check "L15l flag fx-spec#8 does not equal the block's retro_of fx-spec#7: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
retro_ref "$GL_WORK/l15nores.md" 'retro_of: fx-nores#7'
rv "$GL_WORK/l15nores.md" retro-fx-nores --gate-log "$REF_REPO/.a1/phases/fx-nores/gate-log.jsonl" --gate-log "$REF_LOG" --defer-to-machine fx-nores#7
gl_check "L15m flag without a code_scope reservation of the spec (logs and names fine): exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
retro_ref "$GL_WORK/l15sym.md" 'retro_of: fx-sym#9'
rv "$GL_WORK/l15sym.md" retro-fx-sym --gate-log "$REF_REPO/.a1/phases/fx-sym/gate-log.jsonl" --gate-log "$REF_REPO/.a1/phases/pr-9/gate-log.jsonl" --defer-to-machine fx-sym#9
gl_check "L15n the pr-9 log is a symlink to the pr-7 log: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
retro_ref "$GL_WORK/l15sym10.md" 'retro_of: fx-sym#10'
rv "$GL_WORK/l15sym10.md" retro-fx-sym --gate-log "$REF_REPO/.a1/phases/fx-sym/gate-log.jsonl" --gate-log "$REF_REPO/.a1/phases/pr-10/gate-log.jsonl" --defer-to-machine fx-sym#10
gl_check "L15n2 the pr-10 phase dir is a symlink to pr-7: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
cp -r "$REF_REPO/.a1" "$GL_WORK/elsewhere-a1"
retro_ref "$GL_WORK/l15out.md" 'retro_of: fx-spec#7'
rv "$GL_WORK/l15out.md" retro-fx-spec --gate-log "$GL_WORK/elsewhere-a1/phases/fx-spec/gate-log.jsonl" --gate-log "$GL_WORK/elsewhere-a1/phases/pr-7/gate-log.jsonl" --defer-to-machine fx-spec#7
gl_check "L15o both logs are copies outside the repo root (right shape, wrong place): exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
for badflag in 'fx-spec' 'fx-spec#' '#7' 'fx-spec#07' 'a b#7'; do
  rvd "$GL_WORK/l14a.md" retro-fx-spec "$badflag"
  [[ $RC -eq 1 ]] && ok "L15p malformed flag '$badflag': exit 1" || bad "L15p '$badflag' (rc=$RC out=$OUT)"
done
# L15q (root cause C): the command of retro-prose.md, taken from the workflow file as written, is run against the fixture repo.
PROSE_WF="$REPO_ROOT/skills/a1-new-feature/workflows/retro-prose.md"
node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8");const bl=[...t.matchAll(/```bash\n([\s\S]*?)```/g)].map(m=>m[1]).filter(b=>/retro validate/.test(b));process.stdout.write(bl.length===1?bl[0]:"NBLOCKS="+bl.length)' "$PROSE_WF" > "$GL_WORK/prose-cmd.sh"
if grep -q '^NBLOCKS=' "$GL_WORK/prose-cmd.sh"; then bad "L15q retro-prose.md has not exactly one bash block with retro validate ($(cat "$GL_WORK/prose-cmd.sh"))"; else
  sed -e "s#<repo>#$REPO_ROOT#g" -e 's#<spec-id>#fx-spec#g' -e 's#<n>#7#g' "$GL_WORK/prose-cmd.sh" > "$GL_WORK/prose-cmd-run.sh"
  PROSE_OUT="$(cd "$REF_REPO" && RETRO_FILE="$R2-h.md" bash "$GL_WORK/prose-cmd-run.sh" 2>&1)"; PRC=$?
  [[ $PRC -eq 0 ]] && ok "L15q the retro validate block of retro-prose.md, run as written on h.md: exit 0" || bad "L15q (rc=$PRC out=$PROSE_OUT)"
  grep -q -- '--defer-to-machine' "$GL_WORK/prose-cmd.sh" && [[ "$(grep -o -- '--gate-log' "$GL_WORK/prose-cmd.sh" | wc -l)" -ge 2 ]] && ok "L15q2 the documented command names the flag and two --gate-log" || bad "L15q2"
fi

# L15r (review round 3): in a real git worktree only the PRIMARY checkout's reservations count; the worktree copy is a stale snapshot.
# Measured red with a mutant that reads the root's own file instead of the primary (primaryRoot() returns root): L15r1; with the
# worktree file ignored but the primary lookup off (holdsScope false): L15r2.
WT="$GL_WORK/ref-wt"
git -C "$REF_REPO" worktree add -q -b wt-r3 "$WT" HEAD || exit 1
mkdir -p "$WT/.a1"
for sp in fx-wt1 fx-wt2 pr-7; do gl_run "$WT" realpath-check run --phase "$sp" --diff-base HEAD~1 --project .; done
node -e 'const r=n=>({type:"code_scope",paths:["src/"],by:n,at:"2026-11-24T00:00:00.000Z",stage:"implement"});
  const w=require("fs").writeFileSync, [a,b,c]=process.argv.slice(1);
  w(a+"/.a1/reservations.json",JSON.stringify({reservations:[r("fx-wt1")]}));   // snapshot (worktree) has fx-wt1
  w(c+"/.a1/reservations.json",JSON.stringify({reservations:[r("fx-wt2")]}))    // primary has fx-wt2
  ' "$WT" x "$REF_REPO"
wt_rv() { # wt_rv <spec>: validate a retro_of <spec>#7 prose retro from inside the worktree
  retro_ref "$GL_WORK/l15wt-$1.md" "retro_of: $1#7"
  OUT="$(cd "$WT" && node "$TOOLS" retro validate "$GL_WORK/l15wt-$1.md" --gate-log "$WT/.a1/phases/$1/gate-log.jsonl" --gate-log "$WT/.a1/phases/pr-7/gate-log.jsonl" --defer-to-machine "$1#7" --enforced-since $SINCE --phase "retro-$1" 2>"$GL_WORK/err")"; RC=$?; ERR="$(cat "$GL_WORK/err")"
}
wt_rv fx-wt1
gl_check "L15r1 worktree: the entry is only in the worktree snapshot, not in the primary: exit 1 bad_retro_of" 1 'j.gate_log.problems.map(p=>p.rule).sort().join(",")' "bad_retro_of,missing_blocking_fail"
[[ "$OUT" == *"in the primary checkout"* ]] && ok "L15r1b the message names the primary checkout" || bad "L15r1b (out=$OUT)"
wt_rv fx-wt2
gl_check "L15r2 worktree: the entry is in the primary, not in the snapshot: exit 0, deferred" 0 'j.gate_log.problems.length+"/"+JSON.stringify(j.gate_log.deferred.retro_of)' '0/["fx-wt2#7"]'

printf '%s\n' "${results[@]}"
echo "----"
echo "a1-retro-validate: $pass passed, $fail failed"
[[ $fail -eq 0 ]] || exit 1
