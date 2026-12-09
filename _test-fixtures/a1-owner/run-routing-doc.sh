#!/usr/bin/env bash
# Fixture suite: a1-owner routing doc (spec 040 FR-020, wave 7).
# Grep test: every routable workflow points to _shared/owner-question-routing.md and keeps its queue relay text,
# the two consent workflows carry the "dialog only" note, the doc names every dialog-only class, the fail-closed
# rule, the main-session step and the Tier-0 limit. Planted-defect controls prove each check can fail.
# Scratch only via lib/tmp.sh; no deletion by variable here.

set -u
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

DOC_REL="_shared/owner-question-routing.md"
POINTER="owner-question-routing.md"
# routable files (pointer + relay/ask text kept)
ROUTABLE="skills/a1-new-feature/workflows/01-discover.md skills/a1-new-feature/workflows/03-clarify.md skills/a1-new-feature/workflows/04-plan.md skills/a1-plan/workflows/04c-round-limit.md skills/a1-pr-review/workflows/02c-round-limit.md agents/a1-rene-requirement-engineer.md"
# files whose queue relay text must stay: file|fixed string
RELAY="skills/a1-new-feature/workflows/01-discover.md|question relay
skills/a1-new-feature/workflows/03-clarify.md|return a numbered question queue and stop
skills/a1-new-feature/workflows/04-plan.md|return a numbered question queue instead of guessing"
CONSENT="skills/a1-plan/workflows/04b-xprov-review.md skills/a1-execute/workflows/02-execute.md"
CLASSES="consent|permit|waiver|allowlist|decline|request|classification|Vodafone|legal-red|reboot|customer data|money|public sending|classifier"
DOC_TOKENS="fail closed|main session|Tier-0|same-user|route=oskar|exit 3|owner verify|owner withdraw|never an owner answer|other|24 h|60 min"

# check ROOT -> prints one line per defect; return 0 when none
check() {
  local root="$1" n=0 f c line pat
  [[ -f "$root/$DOC_REL" ]] || { echo "missing doc $DOC_REL"; return 1; }
  for f in $ROUTABLE; do
    grep -qF "$POINTER" "$root/$f" 2>/dev/null || { echo "no pointer in $f"; n=$((n + 1)); }
  done
  for f in $CONSENT; do
    grep -qF "$POINTER" "$root/$f" 2>/dev/null || { echo "no pointer in $f"; n=$((n + 1)); }
    grep -qF "dialog only" "$root/$f" 2>/dev/null || { echo "no 'dialog only' in $f"; n=$((n + 1)); }
  done
  while IFS='|' read -r f pat; do
    [[ -n "$f" ]] || continue
    grep -qF "$pat" "$root/$f" 2>/dev/null || { echo "relay text lost in $f"; n=$((n + 1)); }
  done <<< "$RELAY"
  local IFS_OLD="$IFS"; IFS='|'
  for c in $CLASSES; do
    grep -qiF "$c" "$root/$DOC_REL" || { echo "doc lacks class '$c'"; n=$((n + 1)); }
  done
  for c in $DOC_TOKENS; do
    grep -qiF "$c" "$root/$DOC_REL" || { echo "doc lacks '$c'"; n=$((n + 1)); }
  done
  IFS="$IFS_OLD"
  [[ "$n" -eq 0 ]]
}

pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }

# copy the checked files into a scratch root (control trees)
make_copy() { # make_copy VARNAME
  local root f
  mk_workdir root routing-doc-copy
  for f in $DOC_REL $ROUTABLE $CONSENT; do
    mkdir -p "$root/$(dirname "$f")"
    cp "$REPO_ROOT/$f" "$root/$f" 2>/dev/null || true
  done
  printf -v "$1" '%s' "$root"
}
# portable in-place edit: remove lines matching a fixed string
drop_lines() { # drop_lines FILE FIXED
  local tmp="$1.new"
  grep -vF "$2" "$1" > "$tmp"; mv "$tmp" "$1"
}

# real tree
out="$(check "$REPO_ROOT")"; rc=$?
if [[ $rc -eq 0 ]]; then ok "real tree passes"; else bad "real tree: $out"; fi

# controls: each planted defect must be reported
control() { # control NAME ROOT EXPECT_FRAGMENT
  local o; o="$(check "$2")"; local r=$?
  if [[ $r -ne 0 && "$o" == *"$3"* ]]; then ok "control: $1"; else bad "control $1 not detected (rc=$r out=$o)"; fi
}

make_copy t1; drop_lines "$t1/skills/a1-plan/workflows/04c-round-limit.md" "$POINTER"
control "pointer removed from 04c" "$t1" "no pointer in skills/a1-plan/workflows/04c-round-limit.md"

make_copy t2; drop_lines "$t2/skills/a1-execute/workflows/02-execute.md" "dialog only"
control "dialog-only note removed from 02-execute" "$t2" "no 'dialog only' in skills/a1-execute"

make_copy t3; drop_lines "$t3/skills/a1-new-feature/workflows/03-clarify.md" "return a numbered question queue and stop"
control "relay text removed from 03-clarify" "$t3" "relay text lost in skills/a1-new-feature/workflows/03-clarify.md"

make_copy t4; drop_lines "$t4/$DOC_REL" "fail closed"
control "fail-closed rule removed from doc" "$t4" "doc lacks 'fail closed'"

make_copy t5; drop_lines "$t5/$DOC_REL" "waiver"
control "dialog-only class removed from doc" "$t5" "doc lacks class 'waiver'"

make_copy t6; a1_fx_rm_tree "$t6/$DOC_REL"
control "doc missing" "$t6" "missing doc"

echo "routing-doc: pass=$pass fail=$fail"
[[ $fail -eq 0 ]]
