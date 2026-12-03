# Part 09 — spec 035 Wave 3: `fix init-postmortem` requires the remedy (FR-001..FR-004, FR-019).
# Each case runs the real CLI against a private vault copy; "writes no file" is proven by listing
# the postmortems directory before and after.
#
# Each case names the production change that turns it red:
#   RI1  valid kind written   : remedy_kind / remedy_target lines not written by cmdFixInitPostmortem
#   RI2  missing / bad kind   : the validateRemedy() call removed from cmdFixInitPostmortem
#   RI3  target rules         : target required for kind != none; serializeScalar dropped (RI3b: unquoted write)
#   RI4  none + reason        : reason requirement dropped, or remedy_reason not written
#   RI5  cutoff               : the --date before the cutoff exempting the call (FR-019)
#   RI6  other verdicts       : --terminal-status cant-reproduce needing a different path
#   RI7  hostile              : line break accepted in a remedy flag, stack trace on a 10 000-char reason

mk_vault V9 ri
RIDIR="$V9/project/a1-specforge/postmortems"
ri_count() { ls "$RIDIR" | wc -l | tr -d ' '; }
# ri_fm <file> <key> — the value of a frontmatter key, read through the production parser
ri_fm() {
  node -e "const {parseFrontmatter}=require('$SHARED/lib/io-frontmatter.cjs');const v=parseFrontmatter(require('fs').readFileSync(process.argv[1],'utf8')).fm[process.argv[2]];process.stdout.write(String(v))" "$1" "$2"
}
# ri_refused <name> <slug> <flags...> — exit 1, names no stack trace, no file added
ri_refused() {
  local name="$1" slug="$2"; shift 2
  local before; before="$(ri_count)"
  run_tools "$V9" fix init-postmortem "$slug" a1-specforge --date 2026-10-22 "$@"
  assert_rc "$name exits 1" 1 "$RC" "$OUT"
  assert_eq "$name writes no file (directory entry count unchanged)" "$(( $(ri_count) - before ))" "0"
  assert_eq "$name creates no file for the slug" "$(ls "$RIDIR" | grep -c -- "-$slug.md")" "0"
  grep -qE 'Traceback|^ {4}at .*:[0-9]+:[0-9]+\)?$' <<<"$OUT" && bad "$name prints no stack trace" || ok "$name prints no stack trace"
}

# ---- RI1 FR-001: kind and target written, file validates ----
run_tools "$V9" fix init-postmortem ri1 a1-specforge --date 2026-10-22 --remedy-kind test --remedy-target "regression test for X"
assert_rc "RI1a init-postmortem with --remedy-kind test" 0 "$RC" "$OUT"
RI1F="$RIDIR/2026-10-22-ri1.md"
assert_eq "RI1b remedy_kind: test written (1 line)" "$(grep -c '^remedy_kind: test$' "$RI1F" 2>/dev/null)" "1"
assert_eq "RI1c remedy_target reads back" "$(ri_fm "$RI1F" remedy_target)" "regression test for X"
assert_eq "RI1d no remedy_reason line for a non-none kind (negative control, count)" "$(grep -c '^remedy_reason:' "$RI1F")" "0"
run_tools "$V9" fix validate-postmortem "$RI1F"
assert_rc "RI1e validate-postmortem on the new file" 0 "$RC" "$OUT"
assert_has "RI1f reports valid" "$OUT" ": valid"
for kind in lint ci guard; do
  run_tools "$V9" fix init-postmortem "ri1-$kind" a1-specforge --date 2026-10-22 --remedy-kind "$kind" --remedy-target "t for $kind"
  assert_rc "RI1g kind $kind accepted" 0 "$RC" "$OUT"
done
run_tools "$V9" fix init-postmortem ri1-gate a1-specforge --date 2026-10-22 --remedy-kind gate --remedy-target new:gate-ri-demo
assert_rc "RI1h kind gate with a new:<id> target accepted" 0 "$RC" "$OUT"
run_tools "$V9" fix init-postmortem ri1-gate-reg a1-specforge --date 2026-10-22 --remedy-kind gate --remedy-target gate-0.6-schema
assert_rc "RI1i kind gate with a registered ID accepted" 0 "$RC" "$OUT"

# ---- RI2 FR-002: missing or invalid kind refused ----
ri_refused "RI2a no --remedy-kind" ri2a
ri_refused "RI2b --remedy-kind docs" ri2b --remedy-kind docs --remedy-target x
ri_refused "RI2c empty --remedy-kind" ri2c --remedy-kind '' --remedy-target x
ri_refused "RI2d bare unregistered gate target" ri2d --remedy-kind gate --remedy-target gate-9-nope
run_tools "$V9" fix init-postmortem ri2e a1-specforge --date 2026-10-22
assert_has "RI2e message names the missing flag" "$OUT" "--remedy-kind is missing (pass --remedy-kind lint|ci|test|gate|guard|none)"
assert_eq "RI2f missing kind never prints 'undefined' (count)" "$(grep -c undefined <<<"$OUT")" "0"
run_tools "$V9" fix init-postmortem ri2g a1-specforge --date 2026-10-22 --remedy-kind docs --remedy-target x
assert_has "RI2g bad kind keeps the kind hint" "$OUT" "remedy_kind \"docs\" is not one of"
assert_has "RI2g2 bad kind gets the pass hint" "$OUT" "(pass --remedy-kind lint|ci|test|gate|guard|none)"
run_tools "$V9" fix init-postmortem ri2h a1-specforge --date 2026-10-22 --remedy-kind lint
assert_has "RI2h missing target names --remedy-target" "$OUT" "--remedy-target is required (non-empty) when --remedy-kind is lint"
assert_eq "RI2h2 target error has no kind hint (negative control, count)" "$(grep -c 'pass --remedy-kind' <<<"$OUT")" "0"
run_tools "$V9" fix init-postmortem ri2i a1-specforge --date 2026-10-22 --remedy-kind none
assert_has "RI2i missing reason names --remedy-reason" "$OUT" "--remedy-reason is required (non-empty) when --remedy-kind is none"
assert_eq "RI2i2 reason error has no kind hint and no 'undefined' (count)" "$(grep -cE 'pass --remedy-kind|undefined' <<<"$OUT")" "0"

# ---- RI3 FR-003: target required, round-trips ----
ri_refused "RI3a lint without --remedy-target" ri3a --remedy-kind lint
ri_refused "RI3a2 blank --remedy-target" ri3a2 --remedy-kind lint --remedy-target '   '
RI3T='a1-office: lint rule "no-raw-fetch"'
run_tools "$V9" fix init-postmortem ri3b a1-specforge --date 2026-10-22 --remedy-kind lint --remedy-target "$RI3T"
assert_rc "RI3b target with a repo name, colon and double quote" 0 "$RC" "$OUT"
assert_eq "RI3b target round-trips through parseFrontmatter unchanged" "$(ri_fm "$RIDIR/2026-10-22-ri3b.md" remedy_target)" "$RI3T"
run_tools "$V9" fix validate-postmortem "$RIDIR/2026-10-22-ri3b.md"
assert_rc "RI3b2 the quoted-target file validates" 0 "$RC" "$OUT"

# values that an unquoted write would turn into another YAML type (array, comment, boolean-like)
for pair in "RI3c:[a1-office] lint rule" "RI3d:true" "RI3e:#no-raw-fetch lint rule"; do
  slug="ri3-${pair%%:*}"; val="${pair#*:}"
  run_tools "$V9" fix init-postmortem "$slug" a1-specforge --date 2026-10-22 --remedy-kind lint --remedy-target "$val"
  assert_rc "${pair%%:*} target '$val' accepted" 0 "$RC" "$OUT"
  assert_eq "${pair%%:*} target '$val' reads back as the same string" "$(ri_fm "$RIDIR/2026-10-22-$slug.md" remedy_target)" "$val"
  assert_eq "${pair%%:*} the raw line is a quoted scalar (count)" "$(grep -c '^remedy_target: "' "$RIDIR/2026-10-22-$slug.md")" "$([[ "$val" == true ]] && echo 0 || echo 1)"
done

# ---- RI4 FR-004: none needs a reason ----
ri_refused "RI4a none without --remedy-reason" ri4a --remedy-kind none
ri_refused "RI4b none with an empty reason" ri4b --remedy-kind none --remedy-reason ''
ri_refused "RI4c none with a blank reason" ri4c --remedy-kind none --remedy-reason '   '
run_tools "$V9" fix init-postmortem ri4d a1-specforge --date 2026-10-22 --remedy-kind none --remedy-reason "spec omission"
assert_rc "RI4d none with a reason" 0 "$RC" "$OUT"
assert_eq "RI4e remedy_reason written" "$(ri_fm "$RIDIR/2026-10-22-ri4d.md" remedy_reason)" "spec omission"
assert_eq "RI4f no remedy_target line for none (count)" "$(grep -c '^remedy_target:' "$RIDIR/2026-10-22-ri4d.md")" "0"
run_tools "$V9" fix validate-postmortem "$RIDIR/2026-10-22-ri4d.md"
assert_rc "RI4g none file validates" 0 "$RC" "$OUT"

# ---- RI5 FR-019: a --date before the cutoff does not exempt ----
RI5_BEFORE="$(node -e "const d=new Date(require('$SHARED/lib/postmortem-fields.cjs').REMEDY_CUTOFF+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-1);process.stdout.write(d.toISOString().slice(0,10))")"
before5="$(ri_count)"
run_tools "$V9" fix init-postmortem ri5 a1-specforge --date "$RI5_BEFORE"
assert_rc "RI5a --date one day before the cutoff, no --remedy-kind" 1 "$RC" "$OUT"
assert_eq "RI5b no file written" "$(( $(ri_count) - before5 ))" "0"
run_tools "$V9" fix init-postmortem ri5c a1-specforge --date "$RI5_BEFORE" --remedy-kind test --remedy-target x
assert_rc "RI5c same date with a remedy writes (negative control)" 0 "$RC" "$OUT"

# ---- RI6 other verdicts ----
run_tools "$V9" fix init-postmortem ri6 a1-specforge --date 2026-10-22 --terminal-status cant-reproduce --remedy-kind none --remedy-reason "not reproduced"
assert_rc "RI6a cant-reproduce with none + reason" 0 "$RC" "$OUT"
run_tools "$V9" fix validate-postmortem "$RIDIR/2026-10-22-ri6.md"
assert_rc "RI6b cant-reproduce file validates" 0 "$RC" "$OUT"
ri_refused "RI6c cant-reproduce without a remedy" ri6c --terminal-status cant-reproduce

# ---- RI7 hostile values ----
ri_refused "RI7a line break in --remedy-target" ri7a --remedy-kind lint --remedy-target "$(printf 'x\ntype: injected')"
ri_refused "RI7b line break in --remedy-reason" ri7b --remedy-kind none --remedy-reason "$(printf 'x\r\ntype: injected')"
run_tools "$V9" fix init-postmortem ri7c a1-specforge --date 2026-10-22 --remedy-kind none --remedy-reason '$(touch /tmp/a1-ri-pwned); `id`; --- x'
assert_rc "RI7c injection-shaped reason is accepted as data" 0 "$RC" "$OUT"
assert_eq "RI7c2 nothing executed (marker absent)" "$([[ -e /tmp/a1-ri-pwned ]] && echo yes || echo no)" "no"
assert_eq "RI7c3 reason stays inert and reads back" "$(ri_fm "$RIDIR/2026-10-22-ri7c.md" remedy_reason)" '$(touch /tmp/a1-ri-pwned); `id`; --- x'
assert_eq "RI7c4 no extra frontmatter key was injected (type: count)" "$(grep -c '^type:' "$RIDIR/2026-10-22-ri7c.md")" "1"
RI7BIG="$(head -c 10000 /dev/zero | tr '\0' 'a')"
run_tools "$V9" fix init-postmortem ri7d a1-specforge --date 2026-10-22 --remedy-kind none --remedy-reason "$RI7BIG"
[[ $RC -le 2 ]] && ok "RI7d 10 000-char reason ends cleanly (exit $RC)" || bad "RI7d exit $RC"
grep -qE 'Traceback|^ {4}at .*:[0-9]+:[0-9]+\)?$' <<<"$OUT" && bad "RI7d prints no stack trace" || ok "RI7d prints no stack trace"
if [[ $RC -eq 0 ]]; then
  run_tools "$V9" fix validate-postmortem "$RIDIR/2026-10-22-ri7d.md"
  assert_rc "RI7e a written long-reason file validates" 0 "$RC" "$OUT"
fi
