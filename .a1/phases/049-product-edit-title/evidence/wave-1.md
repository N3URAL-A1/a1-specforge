# Wave 1 evidence, 049-product-edit-title (roadmap id 048-product-edit-title)

All runs through the hull: `bash _shared/bin/outer-sandbox.sh <worktree> -- <cmd>` from the primary checkout, TMPDIR under /var/tmp/ai-harness-10/walter-049, scratch A1_VAULT_ROOT for the data change.

## RED on the unchanged base (commit ba9c169, production code = f52bfd5)

`bash _test-fixtures/product-modules/run.sh`: `219 passed, 54 failed`.
- 165 pre-existing cases: all PASS (unchanged).
- 82 new `et-*` cases: 54 FAIL, 28 PASS. The 28 PASS are: 18 `*-writes-nothing` companions of refusal cases (trivially true while the refusal is missing, each paired with a red message case), `et-happy-lock-released`, `et-happy-other-features-untouched`, `et-happy-validate-valid`, `et-body-unchanged-byte-for-byte`, `et-no-feature-md-none-created`, `et-verbatim-validate-valid`, `et-rotation-validate-valid`, and the three `et-existing-*` controls (AC-001f).
- Refusal cases assert the FIRST stderr line (specific reason text), not the whole stderr: on the base an unknown `--title` flag exits 1 with a usage line that prints the whole help text, which contains words like "control character" and "Changelog" (a first run with whole-stderr matching was false-green for those, fixed before the red commit).
- Three assertion helpers were corrected after the code existed (feature.md title read through the repo's frontmatter parser, NEXT.md replaced by a files_written/index.json check because NEXT.md does not list titles, changelog quote expectation built by JSON.stringify). They only affect green-side cases.

## GREEN (commits d68bf3f, 81a403e)

- `product-modules/run.sh`: `274 passed, 0 failed` (83 `et-` PASS lines, includes 165 pre-existing + 26 milestone-cancel etc., all unchanged expectations: AC-001f).
- `_test-fixtures/lib/lint-tests.sh`: exit 0, `LINT-RAN files=598 rules=8 class_count=0`.
- Other suites that read docs/product or share the CLI, all exit 0: product-modules run-help 24/0, run-files 174/0, run-index 59/0, run-derive 29/0, product-docs 91/0, product-schema-v11 97/0, roadmap-gate 14/0, product-audit-mirror 23/0, product-adopt 26/0, product-import 30/0.

## Mutant proof (guard self-proof)

Re-inserted defect in `titleError`: `if (false && back !== title) return ...` (round-trip check disabled). Run: `266 passed, 8 failed`; the 8 FAIL are exactly `et-roundtrip-{null,true,false,123}` x (`exit-1-names-reason`, `writes-nothing`). Defect reverted afterwards; green re-run `274/0`.

## Data change FR-002 (commit 5266147)

```
node _shared/a1-tools.cjs product edit --by 043-test-sandbox-wrapper --title "Merge-check runs verify suites inside the repo's test sandbox wrapper (wrapper key from the base verify.json, fail closed, bootstrap skip)"
 -> status OK, files_written: ROADMAP.md, index.json, NEXT.md, CHANGELOG-archive.md, features/043-test-sandbox-wrapper/feature.md
node _shared/a1-tools.cjs product validate --dir docs/product
 -> valid: true, errors [], warnings []
git diff --stat (data commit):
 docs/product/CHANGELOG-archive.md | 1 +
 docs/product/ROADMAP.md           | 4 ++--
 docs/product/features/043-test-sandbox-wrapper/feature.md | 2 +-
 docs/product/index.json           | 4 ++--
```
Diff content: 043 title in ROADMAP.md, index.json and feature.md (only the clause "and a fixed outer sandbox" removed); ROADMAP.md one changelog line added; one oldest changelog entry (2026-12-02 041-milestone-cancel) rotated to CHANGELOG-archive.md; index.json `generated` timestamp. NEXT.md unchanged byte-wise (written, identical), `updated` unchanged (already 2026-12-15). No other feature entry changed.

## Hashes (sha256, first 16)

- _shared/lib/product-cmd-edit.cjs c8ecdda9035e241d
- _test-fixtures/product-edit-title/cases.sh 9b94538f71bda097
- docs/product/ROADMAP.md b90f966b1a3f2149
- docs/product/index.json e36bd99a8f8ed310
- HEAD before evidence commit 5266147ad267ee8cc800ec2ac50d857f8ac447da

## Notes

- Small safety addition not in the spec: `--title` values starting with `--` are refused ("looks like a flag"), because parseFlags would otherwise swallow a following flag such as `--dir` as the title.
- One manual CLI run (`product edit --title 'He said "go"'`) was done on a scratch fixture inside TMPDIR (not through the hull) while debugging; it only wrote under /var/tmp/ai-harness-10/walter-049 and no vault mirror reached the real vault (checked).

## Review round 1 (Reinhard MINORs) fix commit

Changes: `--` prefix refusal and extra-argument refusal documented in help.cjs and SCHEMA.md; `product edit --title` now refuses (exit 1, nothing written) when positional args remain (unquoted multi-word title); `fail()` from io.cjs replaces hand-rolled stderr+exit; AC-001e body check is byte-exact (sha256 of the bytes after the closing `\n---\n`, fixture body has trailing blank lines and indented tail); the verbatim round-trip loop runs on 002 (has feature.md) and also asserts the feature.md title.
- New cases: et-flaglike-title-dir, et-title-last-arg-no-value, et-extra-args-unquoted-title (each exit-1 + writes-nothing).
- Red against the previous product-cmd-edit.cjs (git stash of that file only, new cases and docs kept): `278 passed, 2 failed`; the 2 FAIL are `et-extra-args-unquoted-title-exit-1-names-reason` and `-writes-nothing`. The flag-like and no-value cases were already refused by the previous code (documentation/test gaps only), so they pass there.
- Green after fix: product-modules/run.sh `280 passed, 0 failed`, run-help 24/0, lint-tests exit 0.
