#!/usr/bin/env bash
# Spec 060: fix integrity-check. Sourced once by ../run-tests.sh (uses its assert, assert_rc, WORK, TOOLS).
# Library cases go through integrity-driver.cjs; the code under test is found next to $TOOLS, so A1_FX_TOOLS
# points the whole file at a mutated copy. Expected hashes come from sha256sum, never from the module.
#
# RED proof (CONVENTIONS): "module missing" is no proof for a new module, so each guard names the one-line
# change of _shared/lib/fix-integrity.cjs that turns it red.
#   IC-W1  isExcluded drops the '_learning.md' test                      -> IC-W1
#   IC-W2  statSync -> lstatSync on an entry (links not followed)        -> IC-W2
#   IC-W3  the ancestor test (loop guard) removed                        -> IC-W3
#   IC-W4  ancestors replaced by one visited set                         -> IC-W4
#   IC-W5  the entry limit test removed                                  -> IC-W5
#   IC-W6  the isFile test removed (a FIFO is opened)                    -> IC-W6
#   IC-C3  removed computed as []                                        -> IC-C3, IC-C6
#   IC-C4  the catch around a file read returns without recording        -> IC-C5
#   IC-C4  a dangling '.md' link is not recorded                         -> IC-C4
#   IC-K2  legacy bare key takes skills/ first                           -> IC-K2
#   IC-K3  hashes compared as startsWith(expected.slice(0, 16))          -> IC-K3
#   IC-K4  file read as utf8 before hashing                              -> IC-K4
#   IC-X2  the delegate's emitExit call removed                          -> IC-X2, IC-X3, IC-X4
#   IC-U3  the hash format test removed                                  -> IC-U3
#   IC-U5  the schema test removed                                       -> IC-U5
#   IC-U6  an unusable audit file is read as empty                       -> IC-U6, IC-U7
#   IC-U7  the 'by owner' test of a refresh-all line removed             -> IC-U7
#   IC-U8  a host lock that cannot be read falls back to the legacy lock -> IC-U8
#   IC-U9  the host id keeps the upper case                              -> IC-U9
#   IC-N1  no_baseline writes a lock                                     -> IC-N1, IC-X4
#   IC-S1  removed computed as []                                        -> IC-S1

IC_LIB="$(dirname "$TOOLS")/lib"
IC_DRIVER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/integrity-driver.cjs"
IC_ROOT="$WORK/ic"
mkdir -p "$IC_ROOT/trash"

# ic_tree <name>: fresh $IC with ag/ and sk/
ic_tree() { IC="$IC_ROOT/$1"; AG="$IC/ag"; SK="$IC/sk"; mkdir -p "$AG" "$SK"; }
ic_file() { mkdir -p "$(dirname "$1")"; printf '%s\n' "${2:-content of $1}" >"$1"; }
ic_away() { mv "$1" "$IC_ROOT/trash/$(basename "$IC")-$(basename "$1")"; }
ic_now() { node -e 'process.stdout.write(String(Date.now()))'; }
ic_sha() { sha256sum "$1" | cut -c1-64; }
# ic_lock <out> <schema> <hex-length> [<key> <file>]...: a lock written from sha256sum values
ic_lock() {
  local out="$1" schema="$2" len="$3" body="" sep=""
  shift 3
  while [[ $# -ge 2 ]]; do body+="$sep\"$1\": \"$(ic_sha "$2" | cut -c1-"$len")\""; sep=", "; shift 2; done
  if [[ "$schema" == 2 ]]; then printf '{"schema": 2, "host": "h1", "generated_at": "2026-12-22T00:00:00Z", "hashes": {%s}}\n' "$body" >"$out"
  else printf '{"generated_at": "2026-12-22T00:00:00Z", "hashes": {%s}}\n' "$body" >"$out"; fi
}
ic_walk() { OUT="$(node "$IC_DRIVER" "$IC_LIB" walk "$AG" "$SK" "$@" 2>&1)"; RC=$?; }
ic_check() { OUT="$(node "$IC_DRIVER" "$IC_LIB" check "$AG" "$SK" "$IC/lock.json" 2>&1)"; RC=$?; }
# ic_is <name> <js expression over d>: the driver output is JSON and the expression is true
ic_is() {
  local ok
  ok="$(node -e 'try { const d = JSON.parse(process.argv[1]); const r = d.result; console.log(eval(process.argv[2]) ? 1 : 0); } catch (e) { console.log(0); }' "$OUT" "$2")"
  assert "$1" "$ok"
  [[ "$ok" == 1 ]] || results+=("      output (rc ${RC:-}): ${OUT:0:600}")
}
ic_eq() { local j; j="$(node -e 'process.stdout.write(JSON.stringify(process.argv.slice(1)))' "${@:3}")"; ic_is "$1" "JSON.stringify($2) === JSON.stringify($j)"; }

# the baseline most compare cases start from: ag/a.md + sk/s1/SKILL.md in a schema-2 lock
ic_base() {
  ic_tree "$1"
  ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"
  ic_lock "$IC/lock.json" 2 64 agents/a.md "$AG/a.md" skills/s1/SKILL.md "$SK/s1/SKILL.md"
}

ic_scope_cases() {
  ic_tree w1
  ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"; ic_file "$SK/s1/workflows/w.md"
  ic_file "$SK/s1/_learning.md"; ic_file "$SK/.trash/t.md"; ic_file "$SK/s1/node_modules/m/README.md"; ic_file "$SK/s1/run.sh"; ic_file "$AG/.hidden.md"
  ic_walk
  ic_eq "IC-W1 scope: .md files only, without dot segments, node_modules and _learning.md" "d.keys" agents/a.md skills/s1/SKILL.md skills/s1/workflows/w.md
  ic_is "IC-W1 hashes are the sha256 of the bytes" "d.files['agents/a.md'] === '$(ic_sha "$AG/a.md")'"
  # the exclusions apply below the two directories only (the default lies below .claude)
  ic_tree w1b; AG="$IC/.claude/node_modules/ag"; ic_file "$AG/a.md"
  ic_walk
  ic_eq "IC-W1 a dot or node_modules segment in the directory's own path excludes nothing" "d.keys" agents/a.md

  ic_tree w2
  ic_file "$IC/outside/SKILL.md"; ic_file "$IC/outside-agent.md"
  ln -s "$IC/outside" "$SK/linked"; ln -s "$IC/outside-agent.md" "$AG/l.md"
  ic_lock "$IC/lock.json" 2 64 agents/l.md "$IC/outside-agent.md" skills/linked/SKILL.md "$IC/outside/SKILL.md"
  ic_check
  ic_is "IC-W2 a linked directory and a linked file are entries under the link's own path" "d.exit === 0 && r.files_checked === 2"
  ic_file "$IC/outside/SKILL.md" "rewritten behind the link"
  ic_check
  ic_is "IC-W2 a change of the link target is a mismatch (exit 1)" "d.exit === 1 && r.mismatches.length === 1 && r.mismatches[0].file === 'skills/linked/SKILL.md'"

  ic_tree w3
  ic_file "$SK/s1/SKILL.md"; ln -s "$SK/s1" "$SK/s1/loop"; ln -s "$SK" "$SK/s1/up"
  local t0=$SECONDS
  ic_walk
  ic_is "IC-W3 symlink loops end: no directory that is its own ancestor is entered" "d.keys.join() === 'skills/s1/SKILL.md' && d.unreadable.length === 0"
  assert "IC-W3 the walk over a loop ends in under 5 seconds" "$([[ $((SECONDS - t0)) -lt 5 && $RC -eq 0 ]] && echo 1 || echo 0)"

  ic_tree w4
  ic_file "$SK/s1/SKILL.md"; ln -s "$SK/s1" "$SK/zz"; ic_file "$AG/b.md"; ic_file "$AG/a.md"
  ic_walk
  ic_eq "IC-W4 a second link to a walked directory is reported under its own key, in stable sorted order, agents first" "d.keys" agents/a.md agents/b.md skills/s1/SKILL.md skills/zz/SKILL.md
  ic_lock "$IC/lock.json" 2 64 agents/a.md "$AG/a.md" agents/b.md "$AG/b.md" skills/s1/SKILL.md "$SK/s1/SKILL.md"
  ic_check
  ic_is "IC-W4 a planted alias is an added entry (exit 1)" "d.exit === 1 && r.added.join() === 'skills/zz/SKILL.md'"

  ic_tree w5
  local i
  for i in 1 2 3 4 5; do ic_file "$SK/f$i.md"; done
  ic_file "$AG/a.md"
  ic_walk 4
  ic_is "IC-W5 a walk over the entry limit stops and lists its root in unreadable" "d.unreadable.join() === 'skills' && d.keys.includes('agents/a.md') && d.keys.length < 6"
  ic_walk 5
  ic_is "IC-W5 a walk at the entry limit is complete" "d.unreadable.length === 0 && d.keys.length === 6"

  ic_tree w6
  ic_file "$AG/a.md"; mkfifo "$AG/pipe.md"; ln -s /dev/null "$AG/dev.md"
  ic_walk
  ic_is "IC-W6 a FIFO and a device are not opened, no entries and not unreadable" "d.keys.join() === 'agents/a.md' && d.unreadable.length === 0"
}

ic_compare_cases() {
  ic_base c0
  ic_check
  ic_is "IC-C0 a matching lock: ok, exit 0" "d.exit === 0 && r.status === 'ok' && r.files_checked === 2"

  ic_base c1
  ic_file "$SK/s1/SKILL.md" changed
  ic_check
  ic_is "IC-C1 a changed file is one mismatch with expected and actual (exit 1)" "d.exit === 1 && r.status === 'mismatch' && r.mismatches.length === 1 && Object.keys(r.mismatches[0]).join() === 'file,expected,actual' && r.mismatches[0].file === 'skills/s1/SKILL.md' && r.mismatches[0].actual === '$(ic_sha "$SK/s1/SKILL.md")' && r.mismatches[0].expected !== r.mismatches[0].actual"

  ic_base c2
  ic_file "$AG/new.md"
  ic_check
  ic_is "IC-C2 a new file is in added (exit 1)" "d.exit === 1 && r.status === 'mismatch' && JSON.stringify(r.added) === '[\"agents/new.md\"]' && r.removed.length === 0"

  ic_base c3
  ic_away "$AG/a.md"
  ic_check
  ic_is "IC-C3 a deleted file is in removed (exit 1)" "d.exit === 1 && r.removed.join() === 'agents/a.md' && r.added.length === 0"

  ic_base c4
  ic_away "$AG/a.md"; ln -s "$IC/nowhere" "$AG/a.md"
  ic_check
  ic_is "IC-C4 a dangling link in scope is unreadable, not removed (exit 1)" "d.exit === 1 && r.status === 'mismatch' && r.unreadable.join() === 'agents/a.md' && r.removed.length === 0"
  ln -s "$IC/nowhere" "$SK/gone-dir"
  ic_check
  ic_is "IC-C4 a dangling link without .md is not in scope" "r.unreadable.join() === 'agents/a.md'"

  if [[ "$(id -u)" -eq 0 ]]; then
    results+=("SKIP  IC-C5 mode 000 file and directory (running as root)")
  else
    ic_base c5
    chmod 000 "$AG/a.md"
    ic_check
    ic_is "IC-C5 a mode 000 file is unreadable (exit 1)" "d.exit === 1 && r.unreadable.join() === 'agents/a.md' && r.files_checked === 1"
    chmod 600 "$AG/a.md"; chmod 000 "$SK/s1"
    ic_check
    ic_is "IC-C5 an unreadable directory is listed in unreadable (exit 1)" "d.exit === 1 && r.unreadable.join() === 'skills/s1'"
    chmod 700 "$SK/s1"
  fi

  ic_base c6
  ic_away "$AG"; ic_away "$SK"
  ic_check
  ic_is "IC-C6 missing directories give 0 files and every lock entry in removed" "d.exit === 1 && r.files_checked === 0 && r.removed.join() === 'agents/a.md,skills/s1/SKILL.md' && r.unreadable.length === 0"

  ic_base r1
  ic_check
  ic_eq "IC-R1 a result without drift has exactly the eleven fixed fields" "Object.keys(r).sort()" added agent_refreshes files_checked host lock_generated_at lock_path lock_schema mismatches removed status unreadable
  ic_is "IC-R1 the five lists are empty, host, schema, path and generated_at are the lock's" "[r.mismatches, r.added, r.removed, r.unreadable, r.agent_refreshes].every((l) => Array.isArray(l) && l.length === 0) && r.host === 'h1' && r.lock_schema === 2 && r.lock_path.endsWith('/lock.json') && r.lock_generated_at === '2026-12-22T00:00:00Z'"
  ic_file "$AG/z.md"; ic_file "$AG/b.md"
  ic_check
  ic_is "IC-R1 filled lists are sorted" "r.added.join() === 'agents/b.md,agents/z.md'"

  local s
  for s in ok:0 mismatch:1 no_baseline:1 lock_unusable:2 something_else:2; do
    OUT="$(node "$IC_DRIVER" "$IC_LIB" exit "${s%:*}" 2>&1)"
    ic_is "IC-X0 exit code of status ${s%:*} is ${s#*:}" "d.exit === ${s#*:}"
  done
}

ic_key_cases() {
  ic_tree k1
  ic_file "$AG/a.md"
  ic_lock "$IC/lock.json" 1 16 a.md "$AG/a.md"
  ic_check
  ic_is "IC-K1 a legacy lock (bare key, 16 hex) matches: ok, schema 1, 1 file" "d.exit === 0 && r.lock_schema === 1 && r.files_checked === 1"
  ic_file "$SK/s1/SKILL.md"
  ic_check
  ic_is "IC-K1 a new skill file next to a legacy lock is added (exit 1)" "d.exit === 1 && r.added.join() === 'skills/s1/SKILL.md'"

  ic_tree k2
  ic_file "$AG/x.md" "agent x"; ic_file "$SK/x.md" "skill x"
  ic_lock "$IC/lock.json" 1 16 x.md "$AG/x.md"
  ic_check
  ic_is "IC-K2 a legacy bare key takes agents/ first; the skills/ file of the same name is added" "d.exit === 1 && r.mismatches.length === 0 && r.added.join() === 'skills/x.md'"
  ic_away "$AG/x.md"
  ic_lock "$IC/lock.json" 1 16 x.md "$SK/x.md"
  ic_check
  ic_is "IC-K2 without agents/<key> a legacy bare key means skills/<key>" "d.exit === 0"

  ic_tree k3
  ic_file "$AG/a.md"
  ic_lock "$IC/lock.json" 2 64 agents/a.md "$AG/a.md"
  # same first 16 characters, different tail: a 64-hex value matches on full equality only
  sed -i.bak -E 's/("agents\/a.md": "[0-9a-f]{16})[0-9a-f]{48}/\1000000000000000000000000000000000000000000000000/' "$IC/lock.json"
  ic_check
  ic_is "IC-K3 a 64-hex value matches only on full equality" "d.exit === 1 && r.mismatches.length === 1"

  ic_tree k4
  printf '\xef\xbb\xbfbom \xff\xfe not utf8\n' >"$AG/a.md"
  ic_walk
  ic_is "IC-K4 BOM and invalid UTF-8: the hash is over the bytes (equals sha256sum)" "d.files['agents/a.md'] === '$(ic_sha "$AG/a.md")'"

  ic_tree p1
  local i
  for i in $(seq 1 22); do printf 'agent %s\n' "$i" >"$AG/a$i.md"; done
  for i in $(seq 1 83); do mkdir -p "$SK/s$i/workflows"; printf 's %s\n' "$i" >"$SK/s$i/SKILL.md"; printf 'w %s\n' "$i" >"$SK/s$i/workflows/a.md"; printf 'x %s\n' "$i" >"$SK/s$i/workflows/b.md"; done
  local t0 t1
  t0="$(ic_now)"; ic_walk; t1="$(ic_now)"
  ic_is "IC-P1 a synthetic tree of 271 files is complete" "d.keys.length === 271 && d.unreadable.length === 0"
  assert "IC-P1 the walk over 271 files takes under 2 seconds" "$([[ $((t1 - t0)) -lt 2000 ]] && echo 1 || echo 0)"
}

# ---------- through the CLI and the library entry (scratch vault, scratch git repo for the gate log) ----------

# the host id of spec 060, from the shell
IC_HOST="$(hostname | tr '[:upper:]' '[:lower:]' | cut -d. -f1 | sed 's/[^a-z0-9-]/-/g')"

# ic_env <name>: ic_tree plus a scratch vault, HOME and git repo
ic_env() {
  ic_tree "$1"
  VA="$IC/vault"; CANON="$VA/pattern/a1-learnings/_canonical"; HO="$IC/home"; REPO="$IC/repo"
  HOSTLOCK="$CANON/agents.lock.$IC_HOST.json"; LEGACY="$CANON/agents.lock.json"; AUDIT="$CANON/agents.lock.$IC_HOST.audit.jsonl"
  mkdir -p "$CANON" "$HO" "$REPO"
  (cd "$REPO" && GIT_CEILING_DIRECTORIES="$IC" GIT_CONFIG_NOSYSTEM=1 HOME="$HO" git init -q .)
}
# one agent, one skill, a matching host lock
ic_env_base() {
  ic_env "$1"
  ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"
  ic_lock "$HOSTLOCK" 2 64 agents/a.md "$AG/a.md" skills/s1/SKILL.md "$SK/s1/SKILL.md"
}
# the plain check; OUT stdout, ERR stderr, RC exit
ic_cli() {
  OUT="$(cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --phase fix-x "$@" 2>"$IC/stderr")"
  RC=$?
  ERR="$(cat "$IC/stderr")"
}
ic_canon() { [[ -d "$CANON" ]] && (cd "$CANON" && find . | sort && find . -type f -exec sha256sum {} + | sort); }
ic_gate() { tail -n 1 "$REPO/.a1/phases/fix-x/gate-log.jsonl" 2>/dev/null | node -e 'let s = ""; process.stdin.on("data", (c) => { s += c; }).on("end", () => { try { const l = JSON.parse(s); console.log([l.gate, l.verdict, l.exit].join(" ")); } catch (e) { console.log("no gate line"); } });'; }
ic_summary_lines() { grep -c '^fix integrity-check: ' "$IC/stderr"; }
# ic_status <name> <exit> <status> <verdict>: exit code, JSON status, gate-log line, and _canonical unchanged since $BEFORE
ic_status() {
  assert_rc "$1: exit" "$2" "$RC" "$OUT $ERR"
  ic_is "$1: status $3" "d.status === '$3'"
  assert "$1: gate-log line fix-integrity $4 $2" "$([[ "$(ic_gate)" == "fix-integrity $4 $2" ]] && echo 1 || echo 0)"
  assert "$1: _canonical byte-identical" "$([[ "$(ic_canon)" == "$BEFORE" ]] && echo 1 || echo 0)"
}
# ic_unusable <name> <reason js expression over d.reason>
ic_unusable() {
  BEFORE="$(ic_canon)"
  ic_cli
  ic_status "$1" 2 lock_unusable error
  ic_is "$1: reason" "$2"
  assert "$1: one summary line on stderr" "$([[ "$(ic_summary_lines)" == 1 ]] && echo 1 || echo 0)"
}

ic_cli_cases() {
  ic_env_base x1
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-X1 matching host lock" 0 ok pass
  ic_is "IC-X1 lock path, schema 2, host id from the hostname" "d.lock_path === '$HOSTLOCK' && d.lock_schema === 2 && d.host === '$IC_HOST'"

  ic_env_base x2
  ic_file "$SK/s1/SKILL.md" overwritten
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-X2 one overwritten file" 1 mismatch fail
  ic_is "IC-X2 exactly that key with expected and actual" "d.mismatches.length === 1 && d.mismatches[0].file === 'skills/s1/SKILL.md' && d.mismatches[0].actual === '$(ic_sha "$SK/s1/SKILL.md")' && /^[0-9a-f]{64}$/.test(d.mismatches[0].expected)"
  assert "IC-X2 one summary line on stderr" "$([[ "$(ic_summary_lines)" == 1 ]] && echo 1 || echo 0)"

  ic_env_base x3
  printf '{broken' >"$HOSTLOCK"
  ic_unusable "IC-X3 host lock {broken" "d.reason.startsWith('invalid_json: ') && d.lock_path === '$HOSTLOCK'"

  ic_env x4
  ic_file "$AG/a.md"
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-X4 no lock at all (IC-N1)" 1 no_baseline fail
  ic_is "IC-N1 no baseline: hint names --refresh-all, files are counted" "d.hint.includes('--refresh-all') && d.files_checked === 1 && d.lock_schema === null && d.added.length === 0"
  assert "IC-N1 no file under _canonical" "$([[ -z "$(find "$CANON" -type f)" ]] && echo 1 || echo 0)"

  # IC-N2: a check writes nothing with a legacy lock either (ok and mismatch)
  ic_env n2
  ic_file "$AG/a.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-N2 legacy lock, clean" 0 ok pass
  ic_is "IC-N2 the legacy lock is used read-only" "d.lock_path === '$LEGACY' && d.lock_schema === 1"
  ic_file "$AG/a.md" changed; ic_cli
  ic_status "IC-N2 legacy lock, drift" 1 mismatch fail

  ic_env_base n4
  ic_file "$AG/a.md" changed
  ic_lock "$LEGACY" 1 16 a.md "$AG/a.md" # the legacy lock would match: the host lock wins
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-N4 host lock wins over a matching legacy lock" 1 mismatch fail
}

ic_unusable_cases() {
  ic_env_base u1; printf '{"schema": 2}\n' >"$HOSTLOCK"
  ic_unusable "IC-U1 no hashes object" "d.reason === 'hashes_missing'"
  ic_env_base u2; printf '{"schema": 2, "hashes": ["a"]}\n' >"$HOSTLOCK"
  ic_unusable "IC-U2 hashes is a list" "d.reason === 'hashes_missing'"
  local v n=0
  for v in '"ABCDEF0123456789"' '"0123456789abcde"' '"0123456789abcdef0"' '17' 'null'; do
    n=$((n + 1))
    ic_env_base "u3-$n"; printf '{"schema": 2, "hashes": {"agents/a.md": %s}}\n' "$v" >"$HOSTLOCK"
    ic_unusable "IC-U3 hash value $v" "d.reason === 'hash_invalid'"
  done
  ic_env_base u4; a1_dir="$HOSTLOCK"; ic_away "$a1_dir"; mkdir "$HOSTLOCK"
  ic_unusable "IC-U4 the lock cannot be read (a directory)" "d.reason.startsWith('unreadable')"
  ic_env_base u5; printf '{"schema": 3, "hashes": {}}\n' >"$HOSTLOCK"
  ic_unusable "IC-U5 lock written by a newer version" "d.reason === 'schema_unsupported' && d.lock_schema === null"

  ic_env_base u6; printf '{broken\n' >"$AUDIT"
  ic_unusable "IC-U6 an invalid audit line" "d.reason === 'audit_unusable' && d.lock_schema === 2"
  ic_env_base u6b; mkdir "$AUDIT"
  ic_unusable "IC-U6 the audit path is a directory" "d.reason === 'audit_unusable'"
  ic_env_base u6c; printf '%s\n' '{"action":"refresh","by":"agent","id":"r-1"}' >"$AUDIT"; printf '{"action":"refre' >>"$AUDIT"
  ic_unusable "IC-U6 a half line at the end" "d.reason === 'audit_unusable'"
  ic_env_base u7; printf '%s\n' '{"action":"refresh-all","by":"agent","id":"r-1"}' >"$AUDIT"
  ic_unusable "IC-U7 an agent refresh-all line" "d.reason === 'audit_unusable'"
  ic_env u7b; ic_file "$AG/a.md"; printf '{broken\n' >"$AUDIT"
  ic_unusable "IC-U7 an invalid audit line without any lock" "d.reason === 'audit_unusable'"

  ic_env_base u7c
  printf '%s\n' '{broken' '{"action":"refresh","by":"agent","id":"r-old"}' '{"action":"refresh-all","by":"owner","id":"r-2"}' '{"action":"refresh","by":"owner","id":"r-3"}' '{"action":"refresh","by":"agent","id":"r-4"}' >"$AUDIT"
  printf '%s' '{"action":"refresh","by":"agent","id":"r-5"}' >>"$AUDIT"
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-N3 lines before the owner's refresh-all are not parsed" 0 ok pass
  ic_is "IC-N3 the agent refreshes after it are listed, oldest first" "d.agent_refreshes.map((l) => l.id).join() === 'r-4,r-5'"

  ic_env_base u8
  ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"
  ic_away "$HOSTLOCK"; ln -s "$IC/nowhere" "$HOSTLOCK"
  ic_unusable "IC-U8 a dangling host lock does not fall back to the legacy lock" "d.reason.startsWith('unreadable') && d.lock_path === '$HOSTLOCK'"
  ic_env u8b; ic_file "$AG/a.md"; printf 'not json\n' >"$LEGACY"
  ic_unusable "IC-U8 an unusable legacy lock" "d.reason.startsWith('invalid_json: ') && d.lock_path === '$LEGACY'"
}

# ic_lib [hostname]: fix.cjs's library function; OUT = {result, alive}
ic_lib() {
  OUT="$(cd "$REPO" && env GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" A1_HOST_ID=other-host node "$IC_DRIVER" "$IC_LIB" library "$AG" "$SK" "$@" 2>"$IC/stderr")"
  RC=$?
}

ic_library_cases() {
  ic_env_base l1; ic_file "$AG/a.md" changed
  ic_lib
  ic_is "IC-L0 library: drift is returned, the process goes on, exit code untouched" "d.alive === true && d.exitCode === null && r.status === 'mismatch' && d.exit === 1"
  ic_env l2
  ic_lib
  ic_is "IC-L0 library: no baseline is returned" "d.alive === true && r.status === 'no_baseline' && d.exitCode === null"
  ic_env l3; printf '{broken' >"$HOSTLOCK"
  ic_lib
  ic_is "IC-L0 library: an unusable lock is returned" "d.alive === true && r.status === 'lock_unusable' && d.exitCode === null"

  ic_env u9; ic_file "$AG/a.md"
  ic_lock "$CANON/agents.lock.my-mac.json" 2 64 agents/a.md "$AG/a.md"
  ic_lib 'My_Mac.local'
  ic_is "IC-U9 host id: lower case, cut at the first dot, other characters '-'; A1_HOST_ID has no influence" "r.host === 'my-mac' && r.status === 'ok'"
}

# SC-002, synthetic: 21 legacy keys (19 on disk and matching, 2 gone), 22 agent files (3 unknown)
ic_state_case() {
  ic_env s1
  local i pairs=()
  for i in $(seq 1 19); do ic_file "$AG/a$i.md"; pairs+=("a$i.md" "$AG/a$i.md"); done
  for i in 1 2; do ic_file "$IC/gone/g$i.md"; pairs+=("g$i.md" "$IC/gone/g$i.md"); done
  for i in 1 2 3; do ic_file "$AG/new$i.md"; done
  ic_lock "$LEGACY" 1 16 "${pairs[@]}"
  BEFORE="$(ic_canon)"; ic_cli
  ic_status "IC-S1 the measured state" 1 mismatch fail
  ic_is "IC-S1 19 matching, 3 added agents, 2 removed" "d.files_checked === 22 && d.mismatches.length === 0 && d.added.join() === 'agents/new1.md,agents/new2.md,agents/new3.md' && d.removed.length === 2"
}

run_integrity_cases() {
  ic_scope_cases
  ic_compare_cases
  ic_key_cases
  ic_cli_cases
  ic_unusable_cases
  ic_library_cases
  ic_state_case
}
