#!/usr/bin/env bash
# a1-owner case: ask dialog-only classes (spec 040 wave 2: FR-005). The refusal list is read from the REAL xprov code.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/ask-case-lib.sh" || exit 2
ask_case_begin
. "$SUITE_DIR/lib/fake-orchestrator.sh"
XQ="$TREE/_shared/lib/xprov-consent-question.cjs"
BASE=(ask --question "Allow it?" --option yes --option no --recommended no)

owner_fake_orch_start orchestrator claude || bad "dialog-only: fake orchestrator did not start"
ask_tmux_shim
export A1_HOST_ID=aiserver   # the route would be oskar: only the dialog-only rule can make these exit 4

KINDS="$(node -p "require(process.argv[1]).kindNames().join(' ')" "$XQ")"
HEADERS="$(node -e 'const q=require(process.argv[1]); console.log(Object.values(q.KINDS).map((k)=>k.header).join("\n"))' "$XQ")"
[[ " $KINDS " == *" consent "* && " $KINDS " == *" waiver "* && " $KINDS " == *" allowlist "* && " $KINDS " == *" decline "* ]] \
  && ok "the real kind list holds consent, waiver, allowlist, decline ($KINDS)" || bad "unexpected real kind list: $KINDS"

refused() { refused_args "$1" "${BASE[@]}" "${@:2}"; }   # <name> <ask args...> (BASE first)
refused_args() { # <name> <complete ask args>
  local name="$1"; shift
  ask_scene dialogonly; ask_pin
  A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" ask_run "$@"
  assert_rc "$name" 4 "$OWNER_RC" "$OWNER_OUT $OWNER_ERR"
  case "$OWNER_OUT$OWNER_ERR" in *dialog_only*) ok "$name: reason dialog_only" ;; *) bad "$name: no dialog_only in: $OWNER_OUT $OWNER_ERR" ;; esac
  case "$OWNER_OUT" in *"[owner-question:"*|*"route=oskar"*) bad "$name: printed an oskar block" ;; *) ok "$name: no marker, no route=oskar" ;; esac
  if [[ "$(ask_qrecs)" -eq 0 ]]; then ok "$name: wrote no question record"; else bad "$name: wrote a question record"; fi
  [[ ! -s "$ASK_TMUX_LOG" ]] && ok "$name: no route probe ran (the refusal comes first)" || bad "$name: tmux was probed: $(cat "$ASK_TMUX_LOG")"
}

for k in $KINDS; do refused "consent kind $k" --kind "$k"; done
while IFS= read -r h; do [[ -n "$h" ]] && refused "xprov header $h" --header "$h"; done <<< "$HEADERS"
refused "any header in the xprov namespace (xprov-Neu)" --header "xprov-Neu"
refused "xprov namespace header, other case (XPROV-Test)" --header "XPROV-Test"
refused "xprov namespace header with leading space" --header " xprov-Padded"
refused "kind name in other case (Consent)" --kind "Consent"
refused "permit request" --kind permit
refused "waiver request" --kind waiver
refused "class excluded" --class excluded
refused "class excluded with an invalid option set (refusal precedes validation)" --class excluded --option only
refused_args "a consent kind without options or recommendation (refusal precedes validation)" ask --kind consent --question "x" --option a

# M1 (review round 1): a single-valued flag given twice is a usage error (exit 2), never a check of the last value only.
# `--class excluded --class decision` and `--kind consent --kind x` used to be routed to Oskar.
repeated() { # <flag> <first value> <second value> [extra args before the pair]
  local flag="$1" v1="$2" v2="$3" L="$1 $2 then $3"
  ask_scene "twice-${flag#--}-${v1//[^a-zA-Z]/}"; ask_pin
  : > "$ASK_TMUX_LOG"
  A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" ask_run "${BASE[@]}" "$flag" "$v1" "$flag" "$v2"
  assert_rc "repeated $L is a usage error" 2 "$OWNER_RC" "$OWNER_OUT $OWNER_ERR"
  case "$OWNER_OUT$OWNER_ERR" in *"given twice"*) ok "repeated $L: reason 'given twice'" ;; *) bad "repeated $L: no 'given twice' in: $OWNER_OUT $OWNER_ERR" ;; esac
  case "$OWNER_OUT" in *"[owner-question:"*|*"route=oskar"*) bad "repeated $L: printed an oskar block" ;; *) ok "repeated $L: no marker, no route=oskar" ;; esac
  if [[ "$(ask_qrecs)" -eq 0 ]]; then ok "repeated $L: wrote no question record"; else bad "repeated $L: wrote a question record"; fi
  [[ ! -s "$ASK_TMUX_LOG" ]] && ok "repeated $L: no route probe ran" || bad "repeated $L: tmux was probed"
}
repeated --class excluded decision
repeated --class decision excluded
repeated --kind consent x
repeated --kind x consent
repeated --header xprov-Neu Datenbank
repeated --header Datenbank xprov-Neu
repeated --question "Allow it?" "Allow it too?"
repeated --recommended no yes
repeated --session s-1 s-2
repeated --repo /a /b
# --option is the one flag that repeats: the BASE row above already passes two of them.

# Audit: a refusal appends a refusal line (reason dialog_only), never the question text.
ask_scene audit; ask_pin
ask_run "${BASE[@]}" --kind consent
AUD="$ASK_STATE/owner-audit.jsonl"
if [[ -f "$AUD" ]] && grep -q '"event":"refusal"' "$AUD" && grep -q 'dialog_only' "$AUD" && ! grep -q 'Allow it' "$AUD"; then ok "a dialog_only refusal appends a refusal audit line without the question text"
else bad "dialog_only audit line missing or wrong: $(cat "$AUD" 2>/dev/null)"; fi

# The decision class (default) and an explicit --class decision are accepted and routed.
ask_scene accepted; ask_pin
ask_run "${BASE[@]}" --class decision
assert_rc "explicit class decision is accepted" 0 "$OWNER_RC" "$OWNER_OUT"
ask_scene accepted2; ask_pin
ask_run "${BASE[@]}" --kind decision
assert_rc "a non-consent kind name is not refused" 0 "$OWNER_RC" "$OWNER_OUT"
ask_scene accepted3; ask_pin
ask_run "${BASE[@]}" --header "Datenbank"
assert_rc "a header outside the xprov namespace is not refused" 0 "$OWNER_RC" "$OWNER_OUT"

owner_fake_orch_stop
ask_case_end
