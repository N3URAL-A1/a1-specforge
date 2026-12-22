#!/usr/bin/env bash
# Smoke tests for the `fix` subcommand group in _shared/a1-tools.cjs.
# F-007 fixture — this group had ZERO fixture coverage before M10 Wave 15.
# Written against the CURRENT (pre-Wave-16) facade-resident code; this suite
# is the regression net for Wave 16's extraction of `fix` into lib/fix.cjs.
#
# Covers: next-suffix, update-status (valid + invalid), find-duplicates
# (no dupes / has dupes), integrity-check (bootstrap/clean/mismatch),
# init-postmortem, count-postmortems-since, update-promote-state,
# write-suggestion, plus mandatory hostile-input cases (path traversal,
# injection-shaped strings, oversized values) per CONVENTIONS.md.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"

pass=0
fail=0
results=()

assert() {
  local name="$1"
  local cond="$2"
  if [[ "$cond" == "1" ]]; then
    results+=("PASS  $name")
    pass=$((pass + 1))
  else
    results+=("FAIL  $name")
    fail=$((fail + 1))
  fi
}

assert_rc() {
  local name="$1" expected="$2" actual="$3" out="$4"
  if [[ "$actual" -ne "$expected" ]]; then
    results+=("FAIL  $name: expected exit $expected, got $actual")
    results+=("      output: $out")
    fail=$((fail + 1))
  else
    results+=("PASS  $name (exit $actual)")
    pass=$((pass + 1))
  fi
}

mk_workdir WORK work
VAULT="$WORK/vault"
mkdir -p "$VAULT"

. "$(dirname "${BASH_SOURCE[0]}")/cases/integrity.sh"

# ---------------------------------------------------------------------------
# next-suffix — happy-path numbering
# ---------------------------------------------------------------------------
run_next_suffix() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix next-suffix demo 2026-05-13 2>&1)
  exit_code=$?
  assert_rc "next-suffix first-of-day exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"suffix": ""'; then
    assert "next-suffix returns empty suffix for first bug of day" "1"
  else
    assert "next-suffix returns empty suffix for first bug of day" "0"
  fi

  # Create a bug file for that date, then next-suffix should return "-2"
  local fixes_dir="$VAULT/project/demo/fixes"
  mkdir -p "$fixes_dir"
  cat > "$fixes_dir/2026-05-13-login-crash.md" <<'EOF'
---
type: bug
status: reported
severity: major
---
# Login crash
EOF
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix next-suffix demo 2026-05-13 2>&1)
  exit_code=$?
  assert_rc "next-suffix second-of-day exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"suffix": "-2"'; then
    assert "next-suffix returns -2 when unsuffixed slot taken" "1"
  else
    assert "next-suffix returns -2 when unsuffixed slot taken" "0"
  fi

  # Invalid date format rejected
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix next-suffix demo not-a-date 2>&1)
  exit_code=$?
  assert_rc "next-suffix rejects invalid date" 1 "$exit_code" "$out"
}

# ---------------------------------------------------------------------------
# update-status — valid transition + invalid-status rejection
# ---------------------------------------------------------------------------
run_update_status() {
  local fixes_dir="$VAULT/project/demo/fixes"
  mkdir -p "$fixes_dir"
  cat > "$fixes_dir/2026-05-14-auth-bug.md" <<'EOF'
---
type: bug
status: reported
severity: major
---
# Auth bug
EOF
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status \
    "project/demo/fixes/2026-05-14-auth-bug.md" diagnosed 2>&1)
  exit_code=$?
  assert_rc "update-status valid transition exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"status": "diagnosed"'; then
    assert "update-status transitions to diagnosed" "1"
  else
    assert "update-status transitions to diagnosed" "0"
  fi
  if grep -q '^status: diagnosed$' "$fixes_dir/2026-05-14-auth-bug.md"; then
    assert "update-status persists new status to file" "1"
  else
    assert "update-status persists new status to file" "0"
  fi
  if grep -Eq '^\s*-\s*"?phase=diagnose' "$fixes_dir/2026-05-14-auth-bug.md"; then
    assert "update-status appends phase_history entry" "1"
  else
    assert "update-status appends phase_history entry" "0"
  fi

  # Invalid status rejected
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status \
    "project/demo/fixes/2026-05-14-auth-bug.md" bogus-status 2>&1)
  exit_code=$?
  assert_rc "update-status rejects invalid status" 1 "$exit_code" "$out"

  # Missing bug file
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status \
    "project/demo/fixes/does-not-exist.md" diagnosed 2>&1)
  exit_code=$?
  assert_rc "update-status rejects missing bug file" 1 "$exit_code" "$out"
}

# ---------------------------------------------------------------------------
# find-duplicates — no dupes / has dupes
# ---------------------------------------------------------------------------
run_find_duplicates() {
  local fixes_dir="$VAULT/project/demo/fixes"
  mkdir -p "$fixes_dir"
  cat > "$fixes_dir/2026-05-15-timeout-issue.md" <<'EOF'
---
type: bug
status: reported
severity: minor
title: "Timeout on checkout"
---
# Timeout on checkout page during payment processing
EOF
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix find-duplicates demo nonexistentword 2>&1)
  exit_code=$?
  assert_rc "find-duplicates no-match exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"matches": \[\]'; then
    assert "find-duplicates returns empty when no keyword hits" "1"
  else
    assert "find-duplicates returns empty when no keyword hits" "0"
  fi

  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix find-duplicates demo timeout checkout 2>&1)
  exit_code=$?
  assert_rc "find-duplicates match exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"hit_count": 2'; then
    assert "find-duplicates finds matching bug with 2 keyword hits" "1"
  else
    assert "find-duplicates finds matching bug with 2 keyword hits" "0"
  fi
}

# ---------------------------------------------------------------------------
# integrity-check — bootstrap (no lock) / clean state / corrupted (mismatch)
# ---------------------------------------------------------------------------
run_integrity_check() {
  local agents_dir="$WORK/agents"
  local skills_dir="$WORK/skills"
  mkdir -p "$agents_dir" "$skills_dir"
  cat > "$agents_dir/walter.md" <<'EOF'
# Walter agent
Original content.
EOF

  local out exit_code
  # First call: no lock file exists yet -> bootstrap.
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix integrity-check \
    --agents-dir "$agents_dir" --skills-dir "$skills_dir" 2>&1)
  exit_code=$?
  assert_rc "integrity-check bootstraps when no lock exists" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"status": "bootstrapped"'; then
    assert "integrity-check reports bootstrapped status" "1"
  else
    assert "integrity-check reports bootstrapped status" "0"
  fi

  # Second call: lock now exists, file unchanged -> clean/ok.
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix integrity-check \
    --agents-dir "$agents_dir" --skills-dir "$skills_dir" 2>&1)
  exit_code=$?
  assert_rc "integrity-check clean-state exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"status": "ok"'; then
    assert "integrity-check reports ok when unchanged" "1"
  else
    assert "integrity-check reports ok when unchanged" "0"
  fi

  # Mutate the file -> corrupted / mismatch detected.
  cat > "$agents_dir/walter.md" <<'EOF'
# Walter agent
Modified content — hash should now differ.
EOF
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix integrity-check \
    --agents-dir "$agents_dir" --skills-dir "$skills_dir" 2>&1)
  exit_code=$?
  assert_rc "integrity-check mismatch-detection exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"status": "mismatch"'; then
    assert "integrity-check detects corrupted/mismatched file" "1"
  else
    assert "integrity-check detects corrupted/mismatched file" "0"
  fi
  if printf '%s' "$out" | grep -q '"file": "walter.md"'; then
    assert "integrity-check names the mismatched file" "1"
  else
    assert "integrity-check names the mismatched file" "0"
  fi
}

# ---------------------------------------------------------------------------
# init-postmortem — creates the expected file under postmortemsDir
# ---------------------------------------------------------------------------
run_init_postmortem() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem \
    login-crash demo --date 2026-05-13 --severity major \
    --one-line-learning "Always validate session tokens" --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem exit=0" 0 "$exit_code" "$out"
  local expected_file="$VAULT/project/demo/postmortems/2026-05-13-login-crash.md"
  assert "init-postmortem creates expected file" "$([[ -f "$expected_file" ]] && echo 1 || echo 0)"
  if grep -q '^one_line_learning: "Always validate session tokens"$' "$expected_file" 2>/dev/null; then
    assert "init-postmortem writes one_line_learning to frontmatter" "1"
  else
    assert "init-postmortem writes one_line_learning to frontmatter" "0"
  fi
}

# ---------------------------------------------------------------------------
# init-postmortem — hostile slugs, date and flag values (Samuel MINOR-6,
# 2026-09-28). Red-making changes: (a) postmortemsDir joining the raw project
# slug again (traversal cases write under $WORK/escaped*); (b) dropping the
# date check (the --date case writes outside); (c) dropping the line-break
# check (the --severity case injects a second frontmatter key); (d) writing
# one_line_learning without escaping (the quote case breaks the frontmatter).
# ---------------------------------------------------------------------------
run_init_postmortem_hostile() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem bug-a "../../escaped" --date 2026-05-14 --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem traversal project slug rejected (exit=2)" 2 "$exit_code" "$out"
  assert "init-postmortem traversal project slug writes nothing outside the vault" \
    "$([[ -e "$WORK/escaped" || -e "$(dirname "$WORK")/escaped" ]] && echo 0 || echo 1)"

  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem "../escaped-bug" demo --date 2026-05-14 --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem traversal bug slug rejected (exit=2)" 2 "$exit_code" "$out"

  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem bug-b demo --date "../../../escaped-date/d" --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem non-date --date rejected (exit=1)" 1 "$exit_code" "$out"
  assert "init-postmortem bad --date writes nothing outside the vault" \
    "$([[ -e "$(dirname "$WORK")/escaped-date" || -e "$WORK/escaped-date" ]] && echo 0 || echo 1)"

  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem bug-c demo --date 2026-05-14 \
    --severity "$(printf 'major\ntype: injected')" --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem line break in a flag value rejected (exit=1)" 1 "$exit_code" "$out"
  assert "init-postmortem line-break case writes no file" \
    "$([[ -e "$VAULT/project/demo/postmortems/2026-05-14-bug-c.md" ]] && echo 0 || echo 1)"

  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem bug-d demo --date 2026-05-14 \
    --one-line-learning 'say "hi" and \ back' --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert_rc "init-postmortem quoted learning accepted (exit=0)" 0 "$exit_code" "$out"
  local f="$VAULT/project/demo/postmortems/2026-05-14-bug-d.md"
  # Checked with an independent YAML parser (PyYAML), as Obsidian reads it —
  # the repo's own parser is lenient and would accept the unescaped form too.
  if ! python3 -c 'import yaml' 2>/dev/null; then
    assert "init-postmortem quoted learning is valid YAML (PyYAML missing — skipped)" "1"
  elif python3 -c 'import sys,yaml; t=open(sys.argv[1]).read().split("---")[1]; sys.exit(0 if yaml.safe_load(t)["one_line_learning"]==sys.argv[2] else 1)' \
       "$f" 'say "hi" and \ back' 2>/dev/null; then
    assert "init-postmortem quoted learning round-trips through a YAML parser" "1"
  else
    assert "init-postmortem quoted learning round-trips through a YAML parser" "0"
  fi
}

# ---------------------------------------------------------------------------
# count-postmortems-since — date-boundary correctness
# ---------------------------------------------------------------------------
run_count_postmortems_since() {
  local out exit_code
  # Baseline: count since far future -> 0 (the postmortem file's mtime is now,
  # well before any future cutoff).
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix count-postmortems-since \
    --since "2099-01-01T00:00:00Z" 2>&1)
  exit_code=$?
  assert_rc "count-postmortems-since future-cutoff exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"count": 0'; then
    assert "count-postmortems-since returns 0 for a cutoff in the future" "1"
  else
    assert "count-postmortems-since returns 0 for a cutoff in the future" "0"
  fi

  # Since far past -> should include the postmortem written by run_init_postmortem.
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix count-postmortems-since \
    --since "2000-01-01T00:00:00Z" 2>&1)
  exit_code=$?
  assert_rc "count-postmortems-since past-cutoff exit=0" 0 "$exit_code" "$out"
  local count
  count=$(printf '%s' "$out" | grep -o '"count": [0-9]*' | grep -o '[0-9]*')
  if [[ "${count:-0}" -ge 1 ]]; then
    assert "count-postmortems-since finds >=1 postmortem since a past cutoff (got $count)" "1"
  else
    assert "count-postmortems-since finds >=1 postmortem since a past cutoff (got $count)" "0"
  fi

  # Invalid timestamp rejected.
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix count-postmortems-since \
    --since "not-a-timestamp" 2>&1)
  exit_code=$?
  assert_rc "count-postmortems-since rejects invalid timestamp" 1 "$exit_code" "$out"
}

# ---------------------------------------------------------------------------
# update-promote-state — state transition
# ---------------------------------------------------------------------------
run_update_promote_state() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-promote-state \
    --at "2026-05-16T10:00:00Z" 2>&1)
  exit_code=$?
  assert_rc "update-promote-state exit=0" 0 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"last_promote_at": "2026-05-16T10:00:00Z"'; then
    assert "update-promote-state records the given timestamp" "1"
  else
    assert "update-promote-state records the given timestamp" "0"
  fi
  local state_file="$VAULT/pattern/a1-learnings/_state/last_promote.json"
  assert "update-promote-state writes expected state file" "$([[ -f "$state_file" ]] && echo 1 || echo 0)"

  # Second call with a later timestamp -> state overwritten (transition).
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-promote-state \
    --at "2026-05-17T10:00:00Z" 2>&1)
  if grep -q '"last_promote_at": "2026-05-17T10:00:00Z"' "$state_file" 2>/dev/null; then
    assert "update-promote-state overwrites state on second transition" "1"
  else
    assert "update-promote-state overwrites state on second transition" "0"
  fi
}

# ---------------------------------------------------------------------------
# write-suggestion — creates suggestion file
# ---------------------------------------------------------------------------
run_write_suggestion() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix write-suggestion walter --kind check \
    --title "Always check null" --body "Add a null check before dereferencing." \
    --source-postmortem "project/demo/postmortems/2026-05-13-login-crash.md" \
    --skill "a1-fix" 2>&1)
  exit_code=$?
  assert_rc "write-suggestion exit=0" 0 "$exit_code" "$out"
  local suggestions_dir="$VAULT/pattern/a1-learnings/lessons/walter/_suggestions"
  assert "write-suggestion creates suggestions dir" "$([[ -d "$suggestions_dir" ]] && echo 1 || echo 0)"
  local file_count
  file_count=$(find "$suggestions_dir" -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
  assert "write-suggestion creates exactly one file" "$([[ "$file_count" == "1" ]] && echo 1 || echo 0)"
}

# write-suggestion escapes its scalars: a title with a double quote and a backslash sequence must parse
# back to exactly what was typed (review #147). Red-making change: write `title: "${title}"` unescaped again.
run_write_suggestion_escaping() {
  local out exit_code title='He said "hi" in C:\path\n' file parsed
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix write-suggestion escape-test --kind check \
    --title "$title" --body "b" \
    --source-postmortem 'pm "x" C:\dir\n' --skill 'C:\new\table' 2>&1)
  exit_code=$?
  assert_rc "write-suggestion escaping exit=0" 0 "$exit_code" "$out"
  file=$(find "$VAULT/pattern/a1-learnings/lessons/escape-test/_suggestions" -name '*.md' 2>/dev/null | head -1)
  parsed=$(node -e '
    const { parseFrontmatter } = require(process.argv[1] + "/_shared/lib/io-frontmatter.cjs");
    const fm = parseFrontmatter(require("fs").readFileSync(process.argv[2], "utf8")).fm;
    process.stdout.write(JSON.stringify([fm.title, fm.source_postmortem, fm.skill, fm.status, fm.type]));
  ' "$REPO_ROOT" "$file" 2>&1)
  assert "write-suggestion escaping round-trips title/source/skill" \
    "$([[ "$parsed" == '["He said \"hi\" in C:\\path\\n","pm \"x\" C:\\dir\\n","C:\\new\\table","pending","lesson-suggestion"]' ]] && echo 1 || echo 0)"
  [[ "$parsed" == \[* ]] || results+=("      parsed: $parsed")
}

# ---------------------------------------------------------------------------
# Hostile inputs (mandatory per CONVENTIONS.md)
# ---------------------------------------------------------------------------

# (a) Path traversal on a slug/id-shaped flag — fix list <project-slug>
run_hostile_path_traversal() {
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix list "../../etc/passwd" 2>&1)
  exit_code=$?
  # Expected since M12: deterministic loud rejection (exit 2, clear message)
  # from the central projectsPath() traversal guard — NOT a crash, NOT a
  # silent empty result, and NOT actual traversal into /etc.
  if printf '%s' "$out" | grep -q 'passwd:x:'; then
    assert "fix list path-traversal does not leak /etc/passwd contents" "0"
  else
    assert "fix list path-traversal does not leak /etc/passwd contents" "1"
  fi
  assert_rc "fix list path-traversal rejected loudly (exit=2, guard message)" 2 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q 'plain identifier without path separators'; then
    assert "fix list path-traversal rejection names the guard rule" "1"
  else
    assert "fix list path-traversal rejection names the guard rule" "0"
  fi

  # find-duplicates on a traversal-shaped project slug should behave the same
  # way (no crash, no traversal read of arbitrary system files).
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix find-duplicates "../../etc/passwd" root 2>&1)
  exit_code=$?
  if printf '%s' "$out" | grep -q 'passwd:x:'; then
    assert "fix find-duplicates path-traversal does not leak /etc/passwd" "0"
  else
    assert "fix find-duplicates path-traversal does not leak /etc/passwd" "1"
  fi
}

# (b) Injection-shaped input stored inertly (never executed)
run_hostile_injection() {
  local marker_file="$WORK/injection-marker-fix"
  rm -f "$marker_file"
  local payload='; touch '"$marker_file"' ; $(touch '"$marker_file"') `touch '"$marker_file"'`'
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix write-suggestion injection-test --kind check \
    --title "Injection test" --body "$payload" 2>&1)
  exit_code=$?
  assert_rc "write-suggestion accepts injection-shaped body (exit=0)" 0 "$exit_code" "$out"
  assert "injection payload never executed (no marker file created)" "$([[ ! -f "$marker_file" ]] && echo 1 || echo 0)"

  local suggestion_file
  suggestion_file=$(find "$VAULT/pattern/a1-learnings/lessons/injection-test/_suggestions" -name '*.md' 2>/dev/null | head -1)
  if [[ -n "${suggestion_file:-}" ]] && grep -qF '$(touch' "$suggestion_file" 2>/dev/null; then
    assert "injection payload stored inertly as literal text in suggestion file" "1"
  else
    assert "injection payload stored inertly as literal text in suggestion file" "0"
  fi

  # Injection-shaped bug-slug passed to init-postmortem must also be inert.
  rm -f "$marker_file"
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix init-postmortem \
    '$(touch '"$marker_file"')' demo2 --date 2026-05-18 --remedy-kind test --remedy-target "regression test" 2>&1)
  exit_code=$?
  assert "init-postmortem injection-shaped slug never executed (no marker file)" "$([[ ! -f "$marker_file" ]] && echo 1 || echo 0)"
}

# (c) Oversized value on a free-text flag (>=10000 chars) — write-suggestion --body
run_hostile_oversized() {
  local big_body
  big_body=$(printf 'A%.0s' $(seq 1 10000))
  local out exit_code
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix write-suggestion oversize-test --kind check \
    --title "Oversized body" --body "$big_body" 2>&1)
  exit_code=$?
  # Expected: handled gracefully — either exit 0 (accepted/written) or a clean
  # non-zero rejection. Must not hang and must not crash with a stack trace.
  if [[ "$exit_code" -eq 0 || "$exit_code" -eq 1 ]]; then
    assert "write-suggestion oversized body (10000 chars) handled gracefully (exit=$exit_code)" "1"
  else
    assert "write-suggestion oversized body (10000 chars) handled gracefully (exit=$exit_code)" "0"
  fi
  if printf '%s' "$out" | grep -qi "TypeError\|ReferenceError\|at Object\.<anonymous>"; then
    assert "write-suggestion oversized body does not produce an uncaught stack trace" "0"
  else
    assert "write-suggestion oversized body does not produce an uncaught stack trace" "1"
  fi
}

# ---------------------------------------------------------------------------
# class_query gate of update-status (spec 017 Wave 9, FR-027). The bug file is the
# real report frontmatter (copied for a1-fix-class-sweep, origin in its real/ORIGIN.md).
# Deep cases (malformed variants, class sweep) live in _test-fixtures/a1-fix-class-sweep/.
# ---------------------------------------------------------------------------
run_class_query_gate() {
  local fixes_dir="$VAULT/project/demo/fixes" real="$REPO_ROOT/_test-fixtures/a1-fix-class-sweep/real/bug-frontmatter.txt"
  local f="$fixes_dir/2026-10-03-real-report.md" out exit_code
  mkdir -p "$fixes_dir"
  { grep -v '^status:' "$real"; printf 'status: reported\n---\n\n# Bug\n'; } > "$f"
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status "$f" diagnosed --enforced-since 2026-01-01 2>&1)
  exit_code=$?
  assert_rc "update-status diagnosed without class_query exits 1" 1 "$exit_code" "$out"
  if printf '%s' "$out" | grep -q '"reason": "class_query_missing"'; then
    assert "update-status refusal names class_query_missing" "1"
  else
    assert "update-status refusal names class_query_missing" "0"
  fi
  if grep -q '^status: reported$' "$f"; then
    assert "refused update-status leaves the file at status: reported" "1"
  else
    assert "refused update-status leaves the file at status: reported" "0"
  fi
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status "$f" diagnosed 2>&1)
  exit_code=$?
  assert_rc "legacy bug file (dated before ENFORCED_SINCE) skips the class_query check" 0 "$exit_code" "$out"
  if grep -q '^status: diagnosed$' "$f"; then
    assert "legacy bug file reached status: diagnosed" "1"
  else
    assert "legacy bug file reached status: diagnosed" "0"
  fi
}

# ---------- spec 017 wave 12 (FR-006, FR-032): skills/a1-fix/workflows wiring ----------
# Measured red 2026-10-21 (git-archive snapshot, one line reverted, suite run):
#   04-verify.md: class-sweep flag renamed (--verify -> --check)  : call-site flags case
#   04-verify.md: --phase dropped from the realpath-check call      : --phase x3 case
#   04-verify.md: test-fidelity --diff-base -> --base               : --diff-base + flags cases (2 red)
#   02-diagnose.md: class-sweep --record block removed              : order + record-call cases (2 red)
#   00-preflight.md: --phase dropped from integrity-check           : preflight --phase case
# Blocks are read from the real workflow files; flags are checked against the real help text of each command.
run_wave12_wiring() {
  local wf="$REPO_ROOT/skills/a1-fix/workflows" out
  out=$(node -e '
    const fs=require("fs"), path=require("path");
    const wf=process.argv[1], lib=path.join(process.argv[2],"_shared","lib");
    const blocks=f=>{const t=fs.readFileSync(path.join(wf,f),"utf8");const o=[];const re=/^```bash\n([\s\S]*?)^```/gm;let m;
      while((m=re.exec(t))) o.push({text:m[1],pos:m.index,src:t});return o;};
    const v=blocks("04-verify.md"), d=blocks("02-diagnose.md"), p=blocks("00-preflight.md");
    const step1=v[0].src.indexOf("## Step 1");
    const pre=v.filter(b=>b.pos<step1);
    const kind=b=>/realpath-check run/.test(b.text)?"R":/test-fidelity/.test(b.text)?"T":/fix class-sweep --verify/.test(b.text)?"C":"?";
    const res=[];
    res.push(["verify step0 block count",pre.length===3]);
    res.push(["verify step0 order R,T,C",pre.map(kind).join("")==="RTC"]);
    res.push(["verify step0 before symptom question",step1>0&&v[0].src.indexOf("Does the symptom still occur")>step1]);
    res.push(["verify step0 explicit exit test x3",pre.filter(b=>/RC=\$\?/.test(b.text)&&/-ne 0/.test(b.text)&&/exit "\$RC"/.test(b.text)).length===3]);
    res.push(["verify step0 --phase fix-<bug-slug> x3",pre.filter(b=>/--phase fix-<bug-slug>/.test(b.text)).length===3]);
    res.push(["verify test-fidelity has --diff-base",pre.filter(b=>/test-fidelity --diff-base /.test(b.text)).length===1]);
    const fixed=v.findIndex(b=>/fix update-status[\s\S]*fixed/.test(b.text));
    res.push(["verify mark-fixed block stays, after step0",fixed>=3&&v[fixed].pos>pre[2].pos]);
    const dk=d.map(b=>/class-sweep --record/.test(b.text)?"S":/fix update-status/.test(b.text)?"U":"?").join("");
    res.push(["diagnose order: class-sweep --record before update-status",dk==="SU"]);
    const rec=d.filter(b=>/class-sweep --record/.test(b.text));
    res.push(["diagnose record call: exit test + --phase",rec.length===1&&/exit "\$RC"/.test(rec[0].text)&&/--phase fix-<bug-slug>/.test(rec[0].text)]);
    res.push(["diagnose update-status has no --phase (takes none)",d.filter(b=>/fix update-status/.test(b.text)&&/--phase/.test(b.text)).length===0]);
    res.push(["preflight: integrity-check (registry gate) passes --phase fix-<bug-slug>; code-scope check (not a registry gate, ignores the flag) passes none",p.filter(b=>/integrity-check/.test(b.text)&&/--phase fix-<bug-slug>/.test(b.text)).length===1&&p.filter(b=>/code-scope check/.test(b.text)&&!/--phase/.test(b.text)).length===1]);
    // real flags: every --flag at a call site must exist in that command real help text (+ --phase, stripped by the facade)
    const flagsOf=h=>new Set((h.match(/--[a-z][a-z-]*/g)||[]));
    const sweep=flagsOf(require(path.join(lib,"help-fix-sweep.cjs")).FIX_SWEEP_HELP);
    const fid=flagsOf(require(path.join(lib,"help-fidelity.cjs")).FIDELITY_HELP);
    const real=flagsOf(fs.readFileSync(path.join(lib,"help.cjs"),"utf8").split("a1-tools realpath-check run")[1].split("\n")[0]);
    const bad=[];
    const chk=(b,set)=>{for(const f of (b.text.match(/--[a-z][a-z-]*/g)||[])) if(f!=="--phase"&&!set.has(f)) bad.push(f);};
    for(const b of pre){chk(b,kind(b)==="R"?real:kind(b)==="T"?fid:sweep);}
    for(const b of rec) chk(b,sweep);
    res.push(["call-site flags exist in real help (bad="+bad.join(",")+")",bad.length===0&&real.size>=2&&sweep.size>=3&&fid.size>=1]);
    for(const [n,ok] of res) console.log((ok?"1 ":"0 ")+n);
  ' "$wf" "$REPO_ROOT" 2>&1)
  local line n=0
  while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    n=$((n + 1))
    assert "wave12 wiring: ${line:2}" "$([[ "${line:0:1}" == "1" ]] && echo 1 || echo 0)"
  done <<< "$out"
  assert "wave12 wiring: all 12 checks ran (count)" "$([[ "$n" -eq 12 ]] && echo 1 || echo 0)"
  local lint_rc
  node "$TOOLS" workflow lint --root "$REPO_ROOT" >/dev/null 2>&1; lint_rc=$?
  assert_rc "wave12 wiring: workflow lint on the real skills is clean" 0 "$lint_rc" ""
}

# ---------- spec 017 review round B (m4): template placeholders, frontmatter exception, mark-fixed exit check ----------
# Measured red 2026-10-21 (HEAD files before the fix): template without class_query/root_site -> m4 template + round-trip cases;
# 04-verify.md mark-fixed block without RC capture -> m4 exit-test case; SKILL.md rule without exception -> m4 exception case.
run_review_m4() {
  local tpl="$REPO_ROOT/skills/a1-fix/templates/bug-report-template.md" proj="$WORK/m4proj" out rc f
  assert "m4 template carries class_query: and root_site: placeholders" "$([[ "$(grep -c '^class_query:$' "$tpl")" == "1" && "$(grep -c '^root_site: ' "$tpl")" == "1" ]] && echo 1 || echo 0)"
  mkdir -p "$proj/src" "$VAULT/project/m4/fixes"
  printf 'const foo = 1;\n' > "$proj/src/a.txt"
  f="$VAULT/project/m4/fixes/2026-10-22-template-roundtrip.md"
  sed -e 's/<PROJECT_SLUG>/m4/g' -e 's/<BUG_SLUG>/template-roundtrip/' -e 's/<ONE_LINE_TITLE>/Template round trip/g' \
      -e 's/<blocker|major|minor|nit>/minor/' -e 's/<YYYY-MM-DDTHH:MM>/2026-10-22T10:00/' -e 's/<REPORTER>/fx/' -e 's/<repo-name>/demo/' \
      -e 's/<commit-hash-or-date-or-unknown>/unknown/' -e 's/<ISO_TIMESTAMP>/2026-10-22T10:00:00Z/' \
      -e 's/<extended regex[^>]*>/foo/' -e 's/<path scope[^>]*>/src\/*.txt/' -e 's/^root_site: .*/root_site: src\/a.txt:1/' "$tpl" > "$f"
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status "$f" diagnosed 2>&1); rc=$?
  assert_rc "m4 a bug file made from the template with the query filled in passes update-status diagnosed" 0 "$rc" "$out"
  sed -i.bak -e 's/^root_site: .*/root_site: <file>:<line>/' "$f" && rm -f "$f.bak"
  out=$(A1_VAULT_ROOT="$VAULT" node "$TOOLS" fix update-status "$f" fixing 2>&1); rc=$?
  assert_rc "m4 the unfilled root_site placeholder is refused (the template does not smuggle a pass)" 1 "$rc" "$out"
  local v="$REPO_ROOT/skills/a1-fix/workflows/04-verify.md"
  assert "m4 04-verify: the mark-fixed update-status block captures RC, tests it and names class_sweep_open" "$(node -e '
    const t=require("fs").readFileSync(process.argv[1],"utf8"); const re=/^```bash\n([\s\S]*?)^```/gm; let m, ok=0;
    while((m=re.exec(t))) if (/fix update-status[\s\S]*"<bug-path>" fixed/.test(m[1]) && /--verify-result "<verify_result_string>"; RC=\$\?/.test(m[1]) && /-ne 0/.test(m[1]) && /exit "\$RC"/.test(m[1]) && /class_sweep_open/.test(m[1])) ok++;
    process.stdout.write(ok===1?"1":"0")' "$v")"
  assert "m4 SKILL.md: the frontmatter rule names the class_query/root_site exception" "$(grep -A4 'Never edit bug-report frontmatter' "$REPO_ROOT/skills/a1-fix/SKILL.md" | grep -c 'class_query' | awk '{print ($1>=1)?1:0}')"
}

# ---------------------------------------------------------------------------
# Spec 028 FR-012: fix integrity-check --fix-id <date>-<bug-slug> (retro entry present in a1-fix.md)
# ---------------------------------------------------------------------------
run_fix_retro_entry() {
  local v="$WORK/retro-vault" out rc store
  store="$v/pattern/a1-learnings"
  mkdir -p "$store"
  printf -- '---\ndate: 2026-11-14\ntask: login-crash — fixed\nevidence: project/demo/postmortems/2026-11-14-login-crash.md; fix_commit abc1234\n---\n' > "$store/a1-fix.md"

  # present: red-making = the flag ignored (agent-hash path answers instead, no retro_entry key).
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-login-crash --phase fix-login-crash 2>/dev/null); rc=$?
  assert_rc "fix-id present: exit 0" 0 "$rc" "$out"
  assert "fix-id present: retro_entry present" "$(printf '%s' "$out" | grep -c '"retro_entry": "present"')"

  # missing: another slug is not carried by the store (negative control for the substring match).
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-other-bug --phase fix-other-bug 2>&1); rc=$?
  assert_rc "fix-id missing: exit 1" 1 "$rc" "$out"
  assert "fix-id missing: retro_entry missing" "$(printf '%s' "$out" | grep -c '"retro_entry": "missing"')"
  assert "fix-id missing: hint names workflows/04-verify.md Step 2b" "$(printf '%s' "$out" | grep -q 'write the retro via a1-fix workflows/04-verify.md Step 2b' && echo 1 || echo 0)"
  # same slug, other date: the stem includes the date, so this is missing too.
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-13-login-crash --phase fix-login-crash 2>/dev/null); rc=$?
  assert_rc "fix-id same slug other date: exit 1" 1 "$rc" "$out"

  # review round m1: the id must match with boundaries, a prefix of a longer id is missing.
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-login --phase fix-login 2>/dev/null); rc=$?
  assert_rc "fix-id prefix of a longer stored id (2026-11-14-login vs ...-login-crash): exit 1" 1 "$rc" "$out"
  assert "fix-id prefix: retro_entry missing" "$(printf '%s' "$out" | grep -c '"retro_entry": "missing"')"

  # no a1-fix.md at all: missing, exit 1.
  local v2="$WORK/retro-vault-empty"; mkdir -p "$v2/pattern/a1-learnings"
  out=$(A1_VAULT_ROOT="$v2" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-login-crash --phase fix-login-crash 2>/dev/null); rc=$?
  assert_rc "fix-id no store file: exit 1" 1 "$rc" "$out"

  # bad stems exit 2 through assertSafeSegment.
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id '../etc/passwd' --phase fix-x 2>&1); rc=$?
  assert_rc "fix-id traversal stem: exit 2" 2 "$rc" "$out"
  out=$(A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 'a/b' --phase fix-x 2>&1); rc=$?
  assert_rc "fix-id separator stem: exit 2" 2 "$rc" "$out"

  # writes nothing: no lock bootstrap, the vault tree is unchanged.
  local before after
  before=$(cd "$v" && find . -type f | sort | tr '\n' ' ')
  A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-login-crash --phase fix-login-crash >/dev/null 2>&1
  A1_VAULT_ROOT="$v" node "$TOOLS" fix integrity-check --fix-id 2026-11-14-other-bug --phase fix-other-bug >/dev/null 2>&1
  after=$(cd "$v" && find . -type f | sort | tr '\n' ' ')
  assert "fix-id writes nothing (no _canonical lock, no new file)" "$([[ "$before" == "$after" && ! -e "$store/_canonical/agents.lock.json" ]] && echo 1 || echo 0)"

  # skill text: Step 2b ends with the call line.
  local wf="$REPO_ROOT/skills/a1-fix/workflows/04-verify.md"
  assert "04-verify Step 2b carries the fix-id call line" "$(awk '/^### Step 2b/{on=1;next} /^### Step 3/{on=0} on' "$wf" | grep -c 'fix integrity-check --fix-id <date>-<bug-slug> --phase fix-<bug-slug>')"
}

# ---------------------------------------------------------------------------
# Spec 035 — suggestion kind (FR-009..FR-011, FR-020) and remedy breakdown (FR-016, CL1)
# ---------------------------------------------------------------------------
sugg_files() { find "$1/pattern/a1-learnings/lessons/$2/_suggestions" -name '*.md' 2>/dev/null | wc -l | tr -d ' '; }
fm_key() { node -e '
  const { parseFrontmatter } = require(process.argv[1] + "/_shared/lib/io-frontmatter.cjs");
  const fm = parseFrontmatter(require("fs").readFileSync(process.argv[2], "utf8")).fm;
  process.stdout.write(fm[process.argv[3]] === undefined ? "<absent>" : String(fm[process.argv[3]]));
' "$REPO_ROOT" "$1" "$2"; }

run_suggestion_kind() {
  local V="$WORK/vault-kind" out rc f dir
  mkdir -p "$V"
  # WS1: both kinds land in the frontmatter.
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind check --title "Add lint" --body b 2>&1); rc=$?
  assert_rc "WS1 kind check exit=0" 0 "$rc" "$out"
  f=$(find "$V/pattern/a1-learnings/lessons/walter/_suggestions" -name '*add-lint.md')
  assert "WS1 check file has kind: check" "$([[ "$(fm_key "$f" kind)" == check ]] && echo 1 || echo 0)"
  assert "WS1 check file has no no_check_reason (negative control)" "$([[ "$(fm_key "$f" no_check_reason)" == '<absent>' ]] && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind lesson --no-check-reason "judgment call" --title "Prose rule" --body b 2>&1); rc=$?
  assert_rc "WS1 kind lesson exit=0" 0 "$rc" "$out"
  f=$(find "$V/pattern/a1-learnings/lessons/walter/_suggestions" -name '*prose-rule.md')
  assert "WS1 lesson file has kind: lesson" "$([[ "$(fm_key "$f" kind)" == lesson ]] && echo 1 || echo 0)"
  assert "WS1 lesson file has no_check_reason" "$([[ "$(fm_key "$f" no_check_reason)" == 'judgment call' ]] && echo 1 || echo 0)"

  # WS2: lesson without / empty / blank reason -> exit 1, nothing new.
  local before after
  before=$(sugg_files "$V" walter)
  for variant in "none" "empty" "blank"; do
    case "$variant" in
      none)  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind lesson --title "L-$variant" 2>&1); rc=$? ;;
      empty) out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind lesson --no-check-reason "" --title "L-$variant" 2>&1); rc=$? ;;
      blank) out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind lesson --no-check-reason "   " --title "L-$variant" 2>&1); rc=$? ;;
    esac
    assert_rc "WS2 lesson with $variant reason is refused" 1 "$rc" "$out"
  done
  after=$(sugg_files "$V" walter)
  assert "WS2 refused lessons wrote no file" "$([[ "$before" == "$after" ]] && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion fresh-agent --kind lesson --title X 2>&1); rc=$?
  assert "WS2 refused lesson created no agent dir" "$([[ ! -d "$V/pattern/a1-learnings/lessons/fresh-agent" ]] && echo 1 || echo 0)"

  # WS3: missing / prose / unknown kind -> exit 1, nothing written.
  for variant in missing prose Check; do
    if [[ "$variant" == missing ]]; then
      out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --title "K-$variant" 2>&1); rc=$?
    else
      out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind "$variant" --title "K-$variant" 2>&1); rc=$?
    fi
    assert_rc "WS3 kind $variant is refused" 1 "$rc" "$out"
  done
  assert "WS3 refused kinds wrote no file" "$([[ "$(sugg_files "$V" walter)" == "$before" ]] && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind check --title "Bad" --body "x" --skill $'a\nkind: lesson' 2>&1); rc=$?
  assert_rc "WS3 line break in a flag value is refused" 1 "$rc" "$out"

  # WS4: a pre-merge suggestion without kind stays byte-identical and counts as lesson.
  dir="$V/pattern/a1-learnings/lessons/oldagent/_suggestions"
  mkdir -p "$dir"
  printf -- '---\ntype: lesson-suggestion\nagent: oldagent\ntitle: "Old"\nstatus: pending\ndate: 2026-05-01\n---\n\n# Old\n\nbody\n' > "$dir/2026-05-01-old.md"
  cp "$dir/2026-05-01-old.md" "$WORK/old-suggestion.copy"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion oldagent --kind check --title "New check" --body b 2>&1); rc=$?
  assert_rc "WS4 write next to a keyless suggestion exit=0" 0 "$rc" "$out"
  assert "WS4 keyless suggestion is byte-identical" "$(cmp -s "$dir/2026-05-01-old.md" "$WORK/old-suggestion.copy" && echo 1 || echo 0)"
  assert "WS4 pending_in_dir counts keyless as lesson and new as check" \
    "$(printf '%s' "$out" | tr -d ' \n' | grep -q '"pending_in_dir":{"check":1,"lesson":1}' && echo 1 || echo 0)"
  # WS4b: only pending counts; a file without a status key counts as pending; promoted/applied/other are skipped.
  printf -- '---\ntype: lesson-suggestion\nagent: oldagent\ntitle: "P"\nstatus: promoted\nkind: check\ndate: 2026-05-02\n---\n\n# P\n' > "$dir/2026-05-02-promoted.md"
  printf -- '---\ntype: lesson-suggestion\nagent: oldagent\ntitle: "A"\nstatus: applied\nkind: lesson\ndate: 2026-05-03\n---\n\n# A\n' > "$dir/2026-05-03-applied.md"
  printf -- '---\ntype: lesson-suggestion\nagent: oldagent\ntitle: "S"\nstatus: suggestion\nkind: check\ndate: 2026-05-04\n---\n\n# S\n' > "$dir/2026-05-04-other.md"
  printf -- '---\ntype: lesson-suggestion\nagent: oldagent\ntitle: "K"\nkind: check\ndate: 2026-05-05\n---\n\n# K\n' > "$dir/2026-05-05-nostatus.md"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion oldagent --kind check --title "Second check" --body b 2>&1); rc=$?
  assert_rc "WS4b write next to promoted/applied/statusless files exit=0" 0 "$rc" "$out"
  assert "WS4b pending_in_dir skips promoted/applied/other status, counts statusless as pending (check:3, lesson:1)" \
    "$(printf '%s' "$out" | tr -d ' \n' | grep -q '"pending_in_dir":{"check":3,"lesson":1}' && echo 1 || echo 0)"
  # WS5: --no-check-reason with --kind check warns on stderr, exits 0, writes no reason.
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion oldagent --kind check --title "Warned" --no-check-reason "ignored reason" --body b 2>&1 >/dev/null); rc=$?
  assert_rc "WS5 --no-check-reason with kind check exit=0" 0 "$rc" "$out"
  assert "WS5 stderr carries the ignored-reason warning" \
    "$([[ "$out" == *'fix write-suggestion: warning: --no-check-reason is ignored for kind check'* ]] && echo 1 || echo 0)"
  assert "WS5 the reason is not written" "$(grep -rq 'ignored reason' "$dir" && echo 0 || echo 1)"
}

run_count_remedy() {
  local V="$WORK/vault-remedy" out rc d
  d="$V/project/demo/postmortems"
  mkdir -p "$d"
  # CL1: byte copies of real legacy postmortems (no remedy key) plus one broken-frontmatter file.
  cp "$REPO_ROOT/_test-fixtures/a1-fix/corpus/legacy-postmortem.md" "$d/2026-07-12-legacy.md"
  printf -- '---\ntype: postmortem\nbug_slug: broken\nnever closed\n' > "$d/2026-07-13-broken.md"
  printf -- '---\ntype: postmortem\nbug_slug: backed\nremedy_kind: lint\nremedy_target: a lint rule\n---\n\n# x\n' > "$d/2026-07-14-backed.md"
  printf -- '---\ntype: postmortem\nbug_slug: none\nremedy_kind: none\nremedy_reason: judgment call\n---\n\n# x\n' > "$d/2026-07-15-none.md"
  printf -- '---\ntype: lesson\nbug_slug: other\nremedy_kind: lint\n---\n\n# x\n' > "$d/2026-07-16-other.md"
  # CL1h: the headless writer's own output (real init-postmortem call, as intent-steps writePostmortem does it).
  A1_VAULT_ROOT="$V" node -e '
    const { HEADLESS_REMEDY_REASON } = require(process.argv[1]);
    require(process.argv[2]).cmdFixInitPostmortem(["headless-bug", "demo", "--date", "2026-07-17", "--remedy-kind", "none", "--remedy-reason", HEADLESS_REMEDY_REASON]);
  ' "$REPO_ROOT/_shared/lib/intent-constants.cjs" "$REPO_ROOT/_shared/lib/fix.cjs" >/dev/null 2>&1
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix count-postmortems-since --since 2000-01-01T00:00:00Z 2>/dev/null); rc=$?
  assert_rc "CL1 count over legacy + broken + backed exit=0" 0 "$rc" "$out"
  local j
  j=$(printf '%s' "$out" | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.stdout.write([r.count, r.remedy.backed, r.remedy.none, r.remedy.unclassified, r.remedy.excluded, r.remedy.share, r.files.length, r.remedy.headless].join("|"));
  ' 2>&1)
  assert "CL1 count (6 files incl. headless) and breakdown 1 backed / 2 none (1 headless) / 2 unclassified / 1 excluded ($j)" \
    "$([[ "$j" == '6|1|2|2|1|1 of 5 (20%)|6|1' ]] && echo 1 || echo 0)"
  # empty vault -> 0 of 0
  out=$(A1_VAULT_ROOT="$WORK/vault-empty" node "$TOOLS" fix count-postmortems-since --since 2000-01-01T00:00:00Z 2>&1)
  assert "CL1 empty vault reports 0 of 0" "$(printf '%s' "$out" | grep -q '"share": "0 of 0"' && echo 1 || echo 0)"
}

# ---------------------------------------------------------------------------
# Spec 035 review round 1 (items 1, 2, 4, 5, 6)
# ---------------------------------------------------------------------------
run_review_round1() {
  local V="$WORK/vault-r1" out rc f dir body
  mkdir -p "$V"
  # R1-1: multi-line --body is free-form body text (regression vs main); a line break in --title stays refused.
  body=$'line one\nline two\n\n- item'
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind check --title "Multi body" --body "$body" 2>&1); rc=$?
  assert_rc "R1-1 multi-line --body accepted" 0 "$rc" "$out"
  f=$(find "$V/pattern/a1-learnings/lessons/walter/_suggestions" -name '*multi-body.md')
  assert "R1-1 multi-line body written to the body, frontmatter keys intact" \
    "$([[ -n "$f" ]] && grep -qx 'line two' "$f" && [[ "$(fm_key "$f" kind)" == check && "$(fm_key "$f" line)" == '<absent>' ]] && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind check --title $'T\nkind: lesson' --body b 2>&1); rc=$?
  assert_rc "R1-1 line break in --title still refused" 1 "$rc" "$out"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion walter --kind lesson --no-check-reason $'r\nx: y' --title "NCR" --body b 2>&1); rc=$?
  assert_rc "R1-1 line break in --no-check-reason still refused" 1 "$rc" "$out"

  # R1-2: scalar-looking remedy values must round-trip through the validator.
  local v
  for v in null '~' true false; do
    out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem "scal-$(printf '%s' "$v" | tr -c 'a-z' 'x')" r1 --date 2026-12-10 --remedy-kind lint --remedy-target "$v" 2>&1); rc=$?
    f=$(find "$V/project/r1/postmortems" -name "*scal-$(printf '%s' "$v" | tr -c 'a-z' 'x').md" 2>/dev/null)
    if [[ $rc -eq 0 && -n "$f" ]]; then
      out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix validate-postmortem "$f" 2>&1); rc=$?
      assert_rc "R1-2 init target '$v' wrote a file that validates" 0 "$rc" "$out"
      assert "R1-2 target '$v' reads back unchanged" "$([[ "$(fm_key "$f" remedy_target)" == "$v" ]] && echo 1 || echo 0)"
    else
      assert "R1-2 init target '$v' refused instead of writing a bad file" "$([[ $rc -ne 0 && -z "$f" ]] && echo 1 || echo 0)"
    fi
  done
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem scal-none r1 --date 2026-12-10 --remedy-kind none --remedy-reason null 2>&1); rc=$?
  f=$(find "$V/project/r1/postmortems" -name '*scal-none.md')
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix validate-postmortem "$f" 2>&1); rc=$?
  assert_rc "R1-2 reason 'null' file validates" 0 "$rc" "$out"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem scal-plain r1 --date 2026-12-10 --remedy-kind lint --remedy-target plain-text 2>&1)
  f=$(find "$V/project/r1/postmortems" -name '*scal-plain.md')
  assert "R1-2 negative control: a plain target stays unquoted" "$(grep -qx 'remedy_target: plain-text' "$f" && echo 1 || echo 0)"

  # R1-4: classifyRemedy counts only validated remedies as backed.
  dir="$V/project/cls/postmortems"; mkdir -p "$dir"
  printf -- '---\ntype: postmortem\nremedy_kind: prose\nremedy_target: x\n---\n' > "$dir/2026-12-10-prose.md"
  printf -- '---\ntype: postmortem\nremedy_kind: gate\n---\n' > "$dir/2026-12-10-gate-notarget.md"
  printf -- '---\ntype: postmortem\nremedy_kind: gate\nremedy_target: gate-nope\n---\n' > "$dir/2026-12-10-gate-unreg.md"
  printf -- '---\ntype: postmortem\nremedy_kind: lint\nremedy_target: a lint rule\n---\n' > "$dir/2026-12-10-ok.md"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix count-postmortems-since --since 2099-01-01T00:00:00Z 2>/dev/null)
  j=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix count-postmortems-since --since 2000-01-01T00:00:00Z 2>/dev/null | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const by = (n) => r.files.filter((f) => f.startsWith("cls/")).length;
    process.stdout.write([r.remedy.backed, by()].join("|"));')
  # backed in the whole vault: exactly the one valid lint file plus the valid init-written files of R1-2 (4 lint + 1 plain)
  assert "R1-4 prose kind and gate without/unregistered target are not backed (backed=$j)" "$([[ "$j" == '6|4' ]] && echo 1 || echo 0)"

  # R1-5: positional agent name and project slug.
  for v in $'bad\nkind: lesson' '../../x'; do
    out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion "$v" --kind check --title "Pos" --body b 2>&1); rc=$?
    assert "R1-5 write-suggestion agent '${v//$'\n'/\\n}' refused (exit $rc)" "$([[ $rc -ne 0 ]] && echo 1 || echo 0)"
    out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem pos-bug "$v" --date 2026-12-10 --remedy-kind lint --remedy-target t 2>&1); rc=$?
    assert "R1-5 init-postmortem project '${v//$'\n'/\\n}' refused (exit $rc)" "$([[ $rc -ne 0 ]] && echo 1 || echo 0)"
  done
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion $'bad\nagent' --kind check --title Pos --body b 2>&1); rc=$?
  assert_rc "R1-5 newline agent name exit=1" 1 "$rc" "$out"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem pos-bug $'bad\nproj' --date 2026-12-10 --remedy-kind lint --remedy-target t 2>&1); rc=$?
  assert_rc "R1-5 newline project slug exit=1" 1 "$rc" "$out"
  assert "R1-5 nothing created for refused positionals" \
    "$([[ -z "$(find "$V" \( -name 'pos-bug*' -o -name '*-pos.md' -o -name 'x' -o -name '*bad*' \) 2>/dev/null)" && ! -e "$V/pattern/x" && ! -e "$V/project/x" ]] && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix write-suggestion good-agent --kind check --title "Pos ok" --body b 2>&1); rc=$?
  assert_rc "R1-5 negative control: a plain agent name works" 0 "$rc" "$out"

  # R1-6: warnings for an ignored reason/target, exit stays 0.
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem warn-a r1 --date 2026-12-10 --remedy-kind lint --remedy-target t --remedy-reason ignored 2>&1 >/dev/null); rc=$?
  assert_rc "R1-6 reason with kind lint exit=0" 0 "$rc" "$out"
  assert "R1-6 reason with kind lint warns on stderr" "$(printf '%s' "$out" | grep -q 'warning: --remedy-reason is ignored' && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem warn-b r1 --date 2026-12-10 --remedy-kind none --remedy-reason r --remedy-target ignored 2>&1 >/dev/null); rc=$?
  assert "R1-6 target with kind none warns on stderr" "$(printf '%s' "$out" | grep -q 'warning: --remedy-target is ignored' && echo 1 || echo 0)"
  out=$(A1_VAULT_ROOT="$V" node "$TOOLS" fix init-postmortem warn-c r1 --date 2026-12-10 --remedy-kind lint --remedy-target t 2>&1 >/dev/null)
  assert "R1-6 negative control: no warning without the extra flag" "$(printf '%s' "$out" | grep -q 'warning' && echo 0 || echo 1)"
}

# ---------- run all ----------
run_next_suffix
run_update_status
run_class_query_gate
run_find_duplicates
run_integrity_check
run_integrity_cases
run_fix_retro_entry
run_init_postmortem
run_init_postmortem_hostile
run_count_postmortems_since
run_update_promote_state
run_write_suggestion
run_write_suggestion_escaping
run_suggestion_kind
run_count_remedy
run_review_round1
run_hostile_path_traversal
run_hostile_injection
run_hostile_oversized
run_wave12_wiring
run_review_m4

printf '\n--- a1-fix fixture results ---\n'
for r in "${results[@]}"; do printf '%s\n' "$r"; done
printf '\na1-fix: %d passed, %d failed\n' "$pass" "$fail"

[[ $fail -eq 0 ]]
