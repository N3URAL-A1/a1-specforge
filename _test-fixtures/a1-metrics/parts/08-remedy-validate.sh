# Part 08 — spec 035 Wave 1: remedy keys in `fix validate-postmortem` (FR-005..FR-007).
# Fixture: fixtures/remedy/base.md is a byte copy of a real postmortem (no remedy keys, date 2026-10-12);
# each case derives a temp copy and edits only `date:` and/or appends the remedy keys.
#
# Each case names the production change that turns it red:
#   RV1  valid per kind      : validateRemedy() rejecting a kind of REMEDY_KINDS
#   RV2  rule misses         : a dropped rule (kind set, target required, reason required, line break)
#   RV3a registered gate     : the registry lookup in validateRemedy() removed (a registered ID rejected)
#   RV3a' bare unregistered  : the registry lookup replaced by `return ok` (gate-nope accepted)
#   RV3b new:<id>            : the NEW_GATE_PREFIX branch replaced by `return reject(...)` (re-inserted: red)
#   RV3c new: bad id         : the CHARSET_RE check on the new:<id> part removed
#   RV4  cutoff              : `<` changed to `<=` or the date fallback removed
#   RV5  hostile             : no crash on a 10 000-char reason, line break rejected

RV_DIR="$FIXT/remedy"
RV_CUT="$(node -e "process.stdout.write(require('$SHARED/lib/postmortem-fields.cjs').REMEDY_CUTOFF)")"
RV_NEWGATE="$(node -e "process.stdout.write(require('$SHARED/lib/postmortem-fields.cjs').NEW_GATE_PREFIX)")"
RV_BEFORE="$(node -e "const d=new Date('$RV_CUT'+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-1);process.stdout.write(d.toISOString().slice(0,10))")"
mk_workdir RV_W rv

# rv_file <name> <date|-nodate> <extra frontmatter lines...> — writes $RV_W/<prefix>-<name>.md, sets RV_F
rv_file() {
  local name="$1" date="$2"; shift 2
  local prefix="2026-10-12"; [[ "$date" != "-nodate" ]] && prefix="$date"
  RV_F="$RV_W/$prefix-$name.md"
  if [[ "$date" == "-nodate" ]]; then grep -v '^date:' "$RV_DIR/base.md" > "$RV_F"
  else sed "s/^date: .*/date: $date/" "$RV_DIR/base.md" > "$RV_F"; fi
  local line extra=""
  for line in "$@"; do extra+="$line"$'\n'; done
  # insert the extra keys before the closing --- (second occurrence)
  RV_ADD="$extra" awk 'BEGIN{n=0} /^---$/{n++; if(n==2){printf "%s", ENVIRON["RV_ADD"]}} {print}' "$RV_F" > "$RV_F.tmp" && mv "$RV_F.tmp" "$RV_F"
}
rv_setdate() { sed "s/^date: .*/date: $1/" "$RV_F" > "$RV_F.tmp" && mv "$RV_F.tmp" "$RV_F"; }
rv_run() { run_tools "$V1" fix validate-postmortem "$RV_F"; }

# ---- RV0 fixture is a byte copy; baseline keyless old file stays legacy ----
cmp -s "$RV_DIR/base.md" "$FIXT/postmortems/2026-10-12-worktree-slug-collision.md" && ok "RV0a base.md is a byte copy of a real postmortem" || bad "RV0a base.md differs from the real postmortem"
rv_file base0 2026-10-12; rv_run
assert_rc "RV0b keyless, date before cutoff: legacy" 0 "$RC" "$OUT"
assert_has "RV0c verdict word legacy" "$OUT" ": legacy"

# ---- RV1 FR-006: valid remedy keys per kind exit 0 ----
for k in lint ci test guard; do
  rv_file "ok-$k" "$RV_BEFORE" "remedy_kind: $k" "remedy_target: some free text target ($k)"; rv_run
  assert_rc "RV1 kind $k with target" 0 "$RC" "$OUT"
  assert_has "RV1 kind $k verdict valid" "$OUT" ": valid"
done
rv_file ok-none "$RV_BEFORE" "remedy_kind: none" "remedy_reason: judgment call, not mechanizable"; rv_run
assert_rc "RV1 kind none with reason" 0 "$RC" "$OUT"

# ---- RV2 FR-006: each rule miss prints `invalid <reason>` and exits 1 ----
rv_bad() { # name want-in-reason lines...
  local name="$1" want="$2"; shift 2
  rv_file "bad-${name// /-}" "$RV_BEFORE" "$@"; rv_run
  assert_rc "RV2 $name" 1 "$RC" "$OUT"
  assert_has "RV2 $name prints invalid" "$OUT" ": invalid "
  assert_has "RV2 $name reason" "$OUT" "$want"
}
rv_bad "unknown kind" "remedy_kind" "remedy_kind: prose" "remedy_target: x"
rv_bad "empty kind" "remedy_kind" "remedy_kind: ''" "remedy_target: x"
rv_bad "lint without target" "remedy_target" "remedy_kind: lint"
rv_bad "lint blank target" "remedy_target" "remedy_kind: lint" "remedy_target: ''"
rv_bad "none without reason" "remedy_reason" "remedy_kind: none"
rv_bad "none empty reason" "remedy_reason" "remedy_kind: none" "remedy_reason: ''"
rv_bad "none with target only" "remedy_reason" "remedy_kind: none" "remedy_target: x"
rv_bad "line break in reason" "one line" "remedy_kind: none" 'remedy_reason: "a\nb"'
rv_bad "line break in target" "one line" "remedy_kind: lint" 'remedy_target: "a\rb"'

# ---- RV3 FR-005: gate kind ----
rv_file gate-ok "$RV_BEFORE" "remedy_kind: gate" "remedy_target: gate-0.6-schema"; rv_run
assert_rc "RV3a registered gate ID from the real registry" 0 "$RC" "$OUT"
rv_bad "bare unregistered gate" "gates-registry" "remedy_kind: gate" "remedy_target: gate-nope"
rv_bad "gate with ID prefix only" "registered" "remedy_kind: gate" "remedy_target: gate-0.6"
rv_file gate-new "$RV_BEFORE" "remedy_kind: gate" "remedy_target: ${RV_NEWGATE}postmortem-remedy-check"; rv_run
assert_rc "RV3b new:<id> without a registry row" 0 "$RC" "$OUT"
rv_bad "new: empty id" "new:" "remedy_kind: gate" "remedy_target: ${RV_NEWGATE}"
rv_bad "new: out-of-charset id" "new:" "remedy_kind: gate" "remedy_target: '${RV_NEWGATE}a b/c'"
# negative control: the new: shape is only special for kind gate (a free-text target of kind lint is not checked)
rv_file lint-free "$RV_BEFORE" "remedy_kind: lint" "remedy_target: 'any text / with spaces'"; rv_run
assert_rc "RV3d free-text target of kind lint is not charset-limited" 0 "$RC" "$OUT"

# ---- RV4 FR-007: cutoff ----
rv_file nokey-before "$RV_BEFORE"; rv_run
assert_rc "RV4a no remedy_kind, day before cutoff ($RV_BEFORE): legacy" 0 "$RC" "$OUT"
rv_file nokey-on "$RV_CUT"; rv_run
assert_rc "RV4b no remedy_kind, cutoff day ($RV_CUT): invalid" 1 "$RC" "$OUT"
assert_has "RV4b reason names remedy_kind and cutoff" "$OUT" "remedy_kind is missing (required from $RV_CUT)"
rv_file nokey-after 2099-01-01; rv_run
assert_rc "RV4c no remedy_kind, far after cutoff: invalid" 1 "$RC" "$OUT"
rv_file withkey-after "$RV_CUT" "remedy_kind: none" "remedy_reason: not mechanizable"; rv_run
assert_rc "RV4d on/after cutoff WITH valid remedy keys: valid (negative control)" 0 "$RC" "$OUT"
# missing date: file-name date prefix is the fallback (spec 035 clarification)
rv_file nodate-fn-before -nodate; mv "$RV_F" "$RV_W/${RV_BEFORE}-nodate-fn-before.md"; RV_F="$RV_W/${RV_BEFORE}-nodate-fn-before.md"; rv_run
assert_rc "RV4e no date: key, file name date before cutoff: legacy" 0 "$RC" "$OUT"
rv_file nodate-fn-on -nodate; mv "$RV_F" "$RV_W/${RV_CUT}-nodate-fn-on.md"; RV_F="$RV_W/${RV_CUT}-nodate-fn-on.md"; rv_run
assert_rc "RV4f no date: key, file name date on cutoff: invalid" 1 "$RC" "$OUT"
rv_file nodate-nofn -nodate; mv "$RV_F" "$RV_W/undated-note.md"; RV_F="$RV_W/undated-note.md"; rv_run
assert_rc "RV4g no date: key and no date in the file name: invalid" 1 "$RC" "$OUT"
rv_file baddate "not-a-date"; rv_run
assert_rc "RV4h non-YYYY-MM-DD date: and no file-name date: invalid" 1 "$RC" "$OUT"
# spec 018 verdict still wins first: bad should_have_caught + valid remedy stays invalid
rv_file old-bad "$RV_BEFORE" "found_by: user" "should_have_caught: gate-9-nope" "remedy_kind: none" "remedy_reason: r"; rv_run
assert_rc "RV4i spec 018 rule still rejects (found_by/should_have_caught first)" 1 "$RC" "$OUT"
assert_has "RV4i names should_have_caught" "$OUT" "should_have_caught"

# ---- RV5 hostile ----
BIG="$(head -c 10000 /dev/zero | tr '\0' 'x')"
rv_file huge "$RV_BEFORE" "remedy_kind: none" "remedy_reason: $BIG"; rv_run
assert_rc "RV5a 10 000-char reason does not crash (exit 0 or 1, never 2)" 0 "$(( RC == 2 ? 2 : 0 ))" "$OUT"
case "$OUT" in *"    at "*|*"TypeError"*|*"node:internal"*) bad "RV5b stack trace leaked: ${OUT:0:200}";; *) ok "RV5b no stack trace in output";; esac
rv_file inj "$RV_BEFORE" "remedy_kind: none" "remedy_reason: \"ok\\n---\\nfound_by: user\""; rv_run
assert_rc "RV5c line break injection in reason is rejected" 1 "$RC" "$OUT"
# unit level: pure function, no module-global cache (registry read per call)
RV_REG="$RV_W/reg.md"; cp "$SHARED/gates-registry.md" "$RV_REG"
RV_U="$(node -e "
const f=require('$SHARED/lib/postmortem-fields.cjs');
const a=f.validateRemedy({kind:'gate',target:'gate-0.6-schema'},{registryPath:'$RV_REG'}).ok;
require('fs').writeFileSync('$RV_REG','| \`gate-other\` | x |\n');
const b=f.validateRemedy({kind:'gate',target:'gate-0.6-schema'},{registryPath:'$RV_REG'}).ok;
console.log(a,b)")"
assert_eq "RV5d registry is read per call (valid, then invalid after the registry changed)" "$RV_U" "true false"

# ---- RV6 review round 1: the later of frontmatter date and file-name date; impossible dates ----
rv_file later-fn 2026-12-10 "x: y"; rv_setdate 2026-12-01; rv_run
assert_rc "RV6a file-name 2026-12-10 + date: 2026-12-01 + no remedy: invalid (later date wins)" 1 "$RC" "$OUT"
rv_file later-fm "$RV_BEFORE" "x: y"; rv_setdate 2099-01-01; rv_run
assert_rc "RV6b date: 2099-01-01 + old file name + no remedy: invalid (later date wins)" 1 "$RC" "$OUT"
rv_file both-old "$RV_BEFORE" "x: y"; rv_setdate 2026-10-01; rv_run
assert_rc "RV6c negative control: both dates before the cutoff: legacy" 0 "$RC" "$OUT"
for bad in 0000-00-00 2026-13-01 2026-02-30; do
  rv_file "imp-$bad" -nodate; mv "$RV_F" "$RV_W/$bad-imp.md"; RV_F="$RV_W/$bad-imp.md"; rv_run
  assert_rc "RV6d impossible file-name date $bad, no date: key: invalid" 1 "$RC" "$OUT"
  rv_file "impfm-$bad" "$bad"; rv_run
  assert_rc "RV6e impossible date: $bad (file name carries it too): invalid" 1 "$RC" "$OUT"
done
rv_file impfm-valid-fn "$RV_BEFORE" "x: y"; rv_setdate 2026-13-45; rv_run
assert_rc "RV6f impossible date: ignored, real old file-name date used: legacy" 0 "$RC" "$OUT"
