# Wave 3 evidence: the check scans every tracked non-binary file

Hull form for every run: `bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`, TMPDIR under /var/tmp/ai-harness-10/w3, available memory about 20600 MiB before each run.

## Red first (self-test extended, old scan() still in place)

Self-test plants added: plant.cjs (U+202E), plant.sh (U+200B), plant without extension (U+2066), blob.bin (NUL byte plus U+200B); `want` extended by three hits, `scanned` expected 5.
Run: `node bin/check-unicode-safety.cjs --self-test` against the old scan() (extension filter still present): `self-test FAILED` with got/want diff, rc=1.

## Green (scan() without extension filter, NUL rule)

- `--self-test`: `self-test ok (34 planted characters found in .md, .cjs, .sh and extensionless files; clean file, NUL file and skipped files silent)`, rc=0.
- Check over the real tree: `unicode-safety: 0 hit(s) in 2243 text files`, rc=0 (needed at least 2200).
- Check file stays pure ASCII (grep for bytes outside 0x20-0x7e prints nothing), 136 lines.
- Suite `unicode-safety`: PASS 19 of 19 (U1-U19, red cases of Wave 2 now green).
- Golden: only line 39 of `_test-fixtures/a1-lib-units/rm-char-golden/vault-tooling.txt` edited by hand; `git diff --numstat` prints `1 1`.

## Suites after the change (hull, run-suites.sh with directory selectors)

| suite | result |
|---|---|
| a1-intent/run-tests.sh | PASS 1132 |
| a1-owner/run-tests.sh | PASS 1095 |
| a1-ci-audit/run-tests.sh | PASS 1161 |
| a1-lib-units/run-tests.sh | PASS 2301 |
| a1-owner/run-routing-doc.sh | PASS 132 |
| a1-dashboard/run-tests.sh | PASS 420 |
| a1-depth-pass/run-tests.sh | PASS 74 |
| a1-plan-major-coverage/run-tests.sh | PASS 46 |
| unicode-safety/run-tests.sh | PASS 19 |

`bash _test-fixtures/lib/lint-tests.sh`: rc=0, `LINT-RAN files=598 rules=8 class_count=0`, new=0.
a1-xprov (four shards) was not part of this wave's run list; its probes were covered in Wave 1.
