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
#   IC-F1  the refresh replaces all entries instead of one                -> IC-F1
#   IC-F5  the "entry already matches" test removed                       -> IC-F5
#   IC-V1  the repeated-flag test removed                                 -> IC-V1
#   IC-V6  an unknown argument is ignored with a refresh flag             -> IC-V6
#   IC-V7  the key is looked up on disk (joined to a path)                -> IC-V7
#   IC-V8  the unreadable-parent test removed                             -> IC-V8
#   IC-A2  the lock is written before the audit line                      -> IC-A2
#   IC-A4  no newline is added before the appended line                   -> IC-A4
#   IC-A6  `by` taken from an argument, or an error reads as owner         -> IC-V6, IC-A6
#   IC-L2  the exclusive lock removed                                     -> IC-L2, IC-L4
#   IC-L4  hash and lock content taken before the exclusive section       -> IC-L4
#   IC-O12 the TTY test of the owner check removed                        -> IC-O12
#   IC-O12 the context test of the owner check removed                    -> IC-O12
#   IC-T1  the second snapshot is not compared                            -> IC-T1, IC-T2, IC-T3
#   IC-Q5  any refresh-all line acknowledges                              -> IC-Q5, IC-U7
#   IC-O13 typed text is not discarded before the prompt                  -> IC-O13
#   IC-H3  the lock directory follows the current worktree                -> IC-H3
#   IC-I1  the retro check does not read the audit file                   -> IC-I1, IC-I4, IC-I5
#   IC-I2  the id alone (or the key alone) names a refresh                -> IC-I2
#   IC-I3  refreshes of every scope count                                 -> IC-I3
#   IC-I4  the lookup stops at the last refresh-all line                  -> IC-I4
#   IC-I7  the retro check takes the store that creates it                -> IC-I7
#   IC-M2  a probe error is not caught                                    -> IC-M2
#   IC-M4  the key is put into the message unescaped                      -> IC-M4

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
  # a schema-2 host lock comes with the audit line its own write would have left
  local audit="${out%.json}.audit.jsonl"
  if [[ "$schema" == 2 && "$out" == */agents.lock.*.json && ! -e "$audit" && ! -L "$audit" ]]; then ic_seed >"$audit"; fi
}
ic_seed() { printf '%s\n' '{"action":"refresh-all","by":"owner","id":"r-seed"}'; }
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
  ic_is "IC-W6 a FIFO and a device are not opened: no entries, listed as unreadable" "d.keys.join() === 'agents/a.md' && d.unreadable.join() === 'agents/dev.md,agents/pipe.md'"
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
  ic_env_base u6b; ic_away "$AUDIT"; mkdir "$AUDIT"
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

# ---------- refresh of one entry ----------

# three entries: ag/a.md, sk/s1/SKILL.md, sk/s1/w.md
ic_ref_base() {
  ic_env "$1"
  ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"; ic_file "$SK/s1/w.md"
  ic_lock "$HOSTLOCK" 2 64 agents/a.md "$AG/a.md" skills/s1/SKILL.md "$SK/s1/SKILL.md" skills/s1/w.md "$SK/s1/w.md"
}
ic_refresh() { ic_cli --refresh "$1" --reason "agent text updated in commit abc1234" "${@:2}"; }
# ic_drv <deps-json> <args...>: runRefresh with injected deps; OUT = {code, result, listing, asked}
ic_drv() {
  OUT="$(cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$IC_DRIVER" "$IC_LIB" refresh "$1" --agents-dir "$AG" --skills-dir "$SK" "${@:2}" 2>"$IC/stderr")"
  RC=$?
}
# ic_entry <key>: the value in the host lock, "-" when there is no entry
ic_entry() { node -e 'const h = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).hashes; process.stdout.write(Object.prototype.hasOwnProperty.call(h, process.argv[2]) ? h[process.argv[2]] : "-")' "$HOSTLOCK" "$1"; }
# lines written by the code under test (the seeded one does not count)
ic_audit_count() { { grep -v '"id":"r-seed"' "$AUDIT" 2>/dev/null || true; } | grep -c .; }
# ic_true <name> <command...>: the command succeeds
ic_true() { local name="$1"; shift; if "$@"; then assert "$name" 1; else assert "$name" 0; results+=("      output (rc ${RC:-}): ${OUT:0:600} ${ERR:-}"); fi; }
ic_unchanged() { [[ "$(ic_canon)" == "$BEFORE" ]]; }
# ic_refused <name> <reason> <args...>: through the CLI: exit 2, refresh_refused, that reason, nothing written
ic_refused() {
  local name="$1" reason="$2"
  shift 2
  BEFORE="$(ic_canon)"; ic_cli "$@"
  assert_rc "$name: exit" 2 "$RC" "$OUT $ERR"
  ic_is "$name: refresh_refused, $reason" "d.status === 'refresh_refused' && d.reason === '$reason'"
  ic_true "$name: _canonical byte-identical" ic_unchanged
}

ic_refresh_cases() {
  ic_ref_base f1
  local skill_before w_before
  skill_before="$(ic_entry skills/s1/SKILL.md)"; w_before="$(ic_entry skills/s1/w.md)"
  ic_file "$AG/a.md" "new agent text"; ic_file "$SK/s1/SKILL.md" "new skill text"
  ic_refresh agents/a.md
  assert_rc "IC-F1 refresh of one of two changed files: exit" 3 "$RC" "$OUT $ERR"
  ic_true "IC-F1 the entry holds the new 64-hex hash" test "$(ic_entry agents/a.md)" = "$(ic_sha "$AG/a.md")"
  ic_true "IC-F1 the other two values are unchanged" test "$(ic_entry skills/s1/SKILL.md) $(ic_entry skills/s1/w.md)" = "$skill_before $w_before"
  ic_is "IC-F1 mismatches names only the other file" "d.status === 'mismatch' && d.mismatches.map((m) => m.file).join() === 'skills/s1/SKILL.md'"
  ic_is "IC-F1 refreshed is {id, file, old, new}" "d.refreshed.length === 1 && Object.keys(d.refreshed[0]).join() === 'id,file,old,new' && d.refreshed[0].file === 'agents/a.md' && d.refreshed[0].new === '$(ic_sha "$AG/a.md")' && /^r-[0-9a-f]{12}$/.test(d.refreshed[0].id)"
  ic_is "IC-F1 notify: route report, message starts with the id" "d.notify.route === 'report' && d.notify.message.startsWith('[lock-refresh:' + d.refreshed[0].id + ']')"
  ic_true "IC-F1 the gate log records exit 3 as error" test "$(ic_gate)" = "fix-integrity error 3"

  ic_ref_base f2; ic_file "$SK/new/SKILL.md"
  ic_refresh skills/new/SKILL.md
  assert_rc "IC-F2 a new file: exit" 3 "$RC" "$OUT $ERR"
  ic_true "IC-F2 it becomes a new entry" test "$(ic_entry skills/new/SKILL.md)" = "$(ic_sha "$SK/new/SKILL.md")"
  ic_is "IC-F2 old is null, the check is ok" "d.refreshed[0].old === null && d.status === 'ok'"

  ic_ref_base f3; ic_away "$SK/s1/w.md"
  ic_refresh skills/s1/w.md
  assert_rc "IC-F3 a deleted file: exit" 3 "$RC" "$OUT $ERR"
  ic_true "IC-F3 its entry is removed" test "$(ic_entry skills/s1/w.md)" = "-"
  ic_is "IC-F3 new is null, the check is ok" "d.refreshed[0].new === null && d.status === 'ok'"

  ic_ref_base f5
  BEFORE="$(ic_canon)"; ic_refresh agents/a.md
  assert_rc "IC-F5 the entry already matches: exit of a plain check" 0 "$RC" "$OUT $ERR"
  ic_is "IC-F5 refreshed is empty, no notify" "d.refreshed.length === 0 && d.notify === undefined"
  ic_true "IC-F5 nothing is written" ic_unchanged
  ic_file "$SK/s1/w.md" drift
  ic_refresh agents/a.md
  assert_rc "IC-F5 matching entry next to drift: exit of a plain check" 1 "$RC" "$OUT $ERR"
  ic_true "IC-F5 nothing is written next to drift" ic_unchanged

  ic_ref_base f6
  BEFORE="$(ic_canon)"
  ic_drv '{"hostname":"renamed-host","isTty":false,"scope":"fix-x"}' --refresh agents/a.md --reason r
  ic_is "IC-F6 after a host name change the refresh finds no host lock" "d.code === 2 && r.reason === 'no_host_lock' && r.hint.includes('--refresh-all')"
  ic_true "IC-F6 nothing is written" ic_unchanged

  ic_ref_base f7
  ic_file "$IC/clone/one.md"; ic_file "$IC/clone/two.md"; ln -s "$IC/clone" "$SK/linked"
  ic_refresh skills/linked/one.md
  ic_is "IC-F7 first of two files behind one link" "d.added.join() === 'skills/linked/two.md'"
  ic_refresh skills/linked/two.md
  ic_is "IC-F7 the second call settles it" "d.status === 'ok'"
  ic_true "IC-F7 two audit lines" test "$(ic_audit_count)" = 2
}

ic_refusal_cases() {
  ic_ref_base v1
  ic_file "$AG/a.md" changed; ic_file "$SK/s1/SKILL.md" changed
  local ok=(--reason r)
  ic_refused "IC-V1 a repeated --refresh" arguments_invalid --refresh agents/a.md --refresh skills/s1/SKILL.md "${ok[@]}"
  ic_refused "IC-V1 a repeated --refresh in the = form" arguments_invalid --refresh=agents/a.md --refresh skills/s1/SKILL.md "${ok[@]}"
  ic_refused "IC-V1 a repeated --reason" arguments_invalid --refresh agents/a.md --reason r --reason s
  ic_refused "IC-V2 a further positional argument" arguments_invalid --refresh agents/a.md skills/s1/SKILL.md "${ok[@]}"
  ic_refused "IC-V3 a comma list" unknown_key --refresh agents/a.md,skills/s1/SKILL.md "${ok[@]}"
  ic_refused "IC-V3 a glob" unknown_key --refresh 'agents/*' "${ok[@]}"
  ic_refused "IC-V4 no reason" reason_invalid --refresh agents/a.md
  ic_refused "IC-V4 an empty reason" reason_invalid --refresh agents/a.md --reason=
  ic_refused "IC-V4 a two-line reason" reason_invalid --refresh agents/a.md --reason $'a\nb'
  ic_refused "IC-V4 a Unicode line separator" reason_invalid --refresh agents/a.md --reason $'a\xe2\x80\xa8b'
  ic_refused "IC-V4 a control character" reason_invalid --refresh agents/a.md --reason $'a\x1bb'
  ic_refused "IC-V4 a reason of 301 characters" reason_invalid --refresh agents/a.md --reason "$(printf 'x%.0s' $(seq 1 301))"
  ic_refused "IC-V6 --yes" arguments_invalid --refresh agents/a.md "${ok[@]}" --yes
  ic_refused "IC-V6 --by" arguments_invalid --refresh agents/a.md "${ok[@]}" --by owner
  ic_refused "IC-V6 an unknown flag" arguments_invalid --refresh agents/a.md "${ok[@]}" --force
  ic_refused "IC-V6 --refresh without a value" arguments_invalid "${ok[@]}" --refresh
  ic_refused "IC-V9 --refresh together with --refresh-all" arguments_invalid --refresh agents/a.md --refresh-all "${ok[@]}"
  ic_refused "IC-V9 --refresh together with --fix-id" arguments_invalid --refresh agents/a.md "${ok[@]}" --fix-id 2026-12-22-x
  ic_refused "IC-V9 --refresh-all without a terminal" owner_terminal_required --refresh-all "${ok[@]}"

  ic_ref_base v5
  ic_file "$AG/a.md" changed
  BEFORE="$(ic_canon)"
  OUT="$(cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --refresh agents/a.md --reason r 2>"$IC/stderr")"; RC=$?
  ic_is "IC-V5 an agent call without --phase" "d.status === 'refresh_refused' && d.reason === 'phase_required'"
  ic_true "IC-V5 exit 2, nothing written" test "$RC" = 2 -a "$(ic_canon)" = "$BEFORE"

  ic_ref_base v7
  ic_file "$IC/x.md"; ic_file "$AG/.hidden.md"; ic_file "$SK/s1/_learning.md"
  ic_lock "$HOSTLOCK" 2 64 agents/a.md "$AG/a.md" agents/../x.md "$IC/x.md"
  ic_refused "IC-V7 a .. key outside the scope" key_invalid --refresh ../x.md --reason r
  ic_refused "IC-V7 a .. key that the lock carries" key_invalid --refresh agents/../x.md --reason r
  ic_refused "IC-V7 an absolute path" key_invalid --refresh "$AG/a.md" --reason r
  ic_refused "IC-V7 a wrong prefix" key_invalid --refresh ag/a.md --reason r
  ic_refused "IC-V7 an excluded file that exists on disk" unknown_key --refresh agents/.hidden.md --reason r
  ic_refused "IC-V7 _learning.md" unknown_key --refresh skills/s1/_learning.md --reason r

  ic_ref_base v8
  ic_away "$AG/a.md"; ln -s "$IC/nowhere" "$AG/a.md"
  ic_refused "IC-V8 an unreadable file" entry_unreadable --refresh agents/a.md --reason r
  if [[ "$(id -u)" -eq 0 ]]; then
    results+=("SKIP  IC-V8 key below a mode 000 directory (running as root)")
  else
    chmod 000 "$SK/s1"
    ic_refused "IC-V8 a key below an unreadable directory is not taken as deleted" entry_unreadable --refresh skills/s1/w.md --reason r
    chmod 700 "$SK/s1"
  fi

  ic_env v10; ic_file "$AG/a.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"; ic_file "$AG/a.md" changed
  ic_refused "IC-V10 only a legacy lock" no_host_lock --refresh agents/a.md --reason r
  ic_is "IC-V10 the hint names --refresh-all" "d.hint.includes('--refresh-all')"
  ic_ref_base v11; printf '{"schema": 3, "hashes": {}}' >"$HOSTLOCK"
  ic_refused "IC-V11 a lock of a newer version" schema_unsupported --refresh agents/a.md --reason r
  ic_ref_base v12; printf '{broken\n' >"$AUDIT"; ic_file "$AG/a.md" changed
  ic_refused "IC-V12 an unusable audit file" audit_unusable --refresh agents/a.md --reason r
}

ic_audit_cases() {
  ic_ref_base a1; ic_file "$AG/a.md" changed
  ic_refresh agents/a.md
  ic_true "IC-A1 exactly one audit line" test "$(ic_audit_count)" = 1
  OUT="$(tail -n 1 "$AUDIT")"
  ic_is "IC-A1 audit fields" "Object.keys(d).join() === 'id,ts,host,by,action,scope,reason,changes,scope_dirs' && /^r-[0-9a-f]{12}$/.test(d.id) && !isNaN(Date.parse(d.ts)) && d.host === '$IC_HOST' && d.by === 'agent' && d.action === 'refresh' && d.scope === 'fix-x' && d.reason === 'agent text updated in commit abc1234'"
  ic_is "IC-A1 one change for agents/a.md" "d.changes.length === 1 && d.changes[0].file === 'agents/a.md' && d.changes[0].new === '$(ic_sha "$AG/a.md")' && /^[0-9a-f]{64}$/.test(d.changes[0].old)"

  ic_ref_base a2; ic_file "$AG/a.md" changed
  BEFORE="$(ic_canon)"
  ic_drv '{"isTty":false,"scope":"fix-x","failAppend":true}' --refresh agents/a.md --reason r
  ic_is "IC-A2 a failing append: audit_write_failed" "d.code === 2 && r.reason === 'audit_write_failed'"
  ic_true "IC-A2 the lock is unchanged" ic_unchanged

  ic_ref_base a3; ic_file "$AG/a.md" changed; ic_away "$AUDIT"; mkdir "$AUDIT"
  ic_refused "IC-A3 the audit path is a directory" audit_unusable --refresh agents/a.md --reason r
  ic_ref_base a3b; ic_file "$AG/a.md" changed; printf '' >"$IC/elsewhere"; ic_away "$AUDIT"; ln -s "$IC/elsewhere" "$AUDIT"
  ic_refused "IC-A3 a planted audit link" audit_unusable --refresh agents/a.md --reason r
  ic_true "IC-A3 nothing is written through the link" test ! -s "$IC/elsewhere"

  ic_ref_base a4; ic_file "$AG/a.md" changed
  printf '%s' '{"action":"refresh","by":"agent","id":"r-old"}' >"$AUDIT"
  ic_refresh agents/a.md
  ic_true "IC-A4 the append starts on a new line" test "$(ic_audit_count)" = 2
  ic_cli
  ic_is "IC-A4 both lines are readable afterwards" "d.status === 'ok' && d.agent_refreshes.length === 2"

  ic_ref_base a5; ic_file "$AG/a.md" changed
  local old; old="$(ic_entry agents/a.md)"
  ic_drv '{"isTty":false,"scope":"fix-x","failWrite":true}' --refresh agents/a.md --reason r
  ic_is "IC-A5 a failing lock write: lock_write_failed" "d.code === 2 && r.reason === 'lock_write_failed'"
  ic_true "IC-A5 the audit line is there, the lock is old" test "$(ic_audit_count) $(ic_entry agents/a.md)" = "1 $old"
  ic_cli
  assert_rc "IC-A5 the next check still exits" 1 "$RC" "$OUT"

  local case_
  for case_ in 'owner|{"isTty":true,"context":null}' 'agent|{"isTty":false,"context":null,"scope":"fix-x"}' \
    'agent|{"isTty":true,"context":"environment: CLAUDECODE","scope":"fix-x"}' 'agent|{"isTty":true,"context":"throw","scope":"fix-x"}'; do
    ic_ref_base a6; ic_seed >"$AUDIT"; ic_file "$AG/a.md" "changed for ${case_#*|}"
    ic_drv "${case_#*|}" --refresh agents/a.md --reason r
    OUT="$(tail -n 1 "$AUDIT")"
    ic_is "IC-A6 by is derived: ${case_#*|} -> ${case_%%|*}" "d.by === '${case_%%|*}'"
  done
}

# a second process that holds the exclusive lock of the host lock until release() is called
ic_hold() {
  node -e 'const fs = require("fs"); const l = require(process.argv[1]); l.acquireLockOrThrow(process.argv[2]); fs.writeFileSync(process.argv[3], "held"); const t = setInterval(() => { if (fs.existsSync(process.argv[4])) { clearInterval(t); l.releaseReservationsLock(process.argv[2] + ".lock"); } }, 50); setTimeout(() => process.exit(3), 30000).unref();' \
    "$IC_LIB/locks.cjs" "$HOSTLOCK" "$IC/held" "$IC/release" &
  HOLDER=$!
  local i
  for i in $(seq 1 100); do [[ -f "$IC/held" ]] && return 0; sleep 0.05; done
  return 1
}
ic_release() { printf 'go' >"$IC/release"; wait "$HOLDER"; }

ic_lock_cases() {
  ic_ref_base l1x; ic_file "$AG/a.md" changed; ic_file "$SK/s1/SKILL.md" changed
  local key rc1 rc2 p1 p2
  (cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --refresh agents/a.md --reason r --phase fix-x >"$IC/p1" 2>&1) & p1=$!
  (cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --refresh skills/s1/SKILL.md --reason r --phase fix-x >"$IC/p2" 2>&1) & p2=$!
  wait "$p1"; rc1=$?; wait "$p2"; rc2=$?
  ic_true "IC-L1 two parallel refreshes both exit 3" test "$rc1 $rc2" = "3 3"
  ic_true "IC-L1 both entries are updated" test "$(ic_entry agents/a.md) $(ic_entry skills/s1/SKILL.md)" = "$(ic_sha "$AG/a.md") $(ic_sha "$SK/s1/SKILL.md")"
  ic_true "IC-L1 two audit lines" test "$(ic_audit_count)" = 2

  ic_ref_base l2x; ic_file "$AG/a.md" changed
  ic_true "IC-L2 the holder has the lock" ic_hold
  ic_refused "IC-L2 a lock held by a live process" lock_busy --refresh agents/a.md --reason r
  ic_release

  ic_ref_base l3x; ic_file "$AG/a.md" changed; printf 'keep' >"$IC/elsewhere"; ln -s "$IC/elsewhere" "$HOSTLOCK.lock"
  ic_refused "IC-L3 a planted lock link" lock_unsafe --refresh agents/a.md --reason r
  ic_true "IC-L3 the link target is untouched" test "$(cat "$IC/elsewhere")" = keep

  # while the call waits for the lock, the file and another entry change: both must be read after the wait
  ic_ref_base l4x; ic_file "$AG/a.md" "state at the start"
  ic_true "IC-L4 the holder has the lock" ic_hold
  (cd "$REPO" && env -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" A1_VAULT_ROOT="$VA" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --refresh agents/a.md --reason r --phase fix-x >"$IC/p1" 2>&1) & p1=$!
  sleep 1.5
  ic_file "$AG/a.md" "state after the wait"
  ic_lock "$HOSTLOCK" 2 64 agents/a.md "$AG/a.md" skills/s1/SKILL.md "$AG/a.md" skills/s1/w.md "$SK/s1/w.md"
  ic_file "$AG/a.md" "state at release"
  ic_release
  wait "$p1"; rc1=$?
  ic_true "IC-L4 the waiting refresh records" test "$rc1" = 3
  ic_true "IC-L4 the hash is of the file at write time" test "$(ic_entry agents/a.md)" = "$(ic_sha "$AG/a.md")"
  ic_true "IC-L4 the other entry written meanwhile is kept" test "$(ic_entry skills/s1/SKILL.md)" != "$(ic_sha "$SK/s1/SKILL.md")"
}

ic_fired() { OUT="$(cd "$REPO" && HOME="$HO" node "$TOOLS" gates fired --log "$REPO/.a1/phases/fix-x/gate-log.jsonl" 2>&1)"; }

ic_gate_cases() {
  ic_ref_base g1; ic_file "$AG/a.md" changed
  ic_refresh agents/a.md
  ic_fired
  ic_true "IC-G2 a refresh as the last call reads as fail" grep -qF '{id: fix-integrity, verdict: fail, caught: true}' <<<"$OUT"
  ic_cli
  local two; two="$(tail -n 2 "$REPO/.a1/phases/fix-x/gate-log.jsonl" | node -e 'console.log(require("fs").readFileSync(0, "utf8").trim().split("\n").map((l) => { const d = JSON.parse(l); return d.verdict + " " + d.exit; }).join(","))')"
  ic_true "IC-G1 the last two gate lines: error 3, pass 0" test "$two" = "error 3,pass 0"
  ic_fired
  ic_true "IC-G1 gates fired: pass and caught" grep -qF '{id: fix-integrity, verdict: pass, caught: true}' <<<"$OUT"

  ic_ref_base g3; ic_file "$AG/a.md" changed
  local out_dir="$IC/nogit"; mkdir -p "$out_dir"; REPO="$out_dir"
  ic_refresh agents/a.md
  assert_rc "IC-G3 outside a git work tree: exit" 3 "$RC" "$OUT $ERR"
  ic_true "IC-G3 no gate log, but the audit line" test ! -e "$out_dir/.a1" -a "$(ic_audit_count)" = 1
}

# ---------- the owner's mass approval, hosts, open refreshes ----------

IC_OWNER='"isTty":true,"context":null'
# ic_all [extra deps] : a confirmed owner --refresh-all
ic_all() { ic_drv "{$IC_OWNER,\"answer\":\"yes\"${1:+,$1}}" --refresh-all --reason "first baseline"; }
ic_doc() { node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(eval(process.argv[2]) ? 1 : 0)' "$HOSTLOCK" "$1"; }

ic_owner_cases() {
  ic_env o1; ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"
  ic_all
  ic_is "IC-O1 first baseline without any lock: exit 3, both entries listed as new" "d.code === 3 && d.asked === 1 && r.status === 'ok' && r.refreshed.length === 2 && r.refreshed.every((c) => c.old === null)"
  ic_true "IC-O1 the host lock: schema 2, 2 entries with 64 hex" test "$(ic_doc "d.schema === 2 && d.host === '$IC_HOST' && Object.values(d.hashes).every((h) => /^[0-9a-f]{64}$/.test(h)) && Object.keys(d.hashes).length === 2")" = 1
  ic_cli
  assert_rc "IC-O1 the next plain check: exit" 0 "$RC" "$OUT $ERR"

  ic_env o2; ic_file "$AG/a.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"
  local legacy; legacy="$(ic_sha "$LEGACY")"
  ic_cli; ic_all
  ic_true "IC-O2 the legacy lock is byte-identical after check and --refresh-all" test "$(ic_sha "$LEGACY")" = "$legacy"
  ic_cli
  ic_is "IC-O2 the next check reads the host lock, schema 2" "d.lock_path === '$HOSTLOCK' && d.lock_schema === 2 && d.status === 'ok'"

  ic_ref_base o3
  ic_file "$AG/a.md" changed; ic_away "$SK/s1/w.md"; ic_file "$AG/new.md"
  local old; old="$(ic_entry agents/a.md)"
  ic_all
  ic_is "IC-O3 every change is listed with key, old and new before the question" "d.listing.includes('agents/a.md') && d.listing.includes('$old') && d.listing.includes('$(ic_sha "$AG/a.md")') && d.listing.includes('skills/s1/w.md') && d.listing.includes('agents/new.md') && !d.listing.includes('skills/s1/SKILL.md')"
  ic_is "IC-O3 all entries are replaced" "d.code === 3 && r.status === 'ok' && r.refreshed.map((c) => c.file).join() === 'agents/a.md,agents/new.md,skills/s1/w.md'"
  OUT="$(tail -n 1 "$AUDIT")"
  ic_is "IC-O3 the audit line: by owner, action refresh-all, three changes" "d.by === 'owner' && d.action === 'refresh-all' && d.changes.length === 3 && d.scope === null"

  ic_ref_base o4; ic_file "$AG/a.md" changed
  ic_refresh agents/a.md
  ic_all
  ic_is "IC-O4 the owner sees the unacknowledged agent refresh" "d.listing.includes('agents/a.md') && d.listing.includes('agent text updated in commit abc1234') && d.listing.includes('fix-x')"
  ic_is "IC-O4 without other changes: exit 3, nothing refreshed, list empty" "d.code === 3 && r.refreshed.length === 0 && r.agent_refreshes.length === 0"
  ic_true "IC-O4 the audit line is appended all the same" test "$(ic_audit_count)" = 2

  ic_ref_base o5; printf '{broken' >"$HOSTLOCK"
  ic_cli; assert_rc "IC-O5 malformed host lock: the check" 2 "$RC" "$OUT"
  ic_refresh agents/a.md; assert_rc "IC-O5 malformed host lock: --refresh" 2 "$RC" "$OUT"
  ic_all
  ic_is "IC-O5 a confirmed --refresh-all replaces it" "d.code === 3 && r.status === 'ok'"

  ic_ref_base o6; printf '{broken\n' >"$AUDIT"
  ic_cli; assert_rc "IC-O6 malformed audit file: the check" 2 "$RC" "$OUT"
  ic_refresh agents/a.md; assert_rc "IC-O6 malformed audit file: --refresh" 2 "$RC" "$OUT"
  ic_all
  ic_is "IC-O6 a confirmed --refresh-all is accepted" "d.code === 3 && r.status === 'ok'"
  ic_cli; assert_rc "IC-O6 the check after it" 0 "$RC" "$OUT $ERR"

  # synthetic rollout: a legacy lock over the agents only, skills without an entry
  ic_env o7; ic_file "$AG/a.md"; ic_file "$AG/new.md"; ic_file "$SK/s1/SKILL.md"
  ic_file "$IC/gone.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md" gone.md "$IC/gone.md"
  legacy="$(ic_sha "$LEGACY")"
  ic_cli; assert_rc "IC-O7 the legacy state: exit" 1 "$RC" "$OUT"
  ic_all
  ic_cli; assert_rc "IC-O7 after one confirmed --refresh-all: exit" 0 "$RC" "$OUT $ERR"
  ic_true "IC-O7 the legacy lock is unchanged" test "$(ic_sha "$LEGACY")" = "$legacy"

  ic_ref_base o8; printf '{"schema": 3, "hashes": {}}' >"$HOSTLOCK"
  BEFORE="$(ic_canon)"; ic_all
  ic_is "IC-O8 a lock of a newer version is refused before the question" "d.code === 2 && r.reason === 'schema_unsupported' && d.asked === 0"
  ic_true "IC-O8 nothing is written" ic_unchanged

  ic_ref_base o9; ic_away "$AG/a.md"; ln -s "$IC/nowhere" "$AG/a.md"
  BEFORE="$(ic_canon)"; ic_all
  ic_is "IC-O9 an unreadable file in scope: entry_unreadable, no question" "d.code === 2 && r.reason === 'entry_unreadable' && d.asked === 0"
  ic_true "IC-O9 nothing is written" ic_unchanged
  ic_ref_base o9b; ic_away "$AUDIT"; mkdir "$AUDIT"
  BEFORE="$(ic_canon)"; ic_all
  ic_is "IC-O9 the audit path is a directory: audit_write_failed" "d.code === 2 && r.reason === 'audit_write_failed'"
  ic_true "IC-O9 the lock is unchanged" ic_unchanged

  ic_ref_base o10; ic_file "$AG/a.md" changed
  ic_refused "IC-O10 --refresh-all without a terminal" owner_terminal_required --refresh-all --reason x
  ic_refused "IC-O11 --refresh-all --yes" arguments_invalid --refresh-all --reason x --yes
  ic_refused "IC-O11 --refresh-all without a reason" reason_invalid --refresh-all
  ic_refused "IC-O11 --refresh-all with a two-line reason" reason_invalid --refresh-all --reason $'a\nb'
  ic_refused "IC-O11 --refresh-all with a value" arguments_invalid --refresh-all=yes --reason x

  local case_
  for case_ in 'owner_terminal_required|"isTty":false,"context":null,"answer":"yes"' \
    'owner_terminal_required|"isTty":false,"context":"environment: CLAUDECODE","answer":"yes"' \
    'claude_code_context|"isTty":true,"context":"environment: CLAUDECODE","answer":"yes"' \
    'claude_code_context|"isTty":true,"context":"throw","answer":"yes"' 'not_confirmed|"isTty":true,"context":null,"answer":"y"'; do
    BEFORE="$(ic_canon)"
    ic_drv "{${case_#*|}}" --refresh-all --reason x
    ic_is "IC-O12 refused: ${case_%%|*}" "d.code === 2 && r.status === 'refresh_refused' && r.reason === '${case_%%|*}'"
    ic_true "IC-O12 ${case_%%|*}: nothing is written" ic_unchanged
  done

  ic_env o14; ic_file "$AG/a.md"; ic_file "$AG/esc"$'\x1b'"[2K.md"
  ic_all
  ic_is "IC-O14 control characters of a file name are escaped in the listing" "d.code === 3 && !d.listing.includes(String.fromCharCode(27)) && d.listing.includes('{1b}')"
}

# the real prompt on a pseudo-terminal; only the two owner checks are injected
ic_prompt_cases() {
  if ! script -qec true /dev/null >/dev/null 2>&1; then
    results+=("SKIP  IC-O13 the real prompt (no util-linux script)")
    return
  fi
  local cmd
  ic_env o13; ic_file "$AG/a.md"
  cmd="$(printf '%q ' env -u A1_HOST_ID A1_VAULT_ROOT="$VA" HOME="$HO" node "$IC_DRIVER" "$IC_LIB" refresh "{$IC_OWNER}" --agents-dir "$AG" --skills-dir "$SK" --refresh-all --reason x)"
  # typed before the prompt: discarded; only "no" arrives at the prompt
  { printf 'yes\n'; sleep 3; printf 'no\n'; sleep 1; } | script -qec "$cmd >$(printf %q "$IC/early")" /dev/null >"$IC/tty" 2>&1
  OUT="$(cat "$IC/early")"
  ic_is "IC-O13 a yes typed before the prompt does not count" "d.code === 2 && r.reason === 'not_confirmed'"
  { sleep 3; printf 'yes\n'; sleep 1; } | script -qec "$cmd >$(printf %q "$IC/late")" /dev/null >"$IC/tty" 2>&1
  OUT="$(cat "$IC/late")"
  ic_is "IC-O13 a yes typed at the prompt approves" "d.code === 3"
  ic_true "IC-O13 the listing was shown on the terminal" grep -q 'agents/a.md' "$IC/tty"
}

ic_race_cases() {
  local what target text
  for what in T1 T2 T3; do
    ic_ref_base "$what"
    printf '%s\n' '{"action":"refresh","by":"agent","id":"r-1"}' >"$AUDIT"
    case "$what" in
      T1) target="$AG/a.md"; text='changed while the question was open' ;;
      T2) target="$HOSTLOCK"; text=' ' ;;
      T3) target="$AUDIT"; text='{"action":"refresh","by":"agent","id":"r-2"}' ;;
    esac
    ic_drv "{$IC_OWNER,\"answer\":\"yes\",\"mutate\":{\"file\":\"$target\",\"text\":$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$text")}}" --refresh-all --reason x
    ic_is "IC-$what a change after the listing: changed_since_listing" "d.code === 2 && r.reason === 'changed_since_listing' && d.asked === 1"
    ic_true "IC-$what no refresh-all line is written" test "$(grep -c refresh-all "$AUDIT")" = 0
  done
}

ic_host_cases() {
  ic_env h1x; ic_file "$AG/a.md"; ic_lock "$LEGACY" 1 16 a.md "$AG/a.md"
  local legacy; legacy="$(ic_sha "$LEGACY")"
  ic_lib h2; local before="$OUT"
  ic_all '"hostname":"h1"'
  ic_true "IC-H1 --refresh-all on h1 writes agents.lock.h1.json" test -f "$CANON/agents.lock.h1.json"
  ic_lib h2
  ic_true "IC-H1 the check on h2 returns the same result as before" test "$OUT" = "$before"
  ic_true "IC-H1 the legacy lock is byte-identical" test "$(ic_sha "$LEGACY")" = "$legacy"
  ic_all '"hostname":"h2"'
  ic_file "$AG/a.md" changed
  ic_drv '{"hostname":"h1","isTty":false,"scope":"fix-x"}' --refresh agents/a.md --reason r1
  ic_drv '{"hostname":"h2","isTty":false,"scope":"fix-x"}' --refresh agents/a.md --reason r2
  ic_true "IC-H2 two hosts write two audit files" test "$(grep -c '"reason":"r1"' "$CANON/agents.lock.h1.audit.jsonl") $(grep -c '"reason":"r2"' "$CANON/agents.lock.h2.audit.jsonl") $(grep -c '"reason":"r1"' "$CANON/agents.lock.h2.audit.jsonl")" = "1 1 0"

  # no A1_VAULT_ROOT: a linked worktree and the main checkout share the store of the main checkout
  ic_env h3; ic_file "$AG/a.md"
  local git_env=(env GIT_CEILING_DIRECTORIES="$IC" GIT_CONFIG_NOSYSTEM=1 HOME="$HO")
  (cd "$REPO" && "${git_env[@]}" git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init && "${git_env[@]}" git worktree add -q "$IC/linked-wt" -b wt)
  local store="$REPO/.a1/learnings/pattern/a1-learnings/_canonical"
  mkdir -p "$store"; ic_lock "$store/agents.lock.$IC_HOST.json" 2 64 agents/a.md "$AG/a.md"
  local d
  for d in "$REPO" "$IC/linked-wt"; do
    OUT="$(cd "$d" && env -u A1_VAULT_ROOT -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --phase fix-x 2>/dev/null)"; RC=$?
    ic_is "IC-H3 from ${d##*/}: the lock of the main checkout, ok" "d.status === 'ok' && d.lock_path === require('fs').realpathSync('$store/agents.lock.$IC_HOST.json')"
  done
  ic_file "$AG/a.md" changed
  (cd "$IC/linked-wt" && env -u A1_VAULT_ROOT -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" HOME="$HO" node "$TOOLS" fix integrity-check --agents-dir "$AG" --skills-dir "$SK" --phase fix-x --refresh agents/a.md --reason r >/dev/null 2>&1)
  ic_true "IC-H3 a refresh from the worktree writes the main checkout's lock" grep -q "$(ic_sha "$AG/a.md")" "$store/agents.lock.$IC_HOST.json"
  ic_true "IC-H3 and its audit file" grep -q "$(ic_sha "$AG/a.md")" "$store/agents.lock.$IC_HOST.audit.jsonl"
}

ic_open_cases() {
  ic_ref_base q1; ic_file "$AG/a.md" changed; ic_file "$SK/s1/SKILL.md" changed
  ic_refresh agents/a.md
  ic_drv '{"isTty":false,"scope":"fix-y"}' --refresh skills/s1/SKILL.md --reason second
  ic_cli --phase fix-z
  assert_rc "IC-Q1 two agent refreshes, a later check: exit" 0 "$RC" "$OUT $ERR"
  ic_is "IC-Q1 both are listed oldest first as {id, ts, file, scope, reason}" "d.agent_refreshes.length === 2 && d.agent_refreshes.every((l) => Object.keys(l).join() === 'id,ts,file,scope,reason') && d.agent_refreshes.map((l) => l.file + ' ' + l.scope).join() === 'agents/a.md fix-x,skills/s1/SKILL.md fix-y' && d.agent_refreshes[1].reason === 'second'"
  ic_true "IC-Q1 one stderr line with the count 2" test "$(ic_summary_lines) $(grep -c '^fix integrity-check: 2 ' "$IC/stderr")" = "1 1"
  ic_file "$SK/s1/w.md" drift
  ic_cli
  assert_rc "IC-Q2 the list does not change the exit code of drift" 1 "$RC" "$OUT"
  ic_true "IC-Q2 the summary line and the count line" test "$(ic_summary_lines) $(grep -c '^fix integrity-check: 2 ' "$IC/stderr")" = "2 1"
  printf '{broken' >"$HOSTLOCK"
  ic_cli
  ic_is "IC-Q3 an unusable lock does not hide the open refreshes" "d.status === 'lock_unusable' && d.agent_refreshes.length === 2"

  ic_ref_base q4
  local i
  for i in $(seq 1 30); do printf '{"action":"refresh","by":"agent","id":"r-%s","ts":"2020-01-01T00:00:00Z","scope":"wave-3","changes":[{"file":"agents/a.md"}]}\n' "$i"; done >"$AUDIT"
  ic_cli
  ic_is "IC-Q4 no time window, no cap, any scope" "d.agent_refreshes.length === 30 && d.agent_refreshes[0].id === 'r-1' && d.agent_refreshes[0].scope === 'wave-3'"
  printf '%s\n' '{"action":"refresh-all","by":"agent","id":"r-forged"}' >>"$AUDIT"
  ic_cli
  ic_is "IC-Q5 a forged agent refresh-all acknowledges nothing: audit_unusable" "d.status === 'lock_unusable' && d.reason === 'audit_unusable'"
}

# SC-003, synthetic: every SKILL.md below the skills directory is an entry after --refresh-all
ic_all_skills_case() {
  ic_env s2
  local i
  for i in $(seq 1 12); do ic_file "$SK/s$i/SKILL.md"; done
  ic_file "$IC/clone/linked/SKILL.md"; ln -s "$IC/clone/linked" "$SK/linked"; ln -s "$SK/s1" "$SK/alias"
  ic_all
  local found; found="$(find -L "$SK" -name SKILL.md | wc -l)"
  ic_true "IC-S2 every SKILL.md is an entry ($found by find -L)" test "$(ic_doc "Object.keys(d.hashes).filter((k) => k.endsWith('/SKILL.md')).length === $found")" = 1
}

# ---------- the retro check (FR-018, FR-021) ----------

ic_audit_line() { printf '{"action":"%s","by":"%s","id":"%s","scope":"%s","changes":[{"file":"%s"}]}\n' "$@" >>"$AUDIT"; }
ic_retro() { mkdir -p "$VA/pattern/a1-learnings"; printf '%s\n' "$@" >"$VA/pattern/a1-learnings/a1-fix.md"; }
ic_fixid() { BEFORE="$(ic_canon)"; ic_cli --fix-id "$1"; }

ic_retro_cases() {
  ic_env i1
  ic_retro 'task: 2026-12-22-x - fixed' 'task: x - fixed'
  ic_audit_line refresh agent r-0123456789ab fix-x agents/a.md
  ic_fixid 2026-12-22-x
  assert_rc "IC-I1 an unnamed agent refresh of the run: exit" 1 "$RC" "$OUT $ERR"
  ic_is "IC-I1 present, unnamed_refreshes [{id, file}], a hint with the line to add" "d.retro_entry === 'present' && JSON.stringify(d.unnamed_refreshes) === '[{\"id\":\"r-0123456789ab\",\"file\":\"agents/a.md\"}]' && d.hint.includes('- r-0123456789ab agents/a.md')"
  ic_true "IC-I1 nothing is written" ic_unchanged

  ic_retro 'task: 2026-12-22-x - fixed' '  - r-0123456789ab' '  - agents/a.md'
  ic_fixid 2026-12-22-x
  assert_rc "IC-I2 id and key on two lines name nothing: exit" 1 "$RC" "$OUT"
  ic_retro 'task: 2026-12-22-x - fixed' 'lock_refreshes:' '  - r-0123456789ab agents/a.md'
  ic_fixid 2026-12-22-x
  assert_rc "IC-I2 one line with id and key: exit" 0 "$RC" "$OUT $ERR"
  ic_is "IC-I2 no unnamed_refreshes field" "Object.keys(d).join() === 'fix_id,store_file,retro_entry'"

  ic_env i3
  ic_retro 'task: 2026-12-22-x - fixed'
  ic_audit_line refresh agent r-1 fix-other agents/a.md
  ic_fixid 2026-12-22-x
  assert_rc "IC-I3 a refresh of another run does not matter: exit" 0 "$RC" "$OUT $ERR"

  ic_env i4
  ic_retro 'task: 2026-12-22-x - fixed'
  printf '{broken\n' >"$AUDIT"
  ic_audit_line refresh agent r-1 fix-x agents/a.md
  ic_audit_line refresh-all owner r-2 fix-x agents/a.md
  ic_fixid 2026-12-22-x
  assert_rc "IC-I4 an acknowledged refresh still counts, an older broken line is skipped: exit" 1 "$RC" "$OUT $ERR"
  ic_is "IC-I4 only the agent refresh is unnamed" "d.unnamed_refreshes.map((r) => r.id).join() === 'r-1'"

  printf '{broken\n' >>"$AUDIT"
  ic_fixid 2026-12-22-x
  assert_rc "IC-I5 an unusable audit file: exit" 2 "$RC" "$OUT $ERR"
  ic_is "IC-I5 reason audit_unusable" "d.reason === 'audit_unusable'"
  ic_retro 'task: x - fixed'
  ic_fixid x
  assert_rc "IC-I6 an id without a date has no run scope: exit" 0 "$RC" "$OUT $ERR"
  ic_fixid '../x'
  assert_rc "IC-I6 an unsafe id: exit" 2 "$RC" "$OUT $ERR"

  # no A1_VAULT_ROOT, a repo without a store: the check creates none
  ic_env i7
  local store="$REPO/.a1/learnings"
  (cd "$REPO" && env -u A1_VAULT_ROOT -u A1_HOST_ID GIT_CEILING_DIRECTORIES="$IC" HOME="$HO" node "$TOOLS" fix integrity-check --fix-id 2026-12-22-x --phase fix-x >"$IC/out" 2>/dev/null); RC=$?
  OUT="$(cat "$IC/out")"
  assert_rc "IC-I7 no store, no entry: exit" 1 "$RC" "$OUT"
  ic_is "IC-I7 the output of a missing entry is unchanged" "Object.keys(d).join() === 'fix_id,store_file,retro_entry,hint' && d.retro_entry === 'missing'"
  ic_true "IC-I7 no store directory is created" test ! -e "$store"
  printf '{broken' >"$HOSTLOCK"
  ic_retro 'task: 2026-12-22-x - fixed'
  ic_fixid 2026-12-22-x
  assert_rc "IC-I7 the lock is never read: exit" 0 "$RC" "$OUT $ERR"
}

# ---------- notify (FR-022) ----------

ic_message_cases() {
  ic_ref_base m1
  local old new id want
  old="$(ic_sha "$AG/a.md" | cut -c1-12)"; ic_file "$AG/a.md" "new agent text"; new="$(ic_sha "$AG/a.md" | cut -c1-12)"
  ic_refresh agents/a.md
  id="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").pop()).id)' "$AUDIT")"
  want="[lock-refresh:$id] host=$IC_HOST scope=fix-x file=\"agents/a.md\" old=$old new=$new reason=\"agent text updated in commit abc1234\""
  ic_is "IC-M1 the message names host, scope, key, 12 hex of both hashes and the reason" "d.notify.route === 'report' && d.notify.message === '$want'"

  ic_file "$AG/a.md" third
  ic_drv '{"isTty":false,"scope":"fix-x","probe":"oskar"}' --refresh agents/a.md --reason r
  ic_is "IC-M2 probe says oskar: route oskar" "r.notify.route === 'oskar'"
  ic_file "$AG/a.md" fourth
  ic_drv '{"isTty":false,"scope":"fix-x","probe":"throw"}' --refresh agents/a.md --reason r
  ic_is "IC-M2 a failing probe: route report" "d.code === 3 && r.notify.route === 'report'"

  ic_file "$AG/new.md"
  ic_drv '{"isTty":false,"scope":"fix-x"}' --refresh agents/new.md --reason r
  ic_is "IC-M3 a new file: old=none" "r.notify.message.includes('file=\"agents/new.md\" old=none new=')"
  ic_away "$AG/new.md"
  ic_drv '{"isTty":false,"scope":"fix-x"}' --refresh agents/new.md --reason r
  ic_is "IC-M3 a deleted file: new=none" "/file=\"agents\/new.md\" old=[0-9a-f]{12} new=none reason=\"r\"$/.test(r.notify.message)"

  local odd=$'b\nc.md'
  ic_file "$AG/$odd"
  ic_drv '{"isTty":false,"scope":"fix-x"}' --refresh "agents/$odd" --reason r
  ic_is "IC-M4 a control character in the key is escaped: one line" "d.code === 3 && !r.notify.message.includes(String.fromCharCode(10)) && r.notify.message.includes('file=\"agents/b' + String.fromCharCode(92) + 'u{a}c.md\" ')"

  ic_env m5; ic_file "$AG/a.md"; ic_file "$SK/s1/SKILL.md"
  ic_all
  ic_is "IC-M5 --refresh-all: one line with the counts and the lock path, no entry keys" "r.notify.message.includes(' refresh-all: 0 changed, 2 added, 0 removed lock=$HOSTLOCK ') && !r.notify.message.includes('agents/a.md') && !r.notify.message.includes(String.fromCharCode(10))"
  ic_is "IC-M5 the line is also printed" "d.note === r.notify.message"
  ic_all
  ic_is "IC-M5 without a change the line says so" "r.notify.message.includes(' refresh-all: no change lock=$HOSTLOCK ')"
}

# ---------- texts (FR-019, FR-022) ----------

ic_text_cases() {
  local skill="$REPO_ROOT/skills/a1-fix" pre rep top ver f sum help
  top="$skill/SKILL.md"; pre="$skill/workflows/00-preflight.md"; rep="$skill/workflows/01-report.md"; ver="$skill/workflows/04-verify.md"
  for f in "$top" "$pre" "$rep"; do
    ic_true "IC-D1 ${f##*/}: no bootstrap, no deleting of the lock" test "$(grep -cE 'bootstrapped|delete `pattern' "$f")" = 0
    ic_true "IC-D2 ${f##*/}: --refresh-all is named as an owner action" grep -qiE 'owner.*--refresh-all|--refresh-all.*owner' "$f"
    ic_true "IC-D2 ${f##*/}: continues only after a plain check with exit 0" grep -qi 'plain check.*exit 0' "$f"
  done
  for f in 0 1 2 3; do
    ic_true "IC-D2 00-preflight names exit $f" grep -qi "exit $f" "$pre"
  done
  ic_true "IC-D3 the whitelist names the host lock and the audit file, not the legacy lock" test "$(grep -c 'agents\.lock\.<host>\.json' "$top") $(grep -c 'agents\.lock\.<host>\.audit\.jsonl' "$top") $(grep -c 'agents\.lock\.json' "$top")" = "1 1 0"
  sum="$(cat "$top" "$skill"/workflows/*.md | wc -l)"
  ic_true "IC-D4 the a1-fix files have 1202 lines or fewer ($sum)" test "$sum" -le 1202
  help="$(node "$TOOLS" --help 2>&1 | grep -A8 'a1-tools fix integrity-check')"
  for f in -- '--refresh <entry key>' '--refresh-all' '--reason' '3 refresh recorded'; do
    [[ "$f" == -- ]] && continue
    ic_true "IC-D5 help names $f" grep -qF -- "$f" <<<"$help"
  done
  ic_true "IC-D6 00-preflight keeps one bash block with integrity-check --phase" test "$(awk '/^```bash/{on=1;next} /^```/{on=0} on' "$pre" | grep -c 'integrity-check --phase')" = 1
  ic_true "IC-D6 04-verify names lock_refreshes" grep -q 'lock_refreshes' "$ver"
  for f in notify agent_refreshes SendMessage 'never for a file this run changed'; do
    ic_true "IC-D6 00-preflight names $f" grep -qF -- "$f" "$pre"
  done
}

. "$(dirname "${BASH_SOURCE[0]}")/integrity-review.sh"

run_integrity_cases() {
  ic_scope_cases
  ic_compare_cases
  ic_key_cases
  ic_cli_cases
  ic_unusable_cases
  ic_library_cases
  ic_state_case
  ic_refresh_cases
  ic_refusal_cases
  ic_audit_cases
  ic_lock_cases
  ic_gate_cases
  ic_owner_cases
  ic_prompt_cases
  ic_race_cases
  ic_host_cases
  ic_open_cases
  ic_all_skills_case
  ic_retro_cases
  ic_message_cases
  ic_text_cases
  run_integrity_review_cases
}
