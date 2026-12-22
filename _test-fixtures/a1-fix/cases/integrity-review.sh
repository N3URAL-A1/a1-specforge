#!/usr/bin/env bash
# Spec 060, review round 1 of PR 308. Sourced by integrity.sh (uses its ic_* helpers).
#
# RED proof: the one-line change that turns a guard red.
#   IC-RV1   dirFlagsValid returns true                                  -> IC-RV1
#   IC-RV2   redirectedDirs returns null                                 -> IC-RV2
#   IC-RV3   auditLost returns false                                     -> IC-RV3
#   IC-RV4   isReason uses oneLine again                                 -> IC-RV4
#   IC-RV6   names read as strings, or the special-file branch removed   -> IC-RV6
#   IC-RV9a  the schema test of singleRefreshState removed               -> IC-RV9a
#   IC-RV9b  O_NOFOLLOW removed from the audit append                    -> IC-RV9b
#   IC-RV9c  peekStoreDir takes peek.root                                -> IC-RV9c

# ic_raw <args...>: fix integrity-check with HOME and vault of the case and no implied flag
ic_raw() {
  OUT="$(cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --phase fix-x "$@" 2>"$IC/stderr")"
  RC=$?
  ERR="$(cat "$IC/stderr")"
}
# no raw DEL, C1, format or line separator character
ic_clean() { node -e 'process.exit(/[\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/u.test(process.argv[1]) ? 1 : 0)' "$1"; }
ic_scope_line() { grep -c '^fix integrity-check scope: ' "$IC/stderr"; }

ic_dirflag_cases() {
  ic_ref_base rv1; ic_file "$AG/a.md" changed
  local form
  BEFORE="$(ic_canon)"
  for form in missing inline empty; do
    local bad=()
    case "$form" in missing) bad=(--agents-dir) ;; inline) bad=(--agents-dir=) ;; empty) bad=(--agents-dir "") ;; esac
    ic_raw --skills-dir "$SK" "${bad[@]}"
    assert_rc "IC-RV1 check, --agents-dir $form: exit" 2 "$RC" "$OUT $ERR"
    ic_is "IC-RV1 check, --agents-dir $form: arguments_invalid, no directory was walked" "d.reason === 'arguments_invalid' && d.removed === undefined"
    ic_raw --skills-dir "$SK" "${bad[@]}" --refresh agents/a.md --reason r
    assert_rc "IC-RV1 refresh, --agents-dir $form: exit" 2 "$RC" "$OUT $ERR"
    ic_is "IC-RV1 refresh, --agents-dir $form: arguments_invalid" "d.status === 'refresh_refused' && d.reason === 'arguments_invalid'"
  done
  ic_raw --agents-dir "$AG" --skills-dir
  assert_rc "IC-RV1 check, --skills-dir as last argument: exit" 2 "$RC" "$OUT $ERR"
  ic_true "IC-RV1 nothing is written" ic_unchanged
}

ic_redirect_cases() {
  ic_ref_base rv2
  ic_cli
  ic_is "IC-RV2 a check of other directories names them in the result" "d.status === 'ok' && d.scope_dirs.agents === '$AG' && d.scope_dirs.skills === '$SK'"
  ic_true "IC-RV2 and in one stderr line" test "$(ic_scope_line) $(grep -cF "agents=$AG skills=$SK" "$IC/stderr")" = "1 1"
  assert_rc "IC-RV2 the exit code stays" 0 "$RC" "$OUT $ERR"
  ic_file "$AG/a.md" changed
  ic_refresh agents/a.md
  OUT="$(tail -n 1 "$AUDIT")"
  ic_is "IC-RV2 the audit line names them" "d.scope_dirs.agents === '$AG' && d.scope_dirs.skills === '$SK'"
  ic_cli --refresh agents/nope.md --reason r
  ic_is "IC-RV2 a refused refresh names them" "d.status === 'refresh_refused' && d.scope_dirs.agents === '$AG'"

  ic_env rv2d
  local ag="$HO/.claude/agents" sk="$HO/.claude/skills"
  ic_file "$ag/a.md"; mkdir -p "$sk"
  ic_lock "$HOSTLOCK" 2 64 agents/a.md "$ag/a.md"
  ic_raw
  ic_is "IC-RV2 default directories are not named" "d.status === 'ok' && d.scope_dirs === undefined"
  ic_raw --agents-dir "$ag/" --skills-dir "$sk"
  ic_is "IC-RV2 the default given as a flag is not named" "d.status === 'ok' && d.scope_dirs === undefined"
  ic_true "IC-RV2 no scope line for the default" test "$(ic_scope_line)" = 0
  ic_file "$ag/a.md" changed
  ic_raw --refresh agents/a.md --reason r
  OUT="$(tail -n 1 "$AUDIT")"
  ic_is "IC-RV2 an audit line of the default scope has no scope_dirs" "d.action === 'refresh' && d.scope_dirs === undefined"
}

ic_lost_audit_cases() {
  local how
  for how in missing empty blank; do
    ic_ref_base "rv3-$how"
    ic_file "$AG/a.md" changed
    ic_refresh agents/a.md
    ic_away "$AUDIT"
    [[ "$how" == empty ]] && : >"$AUDIT"
    [[ "$how" == blank ]] && printf '\n  \n' >"$AUDIT"
    ic_unusable "IC-RV3 schema 2 host lock, audit file $how" "d.reason === 'audit_unusable'"
    ic_file "$SK/s1/w.md" changed
    ic_refused "IC-RV3 audit file $how: a refresh does not start a new one" audit_unusable --refresh skills/s1/w.md --reason r
  done
  ic_all
  ic_is "IC-RV3 the owner's --refresh-all says so and repairs it" "d.code === 3 && d.listing.includes('audit file is missing or empty') && r.status === 'ok'"
  ic_env rv3z
  ic_all
  ic_cli
  assert_rc "IC-RV3 a first baseline without any entry has its audit line: exit" 0 "$RC" "$OUT $ERR"
}

ic_invisible_cases() {
  ic_ref_base rv4; ic_file "$AG/a.md" changed
  local name bytes
  for name in 'U+202E|\xe2\x80\xae' 'U+200B|\xe2\x80\x8b' 'U+2066|\xe2\x81\xa6' 'U+E0041|\xf3\xa0\x81\x81'; do
    bytes="$(printf "${name#*|}")"
    ic_refused "IC-RV4 a reason with ${name%%|*}" reason_invalid --refresh agents/a.md --reason "a${bytes}b"
  done
  ic_cli --refresh agents/a.md --reason 'Änderung "x" in C:\tmp'
  assert_rc "IC-RV4 umlauts, quotes and a backslash stay allowed: exit" 3 "$RC" "$OUT $ERR"
  ic_is "IC-RV4 the reason is quoted and escaped in the message" "((s, b) => d.notify.message.endsWith(' reason=\"Änderung ' + b + '\"x' + b + '\" in C:' + b + b + 'tmp\"'))(0, String.fromCharCode(92))"

  local odd; odd="$(printf 'x old=1 \xe2\x80\xae\xc2\x9b\xf3\xa0\x81\x81.md')"
  ic_file "$AG/$odd"
  ic_cli
  ic_true "IC-RV4 the check JSON holds no raw C1 or format character" ic_clean "$OUT"
  ic_is "IC-RV4 and still the real name after parsing" "d.added[0].includes(String.fromCharCode(0x202e, 0x9b))"
  ic_cli --refresh "agents/$odd" --reason r
  assert_rc "IC-RV4 refresh of that name: exit" 3 "$RC" "$OUT $ERR"
  ic_true "IC-RV4 the refresh JSON holds no raw character" ic_clean "$OUT"
  ic_is "IC-RV4 the message escapes and quotes the name" "((b) => d.notify.message.includes(' file=\"agents/x old=1 ' + b + 'u{202e}' + b + 'u{9b}' + b + 'u{e0041}.md\" old=none '))(String.fromCharCode(92))"
  ic_cli
  assert_rc "IC-RV4 the passing check after it: exit" 0 "$RC" "$OUT $ERR"
  ic_true "IC-RV4 the passing check prints agent_refreshes without raw characters" ic_clean "$OUT"
}

ic_listing_path_cases() {
  ic_ref_base rv5; ic_file "$AG/a.md" changed
  local real; real="$(cd "$CANON" && pwd -P)"
  ln -s "$VA" "$IC/vault-link"; VA="$IC/vault-link"
  ic_all
  ic_is "IC-RV5 the listing names the resolved host lock and audit path" "((n) => d.listing.includes('host lock: $real/agents.lock.$IC_HOST.json' + n) && d.listing.includes('audit file: $real/agents.lock.$IC_HOST.audit.jsonl' + n))(String.fromCharCode(10))"
}

ic_special_cases() {
  ic_tree rv6
  ic_file "$AG/a.md"; ic_file "$AG/UP.MD"; ic_file "$AG/Mixed.Md"
  ic_walk
  ic_eq "IC-RV6 the .md suffix is compared without case" "d.keys" agents/Mixed.Md agents/UP.MD agents/a.md

  ic_tree rv6s
  mkfifo "$AG/pipe.md" "$AG/pipe.txt"; ln -s /dev/null "$AG/dev.MD"
  (cd "$SK" && node -e 'require("net").createServer().listen("sock.md", () => process.exit(0))')
  ic_walk
  ic_eq "IC-RV6 a FIFO, a device and a socket named .md are unreadable" "d.unreadable" agents/dev.MD agents/pipe.md skills/sock.md

  ic_tree rv6u
  local bad twin
  bad="$(printf '\xff')"; twin="$(printf '\xef\xbf\xbd')"
  ic_file "$AG/$twin.md" valid; ic_file "$AG/$bad.md" hidden; ic_file "$AG/$bad.txt"
  ic_file "$SK/$twin/SKILL.md" valid; ic_file "$SK/$bad/SKILL.md" hidden
  ic_walk
  ic_is "IC-RV6 a name that is not UTF-8 is unreadable, also next to its look-alike" "((t) => d.unreadable.join() === 'agents/' + t + '.md,skills/' + t && d.keys.length === 2)(String.fromCharCode(0xfffd))"
}

ic_hint_cases() {
  ic_env rv7; ic_file "$AG/a.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"; ic_file "$AG/new.md"
  ic_cli
  ic_is "IC-RV7 drift against a legacy lock names the owner's --refresh-all" "d.status === 'mismatch' && d.hint.includes('owner') && d.hint.includes('--refresh-all')"
  ic_ref_base rv7b; ic_file "$AG/a.md" changed
  ic_cli
  ic_is "IC-RV7 other drift names --refresh" "d.status === 'mismatch' && d.hint.includes('--refresh <entry key>') && !d.hint.includes('--refresh-all')"
}

ic_guard_cases() {
  ic_env rv9a; ic_file "$AG/a.md"; ic_lock "$HOSTLOCK" 1 16 a.md "$AG/a.md"; ic_file "$AG/a.md" changed
  ic_refused "IC-RV9a a schema 1 document under the host lock name" no_host_lock --refresh agents/a.md --reason r

  ic_ref_base rv9b; ic_file "$AG/a.md" changed
  printf 'keep\n' >"$IC/elsewhere"; ic_away "$AUDIT"; ln -s "$IC/elsewhere" "$AUDIT"
  BEFORE="$(ic_canon)"; ic_all
  ic_is "IC-RV9b --refresh-all over a planted audit link: audit_write_failed" "d.code === 2 && r.reason === 'audit_write_failed'"
  ic_true "IC-RV9b the link target and the lock are untouched" test "$(cat "$IC/elsewhere") $(ic_canon)" = "keep $BEFORE"

  ic_env rv9c
  local git_env=(env GIT_CEILING_DIRECTORIES="$IC" GIT_CONFIG_NOSYSTEM=1 HOME="$HO")
  (cd "$REPO" && "${git_env[@]}" git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init && "${git_env[@]}" git worktree add -q "$IC/linked-wt" -b wt)
  AUDIT="$REPO/.a1/learnings/pattern/a1-learnings/_canonical/agents.lock.$IC_HOST.audit.jsonl"
  mkdir -p "$(dirname "$AUDIT")"
  ic_audit_line refresh agent r-0123456789ab fix-x agents/a.md
  OUT="$(cd "$IC/linked-wt" && env -u A1_VAULT_ROOT -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" HOME="$HO" node "$TOOLS" fix integrity-check --fix-id 2026-12-22-x --phase fix-x 2>/dev/null)"; RC=$?
  assert_rc "IC-RV9c --fix-id from a linked worktree: exit" 1 "$RC" "$OUT"
  ic_is "IC-RV9c it finds the refreshes of the main checkout" "d.unnamed_refreshes.map((r) => r.id).join() === 'r-0123456789ab'"
}

ic_review_text_cases() {
  local pre="$REPO_ROOT/skills/a1-fix/workflows/00-preflight.md" top="$REPO_ROOT/skills/a1-fix/SKILL.md"
  ic_true "IC-RV8 00-preflight: the refresh is the exception for exit 1 only" grep -qF 'Exception, exit 1 only' "$pre"
  ic_true "IC-RV8 00-preflight gives the owner the full command" grep -qF 'node <repo>/_shared/a1-tools.cjs fix integrity-check --refresh-all --reason "<why>"' "$pre"
  ic_true "IC-RV8 SKILL.md names the same exception" grep -qF 'exit 1 only' "$top"
}

run_integrity_review_cases() {
  ic_dirflag_cases
  ic_redirect_cases
  ic_lost_audit_cases
  ic_invisible_cases
  ic_listing_path_cases
  ic_special_cases
  ic_hint_cases
  ic_guard_cases
  ic_review_text_cases
}
