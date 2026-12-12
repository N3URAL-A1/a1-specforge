#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 045-stale-dispositions, Wave 1: FR-001..FR-005). Not a suite of its own: the name does not match run*.sh.
# Uses the helpers of run-tests.sh: new_repo, dis, store, js, expect, ok, bad, G, R, OUT, RC, ERR, WORK, REPO_ROOT, MOCK_LINE, add_mock, FP.
# Every equality assert has a count assert beside it. A refusal case also proves the store file is byte-identical (sha256).

sha() { sha256sum "$R/.a1/dispositions.json" | cut -d' ' -f1; }
RFP_A="skipped-test:tests/a.test.ts:0123456789abcdef"
RFP_B="skipped-test:tests/b.test.ts:0123456789abcdef"
RFP_C="skipped-test:tests/c.test.ts:0123456789abcdef"
RE='"reason":"r","date":"2026-12-11","by":"fx"'
# seed3: a hand-written canonical store (JSON.stringify indent 2) with three upheld entries a, b, c.
seed3() {
  new_repo; mkdir -p "$R/.a1"
  node -e '
    const mk = (n) => ({ kind: "fidelity", fingerprint: `skipped-test:tests/${n}.test.ts:0123456789abcdef`, reason: "r", date: "2026-12-11", by: "fx", review: "upheld", review_reason: "ok", reviewed_at: "2026-12-11T10:00:00.000Z", reviewed_by: "reviewer" });
    require("fs").writeFileSync(process.argv[1], JSON.stringify(["a", "b", "c"].map(mk), null, 2) + "\n");' "$R/.a1/dispositions.json"
}

# ---------- R: FR-002 retire, the happy path ----------
seed3; BEFORE="$(sha)"; cp "$R/.a1/dispositions.json" "$WORK/seed3.json"
dis retire "$RFP_B" --reason "PR merged" --by walter
expect "R1 retire an upheld entry: exit 0" 0 "$RC"
expect "R1 stdout is the exact JSON line" "{\"ok\":true,\"action\":\"retire\",\"fingerprint\":\"$RFP_B\",\"kind\":\"fidelity\",\"retired\":true}" "$OUT"
expect "R1 stdout is one line (count)" 1 "$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')"
expect "R1 entry count unchanged (count)" 3 "$(store 'j.length')"
expect "R1 order unchanged (fingerprints a,b,c)" "a,b,c" "$(store 'j.map(e=>e.fingerprint.split(":")[1].replace(/^tests\/|\.test\.ts$/g,"")).join(",")')"
expect "R1 retired entry carries the three keys with the given values and an ISO time" "walter|PR merged|1" "$(store 'j[1].retired_by+"|"+j[1].retired_reason+"|"+(/^\d{4}-\d{2}-\d{2}T/.test(j[1].retired_at)?1:0)')"
expect "R1 the entry keeps review, review_reason, reviewed_at and reviewed_by (count of 4 unchanged)" 4 "$(node -e 'const a=require(process.argv[1])[1],b=require(process.argv[2])[1];console.log(["review","review_reason","reviewed_at","reviewed_by"].filter(k=>a[k]===b[k]).length)' "$WORK/seed3.json" "$R/.a1/dispositions.json")"
expect "R1 the two other entries are deep-equal to before (count 2)" 2 "$(node -e 'const a=require(process.argv[1]),b=require(process.argv[2]);console.log([0,2].filter(i=>JSON.stringify(a[i])===JSON.stringify(b[i])).length)' "$WORK/seed3.json" "$R/.a1/dispositions.json")"
expect "R1 key order inside the retired entry: ...by, retired_at, retired_by, retired_reason, review..." "by,retired_at,retired_by,retired_reason,review" "$(store 'Object.keys(j[1]).slice(4,9).join(",")')"
expect "R1 the file gained exactly 3 lines and lost none (diff counts)" "3|0" "$(diff "$WORK/seed3.json" "$R/.a1/dispositions.json" | grep -c '^>' | tr -d '\n'; printf '|'; diff "$WORK/seed3.json" "$R/.a1/dispositions.json" | grep -c '^<' | tr -d '\n')"
expect "R1 file is still canonical JSON.stringify indent 2 (byte round trip, count 1)" 1 "$(store 'JSON.stringify(j,null,2)+"\n"===require("fs").readFileSync(process.argv[1],"utf8")?1:0')"
expect "R1 no lock dir left (count 0)" 0 "$(find "$R/.a1" -name '*.lock.d' | wc -l | tr -d ' ')"

# ---------- R2: FR-003 refusals; the file never changes ----------
rrefuse() { # rrefuse <label> <want-rc> <dis args...>
  local label="$1" want="$2" before; shift 2; before="$(sha)"; dis "$@"
  expect "$label: exit $want" "$want" "$RC"
  expect "$label: store byte-identical (sha256)" "$before" "$(sha)"
  expect "$label: entry count still 3" 3 "$(store 'j.length')"
}
rrefuse "R2a retire again: already_retired" 1 retire "$RFP_B" --reason "again" --by walter
expect "R2a JSON error is already_retired (count 1)" 1 "$(js 'j.error==="already_retired"&&j.ok===false?1:0')"
expect "R2a the first retirement is untouched (reason kept)" "PR merged" "$(store 'j[1].retired_reason')"
rrefuse "R2b unknown fingerprint: not_found" 1 retire "skipped-test:tests/zzz.test.ts:0123456789abcdef" --reason "r" --by walter
expect "R2b JSON error is not_found (count 1)" 1 "$(js 'j.error==="not_found"?1:0')"
rrefuse "R2c missing --by" 2 retire "$RFP_A" --reason "r"
rrefuse "R2d missing --reason" 2 retire "$RFP_A" --by walter
rrefuse "R2e empty --by" 2 retire "$RFP_A" --reason "r" --by ""
rrefuse "R2f blank --reason" 2 retire "$RFP_A" --reason "   " --by walter
rrefuse "R2g --force is not an option" 2 retire "$RFP_A" --reason "r" --by walter --force
rrefuse "R2h --skip is not an option" 2 retire "$RFP_A" --reason "r" --by walter --skip
rrefuse "R2i --ignore is not an option" 2 retire "$RFP_A" --reason "r" --by walter --ignore
rrefuse "R2j no fingerprint" 2 retire --reason "r" --by walter
rrefuse "R2k two fingerprints" 2 retire "$RFP_A" "$RFP_C" --reason "r" --by walter
rrefuse "R2l wildcard fingerprint" 2 retire 'skipped-test:*:*' --reason "r" --by walter
rrefuse "R2m --reason too long (2001 chars)" 2 retire "$RFP_A" --reason "$(printf 'x%.0s' $(seq 1 2001))" --by walter
rrefuse "R2n --by too long (121 chars)" 2 retire "$RFP_A" --reason "r" --by "$(printf 'x%.0s' $(seq 1 121))"
new_repo; dis retire "$RFP_A" --reason "r" --by walter
expect "R2o retire on a missing store: exit 1 not_found" "1|1" "$RC|$(js 'j.error==="not_found"?1:0')"
expect "R2o ... and no store file with an entry is invented (count of entries 0 or no file)" 0 "$([[ -f "$R/.a1/dispositions.json" ]] && store 'j.length' || echo 0)"

# ---------- R3: FR-004 add onto a retired fingerprint ----------
seed3; dis retire "$RFP_B" --reason "PR merged" --by walter
BEFORE="$(sha)"
dis add --kind fidelity --fingerprint "$RFP_B" --reason "again" --by fx
expect "R3 add onto a retired fingerprint: exit 1" 1 "$RC"
expect "R3 JSON error is retired (not duplicate; count 1)" 1 "$(js 'j.error==="retired"&&j.ok===false&&j.fingerprint?1:0')"
expect "R3 store byte-identical (sha256)" "$BEFORE" "$(sha)"
dis add --kind fidelity --fingerprint "$RFP_A" --reason "again" --by fx
expect "R3b add onto a NOT retired fingerprint keeps the old answer duplicate" "1|duplicate" "$RC|$(js 'j.error')"
BEFORE="$(sha)"
dis review "$RFP_B" --verdict overturned --reason "must not be rewritten" --by reviewer
expect "R3c review of a retired entry is refused (audit trail): exit 1, JSON error retired (count 1)" "1|1" "$RC|$(js 'j.error==="retired"&&j.ok===false&&j.fingerprint?1:0')"
expect "R3c nothing written: store byte-identical (sha256), the entry keeps review upheld and its three retired keys (count 3)" "$BEFORE|upheld|3" "$(sha)|$(store 'j[1].review')|$(store '["retired_at","retired_by","retired_reason"].filter(k=>j[1][k]!==undefined).length')"
dis review "$RFP_A" --verdict overturned --reason "not retired: still reviewable" --by reviewer
expect "R3d review of a NOT retired entry still works: exit 0, overturned" "0|overturned" "$RC|$(store 'j[0].review')"

# ---------- R4: FR-005 no second reviewer ----------
new_repo; add_mock >/dev/null; dis review "$(store 'j[0].fingerprint')" --verdict upheld --reason "ok" --by reviewer
RFP="$(store 'j[0].fingerprint')"
dis retire "$RFP" --reason "self: same person as author" --by fx
expect "R4a retire with --by equal to the author: exit 0, retired" "0|fx" "$RC|$(store 'j[0].retired_by')"
new_repo; add_mock >/dev/null; RFP="$(store 'j[0].fingerprint')"; dis review "$RFP" --verdict upheld --reason "ok" --by reviewer
dis retire "$RFP" --reason "same as reviewer" --by reviewer
expect "R4b retire with --by equal to reviewed_by: exit 0, retired" "0|reviewer" "$RC|$(store 'j[0].retired_by')"
new_repo; add_mock >/dev/null; RFP="$(store 'j[0].fingerprint')"
dis retire "$RFP" --reason "pending entry retired" --by fx
expect "R4c a pending entry can be retired (no verdict needed): exit 0, review stays pending" "0|pending|1" "$RC|$(store 'j[0].review')|$(store 'j[0].retired_at?1:0')"

# ---------- R5: FR-001 schema: all-or-none and byte-identical rewrite ----------
RETIRED_OK='"retired_at":"2026-12-11T10:00:00.000Z","retired_by":"walter","retired_reason":"gone"'
badretired() { # badretired <label> <retired fragment> <stderr pattern>  (the entry is otherwise valid and pending)
  new_repo; mkdir -p "$R/.a1"
  printf '[{"kind":"fidelity","fingerprint":"%s",%s,"review":"pending",%s}]\n' "$RFP_A" "$RE" "$2" > "$R/.a1/dispositions.json"
  local before; before="$(sha)"
  dis add --kind fidelity --fingerprint "$RFP_B" --reason "r" --by fx
  expect "$1: add exit 2 (fail closed)" 2 "$RC"
  expect "$1: error names entry 0 (count 1)" 1 "$(printf '%s' "$ERR" | grep -c 'entry 0')"
  expect "$1: error says what is wrong: /$3/ (count 1)" 1 "$(printf '%s' "$ERR" | grep -c "$3")"
  expect "$1: store byte-identical (sha256)" "$before" "$(sha)"
  tf
  expect "$1: test-fidelity exit 2 as well" 2 "$RC"
  dis retire "$RFP_A" --reason "r" --by walter
  expect "$1: retire exit 2 as well" 2 "$RC"
}
badretired "R5a only retired_at" '"retired_at":"2026-12-11T10:00:00.000Z"' 'present together'
badretired "R5b only retired_by" '"retired_by":"walter"' 'present together'
badretired "R5c only retired_reason" '"retired_reason":"gone"' 'present together'
badretired "R5d retired_at and retired_by, no reason" '"retired_at":"2026-12-11T10:00:00.000Z","retired_by":"walter"' 'present together'
badretired "R5e retired_by and retired_reason, no time" '"retired_by":"walter","retired_reason":"gone"' 'present together'
badretired "R5f retired_at is not an ISO time" '"retired_at":"yesterday","retired_by":"walter","retired_reason":"gone"' 'retired_at must be'
badretired "R5f2 retired_at has a month 13 (prefix matches, not a real time)" '"retired_at":"2026-13-45T99:99:99Z","retired_by":"walter","retired_reason":"gone"' 'retired_at must be'
badretired "R5f3 retired_at is not ISO 8601 (offset without colon: Date.parse accepts it, the format does not)" '"retired_at":"2026-12-11T10:00:00+0100","retired_by":"walter","retired_reason":"gone"' 'retired_at must be'
badretired "R5g retired_by is blank" '"retired_at":"2026-12-11T10:00:00.000Z","retired_by":"  ","retired_reason":"gone"' 'retired_by'
badretired "R5h retired_reason is empty" '"retired_at":"2026-12-11T10:00:00.000Z","retired_by":"walter","retired_reason":""' 'retired_reason'
badretired "R5i retired_reason is not a string" '"retired_at":"2026-12-11T10:00:00.000Z","retired_by":"walter","retired_reason":7' 'retired_reason'
new_repo; mkdir -p "$R/.a1"
printf '[{"kind":"fidelity","fingerprint":"%s",%s,"review":"pending",%s}]\n' "$RFP_A" "$RE" "$RETIRED_OK" > "$R/.a1/dispositions.json"
dis add --kind fidelity --fingerprint "$RFP_B" --reason "r" --by fx
expect "R5j a complete retired triple loads: add exit 0, two entries (count)" "0|2" "$RC|$(store 'j.length')"
# byte-identical rewrite of a store without retired keys
seed3; cp "$R/.a1/dispositions.json" "$WORK/seed3b.json"
dis add --kind fidelity --fingerprint "skipped-test:tests/d.test.ts:0123456789abcdef" --reason "r" --by fx
expect "R5k add on a store without retired keys: exit 0, 4 entries (count)" "0|4" "$RC|$(store 'j.length')"
expect "R5k no old line was removed (diff counts: removed 0)" 0 "$(diff "$WORK/seed3b.json" "$R/.a1/dispositions.json" | grep -c '^<' | tr -d ' ')"
expect "R5k the first 3 entries are byte-equal to the old ones (cmp of the leading bytes, all but the final 4)" 0 "$(n=$(( $(wc -c < "$WORK/seed3b.json") - 4 )); cmp -s -n "$n" "$WORK/seed3b.json" "$R/.a1/dispositions.json"; echo $?)"
cp "$R/.a1/dispositions.json" "$WORK/seed3c.json"
dis review "skipped-test:tests/a.test.ts:0123456789abcdef" --verdict upheld --reason "ok" --by reviewer2
expect "R5l review on a store without retired keys: exit 0, only the reviewed entry changed (count of changed entries 1)" "0|1" "$RC|$(node -e 'const a=require(process.argv[1]),b=require(process.argv[2]);console.log(a.filter((e,i)=>JSON.stringify(e)!==JSON.stringify(b[i])).length)' "$WORK/seed3c.json" "$R/.a1/dispositions.json")"
expect "R5l no retired key appeared anywhere (count 0)" 0 "$(store 'j.filter(e=>"retired_at" in e||"retired_by" in e||"retired_reason" in e).length')"

# ---------- R6: SC-001 on the committed store of this repo (read-only copy) ----------
new_repo; mkdir -p "$R/.a1"; cp "$REPO_ROOT/.a1/dispositions.json" "$R/.a1/dispositions.json"; cp "$R/.a1/dispositions.json" "$WORK/live.json"
N_LIVE="$(store 'j.length')"; VFP="$(store '(j.find(e=>e.kind==="config_change"&&e.fingerprint.startsWith("verify-config:"))||j[0]).fingerprint')"
expect "R6 the committed store has at least one entry (any size; the case never depends on a fixed count)" 1 "$([[ "$N_LIVE" -ge 1 ]] && echo 1 || echo 0)"
expect "R6 the committed store is canonical JSON.stringify indent 2 (SC-001 precondition, count 1)" 1 "$(store 'JSON.stringify(j,null,2)+"\n"===require("fs").readFileSync(process.argv[1],"utf8")?1:0')"
dis retire "$VFP" --reason "fixture: SC-001" --by walter
expect "R6 retire one verify-config entry of the committed store: exit 0" 0 "$RC"
expect "R6 entry count is unchanged" "$N_LIVE" "$(store 'j.length')"
expect "R6 diff shows exactly 3 added lines and 0 removed lines" "3|0" "$(diff "$WORK/live.json" "$R/.a1/dispositions.json" | grep -c '^>' | tr -d '\n'; printf '|'; diff "$WORK/live.json" "$R/.a1/dispositions.json" | grep -c '^<' | tr -d '\n')"
expect "R6 the real file in the repo was not written (sha256 equal to the copy source before)" "$(sha256sum "$WORK/live.json" | cut -d' ' -f1)" "$(sha256sum "$REPO_ROOT/.a1/dispositions.json" | cut -d' ' -f1)"

# ---------- R7: edge cases ----------
# retire of a LIVE entry is allowed; the finding returns once the consumers filter retired entries (Wave 2)
new_repo; add_mock >/dev/null; RFP="$(store 'j[0].fingerprint')"; dis review "$RFP" --verdict upheld --reason "ok" --by reviewer; G add -A; G commit -q -m disp
tf; expect "R7a live entry before retire: scan exit 0 (cleared)" 0 "$RC"
dis retire "$RFP" --reason "re-open" --by walter
expect "R7a retire of a live entry: exit 0 (no staleness precondition)" 0 "$RC"
G add -A; G commit -q -m retired; tf
expect "R7a the retired entry clears nothing: test-fidelity exit 1, finding back (Wave 2 consumer filter)" 1 "$RC"
expect "R7a the finding is back (count 1) and nothing counts as dispositioned (count 0)" "1|0" "$(js "j.findings.filter(f=>f.rule==='mock-of-subject').length")|$(js 'j.dispositioned')"
# two retires at once
seed3; pids=()
(cd "$R" && node "$TOOLS" disposition retire "$RFP_A" --reason "p1" --by w1 >/dev/null 2>&1) & pids+=("$!")
(cd "$R" && node "$TOOLS" disposition retire "$RFP_C" --reason "p2" --by w2 >/dev/null 2>&1) & pids+=("$!")
rc_all=0; for p in "${pids[@]}"; do wait "$p" || rc_all=1; done
expect "R7b two parallel retires: both exit 0" 0 "$rc_all"
expect "R7b both retired, none lost (count of retired entries)" 2 "$(store 'j.filter(e=>e.retired_at).length')"
expect "R7b entry count still 3" 3 "$(store 'j.length')"
expect "R7b no lock dir and no temp file left (count 0)" 0 "$(find "$R/.a1" -name '*.lock.d' -o -name '*.tmp.*' | wc -l | tr -d ' ')"
# a held lock: exit 2 'lock', nothing written
seed3; mkdir "$R/.a1/dispositions.json.lock.d"; printf '4242:held\n' > "$R/.a1/dispositions.json.lock.d/owner"; BEFORE="$(sha)"
dis retire "$RFP_A" --reason "r" --by walter
expect "R7c a held lock: exit 2" 2 "$RC"
expect "R7c stderr says could not lock (count 1)" 1 "$(printf '%s' "$ERR" | grep -c 'could not lock')"
expect "R7c store byte-identical and the foreign lock is left alone (owner 4242:held)" "$BEFORE|4242:held" "$(sha)|$(tr -d '\n' < "$R/.a1/dispositions.json.lock.d/owner")"

# ---------- R8: Wave 2 (FR-006) store helpers on pure entry lists: a retired entry clears nothing ----------
# One list drives the real exported functions (no copy of the logic): A upheld+retired, B upheld, C pending+retired, D overturned+retired, E pending, F overturned.
cat > "$WORK/r8.cjs" <<'EOF8'
const S = require(process.argv[2]);
const mk = (n, review, retired) => ({ kind: 'fidelity', fingerprint: `skipped-test:tests/${n}.test.ts:0123456789abcdef`, reason: 'r', date: '2026-12-11', by: 'fx', ...(retired ? { retired_at: '2026-12-12T08:00:00.000Z', retired_by: `w-${n}`, retired_reason: `gone-${n}` } : {}), review, ...(review === 'pending' ? {} : { review_reason: 'ok', reviewed_at: '2026-12-11T10:00:00.000Z', reviewed_by: 'reviewer' }) });
const list = [mk('a', 'upheld', true), mk('b', 'upheld', false), mk('c', 'pending', true), mk('d', 'overturned', true), mk('e', 'pending', false), mk('f', 'overturned', false)];
const name = (fp) => fp.split(':')[1].replace(/^tests\/|\.test\.ts$/g, '');
const cleared = [...S.clearedFingerprints(list, 'fidelity')].map(name).sort();
console.log(`cleared=${cleared.join(',')}|${cleared.length}`);
const other = [...S.clearedFingerprints([{ ...list[0], kind: 'class_sweep' }], 'fidelity')].length;
console.log(`otherkind=${other}`);
const map = typeof S.retiredByFingerprint === 'function' ? S.retiredByFingerprint(list) : new Map();
console.log(`retired=${[...map.keys()].map(name).sort().join(',')}|${map.size}`);
const v = map.get(list[0].fingerprint) || {};
console.log(`shape=${Object.keys(v).sort().join(',')}|${v.retired_by}|${v.retired_reason}|${v.retired_at}`);
console.log(`kindfilter=${typeof S.retiredByFingerprint === 'function' ? S.retiredByFingerprint(list, 'class_sweep').size : -1}`);
console.log(`isRetired=${list.map((e) => (S.isRetired(e) ? 1 : 0)).join('')}`);
EOF8
R8OUT="$(node "$WORK/r8.cjs" "$LIB/disposition-store.cjs" 2>&1)"
r8() { printf '%s\n' "$R8OUT" | grep "^$1=" | cut -d= -f2-; }
expect "R8a clearedFingerprints: only the not-retired pending and upheld entries clear (b, e; count 2)" "b,e|2" "$(r8 cleared)"
expect "R8b clearedFingerprints of another kind: nothing (count 0)" 0 "$(r8 otherkind)"
expect "R8c retiredByFingerprint: exactly the three retired entries (a, c, d; count 3)" "a,c,d|3" "$(r8 retired)"
expect "R8d retiredByFingerprint value: the three retired_* keys only, with the entry's values" "retired_at,retired_by,retired_reason|w-a|gone-a|2026-12-12T08:00:00.000Z" "$(r8 shape)"
expect "R8e retiredByFingerprint with a kind filter that matches no entry: empty (count 0)" 0 "$(r8 kindfilter)"
expect "R8f isRetired over the six entries" "101100" "$(r8 isRetired)"

# ---------- R9: FR-015 usage and help name retire and stale; FR-017 size case ----------
OUT="$(cd "$WORK" && node "$TOOLS" disposition 2>&1 >/dev/null)"; RC=$?
expect "R9a disposition without a subcommand: exit 2" 2 "$RC"
expect "R9a usage names retire and stale (count of the two lines)" 2 "$(printf '%s\n' "$OUT" | grep -cE 'a1-tools disposition (retire <fingerprint>|stale \[--base)')"
HELP="$(node "$TOOLS" --help 2>&1)"
expect "R9b --help shows the retire call with its flags (count 1)" 1 "$(printf '%s\n' "$HELP" | grep -c 'a1-tools disposition retire <fingerprint> --reason <text> --by <who> \[--project <dir>\]')"
expect "R9b --help shows the stale call with its flags (count 1)" 1 "$(printf '%s\n' "$HELP" | grep -c 'a1-tools disposition stale \[--base <ref>\] \[--project <dir>\]')"
HELP_DISP="$(printf '%s\n' "$HELP" | sed -n '/a1-tools disposition retire/,/a1-tools disposition stale/p;/a1-tools disposition stale/,/^$/p')"
expect "R9c retire help: never deletes + exit codes + not_found/already_retired (count of 3 phrases)" 3 "$(printf '%s\n' "$HELP_DISP" | grep -cE 'Never deletes an entry|Exit 0 retired / 1 refused|not_found, already_retired')"
expect "R9c stale help: read-only, the three statuses, exit codes, never retires (count of 4 phrases)" 4 "$(printf '%s\n' "$HELP_DISP" | grep -cE 'Read-only report|stale \| live \| unevaluated|Exit 0 report / 2 usage|It never retires anything')"
expect "R9d stale help: verify-config rule stated (trees identical, needs_verify_run; count of 2 lines)" 2 "$(printf '%s\n' "$HELP_DISP" | grep -cE 'HEAD are identical|needs_verify_run')"
expect "R9d stale help: scan_failed is unevaluated (count 1)" 1 "$(printf '%s\n' "$HELP_DISP" | grep -c 'scan_failed')"
expect "R9e review help: a retired entry is refused (count 1)" 1 "$(printf '%s\n' "$HELP" | grep -c 'retired entry is refused')"
# Z: every _shared/lib file this feature touched stays at most 800 lines (the two new ones included)
SIZE_BAD=""; SIZE_N=0
for f in disposition-stale disposition-store disposition help-disposition help-merge-check intent-sandbox pr-merge-check pr-merge-guards test-fidelity verify-base verify-dispositions verify-run; do
  SIZE_N=$((SIZE_N + 1)); n="$(wc -l < "$LIB/$f.cjs" | tr -d ' ')"
  [[ "$n" -le 800 ]] || SIZE_BAD="$SIZE_BAD $f=$n"
done
expect "Z1 the 12 touched or new _shared/lib files have at most 800 lines (checked count 12, over:none)" "12|" "$SIZE_N|$SIZE_BAD"
