# Wave 5 evidence (PR-4, join): `review verlauf render|check|parse|splice` over the trusted chain

Base 9f3d912 (main with Waves 1-4 merged). Everything ran in the outer hull. The code on main is the truth where the plan or spec
text is older (count rule parser: reasons `missing | ambiguous_markup | malformed`; `legacy` is a header field; `rounds=0` is valid).

## Class sweep before coding (counts and counter-tests)

| Class | Count | Sites | Counter-tests |
|---|---|---|---|
| (a) consumers of `parseBody` / `spliceBody` that must map every reason | 3 consumers (parse, check, splice) x 3 reasons = 9 cells | `review-verlauf-cli.cjs` `refusalOut` is the one mapper; `missing` is exit 1 for parse and check, an append for splice | VC-REASONS (9 cells incl. hint and detail), VC-SPLICE-DUP, VC-CHECK-MISMATCH |
| (b) places where PR text, finding text or sweep text could reach stdout or stderr | 6: body prose, body inside the block, comment / fence, findings titles and details, sweep labels and probe, class text | no command echoes a body line; parse errors carry enums only; findings and sweep text never enter the model (rows hold slugs and enums); `--out` and body paths are not echoed | VC-CANARY-BODY (8 forms x 3 commands = 24 runs), VC-CANARY-FINDINGS (render, render --out, check; block file inspected) |
| (c) CLI exit-code paths | render 11, check 12, parse 6, splice 12 (see below) | one `run` per subcommand, `Refusal` -> exit 1, `UsageError` / `RowsError` / `A1_INPUT` -> exit 2 through `reportUsage`, anything else -> exit 2 `internal_error` | VC-USAGE (12 reasons), VC-BODY-FILE, VC-OUT-PATH (8 bad paths), VC-MODEL-INVALID, VC-TAMPER, VC-NOLOG-* |
| (d) readers of the trusted chain that could trust a stale view | 1 new reader (`loadModel`); it reads the rows file only through `assertPinned` | pin check on every call, also with no log | VC-TAMPER, VC-TAMPER-LOG, VC-NOLOG-CHECK |
| (e) writers of a file | 1 (`--out`, tmp-and-rename, inside `<root>/.a1-review/` only, regular target) | no chain or rows write, no lock | VC-OUT-PATH, VC-READONLY |

Exit-code paths: exit 0 = render ok, check verified, check unverified (no log, all-zero block), parse ok, splice ok. Exit 1 = too_many_rows
(render, check, splice), check `missing | ambiguous_markup | malformed | mismatch | unverifiable_mismatch`, parse and splice
`ambiguous_markup | malformed` (splice `missing` appends), splice `no_gate_log`. Exit 2 = unknown_subcommand, unknown_flag, missing_value,
duplicate_flag, kind_invalid, phase_required, body_file_required, out_required, body_file_untrusted, out_invalid, model_invalid,
rows_untrusted, untrusted_log, not_a_repo, A1_INPUT (unsafe `--phase`), internal_error.

## Baseline
`a1-review-verlauf` at 9f3d912: 541 PASS lines (parse 123, class 190, gate-lane files); `a1-review-round` 31, `a1-pr-findings` 275.

## Red proof against the base (git archive 9f3d912 + `verlauf-cli-checks.cjs`, one hull call)
31 FAIL, 1 PASS. The PASS is VC-SLUG-EQ (two slug rules that already agree: a regression guard that holds on the base by design).
Every FAIL reads `review: unknown subcommand: verlauf` or an empty stdout (the command does not exist on the base).

## Green
- `verlauf-cli-checks.cjs`: 32 PASS, 0 FAIL. Whole suite `a1-review-verlauf`: 573 passed, 0 failed (via `bin/run-suites.sh`).
- One flake found and fixed in the test, not in the code: VC-BODY-FILE asserted that a node start finishes within 1500 ms; under the
  parallel suite run it took longer. The budget is now 20 s (a blocked FIFO read would last until the 60 s CLI timeout).
- Same run: `a1-review-round` 31, `a1-pr-findings` 275, `a1-gates-lint` (3 runners), `a1-lib-units`, `a1-exit2-audit`, `a1-cli-output`,
  `a1-glob-liveness` all PASS; `a1-feature-verify` 381 PASS with the new `review-verlauf-cli` map group (reach: `review verlauf render` in a scratch repo).

## Mutants (scratch copy in the hull, one exact replace each)
| Mutant | Red labels |
|---|---|
| M1 round count taken from the rows | VC-RENDER-1, VC-CLEAN, VC-LEGACY, VC-CHAINS-20, VC-NOLOG-NONZERO, VC-CHECK-MISMATCH, VC-PARSE-OK, VC-SPLICE-STALE, VC-PHASE |
| M2 sort made non-deterministic (random tiebreak) | VC-ORDER (5 input orders) |
| M3 `assertPinned` replaced by a plain read | VC-TAMPER (a one-byte change that keeps the row valid), VC-TAMPER-LOG |
| M4 check compares the header only | VC-CHECK-MISMATCH (rows), VC-CHECK-HAND-EDIT |
| M5 `legacy` always 0 | VC-LEGACY, VC-CHAINS-20 |
| M6 no-log branch returns 0 for any block | VC-NOLOG-NONZERO |
| M7 body text placed into a parser reason | VC-REASONS, VC-CANARY-BODY |
| M8 splice does not refuse two blocks (lib `spliceBody`) | VC-SPLICE-DUP, VC-REASONS |
| M9 `--out` containment (`parent !== dir`) removed | VC-OUT-PATH |
First M3 run was green except VC-TAMPER-LOG: the one-byte flip made the row invalid (uppercase), so row validation caught it, not the pin; the test now flips
to another valid slug and M3 turns VC-TAMPER red. First M7 attempt was a broken edit (it removed `parseOf`); redone as a one-line replacement.

## Sizes and lints
`review-verlauf-cli.cjs` 266 lines (every function below 50), `verlauf-cli-checks.cjs` 408 lines, `help-lean.cjs` 134. `node --check` ok, unicode 0 hits,
`lint-tests` `LINT-RAN files=640 class_count=0 new=0`, `lint-prod-rm` `findings=0`, `--check-groups` ok (79 suites, no new runner).

## Deviations from the plan
1. `splice` with no gate log refuses (exit 1 `no_gate_log`) instead of rendering the all-zero block: on a host without the chain it would overwrite a real block with zeros and turn a failed verification green.
2. `splice` replaces any located block, also one that `parse` calls `malformed` (a bad column line is the repair case); refusals are only `ambiguous_markup` (count) and `malformed block_lines` (1/1 names without the exact lines), as the library defines.
3. A body file above the scanner cap (1 MiB) is not read and ends as exit 1 `malformed too_large` (the library's reason), not exit 2.
4. `render` without `--out` prints the block itself on stdout; with `--out` it prints one JSON line. `parse` prints the grammar fields (counts, enums, slugs).
5. Any non-usage failure ends as exit 2 `internal_error` without a message (a message could hold file text); the plan did not name this path.
6. Plan mutant "splice picks the first of two blocks" is realised in the library (`spliceBody` refusal removed) because the CLI delegates the choice; the label VC-SPLICE-DUP turns red.
