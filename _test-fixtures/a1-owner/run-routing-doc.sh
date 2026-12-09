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
ROUTABLE="skills/a1-new-feature/workflows/01-discover.md skills/a1-new-feature/workflows/04-plan.md skills/a1-plan/workflows/04c-round-limit.md skills/a1-pr-review/workflows/02c-round-limit.md"
# 03-clarify.md and the Rene agent are golden-pinned (a1-kritis-profile allows insertions only), so they carry NO pointer
# of their own: both refer to the question relay in 01-discover.md Step 3, which carries it. They must stay byte-identical to base.
PINNED="skills/a1-new-feature/workflows/03-clarify.md agents/a1-rene-requirement-engineer.md"
# Pinned sha256 of both files at base d683f76 (computed once from `git show d683f76:<path> | sha256sum`). No git at test time:
# shallow CI clones and `git archive` shards have no history.
PINNED_SHA="skills/a1-new-feature/workflows/03-clarify.md|056fdfe87ad7b1dd5196f2fe99f3844b3d7e410befa5373161ea4f1c30f7d3ac
agents/a1-rene-requirement-engineer.md|495d02c491727dc18547cb7d3cfaba7ce4b484cff033c189cd74de02965ad6e9"
# portable sha256 of a file (sha256sum, else shasum -a 256); prints nothing when neither exists or the file is missing
sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" 2>/dev/null; else shasum -a 256 "$1" 2>/dev/null; fi | cut -d' ' -f1; }
# files whose queue relay text must stay: file|fixed string
RELAY="skills/a1-new-feature/workflows/01-discover.md|question relay
skills/a1-new-feature/workflows/03-clarify.md|return a numbered question queue and stop
skills/a1-new-feature/workflows/04-plan.md|return a numbered question queue instead of guessing"
CONSENT="skills/a1-plan/workflows/04b-xprov-review.md skills/a1-execute/workflows/02-execute.md"
CLASSES="consent|permit|waiver|allowlist|decline|request|classification|Vodafone|legal-red|reboot|customer data|money|public sending|classifier"
DOC_TOKENS="fail closed|main session|Tier-0|same-user|route=oskar|owner verify|owner withdraw|never an owner answer|24 h|60 min"
# Sentences, not tokens: each must stand in the doc verbatim (case-insensitive). A bare word like "other" or "exit 3" matches anywhere.
DOC_SENTENCES="\`busy\` is retried at most 3 times, about 5 s apart|a \`busy\` that outlasted its retries|\`already_used\` or \`busy\` is fine: the dialog follows anyway|A \`record:\` file can also come from the asking session: Oskar may name only a note that Robert wrote or confirmed himself|\`route=dialog\` with exit 3 means: use the dialog, no record|Free text from Oskar counts only as \`other\`|If you are unsure, pass \`--class excluded\`: the CLI then exits 4 \`dialog_only\` and you ask in the dialog|The classification is the session's duty|Oskar must refuse to relay these classes as well|\`no_answer_record\` means Oskar has not answered yet|Do not open a dialog and do not withdraw|run \`owner withdraw <qid>\` first"
# Lines the doc must NOT carry (a retired claim: the CLI does not recognise these classes by itself)
DOC_FORBIDDEN="exits 4 \`dialog_only\` for these"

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
    [[ "$(sha256_of "$root/$f")" == "$pat" ]] || { echo "pinned file changed: $f"; n=$((n + 1)); }
  done <<< "$PINNED_SHA"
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
  # sentences and retired claims: matched on the doc as ONE line (a sentence may wrap), fixed strings, case-insensitive
  local flat; flat="$(tr -s ' \n' '  ' < "$root/$DOC_REL")"
  IFS='|'
  for c in $DOC_SENTENCES; do
    grep -qiF -- "$c" <<< "$flat" || { echo "doc lacks sentence '$c'"; n=$((n + 1)); }
  done
  for c in $DOC_FORBIDDEN; do
    ! grep -qiF -- "$c" <<< "$flat" || { echo "doc still carries the retired claim '$c'"; n=$((n + 1)); }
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
  for f in $DOC_REL $ROUTABLE $CONSENT $PINNED; do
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

make_copy t7; printf 'x\n' >> "$t7/agents/a1-rene-requirement-engineer.md"
control "pinned Rene agent edited" "$t7" "pinned file changed: agents/a1-rene-requirement-engineer.md"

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

# sentence controls (review M2/m6): the class rule must carry the --class excluded instruction, not just the token
make_copy t13; sed 's/If you are unsure, pass `--class excluded`/If in doubt use the flag/' "$t13/$DOC_REL" > "$t13/doc.new"; mv "$t13/doc.new" "$t13/$DOC_REL"
control "the --class excluded instruction removed from doc" "$t13" "doc lacks sentence"

make_copy t8; printf '%s\n' '`owner ask` exits 4 `dialog_only` for these; ask in the dialog:' >> "$t8/$DOC_REL"
control "the retired exit-4 claim for the classes is back in doc" "$t8" "retired claim"

make_copy t9; sed 's/`--class excluded` stays/x/; s/If you are unsure, pass `--class excluded`/If you are unsure/' "$t9/$DOC_REL" > "$t9/doc.new"; mv "$t9/doc.new" "$t9/$DOC_REL"
printf '%s\n' 'pass `--class excluded` somewhere else' >> "$t9/$DOC_REL"
control "the bare token --class excluded elsewhere does not replace the sentence" "$t9" "doc lacks sentence"

make_copy t10; sed 's/Free text from Oskar counts only as `other`/Free text counts/' "$t10/$DOC_REL" > "$t10/doc.new"; mv "$t10/doc.new" "$t10/$DOC_REL"
printf '%s\n' 'another word: other' >> "$t10/$DOC_REL"
control "the word other elsewhere does not replace the free-text sentence" "$t10" "doc lacks sentence"

make_copy t11; sed 's/`route=dialog` with exit 3 means/the dialog route means/' "$t11/$DOC_REL" > "$t11/doc.new"; mv "$t11/doc.new" "$t11/$DOC_REL"
printf '%s\n' 'we call exit 3 elsewhere' >> "$t11/$DOC_REL"
control "the token exit 3 elsewhere does not replace the route sentence" "$t11" "doc lacks sentence"

make_copy t12; sed 's/`no_answer_record` means Oskar has not answered yet/the record is missing/' "$t12/$DOC_REL" > "$t12/doc.new"; mv "$t12/doc.new" "$t12/$DOC_REL"
control "the no_answer_record wait rule removed from doc" "$t12" "doc lacks sentence"

make_copy t14; sed 's/`busy` is retried at most 3 times, about 5 s apart/`busy` is retried until it works/' "$t14/$DOC_REL" > "$t14/doc.new"; mv "$t14/doc.new" "$t14/$DOC_REL"
control "the bounded busy retry removed from doc" "$t14" "doc lacks sentence"

make_copy t15; sed 's/A `record:` file can also come from the asking session/A record file is fine/' "$t15/$DOC_REL" > "$t15/doc.new"; mv "$t15/doc.new" "$t15/$DOC_REL"
printf '%s\n' 'record: files, Robert, session' >> "$t15/$DOC_REL"
control "the record-from-asking-session trust sentence removed from doc" "$t15" "doc lacks sentence"

make_copy t16; printf 'x\n' >> "$t16/skills/a1-new-feature/workflows/03-clarify.md"
control "pinned 03-clarify edited" "$t16" "pinned file changed: skills/a1-new-feature/workflows/03-clarify.md"

echo "routing-doc: pass=$pass fail=$fail"
[[ $fail -eq 0 ]]
