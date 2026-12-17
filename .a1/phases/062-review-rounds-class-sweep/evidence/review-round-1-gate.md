# Review round 1 of Waves 1+2 (lane gate): class sweep, fixes, proof

Base 201455d. Findings: MAJOR A (Samuel SEC-1, pin from any record), MAJOR B (Reinhard, no lock from read to log line), six MINORs. Everything ran in the outer hull.

## Class sweep (done before the code)

### Class A: a log or rows datum is trusted without checking the type of the record it came from

Whole class = every place in `review-round.cjs`, `review-rows.cjs`, `review-intake.cjs`, `gate-log.cjs` that reads a field of a chain record or of a rows file and acts on it. Count: 5 read sites, 1 unsafe, 4 safe.

| Site | Reads | Source check | Verdict |
|---|---|---|---|
| `review-rows.verifyPin` | `rows_sha` | none (any record) | UNSAFE (the finding) |
| `review-round.isOwnRecord` / `historyFrom` / `roundRecords` | counts, decision, state | gate id, kind, verdict not error | safe |
| `review-round.runFindings` duplicate head | `head_sha` | only from `roundRecords` | safe |
| `gate-log.sanitizeExtra` on append | `rows_sha` form | form only; any gate may write the key | accepted, the READER is the gate |
| `review-rows.parseRows` / `readText` | rows file | schema per row, canonical JSON, pin | safe |

Forms of the unsafe site (8, numbered 1-7 below plus `no-minors`: a round line without `round_minors`, which a real `--findings` line always carries), each with a counter-test `FX-PIN-FORGE-<form>` (red on 201455d, green now), plus 1 positive control:
1. line of another gate (`any-gate`, pass, exit 0) - `other-gate`
2. verdict `error` of the round gate - `verdict-error`
3. decision record (`round_decision`) - `decision`
4. refused round (`round_state: refused`) - `refused`
5. round of kind `plan` - `kind-plan`
6. round line without the counts - `no-counts`
7. verdict not matching the exit (pass with exit 1) - `verdict-exit-mismatch`
8. control `FX-PIN-SOURCES`: a real round line and a `review-sweep` line pin; an error line and a sweep line without `sweep_round` do not; `PIN_GATES` is the constant accept-set (`PIN_SOURCES` in review-rows.cjs; Wave 3 adds nothing there unless the sweep line shape changes).

Fix: `isPinRecord` takes `rows_sha` only from the gates in `PIN_SOURCES` (`review-round-limit`: kind pr, three integer counts, not refused, not a decision; `review-sweep`: integer `sweep_round`), verdict pass/fail matching the exit.

Honest residual (spec T12): the chain is unkeyed. An actor who can rewrite the chain can use the variant "rewrite the rows file, then re-pin by chain rewrite (or by appending a well-formed line of an accepted gate)". A forged well-formed ROUND line is counted as a round, so the round count and the history change (`FX-PIN-RESIDUAL` pins that); a forged well-formed `review-sweep` line is not counted as a round and stays invisible to the round count. That variant is not closed here; only a keyed chain closes it.

### Class B: a read-check-write span on gate state without a lock over read and commit

Whole class = every span in `review-round.cjs`, `review-rows.cjs`, `gate-log.cjs` append paths that reads the chain or the rows file, decides, and writes rows or a log line. Count: 7 spans, 3 unsafe forms, 1 caller contract, 3 safe.

| Span | Lock before | Verdict | Counter-test |
|---|---|---|---|
| `--findings`: readChain, duplicate head, assertPinned, rows rename, line at exit | none | UNSAFE (the finding) | `FX-LOCK-FINDINGS` (3 parallel, one head: codes 0,2,2, one round line, rows equal the last pin, next round not rows_untrusted) |
| counts-only: readChain, evaluateRound, line at exit | none | UNSAFE (same class: three parallel fail rounds all `revise`) | `FX-LOCK-COUNTS` (revise, owner_decision, owner_decision_pending) |
| `--decision`: readChain, evaluateDecision, line at exit | none | UNSAFE (two parallel decisions both accepted) | `FX-LOCK-DECISION` (codes 0,2, one decision line) |
| `appendRows`: assertPinned then rename | caller's | caller contract: documented, the CLI path holds the lock; the Wave 3 `review sweep` must take it through `readChain(scope, true)` (or `holdLockForLog`) before it reads the chain | covered by `FX-LOCK-FINDINGS` |
| `appendGateLine`: read tail, append | its own lock | safe | existing gate-log suites |
| `ensureExcluded` (read, append) | inside the lock in `appendGateLine`; now inside it on the `--findings` path | safe (idempotent duplicates only, SEC-6) | - |
| `acquireLock` / `stealStaleLock` | own protocol | safe | existing |

Fix (the smaller of the two options): `gateLog.holdLockForLog(ctx)` takes the gate-log lock; `readChain` calls it before reading the chain; `appendGateLine` at exit uses that lock (`takeHeldLock`) and releases it after the append; the exit handler releases it when no line is written. No new gate line, counts-only and `--decision` log lines are byte identical (the 31 `a1-review-round` cases and CG-01..CG-12 are green), no extra field. The lock is held for the lifetime of the call (short); a hard kill leaves a stale lock that the existing 30 s steal removes. `FX-LOCK-RELEASED`: the lock dir is gone after a call.

## MINORs

1. Rows without a pinning line: `--findings` refuses with `log_inactive` (exit 2) before any write when the facade hook is not installed (intent child, direct call) or the checkout is the skip-root checkout (`FX-LOG-INACTIVE`, copy of `_shared` as the skip-root repo, control run without the env succeeds). Documented in the header of review-round.cjs: a failure of the exit-time line after the rows were written leaves stray rows that the existing `stray_tail_lines` repair cuts.
2. `unclassified` for B/M: `classSlug(raw, sev)` and `validateRow` refuse it unless `sev` is `m` (`FX-UNCLASSIFIED`, three spellings times blocker and major, plus minor control).
3. `pr-merge-guards.cjs` `OWN_OUTPUT` now holds `^\.a1/phases/[^/]+/review-rows\.jsonl$`; `.gitignore` lists `.a1/phases/*/review-rows.jsonl`; merge-check cases I8 and I8b (look-alike `.bak` stays dirty). `outer-sandbox*` untouched.
4. Intake cap: 400 per severity (`SOURCE_ARRAY_MAX` 200 per reviewer block, times two sources; `pr-findings-merge` can put every entry of both blocks in one severity). `FX-CAP-MERGE`: 400 minors pass, 401 majors are `findings_untrusted`.
5. Feature map: `review` keeps `review-round.cjs`; new group `review-findings` (intake, rows) runs a real `--findings` round in a scratch repo under `$TMPDIR`; `a1-feature-verify` green (381).
6. NITs: `appendRows` invalid row now has `usage: true` (`FX-USAGE-ROW`); a rows file whose last line has no LF is `partial_tail` (`FX-PARTIAL-TAIL`). SEC-5 not implemented: `--findings` is self-reported like the counts-only call (findings.json is not bound to `pr findings --write` by an input hash).

Existing cases changed: `rows-checks.cjs` builds its pins with `roundLine(sha)` (a real round line) instead of a bare `{gate, rows_sha}` record, because the old shape is exactly what the new rule refuses.

## Results

- Red proof against 201455d (`git archive`, new `fix1-checks.cjs` copied in, one hull call): 16 of the 18 cases then present FAIL (the seven FX-PIN-FORGE forms then present, FX-PIN-SOURCES, the three FX-LOCK cases that race, LOG-INACTIVE, UNCLASSIFIED, CAP-MERGE, PARTIAL-TAIL, USAGE-ROW). The two PASS on the base are FX-PIN-RESIDUAL (documents the accepted residual) and FX-LOCK-RELEASED (guard against a leaked lock); the `no-minors` form was added after that run and is red against the base by construction (the base accepts any record).
- Green after the fix (hull): `a1-review-verlauf` 110 passed (was 91; 19 new FX cases, `rows-checks` pins adapted), `a1-review-round` 31, `a1-pr-findings` 275, `a1-pr-merge-check` 447 (I8, I8b new), `a1-pr-review` 177, `a1-feature-verify` 381, `a1-gates-lint` 117, `a1-ci-audit` 1161, `a1-disposition` 397, `a1-workflow-lint` 129, `a1-vault-fallback` 24, `a1-tmp-hygiene` 84, `--check-groups` ok (79 suites), lint-tests new=0, lint-prod-rm findings=0, unicode 0 hits. No full run.
- Mutants (scratch copy in the hull, one exact replace each; red labels): pin from any record -> all FX-PIN-FORGE forms; verdict/exit check removed -> verdict-error, verdict-exit-mismatch, FX-PIN-SOURCES; `round_minors` requirement removed -> FX-PIN-FORGE-no-minors; lock not taken -> FX-LOCK-FINDINGS, -COUNTS, -DECISION; held lock not reused by the append -> same three plus FX-CAP-MERGE (the lock times out); `readChain(scope, true)` -> `readChain(scope)` -> FX-LOG-INACTIVE; unclassified rule in `classSlug` removed -> FX-UNCLASSIFIED; in `validateRow` removed -> FX-UNCLASSIFIED; cap back to 200 -> FX-CAP-MERGE; partial_tail removed -> FX-PARTIAL-TAIL; `usage: true` removed -> FX-USAGE-ROW; OWN_OUTPUT entry removed -> I8; syntax error in review-intake.cjs -> `a1-feature-verify` P-all-pass (the new `review-findings` entry breaks).
- Sizes: review-round.cjs 316, review-rows.cjs 230, gate-log.cjs 676, fix1-checks.cjs 200; every function under 50 lines.
- Note: the lock case FX-LOCK-FINDINGS reproduced differently on the base (rows_untrusted instead of the reported `[0,0,0]`); it is red there either way, and it asserts the exact contract (codes 0,2,2, reasons `round_already_recorded`).
