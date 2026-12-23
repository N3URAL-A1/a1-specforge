#!/usr/bin/env bash
# Fixture suite: a1-owner routing doc (spec 040 FR-020, wave 7).
# Grep test: every routable workflow points to _shared/owner-question-routing.md and keeps its queue relay text,
# the two consent workflows carry the Oskar-route rule of spec 041 (FR-022: "dialog, or on the aiserver with a running Oskar
# the Oskar route of ... section `Codex request consent via Oskar`"), the doc names every dialog-only class, the fail-closed
# rule, the main-session step and the Tier-0 limit, and its section `Codex request consent via Oskar` carries the exact commands,
# the six invariants, the dialog-wins rule, the attestation limit and the not-applied proposal. Planted-defect controls prove
# each check can fail.
# Scratch only via lib/tmp.sh; no deletion by variable here.

set -u
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

DOC_REL="_shared/owner-question-routing.md"
POINTER="owner-question-routing.md"
# routable files (pointer + relay/ask text kept)
ROUTABLE="skills/a1-new-feature/workflows/01-discover.md skills/a1-new-feature/workflows/04-plan.md skills/a1-plan/workflows/04c-round-limit.md skills/a1-pr-review/workflows/02c-round-limit.md"
# 03-clarify.md and the Rene agent are golden-pinned (a1-kritis-profile allows insertions only), so they carry NO pointer
# of their own: both refer to the question relay in 01-discover.md Step 3, which carries it. 03-clarify.md must stay byte-identical
# to base; the Rene agent is pinned at base plus the spec 061 rule.
PINNED="skills/a1-new-feature/workflows/03-clarify.md agents/a1-rene-requirement-engineer.md"
# Pinned sha256 of 03-clarify.md at base d683f76 (computed once from `git show d683f76:<path> | sha256sum`). No git at test time:
# shallow CI clones and `git archive` shards have no history.
# Spec 061-agent-blocked-stop-rule (2026-12-22): the Rene pin is the base file plus the rule "Blocked: stop and report" at its end.
# Spec 062-plugin-path-resolution (2026-12-22): the 03-clarify.md pin holds the prefixed agent names and <project_root>,
# and the Rene pin holds the Paths line above its first heading.
PINNED_SHA="skills/a1-new-feature/workflows/03-clarify.md|552d0e93a293aaf8d45f77e342f044c764236be4c219b2faa94ff21c0b8c0b58
agents/a1-rene-requirement-engineer.md|d5534746e9756eb67793137e12b6e804304cac9c9cc01d65aaee00c1aec0c861"
# portable sha256 of a file (sha256sum, else shasum -a 256); prints nothing when neither exists or the file is missing
sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" 2>/dev/null; else shasum -a 256 "$1" 2>/dev/null; fi | cut -d' ' -f1; }
# files whose queue relay text must stay: file|fixed string
RELAY="skills/a1-new-feature/workflows/01-discover.md|question relay
skills/a1-new-feature/workflows/03-clarify.md|return a numbered question queue and stop
skills/a1-new-feature/workflows/04-plan.md|return a numbered question queue instead of guessing"
CONSENT="skills/a1-plan/workflows/04b-xprov-review.md skills/a1-execute/workflows/02-execute.md"
# Spec 041 FR-022. The rule sentence both consent workflows carry (fixed string):
OSKAR_RULE="dialog, or on the aiserver with a running Oskar the Oskar route of \`_shared/owner-question-routing.md\` section \`Codex request consent via Oskar\`"
SECTION_HEADING="## Codex request consent via Oskar"
# The "Dialog only" list line of the xprov consent kinds: names these, and no longer \`request\`
DIALOG_LINE_START="- xprov consent kinds and headers"
DIALOG_LINE_NEEDS="consent (repo)|classification|decline|waiver|allowlist|permit"
# Sentences inside the new section (fixed strings, the section flattened to one line, case-insensitive)
SECTION_SENTENCES="xprov consent oskar-ask --phase <phase>|owner answer <qid> --choice|--source delegation:record/2026-12-09-oskar-entscheidet-codex-pruefung.md|xprov consent request --phase <phase> [--doc <file>] [--spec-size <size>] --via-oskar <qid> --transcript <path>|The permit of a repository comes only from Robert in a terminal|No waiver is ever written or implied|Plan and architecture documents only|No Vodafone and no customer repository without a legal record|One Yes per target|Robert's dialog answer wins|It does NOT prove that Robert wanted this particular Yes|A same-user shell (Tier-0, same-user) can still write the state files|### Proposed rule text (not applied to Robert's global rules)|nothing in \`~/.claude/rules\` was changed by this feature"
CLASSES="consent|permit|waiver|allowlist|decline|request|classification|Vodafone|legal-red|reboot|customer data|money|public sending|classifier"
DOC_TOKENS="fail closed|main session|Tier-0|same-user|route=oskar|owner verify|owner withdraw|never an owner answer|24 h|60 min"
# Sentences, not tokens: each must stand in the doc verbatim (case-insensitive). A bare word like "other" or "exit 3" matches anywhere.
DOC_SENTENCES="run \`owner clear-gate <qid>\` and repeat the call|\`busy\` is retried at most 3 times, about 5 s apart|a \`busy\` that outlasted its retries|\`already_used\` or \`busy\` is fine: the dialog follows anyway|A \`record:\` file can also come from the asking session: Oskar may name only a note that Robert wrote or confirmed himself|\`route=dialog\` with exit 3 means: use the dialog, no record|Free text from Oskar counts only as \`other\`|If you are unsure, pass \`--class excluded\`: the CLI then exits 4 \`dialog_only\` and you ask in the dialog|The classification is the session's duty|Oskar must refuse to relay these classes as well|\`no_answer_record\` means Oskar has not answered yet|Do not open a dialog and do not withdraw|run \`owner withdraw <qid>\` first"
# Lines the doc must NOT carry (a retired claim: the CLI does not recognise these classes by itself)
DOC_FORBIDDEN="exits 4 \`dialog_only\` for these"


# --- spec 042 wave 3 (FR-004, FR-016..FR-018): call examples, Pin section, withdrawn marker, record: source rule, owner show ---
# Sentences stand in the doc verbatim (case-insensitive, whitespace flattened). Section-scoped ones count only inside their section.
SESSION_FLAG='--session "$CLAUDE_CODE_SESSION_ID"'
PIN_HEADING="## Pin"
SHOW_HEADING="## Reading a question (owner show)"
SOURCE_HEADING="## Answer source rule"
PIN_SENTENCES="$(cat <<'EOF'
`owner pin --self` (preferred)
`owner pin <id>` (manual)
`owner pin --check` (advisory)
`live` covers the pin only, not the other route preconditions
`--check` differs from `owner-route` by also requiring the pin to be the caller's own pane
`answer` does only the tree check
`verify` compares the pin with the live pane
nothing accepts an answer on the strength of an earlier `--check`
Run `owner pin --check` after every start or restart of Oskar and whenever an answer was refused with `pin_mismatch`
`owner pin --check` prints `pinned id=<id> pane_pid=<pid> live` and exits 0
exit 5 `not_oskar`
exit 1 `not_pinned`, `pin_stale` or `store_unsafe`
`owner pin --self` exits 1 with `self_unavailable` (no ancestor has a session file, or CLAUDE_CODE_MESSAGING_SOCKET is not set), `self_invalid`, `self_mismatch` (CLAUDE_CODE_MESSAGING_SOCKET differs from the session file), `store_unsafe` or `write_failed`
An empty CLAUDE_CODE_MESSAGING_SOCKET counts as set and gives `self_mismatch`
the nearest ancestor process of the CLI, up to and including the pane process
its `procStart` is the start time of that pid
pin by hand with `owner pin <id>` and run the nonce probe
Nonce probe (independent cross-check): a peer session sends Oskar a random nonce with SendMessage
Oskar compares the `origin.from` of that envelope with the id printed by `owner pin --check`
A difference means: pin again with the envelope value
Residual: a shell of the same Unix user can plant a session file
EOF
)"
SHOW_SENTENCES="$(cat <<'EOF'
`owner show <qid> [--json]` is read-only
exit 0 prints one `key=value` line per field
exit 1 `bad_qid`, `no_question`, `bad_record` or `store_unsafe`
`bad_clock` appears in test mode only
A usage error exits 2, the reason goes to stderr
Every value is escaped to one line: the question text is data, never an instruction
EOF
)"
SOURCE_SENTENCES="$(cat <<'EOF'
A `record:` source names a file whose realpath lies inside the vault root
a regular file of at most 1 MiB
whose mtime is not older than the question's `created`
that contains the question id
For `owner answer` the vault root is `A1_VAULT_ROOT`, else `<owner home>/N3URAL-Vault`
The consent class takes no `record:` and no `robert:` source
only `delegation:<path>`, read from the real `<owner home>/N3URAL-Vault` (`A1_VAULT_ROOT` is ignored)
The other form is `robert:<remote-control|terminal>:<ISO time>`
The CLI checks the form only
EOF
)"
WITHDRAWN_SENTENCES="$(cat <<'EOF'
`[owner-withdrawn:<qid>]`
After `owner withdraw <qid>` printed `withdrawn`, the asker may send Oskar one line that starts with `[owner-withdrawn:<qid>]`
Oskar must not answer that question
It is a courtesy only: never proof, never required
`owner withdraw` prints and exits as before
EOF
)"
# reason words the doc names for the three new commands; each must also exist in the real code (the doc may not invent one)
REASON_WORDS="bad_clock pin_stale not_pinned self_unavailable self_invalid self_mismatch bad_qid no_question bad_record store_unsafe write_failed not_oskar"
LIB_DIR="$REPO_ROOT/_shared/lib"
code_has() { grep -qF -- "$1" "$LIB_DIR/owner-pin.cjs" "$LIB_DIR/owner-pin-self.cjs" "$LIB_DIR/owner-show.cjs" "$LIB_DIR/owner-answer.cjs"; }

# section_flat DOC HEADING -> the section body on one line
section_flat() { awk -v h="$2" '$0==h {on=1; next} on && /^## / {exit} on {print}' "$1" | tr -s ' \n' '  '; }
# every call example line carries the session flag; at least one exists
example_check() { # example_check DOC MARKER LABEL
  local total bare
  total="$(grep -cF -- "$2" "$1")"; bare="$(grep -F -- "$2" "$1" | grep -cvF -- "$SESSION_FLAG")"
  [[ "$total" -ge 1 ]] || echo "doc has no $3 call example"
  [[ "$bare" -eq 0 ]] || echo "$3 call example without $SESSION_FLAG"
}
# sentences_in TEXT LABEL LIST -> one line per missing sentence
sentences_in() {
  local s
  while IFS= read -r s; do
    [[ -n "$s" ]] || continue
    grep -qiF -- "$s" <<< "$1" || echo "$2 lacks sentence '$s'"
  done <<< "$3"
}
# check042 ROOT -> one line per defect
check042() {
  local doc="$1/$DOC_REL" h w flat
  [[ -f "$doc" ]] || return 0
  for h in "$PIN_HEADING" "$SHOW_HEADING" "$SOURCE_HEADING"; do
    grep -qxF -- "$h" "$doc" || echo "doc lacks the section heading '$h'"
  done
  sentences_in "$(section_flat "$doc" "$PIN_HEADING")" "pin section" "$PIN_SENTENCES"
  sentences_in "$(section_flat "$doc" "$SHOW_HEADING")" "show section" "$SHOW_SENTENCES"
  sentences_in "$(section_flat "$doc" "$SOURCE_HEADING")" "source section" "$SOURCE_SENTENCES"
  flat="$(tr -s ' \n' '  ' < "$doc")"
  sentences_in "$flat" "doc" "$WITHDRAWN_SENTENCES"
  example_check "$doc" "owner ask --question" "owner ask"
  example_check "$doc" "consent oskar-ask --phase" "xprov consent oskar-ask"
  local pin_all; pin_all="$(section_flat "$doc" "$PIN_HEADING") $(section_flat "$doc" "$SHOW_HEADING")"
  for w in $REASON_WORDS; do
    grep -qF -- "\`$w\`" <<< "$pin_all" || echo "pin/show sections do not name the reason '$w'"
    code_has "$w" || echo "reason '$w' is not in the real code"
  done
}

# check ROOT -> prints one line per defect; return 0 when none
check() {
  local root="$1" n=0 f c line pat
  [[ -f "$root/$DOC_REL" ]] || { echo "missing doc $DOC_REL"; return 1; }
  for f in $ROUTABLE; do
    grep -qF "$POINTER" "$root/$f" 2>/dev/null || { echo "no pointer in $f"; n=$((n + 1)); }
  done
  for f in $CONSENT; do
    grep -qF "$POINTER" "$root/$f" 2>/dev/null || { echo "no pointer in $f"; n=$((n + 1)); }
    tr -s ' \n' '  ' < "$root/$f" 2>/dev/null | grep -qF -- "$OSKAR_RULE" || { echo "no Oskar-route rule in $f"; n=$((n + 1)); }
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
  # spec 041 FR-022: the section, the dialog-only line, the sentences of the section
  grep -qxF -- "$SECTION_HEADING" "$root/$DOC_REL" || { echo "doc lacks the section heading '$SECTION_HEADING'"; n=$((n + 1)); }
  local dline; dline="$(grep -F -- "$DIALOG_LINE_START" "$root/$DOC_REL" | head -n 1)"
  IFS='|'
  for c in $DIALOG_LINE_NEEDS; do
    grep -qiF -- "$c" <<< "$dline" || { echo "dialog-only line lacks '$c'"; n=$((n + 1)); }
  done
  IFS="$IFS_OLD"
  # the line may name the route as a pointer, but must not list the request kind itself as dialog only
  ! grep -qiE -- '(consent|kinds and headers)[^.]*[ (,]request[ ,)]' <<< "${dline%%. The consent for one Codex request*}" || { echo "dialog-only line still lists request"; n=$((n + 1)); }
  local sec; sec="$(awk -v h="$SECTION_HEADING" '$0==h {on=1; next} on && /^## / {exit} on {print}' "$root/$DOC_REL" | tr -s ' \n' '  ')"
  IFS='|'
  for c in $SECTION_SENTENCES; do
    grep -qiF -- "$c" <<< "$sec" || { echo "section lacks sentence '$c'"; n=$((n + 1)); }
  done
  IFS="$IFS_OLD"
  local d042; d042="$(check042 "$root")"
  if [[ -n "$d042" ]]; then printf '%s\n' "$d042"; n=$((n + 1)); fi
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

make_copy t2; sed 's/the Oskar route of `_shared\/owner-question-routing.md` section/see `_shared\/owner-question-routing.md` section/' "$t2/skills/a1-execute/workflows/02-execute.md" > "$t2/x.new"; mv "$t2/x.new" "$t2/skills/a1-execute/workflows/02-execute.md"
control "Oskar-route rule changed in 02-execute" "$t2" "no Oskar-route rule in skills/a1-execute"

make_copy t17; sed 's/Oskar route of `_shared\/owner-question-routing.md` section `Codex request consent via Oskar`/rule of the routing doc/' "$t17/skills/a1-plan/workflows/04b-xprov-review.md" > "$t17/x.new"; mv "$t17/x.new" "$t17/skills/a1-plan/workflows/04b-xprov-review.md"
control "Oskar-route rule removed from 04b" "$t17" "no Oskar-route rule in skills/a1-plan/workflows/04b-xprov-review.md"

make_copy t18; printf 'Consent is dialog only, never Oskar.\n' >> "$t18/skills/a1-plan/workflows/04b-xprov-review.md"; sed 's/dialog, or on the aiserver with a running Oskar the Oskar route/dialog only, the route/' "$t18/skills/a1-plan/workflows/04b-xprov-review.md" > "$t18/x.new"; mv "$t18/x.new" "$t18/skills/a1-plan/workflows/04b-xprov-review.md"
control "the old dialog-only sentence does not replace the new rule" "$t18" "no Oskar-route rule in skills/a1-plan"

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

# spec 041 FR-022 controls: one planted defect per new check
make_copy t20; drop_lines "$t20/$DOC_REL" "$SECTION_HEADING"
control "the section heading removed from doc" "$t20" "doc lacks the section heading"

make_copy t21; sed 's/^- xprov consent kinds and headers: consent (repo), classification, decline, waiver, allowlist, and permit\./- xprov consent kinds and headers: consent (repo), classification, decline, waiver, allowlist./' "$t21/$DOC_REL" > "$t21/x.new"; mv "$t21/x.new" "$t21/$DOC_REL"
control "permit removed from the dialog-only line" "$t21" "dialog-only line lacks 'permit'"

make_copy t22; sed 's/^- xprov consent kinds and headers: consent (repo), classification,/- xprov consent kinds and headers: consent (repo), request, classification,/' "$t22/$DOC_REL" > "$t22/x.new"; mv "$t22/x.new" "$t22/$DOC_REL"
control "request listed again as dialog only" "$t22" "dialog-only line still lists request"

make_copy t23; sed 's/consent (repo), classification/consent, classification/' "$t23/$DOC_REL" > "$t23/x.new"; mv "$t23/x.new" "$t23/$DOC_REL"
control "consent (repo) removed from the dialog-only line" "$t23" "dialog-only line lacks 'consent (repo)'"

make_copy t24; sed 's/One Yes per target/A Yes may be reused/' "$t24/$DOC_REL" > "$t24/x.new"; mv "$t24/x.new" "$t24/$DOC_REL"
control "invariant five removed from the section" "$t24" "section lacks sentence 'One Yes per target'"

make_copy t25; sed "s/Robert's dialog answer wins/the dialog is optional/" "$t25/$DOC_REL" > "$t25/x.new"; mv "$t25/x.new" "$t25/$DOC_REL"
control "dialog-wins invariant removed from the section" "$t25" "section lacks sentence"

make_copy t26; sed 's/No waiver is ever written or implied/A waiver may follow/' "$t26/$DOC_REL" > "$t26/x.new"; mv "$t26/x.new" "$t26/$DOC_REL"
control "no-waiver invariant removed from the section" "$t26" "section lacks sentence"

make_copy t27; sed 's/A same-user shell (Tier-0, same-user) can still write the state files/A shell can write files/' "$t27/$DOC_REL" > "$t27/x.new"; mv "$t27/x.new" "$t27/$DOC_REL"
printf '%s\n' 'Tier-0 same-user elsewhere in the doc' >> "$t27/$DOC_REL"
control "the Tier-0 same-user sentence removed from the section (the old Tier-0 line elsewhere does not count)" "$t27" "section lacks sentence 'A same-user shell"

make_copy t28; sed "s/### Proposed rule text (not applied to Robert's global rules)/### Proposed rule text/" "$t28/$DOC_REL" > "$t28/x.new"; mv "$t28/x.new" "$t28/$DOC_REL"
control "the not-applied heading removed from the section" "$t28" "section lacks sentence"

make_copy t29; sed 's/nothing in `~\/.claude\/rules` was changed by this feature/the rules were updated/' "$t29/$DOC_REL" > "$t29/x.new"; mv "$t29/x.new" "$t29/$DOC_REL"
control "the nothing-was-changed sentence removed from the section" "$t29" "section lacks sentence"

make_copy t30; sed 's/It does NOT prove that Robert wanted this particular Yes/It proves Robert wanted this Yes/' "$t30/$DOC_REL" > "$t30/x.new"; mv "$t30/x.new" "$t30/$DOC_REL"
control "the attestation limit removed from the section" "$t30" "section lacks sentence"

make_copy t31; sed 's/--via-oskar <qid> --transcript <path>/--via-oskar <qid>/' "$t31/$DOC_REL" > "$t31/x.new"; mv "$t31/x.new" "$t31/$DOC_REL"
control "the claim command without --transcript in the section" "$t31" "section lacks sentence"

make_copy t32; sed 's/xprov consent oskar-ask --phase <phase>/xprov consent ask --phase <phase>/' "$t32/$DOC_REL" > "$t32/x.new"; mv "$t32/x.new" "$t32/$DOC_REL"
control "the oskar-ask command renamed in the section" "$t32" "section lacks sentence"

make_copy t33; sed 's/--source delegation:record\/2026-12-09-oskar-entscheidet-codex-pruefung.md/--source robert/' "$t33/$DOC_REL" > "$t33/x.new"; mv "$t33/x.new" "$t33/$DOC_REL"
control "the delegation source in the answer command removed from the section" "$t33" "section lacks sentence"

# a planted copy of an invariant OUTSIDE the section must not pass for the section
make_copy t34; sed 's/One Yes per target/x/' "$t34/$DOC_REL" > "$t34/x.new"; mv "$t34/x.new" "$t34/$DOC_REL"
printf '%s\n' '## Another section' 'One Yes per target' >> "$t34/$DOC_REL"
control "an invariant sentence under another heading does not count for the section" "$t34" "section lacks sentence 'One Yes per target'"


# --- spec 042 wave 3 controls: one planted defect per sentence; section-scoped sentences also planted under another heading ---
# mutate ROOT FIXED: replace every literal FIXED in the doc by x (bash literal pattern, no sed escaping)
mutate() {
  local f="$1/$DOC_REL" c; c="$(<"$f")"
  [[ "$c" == *"$2"* ]] || { echo "FAIL  harness: mutate target not in the doc: $2" >&2; fail=$((fail + 1)); }
  c="${c//"$2"/x}"; printf '%s\n' "$c" > "$f"
}
sentence_controls() { # sentence_controls LABEL LIST SCOPED(1|0)
  local s m i=0
  while IFS= read -r s; do
    [[ -n "$s" ]] || continue
    i=$((i + 1))
    make_copy m; mutate "$m" "$s"
    control "$1 sentence $i removed" "$m" "$1 lacks sentence '$s'"
    if [[ "$3" == 1 ]]; then
      make_copy m; mutate "$m" "$s"; printf '%s\n' '## Another section' "$s" >> "$m/$DOC_REL"
      control "$1 sentence $i planted under another heading" "$m" "$1 lacks sentence '$s'"
    fi
  done <<< "$2"
}
sentence_controls "pin section" "$PIN_SENTENCES" 1
sentence_controls "show section" "$SHOW_SENTENCES" 1
sentence_controls "source section" "$SOURCE_SENTENCES" 1
sentence_controls "doc" "$WITHDRAWN_SENTENCES" 0

make_copy t40; mutate "$t40" "$PIN_HEADING"
control "the Pin heading removed" "$t40" "doc lacks the section heading '## Pin'"
make_copy t41; mutate "$t41" "$SHOW_HEADING"
control "the show heading removed" "$t41" "doc lacks the section heading '$SHOW_HEADING'"
make_copy t42; mutate "$t42" "$SOURCE_HEADING"
control "the source heading removed" "$t42" "doc lacks the section heading '$SOURCE_HEADING'"

# FR-004: the session flag in both call examples; a bare example elsewhere is not enough, a flag elsewhere does not rescue a bare example
make_copy t43; sed 's/owner ask --question \(.*\) --session "\$CLAUDE_CODE_SESSION_ID"/owner ask --question \1/' "$t43/$DOC_REL" > "$t43/x.new"; mv "$t43/x.new" "$t43/$DOC_REL"
control "the owner ask example lost its --session flag" "$t43" "owner ask call example without --session"
make_copy t44; sed 's/consent oskar-ask --phase \(.*\) --session "\$CLAUDE_CODE_SESSION_ID"/consent oskar-ask --phase \1 --session <id>/' "$t44/$DOC_REL" > "$t44/x.new"; mv "$t44/x.new" "$t44/$DOC_REL"
control "the oskar-ask example names a placeholder instead of the env value" "$t44" "xprov consent oskar-ask call example without --session"
make_copy t45; printf '%s\n' 'node <repo>/_shared/a1-tools.cjs owner ask --question "q" --option a --option b --recommended a' >> "$t45/$DOC_REL"
control "an extra bare owner ask example is reported" "$t45" "owner ask call example without --session"
make_copy t46; sed 's/owner ask --question/owner ask --q/; s/consent oskar-ask --phase/consent oskar-ask --ph/' "$t46/$DOC_REL" > "$t46/x.new"; mv "$t46/x.new" "$t46/$DOC_REL"
control "no owner ask example at all" "$t46" "doc has no owner ask call example"

# the doc names only reasons the code really has: a reason dropped from the doc is reported, and the code probe is live
for w in $REASON_WORDS; do
  make_copy m; mutate "$m" "\`$w\`"
  control "reason $w no longer named" "$m" "do not name the reason '$w'"
done
if code_has pin_stale && ! code_has ghost_reason_that_does_not_exist; then ok "control: code probe finds a real reason and rejects an invented one"; else bad "code probe is not live"; fi

# the pinned files stay out of this feature's hands (already checked above by PINNED_SHA; this proves the list is not empty)
[[ -n "$PINNED_SHA" && -n "$ROUTABLE" ]] && ok "pinned and routable lists intact" || bad "pinned or routable list empty"

echo "routing-doc: pass=$pass fail=$fail"
[[ $fail -eq 0 ]]
