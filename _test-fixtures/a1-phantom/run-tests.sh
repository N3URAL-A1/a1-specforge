#!/usr/bin/env bash
# Fixture runner for `a1-tools phantom check`.
#
# Nested-repo bootstrap (deterministic, idempotent):
#   `git clone` NEVER transports nested `.git/` dirs — they are stripped and
#   gitlinks clone empty. So this runner never relies on any committed `.git/`
#   state. On every run it rebuilds each fixture's git history from the
#   committed file trees:
#     commit 1 = baseline (.baseline/ : plan + stub src `module.exports = {}`)
#     commit 2 = final impl (the real src that is tracked in the main tree)
#   `phantom check` diffs commit1..HEAD, so the implementation that landed in
#   commit 2 is exactly what the keyword matcher sees.
#
# The bootstrap runs unconditionally: missing-content is detected via FILE
# PRESENCE (test -f PLAN.md), never via `git rev-parse` — a failed rev-parse is
# the EXPECTED fresh-clone state, not an error. There is no "fail and list what
# to restore" branch.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"
FIX="$REPO_ROOT/_test-fixtures/a1-phantom"

DIRS=(clean phantoms no-code-tag)

# The bootstrap rewrites history and files of the fixture dirs: work on a copy below the suite root (no nested .git is copied).
mk_workdir FIXWORK a1-phantom-fix
for d in "${DIRS[@]}"; do
  mkdir -p "$FIXWORK/$d"
  (cd "$FIX/$d" && tar --exclude=.git -cf - .) | (cd "$FIXWORK/$d" && tar -xf -)
done
FIX="$FIXWORK"

bootstrap() {
  local dir="$1"
  # Content must be present in the working tree (carried by the main repo).
  if [[ ! -f "$dir/PLAN.md" ]]; then
    echo "MISSING CONTENT: $dir/PLAN.md not found — fixture content not carried by clone" >&2
    return 2
  fi
  # Rebuild history whenever the fixture has no OWN git repo. We must test the
  # nested `.git` directly: `git -C "$dir" log -1` would walk UP to the parent
  # repo and falsely succeed. A fresh `git clone` strips nested `.git/`, so its
  # absence is exactly the fresh-clone state the bootstrap exists to repair. We
  # also treat a `.git` that is not this dir's own toplevel as absent.
  local own_top
  own_top="$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null || true)"
  if [[ ! -d "$dir/.git" || "$own_top" != "$(cd "$dir" && pwd)" ]]; then
    [[ -e "$dir/.git" ]] && a1_fx_rm_tree "$dir/.git"
    git -C "$dir" init -q
    # commit 1: baseline (stubs) — copy .baseline/ over the real files.
    local saved
    mk_workdir saved saved
    cp -R "$dir/PLAN.md" "$dir/src" "$saved/" 2>/dev/null || true
    cp -R "$dir/.baseline/." "$dir/"
    git -C "$dir" add -A
    git -C "$dir" -c user.email=ci@test -c user.name=ci commit -qm 'init: plan and stubs'
    # restore final impl and commit 2.
    a1_fx_rm_tree "$dir/PLAN.md"; a1_fx_rm_tree "$dir/src"
    cp -R "$saved/." "$dir/"
    a1_fx_rm_tree "$saved"
    git -C "$dir" add -A
    git -C "$dir" -c user.email=ci@test -c user.name=ci commit -qm 'feat: implement plan tasks'
  fi
  return 0
}

# phantom check never exits non-zero (warning-level), so we assert on the JSON.
jget() { printf '%s' "$1" | grep -m1 "\"$2\"" | sed -E "s/.*\"$2\": *([0-9]+|\"[^\"]*\").*/\1/" | tr -d '"'; }

pass=0
fail=0
results=()

check_case() {
  local dir="$1" want_status="$2" want_phantoms="$3" want_skipped="$4"
  local out
  out="$(cd "$FIX" && node "$TOOLS" phantom check "$dir/PLAN.md" --repo-path "$dir" --format json 2>&1)"
  local status phantoms skipped
  status="$(jget "$out" status)"
  # count array entries by counting "reason"/"task" markers robustly
  phantoms="$(printf '%s' "$out" | grep -c '"reason"')"
  skipped="$(printf '%s' "$out" | grep -c '"line"')"
  # skipped counts docs_only entries; each has a "line" — but phantoms also have
  # "line". Derive skipped = total "line" minus phantom "line" occurrences.
  skipped=$(( skipped - phantoms ))

  if [[ "$status" == "$want_status" && "$phantoms" == "$want_phantoms" && "$skipped" == "$want_skipped" ]]; then
    results+=("PASS  $dir (status=$status phantoms=$phantoms skipped=$skipped)")
    pass=$((pass + 1))
  else
    results+=("FAIL  $dir want[status=$want_status phantoms=$want_phantoms skipped=$want_skipped] got[status=$status phantoms=$phantoms skipped=$skipped]")
    while IFS= read -r line; do results+=("        $line"); done <<< "$out"
    fail=$((fail + 1))
  fi
}

# Operate from the fixture root so relative $dir paths resolve regardless of
# the caller's cwd (the runner may be invoked from anywhere, incl. a clone).
cd "$FIX"

for d in "${DIRS[@]}"; do
  bootstrap "$d" || { echo "bootstrap failed for $d" >&2; exit 1; }
done

# Expectations (a1-phantom/SKILL.md check semantics):
#   clean/       — every completed code task has a diff match → clean, 0 phantoms.
#   phantoms/    — slack.js untouched + bullmq has no file → 2 phantoms.
#   no-code-tag/ — 2 tasks carry `# no-code` → SKIPPED (docs_only); the one code
#                  task (LAUNCH_FLAG) is implemented → clean, 0 phantoms, 2 skipped.
#                  (phantom check never exits non-zero; the `# no-code` tag WORKING
#                  is the assertion here, not a non-zero exit.)
check_case clean        clean           0 0
check_case phantoms     phantoms_found  2 0
check_case no-code-tag  clean           0 2

# ---------- spec 028 FR-010: no_input on zero completed tasks ----------
# Plans live in a temp git repo (never the fixture trees, whose bootstrap owns their history).
unset A1_VAULT_ROOT
mk_workdir PH_WORK ph_work
PH_REPO="$PH_WORK/repo"; mkdir -p "$PH_REPO/src"
git -C "$PH_REPO" init -q
echo 'module.exports = {};' > "$PH_REPO/src/a.js"
git -C "$PH_REPO" add -A
git -C "$PH_REPO" -c user.email=ci@test -c user.name=ci commit -qm init

ph_run() { # <plan-text> -> sets PH_OUT, PH_RC
  printf '%s' "$1" > "$PH_WORK/plan.md"
  PH_OUT="$(cd "$PH_WORK" && node "$TOOLS" phantom check "$PH_WORK/plan.md" --repo-path "$PH_REPO" --since HEAD --format "${2:-json}" --phase ph-028 2>/dev/null)"; PH_RC=$?
}
ph_field() { printf '%s' "$PH_OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];process.stdout.write(String(v))}catch(e){process.stdout.write("UNPARSEABLE")}})' "$1"; }
ph_assert() { # <label> <want> <got>
  if [[ "$2" == "$3" ]]; then results+=("PASS  $1 ($3)"); pass=$((pass + 1))
  else results+=("FAIL  $1 want=[$2] got=[$3]"); fail=$((fail + 1)); fi
}

# P1a — red-making: status staying `clean` at total_completed 0 (the vacuous pass).
ph_run $'# Plan\n\n- [ ] Add `login` handler\n'
ph_assert "P1a zero completed tasks: status no_input" no_input "$(ph_field status)"
ph_assert "P1a zero completed tasks: exit 0" 0 "$PH_RC"
ph_assert "P1a zero completed tasks: hint text" "plan has no completed tasks to check" "$(ph_field hint)"
ph_assert "P1a zero completed tasks: checked 0" 0 "$(ph_field checked)"
# P1b — empty plan.
ph_run ''
ph_assert "P1b empty plan: status no_input" no_input "$(ph_field status)"
ph_assert "P1b empty plan: exit 0" 0 "$PH_RC"
# P1c — human format prints Status and the hint.
ph_run $'# Plan\n\n- [ ] Add `login` handler\n' human
case "$PH_OUT" in *"Status: no_input"*"plan has no completed tasks to check"*) ph_assert "P1c human format names status and hint" yes yes;; *) ph_assert "P1c human format names status and hint" yes "no: $PH_OUT";; esac
# P2 negative control — completed tasks all tagged # no-code keep `clean`, checked 0.
ph_run $'- [x] Update release notes # no-code\n- [x] Send mail # no-code\n'
ph_assert "P2 all completed tasks no-code: status clean" clean "$(ph_field status)"
ph_assert "P2 all completed tasks no-code: checked 0" 0 "$(ph_field checked)"
# P3 edge — a `* [x]` plan: the unchanged parser counts it, so no no_input.
ph_run $'* [x] Add `module.exports` stub in `src/a.js`\n'
ph_assert "P3 star-bullet completed task: total_completed 1" 1 "$(ph_field total_completed)"
ph_assert "P3 star-bullet completed task: status is not no_input" no "$([[ "$(ph_field status)" == no_input ]] && echo yes || echo no)"
# P4 negative control — a clean plan with one checked task reports checked 1.
ph_run $'- [x] Add `module.exports` in `src/a.js`\n'
ph_assert "P4 one checked task reports checked 1" 1 "$(ph_field checked)"

printf '\n--- a1-phantom fixture results ---\n'
for r in "${results[@]}"; do printf '%s\n' "$r"; done
printf '\nTotal: %d passed, %d failed\n' "$pass" "$fail"

if [[ "$fail" -gt 0 ]]; then exit 1; fi
exit 0
