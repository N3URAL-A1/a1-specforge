#!/usr/bin/env bash
# a1-owner case: ask (spec 040 wave 2: FR-001, FR-003). Works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/ask-case-lib.sh" || exit 2
ask_case_begin
. "$SUITE_DIR/lib/fake-orchestrator.sh"
LIB="$TREE/_shared/lib"
Q='Which database for the report job?'

owner_fake_orch_start orchestrator claude || bad "ask: fake orchestrator did not start"
ask_tmux_shim
ask_scene happy; ask_pin
export A1_HOST_ID=aiserver
OUT="$(A1_OWNER_TMUX_BIN="$ASK_SHIM_BIN/tmux" node "$OWNER_TOOLS" owner ask --question "$Q" --option "Postgres" --option "SQLite" --recommended "Postgres" --session sess-1 --repo /x/repo 2>"$ASK_STATE.err")"; RC=$?
assert_rc "ask with two options and a recommendation on aiserver with a running orchestrator" 0 "$RC" "$OUT"
QID="$(ask_qid_of "$OUT")"
[[ "$QID" =~ ^[0-9a-f]{32}$ ]] && ok "ask prints the marker [owner-question:<qid>] with a 128-bit qid" || bad "ask: no marker in: $OUT"
assert_contains "ask prints route=oskar" "$OUT" "route=oskar"
assert_contains "ask prints the question" "$OUT" "$Q"
assert_contains "ask prints option 1 with its number" "$OUT" "1. Postgres"
assert_contains "ask prints option 2 with its number" "$OUT" "2. SQLite"
assert_contains "ask prints the recommendation" "$OUT" "recommended: Postgres"
FIRST_LINES="$(printf '%s\n' "$OUT" | sed -n '1,2p')"
assert_contains "route line and marker line come first" "$FIRST_LINES" "route=oskar"
[[ "$(printf '%s\n' "$OUT" | sed -n 2p)" == "[owner-question:$QID]"* ]] && ok "the marker is the first line of the message block" || bad "ask: marker is not the first block line: $OUT"
[[ -z "$(cat "$ASK_STATE.err")" ]] && ok "ask writes nothing to stderr on success" || bad "ask: stderr: $(cat "$ASK_STATE.err")"
[[ "$(ask_files)" -ge 1 && -f "$ASK_STATE/q-$QID.json" ]] && ok "the question record q-<qid>.json exists" || bad "ask: no record q-$QID.json in $ASK_STATE"
ASK_MODE="$(node -p '(require("fs").statSync(process.argv[1]).mode & 0o777).toString(8)' "$ASK_STATE/q-$QID.json")"
[[ "$ASK_MODE" == "600" ]] && ok "the record is 0600" || bad "ask: record mode is $ASK_MODE"
[[ "$(ask_rec "$QID" state)" == "open" && "$(ask_rec "$QID" class)" == "decision" && "$(ask_rec "$QID" session_id)" == "sess-1" && "$(ask_rec "$QID" recommended)" == "Postgres" ]] \
  && ok "the record is open, class decision, bound to the session and the recommendation" || bad "ask: record fields differ"
node -e '
  const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const d=Date.parse(r.expires)-Date.parse(r.created);
  const t=require(process.argv[2]); const ok=d===24*3600*1000 && r.question_sha256===t.sha256Question(r) && r.version===1 && r.qid===process.argv[3];
  process.exit(ok?0:1)' "$ASK_STATE/q-$QID.json" "$LIB/owner-text.cjs" "$QID" \
  && ok "expires is created + 24 h, question_sha256 is the owner-text hash of the record" || bad "ask: expires or sha of the record wrong"
# The probe commands are exactly the two read-only ones; no send-keys, no other tmux subcommand.
SUBS="$(awk '{ for (i = 1; i <= NF; i++) if ($i ~ /^[a-z-]+$/ && $i != "") { print $i; break } }' "$ASK_TMUX_LOG" | sort -u | tr '\n' ' ')"
[[ "$SUBS" == "has-session list-panes " ]] && ok "tmux was called only with has-session and list-panes (log: $(wc -l < "$ASK_TMUX_LOG") calls)" || bad "ask: tmux subcommands were: $SUBS"
grep -q 'send-keys' "$ASK_TMUX_LOG" && bad "ask ran tmux send-keys" || ok "ask ran no tmux send-keys"
# One audit line, no question text in it.
AUD="$ASK_STATE/owner-audit.jsonl"
[[ "$(wc -l < "$AUD")" -eq 1 ]] && grep -q "\"qid\":\"$QID\"" "$AUD" && grep -q '"event":"ask"' "$AUD" && ! grep -q "Postgres" "$AUD" \
  && ok "ask appends one audit line (event ask, qid, no question text)" || bad "ask: audit line wrong: $(cat "$AUD" 2>/dev/null)"

# Static: no socket, network or shell in the ask path.
for f in owner-ask.cjs owner-route.cjs; do
  if grep -Eq "require\(['\"](node:)?(net|http|https|dgram|tls|dns)['\"]\)|fetch\(|\bexec\(|execSync|spawn|shell:" "$LIB/$f"; then bad "$f uses a socket, network, shell or spawn"; else ok "$f has no socket, network, shell or spawn"; fi
done
grep -q "child_process" "$LIB/owner-ask.cjs" && bad "owner-ask.cjs must not load child_process" || ok "owner-ask.cjs does not load child_process"
grep -q "send-keys" "$LIB/owner-route.cjs" "$LIB/owner-ask.cjs" && bad "send-keys appears in the ask path" || ok "send-keys appears nowhere in the ask path"

# FR-003: validation, exit 2, no record.
V() { ask_scene val; ask_pin; ask_run ask "$@"; }
V --question "$Q" --option Postgres --recommended Postgres
assert_rc "ask with one option exits 2" 2 "$OWNER_RC" "$OWNER_OUT"; [[ "$(ask_files)" -eq 0 ]] && ok "one option: no file written" || bad "one option wrote a file"
V --question "$Q" --recommended Postgres
assert_rc "ask without options exits 2" 2 "$OWNER_RC"; [[ "$(ask_files)" -eq 0 ]] && ok "no options: no file written" || bad "no options wrote a file"
V --question "$Q" --option Postgres --option SQLite
assert_rc "ask without a recommendation exits 2" 2 "$OWNER_RC"; [[ "$(ask_files)" -eq 0 ]] && ok "no recommendation: no file written" || bad "no recommendation wrote a file"
V --question "$Q" --option Postgres --option SQLite --recommended MySQL
assert_rc "ask with a recommendation that is not an option exits 2" 2 "$OWNER_RC"; [[ "$(ask_files)" -eq 0 ]] && ok "foreign recommendation: no file written" || bad "foreign recommendation wrote a file"
V --question "$Q" --option Postgres --option Postgres --recommended Postgres
assert_rc "ask with two identical options exits 2" 2 "$OWNER_RC"; [[ "$(ask_files)" -eq 0 ]] && ok "duplicate options: no file written" || bad "duplicate options wrote a file"
V --option Postgres --option SQLite --recommended Postgres
assert_rc "ask without a question exits 2" 2 "$OWNER_RC"
V --question "$Q" --option Postgres --option SQLite --recommended Postgres --bogus x
assert_rc "ask with an unknown flag exits 2" 2 "$OWNER_RC"; [[ "$(ask_files)" -eq 0 ]] && ok "unknown flag: no file written" || bad "unknown flag wrote a file"
V --question "$Q" --option Postgres --option SQLite --recommended Postgres --class sideways
assert_rc "ask with an unknown class exits 2" 2 "$OWNER_RC"
# FR-017: secret text is refused, nothing is written to the record store, the audit line holds the pattern name only.
SECRET='ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD'
V --question "token $SECRET inside" --option Postgres --option SQLite --recommended Postgres
assert_rc "ask with a secret in the question exits 2" 2 "$OWNER_RC"
[[ "$(ask_qrecs)" -eq 0 ]] && ok "a secret question wrote no record" || bad "a secret question wrote a record"
grep -rq "$SECRET" "$ASK_STATE" 2>/dev/null && bad "the secret reached the state dir" || ok "the secret text never reaches the state dir"
case "$OWNER_ERR$OWNER_OUT" in *"$SECRET"*) bad "the secret was echoed" ;; *) ok "the secret is not echoed" ;; esac

# Same text twice: two qids, two open records.
ask_scene twice; ask_pin
A="$(node "$OWNER_TOOLS" owner ask --question "$Q" --option Postgres --option SQLite --recommended Postgres)"; RA=$?
B="$(node "$OWNER_TOOLS" owner ask --question "$Q" --option Postgres --option SQLite --recommended Postgres)"; RB=$?
QA="$(ask_qid_of "$A")"; QB="$(ask_qid_of "$B")"
[[ $RA -eq 0 && $RB -eq 0 && -n "$QA" && -n "$QB" && "$QA" != "$QB" ]] && ok "the same question text asked twice gives two distinct qids" || bad "twice: rc $RA/$RB qids '$QA' '$QB'"
[[ "$(ask_rec "$QA" state)" == "open" && "$(ask_rec "$QB" state)" == "open" ]] && ok "both records are open" || bad "twice: records not both open"

owner_fake_orch_stop
ask_case_end
