#!/usr/bin/env bash
# Fixture: vaultRoot() 3-tier fallback chain in _shared/a1-tools.cjs.
#
# Tiers:  env (A1_VAULT_ROOT) > repo-local (<git-root>/.a1/learnings) > legacy (~/N3URAL-Vault)
#         → hard-fail exit 2 outside a repo with no env and no legacy vault.
#
# Every case runs with a fresh fake HOME and (except Case A) unset A1_VAULT_ROOT,
# so the test never touches the real vault or the real repo.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

# Spec 010 Wave 4: every product writer mirrors docs/product into A1_VAULT_ROOT.
# A fixture must never reach the developer's real vault, and its expectations
# are the vault-free ones (SC-002) — so the suite runs without a vault root.
# Cases that need a vault set A1_VAULT_ROOT per call to a mktemp -d directory.
# A1_VAULT_WRITER_HOST (Wave 5) and A1_HOST_ID (Wave 10) are unset for the same reason.
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"
HERE="$REPO_ROOT/_test-fixtures/a1-vault-fallback"
SCAN_MD="$REPO_ROOT/skills/a1-progress/workflows/01-scan.md"
GOLDEN_COMMIT=475382a
# shellcheck source=golden/scenarios.sh
source "$HERE/golden/scenarios.sh"

pass=0
fail=0
results=()

ok()   { results+=("PASS  $1"); pass=$((pass + 1)); }
bad()  { results+=("FAIL  $1"); fail=$((fail + 1)); }

# ---------- Case A: env wins ----------
# A1_VAULT_ROOT set → path under the env dir, exit 0, stderr source: env.
caseA() {
  local home tmpvault out err rc
  mk_workdir home home
  mk_workdir tmpvault tmpvault
  out="$(cd "$REPO_ROOT" && env HOME="$home" A1_VAULT_ROOT="$tmpvault/vault" \
        node "$TOOLS" spec next-number demo 2>/tmp/a1vf.errA)"
  rc=$?
  err="$(cat /tmp/a1vf.errA)"
  if [[ $rc -eq 0 ]] \
     && printf '%s' "$out" | grep -q "$tmpvault/vault" \
     && printf '%s' "$err" | grep -q 'source: env'; then
    ok "A env wins (exit=$rc, source: env)"
  else
    bad "A env wins (exit=$rc)"; results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Case B: repo-local ----------
# unset env, cwd = fresh git repo → path under <repo>/.a1/learnings, source: repo-local.
caseB() {
  local home repo out err rc
  mk_workdir home home
  mk_workdir repo repo
  git -C "$repo" init -q
  out="$(cd "$repo" && env -u A1_VAULT_ROOT HOME="$home" \
        node "$TOOLS" spec next-number demo 2>/tmp/a1vf.errB)"
  rc=$?
  err="$(cat /tmp/a1vf.errB)"
  if [[ $rc -eq 0 ]] \
     && printf '%s' "$out" | grep -q "$repo/.a1/learnings" \
     && printf '%s' "$err" | grep -q 'source: repo-local' \
     && [[ -d "$repo/.a1/learnings" ]]; then
    ok "B repo-local (exit=$rc, source: repo-local, dir created)"
  else
    bad "B repo-local (exit=$rc)"; results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Case C: legacy ----------
# unset env, non-git cwd, ~/N3URAL-Vault exists → legacy + deprecation warning.
caseC() {
  local home nongit out err rc
  mk_workdir home home
  mk_workdir nongit nongit     # mktemp dirs are not git repos
  mkdir -p "$home/N3URAL-Vault"
  out="$(cd "$nongit" && env -u A1_VAULT_ROOT HOME="$home" \
        node "$TOOLS" spec next-number demo 2>/tmp/a1vf.errC)"
  rc=$?
  err="$(cat /tmp/a1vf.errC)"
  if [[ $rc -eq 0 ]] \
     && printf '%s' "$err" | grep -q 'Using legacy vault' \
     && printf '%s' "$err" | grep -q 'source: legacy'; then
    ok "C legacy (exit=$rc, deprecation warning)"
  else
    bad "C legacy (exit=$rc)"; results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Case D: repo-local auto-create + status ----------
# fresh git repo with NO .a1/ → exit 0, .a1/learnings created, both status lines.
caseD() {
  local home repo out err rc
  mk_workdir home home
  mk_workdir repo repo
  git -C "$repo" init -q
  [[ -e "$repo/.a1" ]] && a1_fx_rm_tree "$repo/.a1"
  out="$(cd "$repo" && env -u A1_VAULT_ROOT HOME="$home" \
        node "$TOOLS" spec next-number demo 2>/tmp/a1vf.errD)"
  rc=$?
  err="$(cat /tmp/a1vf.errD)"
  if [[ $rc -eq 0 ]] \
     && [[ -d "$repo/.a1/learnings" ]] \
     && printf '%s' "$err" | grep -q 'created .a1/learnings/' \
     && printf '%s' "$err" | grep -q 'source: repo-local'; then
    ok "D auto-create + status (exit=$rc)"
  else
    bad "D auto-create + status (exit=$rc)"; results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Case E: hard fail ----------
# unset env, non-git cwd, no legacy vault → exit 2, error names A1_VAULT_ROOT.
caseE() {
  local home nongit out err rc
  mk_workdir home home       # fresh HOME: no N3URAL-Vault
  mk_workdir nongit nongit
  out="$(cd "$nongit" && env -u A1_VAULT_ROOT HOME="$home" \
        node "$TOOLS" spec next-number demo 2>/tmp/a1vf.errE)"
  rc=$?
  err="$(cat /tmp/a1vf.errE)"
  if [[ $rc -eq 2 ]] && printf '%s' "$err" | grep -q 'A1_VAULT_ROOT'; then
    ok "E hard fail (exit=$rc, mentions A1_VAULT_ROOT)"
  else
    bad "E hard fail (exit=$rc)"; results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Case F: wiki subcommand proves the choke point ----------
# fresh git repo, unset env, run a wiki/-writing subcommand (fix write-suggestion)
# → write lands under <repo>/.a1/learnings/pattern/a1-learnings/..., exit 0, source: repo-local.
caseF() {
  local home repo out err rc wrote
  mk_workdir home home
  mk_workdir repo repo
  git -C "$repo" init -q
  out="$(cd "$repo" && env -u A1_VAULT_ROOT HOME="$home" \
        node "$TOOLS" fix write-suggestion demo-agent --kind lesson --no-check-reason "fixture" --title "Test" --body "b" 2>/tmp/a1vf.errF)"
  rc=$?
  err="$(cat /tmp/a1vf.errF)"
  wrote=""
  [[ -d "$repo/.a1/learnings/pattern/a1-learnings/lessons/demo-agent/_suggestions" ]] && wrote="yes"
  if [[ $rc -eq 0 ]] \
     && [[ -n "$wrote" ]] \
     && printf '%s' "$err" | grep -q 'source: repo-local'; then
    ok "F wiki subcommand choke point (exit=$rc, wrote under repo-local)"
  else
    bad "F wiki subcommand choke point (exit=$rc, wrote=$wrote)"
    results+=("      out: $out"); results+=("      err: $err")
  fi
}

# ---------- Cases G1-G3: vault-free goldens (spec 010 FR-037, SC-002) ----------
# The goldens under golden/ were captured from commit 475382a (the last commit
# before spec 010) by golden/capture.sh — never from this tree. Each case runs
# the same scenario with the CURRENT a1-tools.cjs, normalised identically, and
# cmp's stdout, stderr and the written-entry list (with content) against them.
# Red-making change, one per case:
#   G1  product stage: printing the vault_mirror key or any stderr line in the
#       inactive tier (SC-002).
#   G2  spec update-status (terminal, template-shaped spec, roadmap lists the
#       feature): any stderr line besides the one FR-031 "hint:" line, or any
#       file change besides the FR-030 body header (golden/spec-update-status
#       .allowed-diff lists exactly those two).
#   G2b spec update-status (non-terminal, no body header, no roadmap): resolving
#       the learnings root eagerly (creates .a1/learnings/, two stderr lines).
#   G3  analyze init: any new stderr line or written file in the inactive tier.
#   G4  checklist run --only 9,10 (Gate 4.5): evaluating check #11 although it
#       is not selected, or its roadmap lookup announcing `code roots:` on
#       stderr (review 010 M2; checklist.cjs `wants(11)` / `quiet: true`).
#   G4b checklist run (full): the same `code roots:` stderr line — the lookup
#       without `quiet: true`; any output change besides the check #11 entry
#       in golden/checklist-full.allowed-diff.
caseG() {
  local label="$1" name="$2" fn="$3" work ext diffs="" leak="" hdr
  # golden/<name>.allowed-diff lists the ONLY lines allowed to differ (G2:
  # FR-030 body header, FR-031 hint — documented SC-002 exception, team-lead
  # 2026-09-26). Everything else is still compared byte for byte.
  local allowed="$HERE/golden/$name.allowed-diff"
  mk_workdir work w8a-gcase; g_need_dir work "$work"
  hdr="$(head -n 1 "$HERE/golden/$name.out")"
  if [[ "$hdr" != *"commit $GOLDEN_COMMIT"* ]]; then
    bad "$label golden header does not name commit $GOLDEN_COMMIT: $hdr"; a1_fx_rm_tree "$work"; return
  fi
  "$fn" "$TOOLS" "$work/$name"
  leak="$(find "$G_HOME" -path '*project*' 2>/dev/null)"
  g_cleanup
  for ext in out err files; do
    tail -n +2 "$HERE/golden/$name.$ext" >"$work/golden.$ext"
    cp "$work/$name.$ext" "$work/current.$ext"
    if [[ -f "$allowed" ]] \
       && ! node "$HERE/golden/apply-allowed.cjs" "$allowed" "$ext" "$work/golden.$ext" "$work/$name.$ext" \
              "$work/golden.$ext" "$work/current.$ext" 2>"$work/allowed.err"; then
      diffs="$diffs $ext"; results+=("      $(cat "$work/allowed.err")"); continue
    fi
    if ! cmp -s "$work/golden.$ext" "$work/current.$ext"; then
      diffs="$diffs $ext"
      results+=("      --- $name.$ext: golden (475382a) vs current")
      while IFS= read -r l; do results+=("      $l"); done \
        < <(diff "$work/golden.$ext" "$work/current.$ext" | head -n 12)
    fi
  done
  a1_fx_rm_tree "$work"
  if [[ -z "$diffs" && -z "$leak" ]]; then
    if [[ -f "$allowed" ]]; then
      ok "$label golden $name (out, err, files byte-identical to $GOLDEN_COMMIT except the lines in golden/$name.allowed-diff; nothing under HOME)"
    else
      ok "$label golden $name (out, err, files byte-identical to $GOLDEN_COMMIT; nothing under HOME)"
    fi
  else
    bad "$label golden $name (differs:${diffs:- none}; HOME project paths: ${leak:-none})"
  fi
}

# ---------- Cases P1/P2: a1-progress "Vault cockpit" step (FR-022) ----------
# no-code artifact assertion: the bash block documented as step 7 of
# skills/a1-progress/workflows/01-scan.md is extracted and executed after
# <repo> is replaced by the repo root, as the model does with the Paths line.
vault_block() {
  awk '/^### 7\. Vault cockpit/{f=1} f&&/^```bash$/{b=1;next} b&&/^```$/{exit} b' "$SCAN_MD" | sed "s|<repo>|$REPO_ROOT|g"
}

# P1 inactive: env unset, fresh git repo → stdout exactly "vault: not configured",
# nothing written in the repo. Red: printing empty summary lines (or a
# "cannot run" line) instead of the not-configured line.
caseP1() {
  local home repo out block entries
  mk_workdir home w8a-p1home; g_need_dir home "$home"
  mk_workdir repo w8a-p1repo; g_need_dir repo "$repo"
  git -C "$repo" init -q
  block="$(vault_block)"
  out="$(cd "$repo" && env -u A1_VAULT_ROOT -u A1_VAULT_WRITER_HOST -u A1_HOST_ID HOME="$home" \
        bash -c "$block" 2>/dev/null)"
  entries="$(cd "$repo" && find . -mindepth 1 -path ./.git -prune -o -print)"
  if [[ -n "$block" && "$out" == "vault: not configured" && -z "$entries" ]]; then
    ok "P1 progress inactive prints exactly 'vault: not configured', writes nothing"
  else
    bad "P1 progress inactive"; results+=("      out: [$out]"); results+=("      written: [$entries]")
  fi
  a1_fx_rm_tree "$home"; a1_fx_rm_tree "$repo"
}

# P2 active: temp vault with one spec lacking type:, repo with an unsynced
# docs/product → the two summary lines with the real counts. Red: dropping a
# class from either line, or reading counts from the wrong JSON key.
caseP2() {
  local home repo vault out block expected
  mk_workdir home w8a-p2home; g_need_dir home "$home"
  mk_workdir repo w8a-p2repo; g_need_dir repo "$repo"
  mk_workdir vault w8a-p2vault; g_need_dir vault "$vault"
  git -C "$repo" init -q
  (cd "$repo" && env -u A1_VAULT_ROOT HOME="$home" node "$TOOLS" product init --project demo --title Demo >/dev/null 2>&1)
  mkdir -p "$vault/project/demo/spec"
  printf -- '---\nid: 001-x\nstatus: draft\n---\n\n# X\n' >"$vault/project/demo/spec/001-x.md"
  block="$(vault_block)"
  out="$(cd "$repo" && env -u A1_VAULT_WRITER_HOST -u A1_HOST_ID HOME="$home" A1_VAULT_ROOT="$vault" \
        bash -c "$block" 2>/dev/null)"
  expected="$(printf 'vault status: 3 missing, 0 stale, 0 extra, 0 conflict\nvault lint: 1 type_missing')"
  if [[ "$out" == "$expected" ]]; then
    ok "P2 progress active prints status + lint summary lines with measured counts"
  else
    bad "P2 progress active"; results+=("      out: [$out]"); results+=("      expected: [$expected]")
  fi
  a1_fx_rm_tree "$home"; a1_fx_rm_tree "$repo"; a1_fx_rm_tree "$vault"
}

# ---------- Case L1: no BSD-only shell idioms in the fixture suites ----------
# CI runs on ubuntu (GNU coreutils). `mktemp -d -t <name>` is a prefix on
# macOS but a template on GNU, which refuses it without trailing X's — that
# turned CI run 36229485863 red and, with the temp vars empty, ran the
# scenarios in the checkout (review 010 B1). Same class: `sed -i ''`,
# `stat -f`, BSD `date -j/-v`. Comment lines are ignored.
# Red-making change: putting `mktemp -d -t w8a-grepo` back into
# golden/scenarios.sh (or any such idiom into any suite script).
caseL1() {
  local hits re
  # The pattern is assembled from pieces so this very case does not match it.
  re="mk""temp[^#]*[[:space:]]-t([[:space:]]|\$)|mk""temp[^#]*[[:space:]]-[a-zA-Z]*t[[:space:]]+[^[:space:]-]+"
  re="$re|se""d -i ''|se""d -i \"\"|st""at -f |da""te -[jv] "
  hits="$(cd "$REPO_ROOT" && find _test-fixtures bin -name '*.sh' -type f -print0 \
    | xargs -0 grep -nE "$re" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' || true)"
  if [[ -z "$hits" ]]; then ok "L1 no BSD-only shell idioms in _test-fixtures/**/*.sh and bin/*.sh"
  else bad "L1 BSD-only shell idioms found"; while IFS= read -r l; do results+=("      $l"); done <<<"$hits"; fi
}

# ---------- Case L1b: no GNU-only shell idioms in the fixture suites ----------
# The mirror of L1. The development machine is macOS (BSD userland), so a suite that only
# runs on GNU coreutils breaks there while CI stays green: `timeout <n> <cmd>` (absent on
# macOS, rc=127), `sed -i <script>` (BSD takes the next word as the backup suffix: rc=1, file
# unchanged), `date -d <str>` and `stat -c <fmt>` (illegal option). The portable forms
# `sed -i.bak`, `sed -i ''`, `stat -f`, `date -j/-v` are not hit (L1 guards those as BSD-only).
# Three post-filters, each anchored on the WHOLE line, never on its first character:
# a whole-line comment (as L1), a whole-line string literal (an element of a data
# array), and prose naming a duration with its unit.
# Scans _test-fixtures/**/*.sh and bin/*.sh.
# Red-making change: putting `timeout 5 <cmd>`, `sed -i 's/a/b/' f`, `date -d yesterday` or
# `stat -c %s f` into any suite script. L1b-self is the matcher self-test: it must hit all
# planted bad lines and miss all planted good ones, so L1b cannot pass by matching nothing.
l1b_re() {
  # Assembled from pieces so this very file does not match.
  local pre='(^|[^_A-Za-z0-9-])' q="['\"]"
  local sedre="${pre}se""d([[:space:]]+-[a-zA-Z]+)*[[:space:]]+(-i|--in-place)[[:space:]]+([^[:space:]'\"]|${q}[^'\"[:space:]]|${q}${q}[^[:space:]])"
  # GNU sed accepts the Perl classes \s \w \d \b inside an expression;
  # BSD sed does not, so the substitution matches nothing and a mutation
  # built on it silently never applies (fix gnu-only-fixture-idioms).
  local sedcls="${pre}se""d([[:space:]]+-[a-zA-Z][a-zA-Z.]*)*[[:space:]]+${q}[^'\"]*\\\\[sSwWdDbB]"
  # Same permissive prefix as date/stat below: a restrictive leader list missed
  # `sudo`, `env X=1`, `command`, `xargs -0`, `{ ...; }`, a backtick and `eval '...'`
  # (all measured rc=127 on macOS, which has no timeout binary at all).
  # `[[:space:]=]` in the flag loop accepts `--kill-after=1`.
  local tmore="${pre}ti""meout[[:space:]]+(-[a-zA-Z-]+[[:space:]=]+)*[0-9]"
  printf '%s' "$sedre|$sedcls|$tmore|${pre}da""te[[:space:]]+-d[[:space:]]|${pre}st""at[[:space:]]+-c[[:space:]]"
}
l1b_filter() {
  # Two exemptions, both anchored on the WHOLE line, never on its first
  # character. A "starts with a quote" test would also drop a real invocation
  # inside a command substitution whose line opens with a quoted argument
  # (1378 lines under _test-fixtures have that shape) -- precisely the class
  # this case exists to catch. So: a whole-line comment, or a whole-line
  # string literal, i.e. an element of a data array such as
  # a1-xprov/parts/25-consent-hook.sh:539.
  local pos='^[^:]+:[0-9]+:[[:space:]]*'
  local com="${pos}#"
  local lit="${pos}\"[^\"]*\",?[[:space:]]*\$|${pos}'[^']*',?[[:space:]]*\$"
  # Prose, not an invocation: a duration with its unit ("ti''meout 2000 ms") and a
  # number closing a string ("... done ti''meout 0\""). Measured on the real tree:
  # 5 such lines, 0 real invocations, so this cannot mask the defect class.
  local prose="ti""meout[[:space:]]+[0-9]+[[:space:]]+(ms|s|sec|secs|seconds|minute|minutes)([[:space:],.)]|\$)"
  prose="$prose|ti""meout[[:space:]]+[0-9]+[\"']"
  grep -vE "$com" | grep -vE "$lit" | grep -vE "$prose" || true
}
caseL1b() {
  local re bad_planted good_planted hits n total
  re="$(l1b_re)"
  bad_planted='ti''meout 5 cmd
x=$(ti''meout 10 foo)
if ti''meout 3 foo; then :; fi
a && ti''meout -k 1 5 foo
se''d -i '"'"'s/a/b/'"'"' f
se''d -i -e s/a/b/ f
se''d -n -i "s/a/b/" f
da''te -d yesterday +%s
x=$(da''te -d "@1" +%F)
st''at -c %s f
x=$(st''at -c %Y f)
"$out" = "$(se''d -i '"'"'s/a/b/'"'"' f)" && echo ok
"$(ti''meout 5 node x)" > log
se''d -E '"'"'s/^(\\s*)x/\\1y/'"'"' f
se''d -i.bak "s/\\w+/y/" f
ti''meout --kill-after=1 5 foo
ti''meout -k=1 5 foo
{ ti''meout 5 foo; }
sudo ti''meout 5 foo
env FOO=1 ti''meout 5 foo
command ti''meout 5 foo
xargs -0 ti''meout 5 foo
eval '"'"'ti''meout 5 foo'"'"'
se''d --in-place '"'"'s/a/b/'"'"' f'
  good_planted='ok "L1b ... ti''meout 2000 ms ..."
'"'"'Bash(ti''meout *)'"'"'
se''d -i.bak '"'"'s/a/b/'"'"' f
se''d -i.tmp "s/a/b/" f
se''d -i '"''"' '"'"'s/a/b/'"'"' f
se''d -i "" "s/a/b/" f
st''at -f %z f
da''te -v-1d +%F
da''te -j -f %s 1 +%F
  # ti''meout 5 cmd in a comment
  "ti''meout 5 cmd:::M5",
  '"'"'se''d -i s/a/b/ f'"'"',
mytime''out 5 cmd
se''d -E '"'"'s/^([[:space:]]*)x/\\1y/'"'"' f
grep -E "\\s+" f
  ok "B4 ... ti''meout 2000 ms, grace 500 ms -> both gone"
if [[ "$x" == "yes none gone done ti''meout 0" ]]; then
se''d --in-place=.bak '"'"'s/a/b/'"'"' f'
  total="$(printf '%s\n' "$bad_planted" | grep -c '')"
  n="$(printf '%s\n' "$bad_planted" | grep -HnE --label=p "$re" | l1b_filter | grep -c '' || true)"
  if [[ "$n" -eq "$total" ]]; then ok "L1b-self matcher hits all $total planted GNU-only lines"
  else bad "L1b-self matcher hit $n of $total planted GNU-only lines"; fi
  total="$(printf '%s\n' "$good_planted" | grep -c '')"
  n="$(printf '%s\n' "$good_planted" | grep -HnE --label=p "$re" | l1b_filter | grep -c '' || true)"
  if [[ "$n" -eq 0 ]]; then ok "L1b-self matcher misses all $total portable/unrelated lines"
  else bad "L1b-self matcher hit $n of $total portable/unrelated lines (false positives)"; fi
  hits="$(cd "$REPO_ROOT" && find _test-fixtures bin -name '*.sh' -type f -print0 \
    | xargs -0 grep -nE "$re" | l1b_filter)"
  if [[ -z "$hits" ]]; then ok "L1b no GNU-only shell idioms in _test-fixtures/**/*.sh and bin/*.sh"
  else bad "L1b GNU-only shell idioms found (breaks on macOS; use portable forms)"; while IFS= read -r l; do results+=("      $l"); done <<<"$hits"; fi
}

# ---------- Case L2: no bare mktemp in the fixture suites (suite-tmpdir-leak) ----------
# macOS (BSD) `mktemp`, `mktemp -d` and `mktemp -t` WITHOUT a path template ignore
# $TMPDIR and write to the per-user temp dir; suites that redirect TMPDIR (a1-xprov)
# then leak every directory (15k per day, 2026-10-20). Every site must pass an explicit
# "${TMPDIR:-/tmp}/..." template, normally through `mk_workdir` / `mk_tmpfile` in
# _test-fixtures/lib/tmp.sh. Comment lines are ignored. Scans _test-fixtures/**/*.sh and bin/*.sh.
# Red-making change: putting one bare `mktemp -d` (or `mktemp`, `mktemp -t`) back into any
# suite script under _test-fixtures/**/*.sh. L2a is the matcher self-test: it must hit the
# planted bare lines and miss the templated ones, so L2b cannot pass by matching nothing.
l2_re() {
  # Assembled from pieces so this very file does not match. A bare invocation is mktemp followed
  # only by flags (-d, -t, --directory), then a terminator or a redirection; any path template
  # ("...XXXXXX") puts a word after the flags and so never matches.
  printf '%s' '(^|[^_A-Za-z0-9-])mk''temp([[:space:]]+-{1,2}[a-zA-Z-]+)*[[:space:]]*([0-9]*[<>&]|[)'"'"';|&`]|$)'
}
caseL2() {
  local re bad_planted good_planted hits n
  re="$(l2_re)"
  # a1-fx-lint: allow-data planted idioms, test data of the L2 matcher self-test, never run
  bad_planted='x="$(mk''temp -d)"
y=$(mk''temp)
z="$(mk''temp -d -t)"
mk''temp -d
u=$(mk''temp -d 2>/dev/null)
v=$(mk''temp -d > "$f")
w=$(mk''temp --directory)'
  # a1-fx-lint: allow-data planted idioms, test data of the L2 matcher self-test, never run
  good_planted='x="$(mk''temp -d "${TMPDIR:-/tmp}/a.XXXXXX")"
y="$(mk''temp "$R/f.XXXXXX")"
echo "mk''temp gave no directory"
w="$(g_mk''temp name)"
q="$(mk''temp -d "$R/y.XXXXXX" 2>/dev/null)"'
  n="$(printf '%s\n' "$bad_planted" | grep -cE "$re" || true)"
  if [[ "$n" -eq 7 ]]; then ok "L2a matcher hits all 7 planted bare mktemp lines"
  else bad "L2a matcher hit $n of 7 planted bare mktemp lines"; fi
  n="$(printf '%s\n' "$good_planted" | grep -cE "$re" || true)"
  if [[ "$n" -eq 0 ]]; then ok "L2a matcher misses the 5 templated/unrelated lines"
  else bad "L2a matcher hit $n templated/unrelated lines (false positives)"; fi
  hits="$(cd "$REPO_ROOT" && find _test-fixtures bin -name '*.sh' -type f -print0 \
    | xargs -0 grep -nE "$re" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' || true)"
  if [[ -z "$hits" ]]; then ok "L2b no bare mktemp in _test-fixtures/**/*.sh"
  else bad "L2b bare mktemp found (use mk_workdir / mk_tmpfile from _test-fixtures/lib/tmp.sh)"; while IFS= read -r l; do results+=("      $l"); done <<<"$hits"; fi
}

# ---------- Case L3: no `git -C` on an empty path in the fixture suites ----------
# `git -C ""` acts on the current directory: a fixture once committed an empty "planted commit" into the
# feature branch that way (an empty snapshot variable). This lint flags the statically empty forms
# (`git -C ""`, `git -C ''`, `git -C "${VAR:-}"`) outside comments; a deliberate demonstration of the hazard
# carries `l3-allow` on its line. A plain `git -C "$VAR"` (hundreds of sites) is not decidable here; use the
# guarded helper `git_in` (a1-xprov/run-tests.sh) where the variable can be empty.
# L3-self is the matcher self-test: it hits all planted bad lines and misses the good ones.
l3_re() {
  printf '%s' '(^|[^_A-Za-z0-9-])gi''t[[:space:]]+-C[[:space:]]+(""|'"''"'|"\$\{[A-Za-z_0-9]+:-\}")'
}
l3_filter() { grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' | grep -v 'l3-allow' || true; }
caseL3() {
  local re bad_planted good_planted hits n total
  re="$(l3_re)"
  bad_planted='gi''t -C "" status
x=$(gi''t -C "" rev-parse HEAD)
gi''t -C '"''"' commit -m x
( cd "$r" && gi''t -C "${SNAP:-}" log )'
  good_planted='gi''t -C "$WORK" status
gi''t -C "${SNAP:?}" log
gi''t -C . status
echo "# gi''t -C empty path"'
  total="$(printf '%s\n' "$bad_planted" | grep -c '')"
  n="$(printf '%s\n' "$bad_planted" | grep -HnE --label=p "$re" | l3_filter | grep -c '' || true)"
  if [[ "$n" -eq "$total" ]]; then ok "L3-self matcher hits all $total planted empty git -C lines"
  else bad "L3-self matcher hit $n of $total planted empty git -C lines"; fi
  total="$(printf '%s\n' "$good_planted" | grep -c '')"
  n="$(printf '%s\n' "$good_planted" | grep -HnE --label=p "$re" | l3_filter | grep -c '' || true)"
  if [[ "$n" -eq 0 ]]; then ok "L3-self matcher misses all $total guarded/unrelated lines"
  else bad "L3-self matcher hit $n of $total guarded/unrelated lines (false positives)"; fi
  hits="$(cd "$REPO_ROOT" && find _test-fixtures bin -name '*.sh' -type f -print0 \
    | xargs -0 grep -nE "$re" | l3_filter)"
  if [[ -z "$hits" ]]; then ok "L3 no git -C on an empty path in _test-fixtures/**/*.sh and bin/*.sh"
  else bad "L3 git -C on an empty path found (acts on the cwd; guard the variable or mark l3-allow)"; while IFS= read -r l; do results+=("      $l"); done <<<"$hits"; fi
}

caseA
caseB
caseC
caseD
caseE
caseF
caseG G1 product-stage run_product_stage
caseG G2 spec-update-status run_spec_update_status
caseG G2b spec-update-status-plain run_spec_update_status_plain
caseG G3 analyze-init run_analyze_init
caseG G4 checklist-gate run_checklist_gate
caseG G4b checklist-full run_checklist_full
caseP1
caseP2
caseL1
caseL1b
caseL2
caseL3

printf '\n--- a1-vault-fallback fixture results ---\n'
for r in "${results[@]}"; do printf '%s\n' "$r"; done
printf '\nTotal: %d passed, %d failed\n' "$pass" "$fail"

if [[ "$fail" -gt 0 ]]; then exit 1; fi
