# Wave 10 evidence: close, baseline empty, docs (spec 046)

Agent: a1-walter-web-developer. Commits: `4551389` (baseline empty, `BASELINE_MAX=0`), `77a233a` (CONVENTIONS section, lib README), plus the evidence commit. All runs through the unedited hull of the primary checkout (`HULL=/home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh`).

## 10.1 Planted raw site against the empty baseline (red)

File-driven check, no file in the repo: the helper `scratchpad/w10/plant.sh` was fed to the hull on stdin (`bash $HULL $WT -- bash -s -- $WT < plant.sh`; the hull does not see the scratchpad path). It builds a scratch tree below the suite root of `lib/tmp.sh` (`mk_workdir`), copies the lint and the (empty) baseline into it, plants one raw `fs.rm`+`Sync(target)` line (the literal is built from two halves in the helper) in `_shared/lib/planted.cjs` and runs the copied lint with `--root`.

```
_shared/lib/planted.cjs:2 fs-remove-token function f(target) { fs.rmSync(target); }
PROD-RM-LINT files=2 findings=1 excepted=0 new=1 stale=0 baseline_sum=0 baseline_max=110      RC_PLANTED=1   (before the cap change)
PROD-RM-LINT files=2 findings=1 excepted=0 new=1 stale=0 baseline_sum=0 baseline_max=0        RC_PLANTED=1   (after, cap 0)
PROD-RM-LINT files=1 findings=0 ... baseline_max=0                                            RC_CLEAN=0     (planted file removed through a1_fx_rm_tree)
```

SC-006: red with the empty baseline, green without the plant. The planted file only existed in the scratch tree.

## 10.2 Empty baseline, cap 0

`lint-prod-rm-baseline.txt` holds the two header comment lines only; `lint-prod-rm.sh:48` is `BASELINE_MAX=0` (the comment above it now says "0 since Wave 10").

```
PROD-RM-LINT files=327 findings=0 excepted=0 new=0 stale=0 baseline_sum=0 baseline_max=0     exit 0
PROD-RM-SELFTEST rules=9 bad=104 good=53 missed=0       (a1-tmp-hygiene L2; a1-tmp-hygiene: 84 passed, 0 failed)
LINT-RAN files=595 rules=8 class_count=0 / baseline_entries=0 allowlist_entries=5 allowlist_used=5   (lint-tests.sh)
```

## 10.3 Documentation

`_test-fixtures/CONVENTIONS.md` section "Deleting in production code: the guard (spec 046)" (beside "Deleting in tests"): API, checks and order, protected paths, reason ids, symlink rule, roots per group, M1 to M6, lint and ratchet, the raw-primitive grep, how to add a site, counter-test sandbox rule, threat model. `_test-fixtures/lib/README.md`: rows for `lint-prod-rm.sh`, the baseline, `prod-rm-counter-test.sh`, both stand-ins and the golden transcripts; the sandbox test list gains the counter-test. Every fact was checked against `rm-guard.cjs`, `rm-guard.sh` and `lint-prod-rm.sh` (reason ids read from the `refuse(...)` calls of both files; the twin has no `prefix` option).

## SC-001 to SC-007

| SC | Number |
|---|---|
| SC-001 | N = 110 at the end of Wave 3 (`wave-3.md`: `findings=110 baseline_sum=110`); now `findings=0 baseline_sum=0 baseline_max=0` on 327 files. The baseline fell after every migration wave (waves 5 to 9). |
| SC-002 | `PROD-RM-COUNTER cases=19 canary_deleted=0 control_deleted=2 mode=guard` (ten classes, node and shell); `prod-rm-counter-test: 61 passed, 0 failed`. |
| SC-003 | Same run, stand-in: `PROD-RM-COUNTER cases=19 canary_deleted=28 control_deleted=2 mode=standin` (red); guard: `canary_deleted=0` (green). `/`, NUL and `symlink-out` differ by nature (see the file header). |
| SC-004 | Start (Wave 1): 76 suites, 76 PASS, 20246 cases. Close: 76 suites, 76 PASS, 0 FAIL, 21299 cases (+1053, the new cases of the waves); wall clock 544 s. `a1-lib-units` 2272, `a1-verify` 775, `a1-pr-merge-check` 364, `a1-tmp-hygiene` 84. |
| SC-005 | The five golden transcripts (`a1-lib-units/rm-char-golden/{state,xprov,intent,vault-tooling,shell}.txt`) pass inside `a1-lib-units` (2272 passed, 0 failed); no golden file is changed since Wave 9 (`git diff c1e6f91 HEAD -- .../rm-char-golden/` is empty for `shell.txt`, Wave 9 evidence). |
| SC-006 | Self-test `PROD-RM-SELFTEST rules=9 bad=104 good=53 missed=0`; planted raw site red in 10.1. |
| SC-007 | See below. |

## SC-007 grep

The plan's command returns 1 line, not 0:

```
_shared/lib/vault-writer.cjs:296: * renameSync, unlinkSync) — io.writeTextAtomic has no re-read hook, hence the
```

Cause: a block-comment continuation line. The plan's filters `-e '/\*' -e '^\s*\*'` do not drop it because `grep -n` puts `file:line:` in front of the text, so `^\s*\*` never matches. It is a comment, not code (the lint cuts comments and reports 0). The corrected filter (`-e ':[0-9]*:[[:space:]]*/\*' -e ':[0-9]*:[[:space:]]*\*'`, now in CONVENTIONS) returns 0 lines. Run in the hull: plan filter 1 line, corrected filter 0 lines.

## Not done here

The CI log line `PROD-RM-LINT` of the PR (`gh run view <id> --log`) needs the PR; the repo has a gate call in `.a1/verify.json` (`_test-fixtures/lib/lint-prod-rm.sh`). Left to the orchestrator after the push.

## Claims to spot-check

- `_test-fixtures/lib/lint-prod-rm.sh:48` is `BASELINE_MAX=0`; `lint-prod-rm-baseline.txt` has 2 lines, both comments.
- `_test-fixtures/CONVENTIONS.md`: section starts after the "Deleting in tests" block and before "Hostile inputs (mandatory)".
- Files touched in Wave 10: the five of the write set only.
