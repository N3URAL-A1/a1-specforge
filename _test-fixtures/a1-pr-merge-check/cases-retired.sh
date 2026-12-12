#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 045-stale-dispositions, Wave 2: FR-006 .. FR-009 on the merge-check side). Not a suite of its own:
# the name does not match run*.sh. Uses the helpers of run-tests.sh: new_pr, mc, dis, g, js, reasons, expect, P, RC, WORK, TOOLS.
# Every equality assert has a count assert beside it. A retired entry clears nothing and blocks nothing; it is explained when
# its fingerprint returns and listed in `retired_dispositions[]` (informational, never a reason).

rfp() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.find(e=>e.fingerprint.includes(process.argv[2])).fingerprint)' "$P/.a1/dispositions.json" "$1"; }
radd() { dis add --kind fidelity --rule mock-of-subject --file "tests/$1.test.ts" --text "vi.mock(\"./$1\")" --reason "fixture: $1" --by fx; }
rcommit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
# store with entries on the base: U upheld (reviewer) retired, P pending retired - written by hand (hook of new_pr)
retired_base_store() {
  node -e '
    const mk = (n, review, extra) => ({ kind: "fidelity", fingerprint: `skipped-test:tests/${n}.test.ts:0123456789abcdef`, reason: "r", date: "2026-12-10", by: "fx", retired_at: "2026-12-11T09:00:00.000Z", retired_by: "walter", retired_reason: "PR merged", review, ...extra });
    const ok = { review_reason: "ok", reviewed_at: "2026-12-10T10:00:00.000Z", reviewed_by: "reviewer" };
    require("fs").writeFileSync(process.argv[1] + "/.a1/dispositions.json", JSON.stringify([mk("u", "upheld", ok), mk("p", "pending", {})], null, 2) + "\n");' "$1"
}

# ---------- RC1: FR-007 a retired pending / overturned / self-reviewed / upheld entry blocks and clears nothing ----------
new_pr rc1 0 0
for n in p o s u; do radd "$n"; done
FPP="$(rfp tests/p.test)"; FPO="$(rfp tests/o.test)"; FPS="$(rfp tests/s.test)"; FPU="$(rfp tests/u.test)"
dis review "$FPO" --verdict overturned --reason "fixture: no" --by reviewer
dis review "$FPS" --verdict upheld --reason "fixture: self" --by fx
dis review "$FPU" --verdict upheld --reason "fixture: ok" --by reviewer
rcommit disp; mc
expect "RC1 control (nothing retired): exit 1 with the three reasons (unreviewed, overturned, self_reviewed)" "1|disposition_overturned,disposition_self_reviewed,disposition_unreviewed" "$RC|$(reasons)"
expect "RC1 control: upheld_dispositions lists the two upheld entries (count 2) and retired_dispositions is empty (count 0)" "2|0" "$(js 'j.upheld_dispositions.length')|$(js 'j.retired_dispositions.length')"
for fp in "$FPP" "$FPO" "$FPS" "$FPU"; do dis retire "$fp" --reason "PR merged" --by walter; done
rcommit retired; mc
# Review round 1 (SEC-1): the retired filter relieves only entries that were already in the store at the merge-base. These four were
# created AND retired on this branch, so retiring them must not lift the block (the PoC: retire as a bypass of disposition_unreviewed).
expect "RC1 SEC-1 PoC: entries created and retired on the branch still block: exit 1, the same three reasons (unreviewed, overturned, self_reviewed)" "1|disposition_overturned,disposition_self_reviewed,disposition_unreviewed" "$RC|$(reasons)"
expect "RC1 SEC-1 PoC: three reasons (count 3)" 3 "$(js 'j.reasons.length')"
expect "RC1 SEC-1 PoC: the branch-created upheld entries stay in upheld_dispositions (count 2: self and reviewer)" 2 "$(js 'j.upheld_dispositions.length')"
expect "RC1 retired_dispositions still names the four entries (informational, count 4)" 4 "$(js 'j.retired_dispositions.length')"

# ---------- RC1b: SEC-1 counter test: entries that already existed on the base are relieved by a retirement ----------
plain_base_store() {
  node -e '
    const mk = (n, review, extra) => ({ kind: "fidelity", fingerprint: `skipped-test:tests/${n}.test.ts:0123456789abcdef`, reason: "r", date: "2026-12-10", by: "fx", review, ...extra });
    const ok = { review_reason: "ok", reviewed_at: "2026-12-10T10:00:00.000Z" };
    const list = [mk("p", "pending", {}), mk("o", "overturned", { ...ok, reviewed_by: "reviewer" }), mk("s", "upheld", { ...ok, reviewed_by: "fx" }), mk("u", "upheld", { ...ok, reviewed_by: "reviewer" })];
    require("fs").writeFileSync(process.argv[1] + "/.a1/dispositions.json", JSON.stringify(list, null, 2) + "\n");' "$1"
}
BASE_HOOK=plain_base_store new_pr rc1b 0 0; mc
expect "RC1b control: the base store is untouched by the branch; its overturned entry blocks (exit 1, disposition_overturned only)" "1|disposition_overturned" "$RC|$(reasons)"
for n in p o s u; do dis retire "skipped-test:tests/$n.test.ts:0123456789abcdef" --reason "PR merged" --by walter; done
rcommit retired; mc
expect "RC1b retiring the four entries that existed on the base: exit 0, no reasons (count 0)" "0|0" "$RC|$(js 'j.reasons.length')"
expect "RC1b nothing counts as newly upheld (count 0), the four are listed as retired (count 4)" "0|4" "$(js 'j.upheld_dispositions.length')|$(js 'j.retired_dispositions.length')"
# mixed: one base entry retired (relieved), one new pending entry created and retired on the branch (not relieved)
BASE_HOOK=plain_base_store new_pr rc1c 0 0; radd n; FPN="$(rfp tests/n.test)"
dis retire "$FPN" --reason "bypass attempt" --by walter; dis retire "skipped-test:tests/o.test.ts:0123456789abcdef" --reason "PR merged" --by walter; rcommit mixed; mc
expect "RC1c base overturned entry retired, new pending entry retired: exit 1, only disposition_unreviewed (count 1)" "1|disposition_unreviewed|1" "$RC|$(reasons)|$(js 'j.reasons.length')"
expect "RC1c the reason names the branch-created fingerprint" "$FPN" "$(js 'j.reasons[0].fingerprint')"

# ---------- RC2: FR-008 the retired_dispositions[] shape; informational only ----------
expect "RC2 an item has exactly the five keys kind, fingerprint, retired_by, retired_at, retired_reason" "fingerprint,kind,retired_at,retired_by,retired_reason|5" "$(js 'Object.keys(j.retired_dispositions[0]).sort().join(",")')|$(js 'Object.keys(j.retired_dispositions[0]).length')"
expect "RC2 values come from the entry" "fidelity|walter|PR merged|1" "$(js 'j.retired_dispositions[0].kind')|$(js 'j.retired_dispositions[0].retired_by')|$(js 'j.retired_dispositions[0].retired_reason')|$(js '/^\d{4}-\d{2}-\d{2}T/.test(j.retired_dispositions[0].retired_at)?1:0')"
expect "RC2 the key sits right after upheld_dispositions in the report" "upheld_dispositions|retired_dispositions" "$(js 'Object.keys(j)[Object.keys(j).indexOf("upheld_dispositions")]+"|"+Object.keys(j)[Object.keys(j).indexOf("upheld_dispositions")+1]')"
new_pr rc2a 0 0; mc
expect "RC2 a branch without a retirement: retired_dispositions is an empty list (count 0), exit 0" "0|0" "$(js 'j.retired_dispositions.length')|$RC"
q_base_store() { # one upheld entry q (reviewed by someone else) already on the base: retiring it is relieved
  node -e '
    const e = { kind: "fidelity", fingerprint: "skipped-test:tests/q.test.ts:0123456789abcdef", reason: "r", date: "2026-12-10", by: "fx", review: "upheld", review_reason: "ok", reviewed_at: "2026-12-10T10:00:00.000Z", reviewed_by: "reviewer" };
    require("fs").writeFileSync(process.argv[1] + "/.a1/dispositions.json", JSON.stringify([e], null, 2) + "\n");' "$1"
}
BASE_HOOK=q_base_store new_pr rc2b 0 1; FPQ="skipped-test:tests/q.test.ts:0123456789abcdef"; dis retire "$FPQ" --reason "PR merged" --by walter; rcommit ret; mc
expect "RC2 the key is informational: a red suite still gives exit 1 with only suite_red_on_head, retired_dispositions has 1 item" "1|suite_red_on_head|1" "$RC|$(reasons)|$(js 'j.retired_dispositions.length')"
BASE_HOOK=retired_base_store new_pr rc2c 0 0; mc
expect "RC2 entries retired on the BASE and untouched by the branch are not listed (count 0), exit 0" "0|0" "$(js 'j.retired_dispositions.length')|$RC"
expect "RC2 and the retired upheld entry of the base is not in upheld_dispositions either (count 0)" 0 "$(js 'j.upheld_dispositions.length')"

# ---------- RC3: un-retire by hand is visible (reviewer visibility) ----------
BASE_HOOK=retired_base_store new_pr rc3 0 0
node -e 'const fs=require("fs");const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,"utf8"));fs.writeFileSync(f,JSON.stringify(j.map(({retired_at,retired_by,retired_reason,...e})=>e),null,2)+"\n")' "$P/.a1/dispositions.json"
rcommit unretire; mc
FPU3="skipped-test:tests/u.test.ts:0123456789abcdef"
expect "RC3 removing the retired keys by hand: the entry counts as changed again, upheld_dispositions lists it (count 1)" "1|$FPU3" "$(js 'j.upheld_dispositions.length')|$(js 'j.upheld_dispositions[0].fingerprint')"
expect "RC3 the un-retired pending entry blocks again: disposition_unreviewed, exit 1 (count 1)" "1|disposition_unreviewed|1" "$RC|$(reasons)|$(js 'j.reasons.length')"
expect "RC3 retired_dispositions is empty again (count 0)" 0 "$(js 'j.retired_dispositions.length')"

# ---------- RC4: an uncommitted retirement is not trusted ----------
new_pr rc4 0 0; radd w; rcommit disp; FPW="$(rfp tests/w.test)"; dis review "$FPW" --verdict upheld --reason "fixture: ok" --by reviewer; rcommit rev
dis retire "$FPW" --reason "PR merged" --by walter; mc
expect "RC4 retire in the working tree without a commit: exit 1 dispositions_uncommitted (count 1)" "1|dispositions_uncommitted|1" "$RC|$(reasons)|$(js 'j.reasons.length')"

# ---------- RC5: FR-006 / FR-009 a retired config_change entry clears nothing and is named when its fingerprint returns ----------
new_pr rc5 0 0; printf '{"rules":{"skipped-test":"off"}}\n' > "$P/.a1/fidelity.json"; rcommit cfg; mc
FPC="$(js 'j.reasons[0].fingerprint')"
dis add --kind config_change --fingerprint "$FPC" --reason "fixture: config reviewed" --by fx; dis review "$FPC" --verdict upheld --reason "fixture: ok" --by reviewer; rcommit cfg-disp; mc
expect "RC5 control: an upheld config_change disposition clears the fidelity config change: exit 0, no reasons (count 0)" "0|0" "$RC|$(js 'j.reasons.length')"
dis retire "$FPC" --reason "PR merged" --by walter; rcommit cfg-retired; mc
expect "RC5 after retire: the same config change blocks again: exit 1 fidelity_config_changed (count 1)" "1|fidelity_config_changed|1" "$RC|$(reasons)|$(js 'j.reasons.length')"
expect "RC5 the reason carries retired_disposition with retired_by, retired_at, retired_reason (exact key set, count 3)" "retired_at,retired_by,retired_reason|3|walter" "$(js 'Object.keys(j.reasons[0].retired_disposition).sort().join(",")')|$(js 'Object.keys(j.reasons[0].retired_disposition).length')|$(js 'j.reasons[0].retired_disposition.retired_by')"
expect "RC5 same fingerprint as before (the retired entry is the one explained)" "$FPC" "$(js 'j.reasons[0].fingerprint')"
new_pr rc5b 0 0; printf '{"rules":{"skipped-test":"off"}}\n' > "$P/.a1/fidelity.json"; rcommit cfg; mc
expect "RC5 control: a config reason without any retired entry has no retired_disposition key (count 0)" 0 "$(js '"retired_disposition" in j.reasons[0] ? 1 : 0')"

# SEC-1 on the config_change path: a pending config_change entry created and retired on the branch neither clears the change nor hides its own pending state
new_pr rc5c 0 0; printf '{"rules":{"skipped-test":"off"}}\n' > "$P/.a1/fidelity.json"; rcommit cfg; mc
FPC3="$(js 'j.reasons[0].fingerprint')"
dis add --kind config_change --fingerprint "$FPC3" --reason "fixture: bypass attempt" --by fx; dis retire "$FPC3" --reason "bypass" --by fx; rcommit cfg-bypass; mc
expect "RC5c SEC-1 config_change entry created and retired on the branch: exit 1, still blocked (fidelity_config_changed) and disposition_unreviewed (count 2)" "1|disposition_unreviewed,fidelity_config_changed|2" "$RC|$(reasons)|$(js 'j.reasons.length')"

# ---------- RC6: SC-002 verify-config: a returning fingerprint is explained; re-adding it is refused; a new fingerprint clears ----------
new_pr rc6 0 0
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"extra","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; rcommit cfg1; mc
FPV="$(js 'j.suites.config_changed.fingerprint')"
dis add --kind config_change --fingerprint "$FPV" --reason "fixture: config reviewed" --by fx; dis review "$FPV" --verdict upheld --reason "fixture: ok" --by reviewer; rcommit cfg1-disp; mc
expect "RC6 control: the upheld verify-config disposition clears the config change: exit 0, dispositioned true, no retired_disposition" "0|true|false" "$RC|$(js 'j.suites.config_changed.dispositioned')|$(js '"retired_disposition" in j.suites.config_changed')"
dis retire "$FPV" --reason "PR merged" --by walter; rcommit cfg1-retired; mc
expect "RC6 retired: exit 1, the verify config change is not dispositioned (verify_config_changed)" "1|false" "$RC|$(js 'j.suites.config_changed.dispositioned')"
expect "RC6 suites.config_changed.retired_disposition.retired_by is set (SC-002, first half)" "walter|PR merged" "$(js 'j.suites.config_changed.retired_disposition.retired_by')|$(js 'j.suites.config_changed.retired_disposition.retired_reason')"
dis add --kind config_change --fingerprint "$FPV" --reason "again" --by fx
expect "RC6 re-adding the retired fingerprint is refused: exit 1 error retired (count 1)" "1" "$(grep -c '"error":"retired"' "$WORK/dis.out" | tr -d ' ')"
printf '{"commands":[{"id":"unit","argv":["bash","suite.sh"]},{"id":"extra2","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; rcommit cfg2; mc
FPV2="$(js 'j.suites.config_changed.fingerprint')"
expect "RC6 changed config content gives a new fingerprint" "new" "$([[ -n "$FPV2" && "$FPV2" != "$FPV" ]] && echo new || echo same)"
dis add --kind config_change --fingerprint "$FPV2" --reason "fixture: config 2 reviewed" --by fx; dis review "$FPV2" --verdict upheld --reason "fixture: ok" --by reviewer; rcommit cfg2-disp; mc
expect "RC6 a fresh upheld entry under the new fingerprint clears it: exit 0, dispositioned true (SC-002, second half)" "0|true|0" "$RC|$(js 'j.suites.config_changed.dispositioned')|$(js 'j.reasons.length')"
