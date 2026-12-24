#!/usr/bin/env bash
# Fixture: `a1-tools disposition add | review` (spec 017-enforced-self-checks, Wave 8, FR-025; FR-017 is in a1-verify, S1-S9).
#
# Inputs are byte copies of real a1-office files (_test-fixtures/a1-test-fidelity/real/, origin in real/ORIGIN.md): the
# historical claudia test (mocks withTenantContext) and the corrected claudia test (ctx.skip() x12). Hostile
# fingerprints, globs and bad stores are string inputs written by this suite. Every equality assert has a count assert beside it.
#
# Measured red 2026-10-21 (git-archive snapshot, one production line reverted, suite run; cases that fail):
#   disposition-store.cjs normalise(): whitespace collapse removed                       : A3
#   disposition-store.cjs textHash(): line text left out of the hash                      : A4
#   disposition-store.cjs checkFingerprint(): rule-of-kind check removed                  : C6, C7, D5
#   disposition-store.cjs GLOB_CHARS_RE: `*` `?` `|` allowed                              : C8, C9, C13, D2
#   disposition-store.cjs isSafeFile(): `..` segment allowed                              : C10
#   disposition-store.cjs parseFingerprint(): hash-is-16-hex check removed                : C14
#   disposition-store.cjs withEntries(): mkdir lock not taken                             : E1 (lost updates)
#   disposition-store.cjs clearedFingerprints(): overturned entries clear                 : A7 (and a1-verify S6)
#   disposition-store.cjs checkText(): blank text allowed                                 : C2, C3 (blank reason)
#   disposition-store.cjs parseEntries(): duplicate-fingerprint check removed             : D6
#   disposition-store.cjs checkEntry(): unknown-key check removed                         : D4
#   disposition-store.cjs checkEntry(): review_reason requirement removed                 : D7
#   disposition-store.cjs changedBetween(): every entry counts as changed                 : B5
#   disposition-store.cjs changedBetween(): no entry counts as changed                    : B1
#   disposition-store.cjs pendingOrOverturned(): overturned part dropped                  : B3, B4
#   disposition.cjs parseStrict(): stray-argument check removed (--skip/--ignore accepted): C19, C20
#   disposition.cjs cmdReview(): parseFingerprint() check removed (wildcard review)       : C24
#   disposition.cjs cmdAdd(): duplicate check removed                                     : C23
#   disposition.cjs cmdAdd(): --by not validated                                          : C4
#   disposition.cjs cmdAdd(): --reason not validated                                      : C2, C3
#   disposition.cjs lineText(): empty-line check removed                                  : C18
#   disposition.cjs fingerprintFromFlags(): file-level rule accepts --text                : C17
#   disposition.cjs fingerprintFromFlags(): line rule without --line accepted             : C16
#   disposition.cjs cmdReview(): verdict not validated                                    : C26
#   disposition.cjs cmdReview(): reason not validated                                     : C27
#   disposition-store.cjs stealStale(): post-rename live check removed (always remove)     : H1
#   disposition-store.cjs acquireLock(): stale steal removed                              : H2, H3
#   disposition-store.cjs withEntries(): ownsLock check before the write removed           : H4
#   disposition-store.cjs releaseLock(): ownership check removed (always rmdir)            : H5
#   disposition-store.cjs KINDS: config_change removed                                     : H7, H7b
#   disposition-store.cjs KINDS: verify-config dropped from config_change                  : H7b (and a1-verify R1d)
#   verify-cli.cjs KNOWN_FLAGS: a `skip` flag added                                       : F1
#   test-fidelity.cjs scan(): dispositions not applied                                    : A2, A3, A5, A8 (and a1-test-fidelity H4b)
#   test-fidelity.cjs scan(): any kind of disposition clears (not only fidelity)          : A2, A3, A5, A8
#   test-fidelity.cjs scan(): store not loaded                                            : A2, A3, A5, A8, D1-D8
#   Spec 045 Wave 1 (cases-retire.sh), measured red 2026-12-12 (same method; A1_FX_TOOLS points at the snapshot):
#   disposition-store.cjs checkRetired(): all-or-none check removed (message "present together") : R5a, R5b, R5c, R5d, R5e
#   disposition-store.cjs checkRetired(): retired_at ISO check removed                           : R5f
#   disposition.cjs cmdRetire(): already_retired check removed                                   : R2a
#   disposition.cjs cmdAdd(): `retired` refusal replaced by `duplicate`                          : R3
#   disposition.cjs withRetired(): the three keys appended at the end instead of after `by`      : R1, R6 (SC-001 diff, key order)
#   Spec 045 Wave 2 (consumers; cases live in cases-retire.sh R7a/R8 and the cases-retired.sh files of a1-pr-merge-check, a1-verify,
#   a1-test-fidelity, plus A14 in a1-fix-class-sweep), measured red 2026-12-12 on `git archive` snapshots via run-suites.sh --root:
#   disposition-store.cjs clearedFingerprints(): retired filter removed                          : R7a, R8a, a1-test-fidelity RT1, a1-fix-class-sweep A14, a1-verify RV1
#   disposition-store.cjs pendingOrOverturned(): retired filter on the pending part removed       : a1-pr-merge-check RC1, RC2
#   disposition-store.cjs pendingOrOverturned(): retired filter on the overturned part removed    : a1-pr-merge-check RC1
#   disposition-store.cjs reviewIntegrity(): retired entries stay in selfReviewed / upheld        : a1-pr-merge-check RC1
#   disposition-store.cjs retiredBetween(): built from all entries of head instead of changed     : a1-pr-merge-check RC2 (base-retired entry listed)
#   pr-merge-guards.cjs configChangeCheck(): retired entry clears the config change              : a1-pr-merge-check RC5
#   pr-merge-guards.cjs configChangeCheck(): retired_disposition not added to the reason         : a1-pr-merge-check RC5
#   verify-dispositions.cjs upheldConfigFingerprints(): retired filter removed                    : a1-pr-merge-check RC6, a1-verify RV2, RV3, RV4
#   verify-dispositions.cjs explainRetired(): lookup removed (record returned as is)              : a1-pr-merge-check RC6, a1-verify RV2, RV3, RV4
#   verify-base.cjs applySkipIncrease(): retired_disposition not added                            : a1-verify RV1
#   test-fidelity.cjs scan(): retired_disposition not added to the finding                        : a1-test-fidelity RT1
#   Spec 045 Wave 3 (`disposition stale`; cases in cases-stale.sh), measured red 2026-12-12 on `git archive` snapshots via run-suites.sh --root:
#   disposition-stale.cjs fidelityScan(): scan_limit mapped to stale                              : S8, S8b
#   disposition-stale.cjs fidelityScan(): dirty_tree mapped to stale                              : S9
#   disposition-stale.cjs staleReport(): store read through withEntries (takes the lock)          : S2b, S10 (.a1 created)
#   disposition-stale.cjs configVerdict(): verify-config falls through to the CONFIG_GUARDS rule  : S7 (D1: live verify-config reads stale)
#   disposition-stale.cjs verifyConfigVerdict(): identical-tree check removed                     : S7b
#   disposition-stale.cjs decide(): class_sweep mapped to stale                                   : S4, S4b
#   disposition-stale.cjs configVerdict(): base_unresolved mapped to stale                        : S6, S7c, S10c
#   disposition-stale.cjs staleReport(): retired entries listed (filter removed)                  : S3
#   disposition-stale.cjs isDirty(): untracked files count as dirty                               : S9b
#   test-fidelity.cjs fullScan(): file cap removed                                                : S8, S11
#   test-fidelity.cjs fullScan(): unscannable file thrown instead of mapped to scan_limit         : S8b
#   pr-merge-guards.cjs guardFingerprint(): returns null (fingerprint hidden)                     : S5, S5b, S11b
#   Spec 045 Wave 4 (surface, sandbox table, index), measured red 2026-12-12 on `git archive` snapshots (run-tests.sh of the snapshot):
#   disposition.cjs USAGE: the `stale` line removed                                               : R9a
#   help-disposition.cjs: "Never deletes an entry" removed                                        : R9c
#   help-disposition.cjs: the whole `stale` block removed                                         : R9b, R9c
#   verify-run.cjs: padded over 800 lines                                                         : Z1
#   cases-retire.sh: case label R8a renamed (index no longer finds it)                            : X1
#   intent-sandbox.cjs DISPOSITIONS: `disposition stale` dropped                                  : a1-intent 5b-H7f2 (only that case)
#   intent-sandbox.cjs: retire reason text changed                                                : a1-intent 5b-H7f2 (only that case)
#   Spec 045 review fix round 1 (SEC-1/2/3, Reinhard optional, NITs), measured red 2026-12-12 on whole-tree `rsync` snapshots (suite of the snapshot):
#   disposition-store.cjs relievedBy(): old rule (every retired entry relieves)                    : a1-pr-merge-check RC1 (3), RC1c (2), RC5c
#   disposition-store.cjs relievedBy(): never relieves (a retirement of a base entry blocks too)    : a1-pr-merge-check RC1b (2), RC1c
#   disposition-store.cjs reviewIntegrity(): old retired filter                                    : a1-pr-merge-check RC1 (3)
#   disposition-store.cjs pendingOrOverturned(): old retired filter on the pending part             : a1-pr-merge-check RC1 (2), RC1c (2), RC5c
#   disposition-store.cjs pendingOrOverturned(): old retired filter on the overturned part          : a1-pr-merge-check RC1 (2)
#   disposition-stale.cjs isDirty(): `--no-optional-locks` removed (git status rewrites .git/index) : S12
#   disposition-stale.cjs configVerdict(): scan_failed for an unreadable state removed              : S13, S13b
#   pr-merge-guards.cjs configGuardStates(): unreadable = tree only (attribute set ignored)         : S13b
#   pr-merge-guards.cjs configGuardStates(): unreadable = attribute set only (tree ignored)         : S13 (2)
#   disposition.cjs cmdReview(): retired refusal removed                                           : R3c (2)
#   disposition-store.cjs checkRetired(): Date.parse check removed                                 : R5f2 (6)
#   disposition-store.cjs ISO_TIMESTAMP_RE: prefix `YYYY-MM-DDT` only                              : R5f3 (6)
#   disposition-stale.cjs staleReport(): entry keys fingerprint before kind                         : S1
#   help-disposition.cjs: "A retired entry is refused" removed / verify-config rule / scan_failed    : R9e / R9d / R9d
#   `disposition fingerprint` (cases-fingerprint.sh), measured red 2026-12-24 on `git archive` copies, one product change each:
#   disposition-fingerprint.cjs: assertTopLevel() not called                                      : P11
#   disposition-fingerprint.cjs: dirty from `git status` on verify.json instead of dirtyFiles()   : P2, P12, P13
#   disposition-fingerprint.cjs dirtyFiles(): raw work-tree bytes not compared                    : P4, P12, P13
#   disposition-fingerprint.cjs dirtyFiles(): index entry not compared with HEAD                  : P12
#   disposition-fingerprint.cjs changeAndInputs(): inputs only verify.json                        : P13
#   disposition-fingerprint.cjs changeAndInputs(): wrapper files not added for a bootstrap        : P13
#   disposition-fingerprint.cjs cmdFingerprint(): lazy fetch not switched off                     : P14
#   disposition-fingerprint.cjs assertPresent(): missing object not refused                       : P14
#   disposition-fingerprint.cjs chosenPlan(): guard.change === null condition dropped             : P13
#   disposition-fingerprint.cjs: plain configChange plus bootstrap fingerprint instead of the run : P13
#   Same day, first round: head side read from the work tree (P4, P6b, P8), base ref tip instead of merge-base (P5b),
#   --kind check removed (P9).
#   (A mutant that removed an env wrapper around the other git calls of `stale` survived: those calls are read-only plumbing, so the wrapper was dropped.)
# Spec 045 requirement index (FR-017: every requirement has at least one named case; the check at the end of this file reads these
# lines and greps each id as a quoted case label in the five case files / the a1-intent suite, so a renamed or deleted case is red):
#   FR-001: R5a R5f R5f2 R5f3 R5l
#   FR-002: R1
#   FR-003: R2a R2o
#   FR-004: R3 R3c
#   FR-005: R4a
#   FR-006: R7a R8a RC5 RT1 RV2
#   FR-007: RC1 RC1b
#   FR-008: RC2
#   FR-009: RC5 RT1 RV1
#   FR-010: S1 S2 S12
#   FR-011: S1 S8 S13 S13b
#   FR-012: S5 S7
#   FR-013: S4
#   FR-014: S11 S11b
#   FR-015: R9a R9b R9c
#   FR-016: 5b-H7f2
#   FR-017: Z1 X1
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="${A1_FX_TOOLS:-$REPO_ROOT/_shared/a1-tools.cjs}"
LIB="$(dirname "$TOOLS")/lib"
REAL="$REPO_ROOT/_test-fixtures/a1-test-fidelity/real"

. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
mk_workdir WORK fx-disposition
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0

pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }
expect() { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }

REPO_N=0; R=""
G() { git -C "$R" -c user.name=fx -c user.email=fx@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
js() { printf '%s' "$OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
store() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(eval(process.argv[2]))' "$R/.a1/dispositions.json" "$1"; }

# new_repo: base commit with the real tsconfig + barrel and a CI that runs `npm test`, tag base; then the historical
# claudia test, a changed source and a head commit. The test file is tests/mail-rules.test.ts.
new_repo() {
  REPO_N=$((REPO_N + 1)); R="$WORK/r$REPO_N"
  mkdir -p "$R/lib/crm" "$R/tests" "$R/.github/workflows" || return 1
  git -C "$R" -c init.defaultBranch=main init -q || return 1
  cp "$REAL/tsconfig.json" "$R/tsconfig.json"; cp "$REAL/api.ts" "$R/lib/crm/api.ts"
  printf 'export async function createInvoice() { return null; }\n' > "$R/lib/crm/invoices.ts"
  printf 'name: t\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n' > "$R/.github/workflows/ci.yml"
  printf '{"scripts":{"test":"vitest run"}}\n' > "$R/package.json"
  G add -A && G commit -q -m base && G tag base
  cp "$REAL/claudia-before.mail-rules-rejected-audit.test.ts" "$R/tests/mail-rules.test.ts"
  printf '// changed\n' >> "$R/lib/crm/invoices.ts"
  G add -A && G commit -q -m head
}
tf()  { OUT="$(cd "$R" && node "$TOOLS" test-fidelity --phase fx-w8 --diff-base base 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
dis() { OUT="$(cd "$R" && node "$TOOLS" disposition "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
MOCK_LINE="$(grep -n 'vi.mock("@/lib/db/tenant-pool"' "$REAL/claudia-before.mail-rules-rejected-audit.test.ts" | head -1 | cut -d: -f1)"
add_mock() { dis add --kind fidelity --rule mock-of-subject --file tests/mail-rules.test.ts --line "$MOCK_LINE" --reason "fixture: reviewed pass-through" --by fx "$@"; }

# ---------- A: add / review round trip against a real finding ----------
new_repo; tf
expect "A0 historical claudia test: exit 1 before any disposition" 1 "$RC"
expect "A0 one mock-of-subject finding (count)" 1 "$(js "j.findings.filter(f=>f.rule==='mock-of-subject').length")"
FP="$(js "j.findings.find(f=>f.rule==='mock-of-subject').fingerprint")"
add_mock
expect "A1 add: exit 0" 0 "$RC"
expect "A1 store holds exactly one entry (count)" 1 "$(store 'j.length')"
expect "A1 entry fields: kind, fingerprint equals the finding's, review pending" "fidelity|$FP|pending" "$(store 'j[0].kind+"|"+j[0].fingerprint+"|"+j[0].review')"
expect "A1 entry has reason, by, ISO date (count of the 6 spec keys present)" 6 "$(store '["kind","fingerprint","reason","date","by","review"].filter(k=>typeof j[0][k]==="string"&&j[0][k]!=="").length')"
expect "A1 date is YYYY-MM-DD" 1 "$(store '/^\d{4}-\d{2}-\d{2}$/.test(j[0].date)?1:0')"
G add -A; G commit -q -m disp
tf
expect "A2 test-fidelity with the pending disposition: exit 0 (cleared by the matching fingerprint)" 0 "$RC"
expect "A2 zero findings (count)" 0 "$(js 'j.count')"
expect "A2 one dispositioned finding (count)" 1 "$(js 'j.dispositioned')"
# whitespace-only change keeps the fingerprint (normalised line), a real change returns the finding
sed -i.bak "${MOCK_LINE}s/\", () =>/\",   () =>/" "$R/tests/mail-rules.test.ts" && rm -f "$R/tests/mail-rules.test.ts.bak"; G commit -q -am ws; tf
expect "A3 whitespace-only edit of the line: still cleared, exit 0" 0 "$RC"
sed -i.bak "${MOCK_LINE}s#tenant-pool#tenant-pool2#" "$R/tests/mail-rules.test.ts" && rm -f "$R/tests/mail-rules.test.ts.bak"; G commit -q -am mut; tf
expect "A4 line text changed: the finding returns, exit 1" 1 "$RC"
expect "A4 one finding back (count)" 1 "$(js 'j.count')"
new_repo; add_mock >/dev/null; cp "$R/tests/mail-rules.test.ts" "$R/tests/other.test.ts"; G add -A; G commit -q -m copy; tf
expect "A5 same line in ANOTHER file is not cleared (file is part of the fingerprint): exit 1" 1 "$RC"
expect "A5 exactly the copy is flagged (count + file)" "1|tests/other.test.ts" "$(js "j.findings.filter(f=>f.rule==='mock-of-subject').length+'|'+j.findings.find(f=>f.rule==='mock-of-subject').file")"
new_repo; add_mock >/dev/null; G add -A; G commit -q -m d
dis review "$FP" --verdict overturned --reason "fixture: reviewer says the mock hides the wrapper" --by reviewer
expect "A6 review overturned: exit 0" 0 "$RC"
expect "A6 entry now overturned with reason, reviewer and timestamp (count of 3 fields)" "overturned|3" "$(store 'j[0].review+"|"+["review_reason","reviewed_by","reviewed_at"].filter(k=>j[0][k]).length')"
tf
expect "A7 an overturned disposition clears nothing: exit 1" 1 "$RC"
dis review "$FP" --verdict upheld --reason "fixture: re-reviewed, pass-through is intended" --by reviewer
expect "A8 review upheld: exit 0, entry upheld" "0|upheld" "$RC|$(store 'j[0].review')"
tf
expect "A8 upheld disposition clears the finding: exit 0" 0 "$RC"

# ---------- B: changed between base and head, exported check ----------
chk() { node -e '
  const d = require(process.argv[1] + "/disposition.cjs");
  const r = d.pendingOrOverturned(process.argv[2], process.argv[3], process.argv[4]);
  process.stdout.write(JSON.stringify(r.map((x) => x.reason)));' "$LIB" "$R" "$1" "${2:-HEAD}"; }
new_repo; G tag base2; add_mock >/dev/null; G add -A; G commit -q -m pending
expect "B1 entry added after base, still pending: disposition_unreviewed" '["disposition_unreviewed"]' "$(chk base2)"
dis review "$FP" --verdict upheld --reason "fixture: reviewed" --by reviewer; G commit -q -am upheld
expect "B2 upheld: no reason reported" '[]' "$(chk base2)"
dis review "$FP" --verdict overturned --reason "fixture: overturned later" --by reviewer; G commit -q -am over
expect "B3 overturned: disposition_overturned (and only that)" '["disposition_overturned"]' "$(chk base2)"
expect "B4 base = head: nothing changed; the overturned entry is still reported" '["disposition_overturned"]' "$(chk HEAD)"
new_repo; add_mock >/dev/null; G add -A; G commit -q -m pend; G tag base3; printf '// x\n' >> "$R/lib/crm/invoices.ts"; G commit -q -am unrelated
expect "B5 pending entry that is unchanged between base and head is not reported" '[]' "$(chk base3)"
expect "B6 unresolvable ref: the check throws (count of error lines = 1)" 1 "$(node -e 'try{require(process.argv[1]+"/disposition.cjs").pendingOrOverturned(process.argv[2],"nope-ref","HEAD")}catch(e){console.log(e.message.includes("does not resolve")?1:0)}' "$LIB" "$R")"

# ---------- C: refusals (hostile inputs); nothing is written ----------
new_repo
refuse() { # refuse <label> <want-rc> <dis args...>
  local label="$1" want="$2"; shift 2; dis "$@"
  expect "$label: exit $want" "$want" "$RC"
  expect "$label: store untouched (no file, count 0)" 0 "$([[ -f "$R/.a1/dispositions.json" ]] && store 'j.length' || echo 0)"
}
GOODHASH="0123456789abcdef"
refuse "C1 empty reason" 2 add --kind fidelity --rule skipped-test --file tests/a.test.ts --text "x" --reason "" --by fx
refuse "C2 blank reason" 2 add --kind fidelity --rule skipped-test --file tests/a.test.ts --text "x" --reason "   " --by fx
refuse "C3 missing reason" 2 add --kind fidelity --rule skipped-test --file tests/a.test.ts --text "x" --by fx
refuse "C4 missing by" 2 add --kind fidelity --rule skipped-test --file tests/a.test.ts --text "x" --reason "r"
refuse "C5 unknown kind" 2 add --kind everything --rule skipped-test --file tests/a.test.ts --text "x" --reason "r" --by fx
refuse "C6 rule of another kind (class-sweep under fidelity)" 2 add --kind fidelity --rule class-sweep --file tests/a.test.ts --text "x" --reason "r" --by fx
refuse "C7 unknown rule id" 2 add --kind fidelity --rule all-rules --file tests/a.test.ts --text "x" --reason "r" --by fx
refuse "C8 glob in file (*)" 2 add --kind fidelity --rule skipped-test --file 'tests/*.test.ts' --text "x" --reason "r" --by fx
refuse "C9 glob fingerprint (*)" 2 add --kind fidelity --fingerprint "skipped-test:*:$GOODHASH" --reason "r" --by fx
refuse "C10 parent segment in file" 2 add --kind fidelity --rule skipped-test --file '../x.test.ts' --text "x" --reason "r" --by fx
refuse "C11 absolute file" 2 add --kind fidelity --rule skipped-test --file '/etc/passwd' --text "x" --reason "r" --by fx
refuse "C12 newline in fingerprint" 2 add --kind fidelity --fingerprint "skipped-test:tests/a.ts
:$GOODHASH" --reason "r" --by fx
refuse "C13 pipe in fingerprint file" 2 add --kind fidelity --fingerprint "skipped-test:tests/a|b.ts:$GOODHASH" --reason "r" --by fx
refuse "C14 hash not 16 hex" 2 add --kind fidelity --fingerprint "skipped-test:tests/a.ts:xyz" --reason "r" --by fx
refuse "C15 fingerprint combined with --rule" 2 add --kind fidelity --fingerprint "skipped-test:tests/a.ts:$GOODHASH" --rule skipped-test --reason "r" --by fx
refuse "C16 rule needing a line without --line/--text" 2 add --kind fidelity --rule skipped-test --file tests/a.test.ts --reason "r" --by fx
refuse "C17 file-level rule with a line" 2 add --kind fidelity --rule test-not-in-ci --file tests/a.test.ts --text "x" --reason "r" --by fx
refuse "C18 --line past the end of the file" 2 add --kind fidelity --rule mock-of-subject --file tests/mail-rules.test.ts --line 99999 --reason "r" --by fx
refuse "C19 --skip is not an option" 2 add --kind fidelity --rule test-not-in-ci --file tests/mail-rules.test.ts --reason "r" --by fx --skip
refuse "C20 --ignore is not an option" 2 add --kind fidelity --rule test-not-in-ci --file tests/mail-rules.test.ts --reason "r" --by fx --ignore
refuse "C21 unknown subcommand" 2 remove
refuse "C22 no subcommand" 2
add_mock >/dev/null
dis add --kind fidelity --rule mock-of-subject --file tests/mail-rules.test.ts --line "$MOCK_LINE" --reason "again" --by fx
expect "C23 duplicate fingerprint: exit 1 (refused, not overwritten)" 1 "$RC"
expect "C23 still one entry with the first reason (count + reason)" "1|fixture: reviewed pass-through" "$(store 'j.length+"|"+j[0].reason')"
dis review 'mock-of-subject:*:*' --verdict upheld --reason "wildcard" --by reviewer
expect "C24 review with a wildcard fingerprint: exit 2" 2 "$RC"
dis review "mock-of-subject:tests/mail-rules.test.ts:$GOODHASH" --verdict upheld --reason "unknown hash" --by reviewer
expect "C25 review of an unknown fingerprint: exit 1" 1 "$RC"
dis review "$FP" --verdict maybe --reason "r" --by reviewer
expect "C26 review with an invalid verdict: exit 2" 2 "$RC"
dis review "$FP" --verdict upheld --reason "   " --by reviewer
expect "C27 review with a blank reason: exit 2" 2 "$RC"
dis review "$FP" --verdict upheld --reason "no reviewer named"
expect "C29 review without --by: exit 2 (a verdict without a reviewer is refused, spec 017 review MINOR-3)" 2 "$RC"
expect "C28 after every refusal the entry is still pending (count of reviewed = 0)" 0 "$(store 'j.filter(e=>e.review!=="pending").length')"
dis add --kind skip_increase --rule skip-increase --file unit --text $'1->2\n|x\n' --reason "newline and pipe in the TEXT are hashed, not stored" --by fx
expect "C29 hostile --text (newline, pipe) is hashed: exit 0, store still valid JSON with 2 entries" "0|2" "$RC|$(store 'j.length')"
expect "C29 its fingerprint carries neither newline nor pipe (count 0)" 0 "$(store 'j.filter(e=>/[\n|]/.test(e.fingerprint)).length')"

# ---------- D: a hand-edited store is validated, never trusted ----------
badstore() { # badstore <label> <file content>
  new_repo; mkdir -p "$R/.a1"; printf '%s\n' "$2" > "$R/.a1/dispositions.json"; tf
  expect "$1: test-fidelity exit 2 (fail closed)" 2 "$RC"
  expect "$1: no findings JSON on stdout (count 0)" 0 "$(printf '%s' "$OUT" | wc -c | tr -d ' ')"
}
E='"reason":"r","date":"2026-10-21","by":"fx","review":"pending"'
badstore "D1 not an array" '{}'
badstore "D2 glob fingerprint written by hand" "[{\"kind\":\"fidelity\",\"fingerprint\":\"mock-of-subject:tests/*:$GOODHASH\",$E}]"
badstore "D3 empty reason written by hand" "[{\"kind\":\"fidelity\",\"fingerprint\":\"skipped-test:tests/a.ts:$GOODHASH\",\"reason\":\"\",\"date\":\"2026-10-21\",\"by\":\"fx\",\"review\":\"pending\"}]"
badstore "D4 unknown key (a smuggled 'match: *')" "[{\"kind\":\"fidelity\",\"fingerprint\":\"skipped-test:tests/a.ts:$GOODHASH\",\"match\":\"*\",$E}]"
badstore "D5 rule of another kind" "[{\"kind\":\"fidelity\",\"fingerprint\":\"class-sweep:tests/a.ts:$GOODHASH\",$E}]"
badstore "D6 duplicate fingerprint" "[{\"kind\":\"fidelity\",\"fingerprint\":\"skipped-test:tests/a.ts:$GOODHASH\",$E},{\"kind\":\"fidelity\",\"fingerprint\":\"skipped-test:tests/a.ts:$GOODHASH\",$E}]"
badstore "D7 reviewed entry without review_reason" "[{\"kind\":\"fidelity\",\"fingerprint\":\"skipped-test:tests/a.ts:$GOODHASH\",\"reason\":\"r\",\"date\":\"2026-10-21\",\"by\":\"fx\",\"review\":\"upheld\"}]"
badstore "D8 malformed JSON" '[{'
dis add --kind fidelity --rule test-not-in-ci --file tests/mail-rules.test.ts --reason "r" --by fx
expect "D9 add onto a malformed store: exit 2, file content unchanged (count of lines 1)" "2|1" "$RC|$(wc -l < "$R/.a1/dispositions.json" | tr -d ' ')"

# ---------- E: concurrent add ----------
new_repo; pids=()
for i in 1 2 3 4 5 6 7 8; do
  (cd "$R" && node "$TOOLS" disposition add --kind class_sweep --rule class-sweep --file "src/f$i.ts" --text "match $i" --reason "fixture: concurrent $i" --by fx >/dev/null 2>&1) &
  pids+=("$!")
done
rc_all=0; for p in "${pids[@]}"; do wait "$p" || rc_all=1; done
expect "E1 eight parallel adds: every process exit 0" 0 "$rc_all"
expect "E1 store valid with all 8 entries (count)" 8 "$(store 'j.length')"
expect "E1 eight distinct fingerprints (count)" 8 "$(store 'new Set(j.map(e=>e.fingerprint)).size')"
expect "E1 no lock directory and no temp file left (count 0)" 0 "$(find "$R/.a1" -name '*.lock.d' -o -name '*.tmp.*' | wc -l | tr -d ' ')"

# ---------- F: no check CLI has a skip or ignore flag ----------
CHECK_MODULES=("$LIB"/test-fidelity.cjs "$LIB"/fidelity-*.cjs "$LIB"/verify-cli.cjs "$LIB"/verify-check.cjs "$LIB"/verify-run.cjs "$LIB"/verify-base.cjs "$LIB"/verify-reporters.cjs "$LIB"/disposition.cjs "$LIB"/disposition-store.cjs)
expect "F1 check modules scanned (count)" 14 "${#CHECK_MODULES[@]}"
expect "F1 no flag table or argv literal names --skip/--ignore or a skip/ignore flag key (count 0)" 0 \
  "$(grep -hE "(['\"]--?(skip|ignore)[a-z-]*['\"=])|((^|[ {,])['\"]?(skip|ignore)['\"]?: *'(string|bool)')" "${CHECK_MODULES[@]}" | grep -v '^ *//' | wc -l | tr -d ' ')"
new_repo
for cmd in "test-fidelity --diff-base base" "verify run" "verify check $R/none.md" "disposition add"; do
  for flag in --skip --ignore "--skip=1"; do
    # shellcheck disable=SC2086
    (cd "$R" && node "$TOOLS" $cmd $flag >/dev/null 2>&1); rc=$?
    expect "F2 '$cmd $flag' is refused: exit 2" 2 "$rc"
  done
done

# ---------- G: the committed store of this repo ----------
OUT="$(node -e 'const d=require(process.argv[1]+"/disposition.cjs");const e=d.loadEntries(process.argv[2]);console.log(JSON.stringify({n:e.length,files:[...new Set(e.filter(x=>x.kind==="fidelity").map(x=>x.fingerprint.split(":")[1]))].sort(),bad:e.filter(x=>x.kind==="fidelity"&&(!/fixture data/.test(x.reason)||!/a1-office/.test(x.reason)||x.review==="overturned")).length,cfgBad:e.filter(x=>x.kind==="config_change"&&x.review==="overturned").length}))' "$LIB" "$REPO_ROOT")"; RC=$?
expect "G1 the repo store loads and validates (exit 0)" 0 "$RC"
expect "G2 each of the 4 real/*.test.ts fixture files has a disposition (count of distinct files)" 4 "$(js 'j.files.filter(f=>/^_test-fixtures\/a1-test-fidelity\/real\/.*\.test\.ts$/.test(f)).length')"
expect "G3 every committed fidelity disposition says fixture data from a1-office and none is overturned (count 0)" 0 "$(js 'j.bad')"
expect "G4 no committed config_change disposition is overturned (count 0)" 0 "$(js 'j.cfgBad')"

# ---------- H: lock ownership (review SEC-7) and the reviewer fields (SEC-3) ----------
# The steal path used rmdir on whatever was there; a lock swapped in between stat and rmdir was removed under its holder.
LOCKJS="$WORK/lock-probe.cjs"
cat > "$LOCKJS" <<'JS'
const fs = require('fs'); const path = require('path');
const [lib, mode, dir] = process.argv.slice(2);
const D = require(`${lib}/disposition-store.cjs`);
const lock = path.join(dir, 'x.lock.d');
const owner = () => { try { return fs.readFileSync(path.join(lock, 'owner'), 'utf8').trim(); } catch (_e) { return 'none'; } };
const graves = () => fs.readdirSync(dir).filter((n) => n.includes('.stale.')).length;
if (mode === 'live') { // stat says stale once, the real lock is fresh and owned by someone else
  fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'owner'), '4242:live\n');
  const real = fs.statSync; let n = 0;
  fs.statSync = function (p, ...a) { return p === lock && n++ === 0 ? { mtimeMs: 0 } : real.call(fs, p, ...a); };
  let code = 'acquired';
  try { D.acquireLock(lock, { retries: 3, retryMs: 1 }); } catch (e) { code = e.code; }
  console.log(`${code}|${owner()}|${graves()}`);
} else if (mode === 'stale') { // really stale: stolen, new owner token, no grave left
  fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'owner'), '1:dead\n');
  const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old);
  const token = D.acquireLock(lock, { retries: 5, retryMs: 1 });
  console.log(`${owner() === token ? 'ours' : 'other'}|${token.startsWith(`${process.pid}:`) ? 'pid' : 'nopid'}|${graves()}`);
} else if (mode === 'ownerless') { // a crash left the dir without an owner file: stale by age, stolen
  fs.mkdirSync(lock); const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old);
  const token = D.acquireLock(lock, { retries: 5, retryMs: 1 });
  console.log(`${owner() === token ? 'ours' : 'other'}|${graves()}`);
} else if (mode === 'lost' || mode === 'foreign') { // the lock is taken away while fn runs
  const entry = { kind: 'fidelity', fingerprint: 'skipped-test:t/a.ts:0123456789abcdef', reason: 'r', date: '2026-10-21', by: 'fx', review: 'pending' };
  const lockDir = path.join(dir, '.a1', 'dispositions.json.lock.d');
  let code = 'done';
  try {
    D.withEntries(dir, (list) => {
      fs.writeFileSync(path.join(lockDir, 'owner'), '999:thief\n');
      return mode === 'lost' ? { next: [...list, entry], result: true } : { next: null, result: true };
    });
  } catch (e) { code = e.code; }
  const written = fs.existsSync(path.join(dir, '.a1', 'dispositions.json')) ? 'written' : 'not-written';
  const left = fs.existsSync(lockDir) ? fs.readFileSync(path.join(lockDir, 'owner'), 'utf8').trim() : 'gone';
  console.log(`${code}|${written}|${left}`);
}
JS
# dir is fresh per name below the suite root (each name is used once), so no cleanup before mkdir
lockrun() { local d="$WORK/lk-$1"; mkdir -p "$d"; node "$LOCKJS" "$LIB" "$1" "$d" 2>&1; }
expect "H1 a fresh lock that looked stale at stat time is not stolen: acquire gives up with 'lock', the owner token and dir stay, no grave left" "lock|4242:live|0" "$(lockrun live)"
expect "H2 a really stale lock is stolen: new owner token is ours (pid-prefixed), no grave left" "ours|pid|0" "$(lockrun stale)"
expect "H3 a stale lock without an owner file (crash between mkdir and write) is stolen" "ours|0" "$(lockrun ownerless)"
expect "H4 the lock was taken over while fn ran: withEntries throws 'lock' and writes nothing; the thief's lock is left alone" "lock|not-written|999:thief" "$(lockrun lost)"
expect "H5 a lock taken over while fn ran, nothing to write: the finally does not remove the thief's lock" "done|not-written|999:thief" "$(lockrun foreign)"
new_repo; add_mock; FPH="$(store 'j[0].fingerprint')"
dis review "$FPH" --verdict upheld --reason "fixture: ok" --by reviewer
expect "H6 review records reviewed_by and reviewed_at (an ISO time) next to the verdict" "reviewer|1|upheld" "$(store 'j[0].reviewed_by+"|"+(/^\d{4}-\d{2}-\d{2}T/.test(j[0].reviewed_at)?1:0)+"|"+j[0].review')"
dis add --kind config_change --rule fidelity-config --file .a1/fidelity.json --text '{"rules":{}}' --reason "fixture: cfg" --by fx
expect "H7 kind config_change with rule fidelity-config is accepted: exit 0, fingerprint starts fidelity-config:.a1/fidelity.json:" "0|1" "$RC|$(store 'j.filter(e=>e.kind==="config_change"&&e.fingerprint.startsWith("fidelity-config:.a1/fidelity.json:")).length')"
dis add --kind config_change --rule verify-config --file .a1/verify.json --text '{"commands":[]}' --reason "fixture: verify cfg" --by fx
expect "H7b kind config_change with rule verify-config (round B verify_config_changed) is accepted: exit 0, fingerprint starts verify-config:.a1/verify.json:" "0|1" "$RC|$(store 'j.filter(e=>e.kind==="config_change"&&e.fingerprint.startsWith("verify-config:.a1/verify.json:")).length')"
dis add --kind config_change --rule skipped-test --file .a1/fidelity.json --text x --reason "fixture: cfg" --by fx
expect "H8 kind config_change with a rule of another kind is refused: exit 2" 2 "$RC"

# ---------- spec 045 (Wave 1): retired state and `disposition retire` ----------
# shellcheck source=cases-retire.sh
. "$(dirname "${BASH_SOURCE[0]}")/cases-retire.sh"

# ---------- spec 045 (Wave 3): `disposition stale` ----------
# shellcheck source=cases-stale.sh
. "$(dirname "${BASH_SOURCE[0]}")/cases-stale.sh"

# ---------- `disposition fingerprint` ----------
# shellcheck source=cases-fingerprint.sh
. "$(dirname "${BASH_SOURCE[0]}")/cases-fingerprint.sh"

# ---------- spec 045 (Wave 4, FR-017): every requirement has a named case (index in the header) ----------
X_FILES=("$REPO_ROOT"/_test-fixtures/a1-disposition/cases-*.sh "$REPO_ROOT"/_test-fixtures/a1-disposition/run-tests.sh \
  "$REPO_ROOT"/_test-fixtures/a1-pr-merge-check/cases-retired.sh "$REPO_ROOT"/_test-fixtures/a1-test-fidelity/cases-retired.sh \
  "$REPO_ROOT"/_test-fixtures/a1-verify/cases-retired.sh "$REPO_ROOT"/_test-fixtures/a1-intent/cases/05b-child-seal.sh)
X_FRS=0; X_MISSING=""
while read -r _h fr ids; do
  X_FRS=$((X_FRS + 1)); fr="${fr%:}"
  [[ -n "$ids" ]] || X_MISSING="$X_MISSING $fr(no-case)"
  for id in $ids; do grep -qF -e "\"$id " "${X_FILES[@]}" 2>/dev/null || X_MISSING="$X_MISSING $fr/$id"; done
done < <(grep -E '^#   FR-[0-9]{3}: ' "${BASH_SOURCE[0]}")
expect "X1 the header index names a live case for each of the 17 requirements (count 17, missing:none)" "17|" "$X_FRS|$X_MISSING"

echo "a1-disposition: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
