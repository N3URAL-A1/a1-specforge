# Wave 3 evidence: production deletion lint, ratchet baseline, self-test, wiring

All runs through the outer hull (`_shared/bin/outer-sandbox.sh <worktree> --`); scratch only under the hull TMPDIR (`/var/tmp/o`).

## Files
- `_test-fixtures/lib/lint-prod-rm.sh` (lint, own matcher, ratchet, `--shrink-baseline`, `--write-baseline`, `BASELINE_MAX=110`)
- `_test-fixtures/lib/lint-prod-rm-baseline.txt` (per file `<count><TAB><path>`, sections `# group: state|xprov|intent|vault-tooling|shell`)
- `_test-fixtures/a1-tmp-hygiene/prod-rm-lint-selftest.sh`, `prod-rm-lint-selftest-cases.txt`, `run-tests.sh` (case L2)
- `.a1/verify.json` (entry directly after lint-tests), `.github/workflows/test.yml` (step "Production deletion guard lint" after "Test deletion guard lint")

## 3.1 Self-test RED first (lint missing)
`bash _test-fixtures/a1-tmp-hygiene/prod-rm-lint-selftest.sh` before the lint existed:
`FAIL harness (prod-rm-lint-selftest): lint missing ...` then `PROD-RM-SELFTEST rules=0 bad=0 good=0 missed=1`, rc=2.

## 3.2 GREEN
`PROD-RM-SELFTEST rules=9 bad=104 good=53 missed=0` (all 9 rule ids have a flagged fixture: fs-remove-token, fs-remove-call, fs-remove-destructure, child-rm, child-find-delete, git-clean, git-worktree-remove, sh-rm, sh-find-delete).
Planted classes shown flagged: aliased destructure `{ unlinkSync: u }`, `fs.promises.rm`, `fsp.rm`, `fs.promises.unlink`, `d.unlink(`, injected key `unlinkSync:`, `spawnSync('rm', ...)`, `execSync('rm -rf ...')`, `execFileSync(\n 'rm',\n [...])` (multi-line), `['worktree','remove']` (also multi-line), `['-C', d, 'clean', '-fdq']`, `find . -delete` (shell and child argv), shell `rm`/`rmdir`/`unlink`/`$RM -rf`/`git clean`/`git worktree remove`/`mg_git ... clean`, CRLF lines, no trailing newline, backslash continuation, open quote carry.
Planted clean (not flagged): `/* */` block comment (inline and multi-line), `//` comment, glob `'src/**/*.js'`, help text in a template literal (`git worktree remove`, `rm -rf`, `git clean`), `guard.rmTree`/`rmFile`, `git rm`, `echo "git clean -fd"`, `['dirty','clean']`, `form`, `rm_guard_ready`.
Scope and allowlist: `_test-fixtures`, `.a1`, `docs`, `node_modules`, `.md` never scanned; the two exact guard paths allowlisted; the same names under `sub/` flagged.
Hosted in `a1-tmp-hygiene/run-tests.sh` L2: `a1-tmp-hygiene: 84 passed, 0 failed`.

### Discrimination (mutation proofs: a COPY of the lint is mutated, the copied self-test must go red)
All 20 mutations red (exit 1, missed>0), none survived after the two weak cases were tightened (first run: M14 shrink-writes-while-above-count, M16 continuation, M18 CR survived; cases rewritten: shrink case now carries a stale line that a rewrite would change, continuation cases put the rm / the `$RM` flags on the second line, CRLF case carries a CR-ended `-delete` word and a CRLF continuation).
| mutation | missed |
|---|---|
| child-rm rule dropped | 11 |
| git-clean (argv element) dropped | 9 |
| git-worktree-remove (array) dropped | 4 |
| block comments not cut | 2 |
| sh-find-delete dropped | 4 |
| ratchet accepts a rise (`F > B + 1000`) | 99 |
| ratchet ignores a fall (no STALE) | 2 |
| destructure rule dropped | 8 |
| allowlist removed | 3 |
| sh-rm word rule dropped | 34 |
| fs-remove-call dropped | 9 |
| fs-remove-token dropped | 20 |
| BASELINE_MAX cap check disabled | 1 |
| shrink writes although a finding is above its count | red after tightening |
| child context always on (help text flagged) | 4 |
| line continuation not joined | red after tightening |
| multi-line child call off | 1 |
| CR not stripped | red after tightening |
| child-find-delete dropped | 3 |
| rimraf/unlinkSync names dropped | 6 |

Ratchet red both ways (self-test section 4, real lint on a scene): rise (1 above the listed count) exit 1 `new=1`, fall (listed 3, found 2) exit 1 `STALE-BASELINE`, unlisted file allows 0, sum above `--baseline-max` exit 1 `LINT-BASELINE-COUNT`, `--shrink-baseline` lowers/drops lines of the scanned files only, never adds a line, refuses (exit 1, file untouched) while a finding is above its count; `--write-baseline` refuses a non-empty baseline (exit 2).

## 3.3 Count on the real tree
- Working tree: `PROD-RM-LINT files=326 findings=110 excepted=110 new=0 stale=0 baseline_sum=110 baseline_max=110`, exit 0.
- `--no-baseline`: findings=110, exit 1.
- `git archive HEAD` snapshot (no `.git`, `ls .git`: No such file): same line, `findings=110`, exit 0 with the baseline, `new=110` without.
- By group: state 29, xprov 35, intent 25, vault-tooling 13, shell 8 (= 110). By rule: fs-remove-token 97, fs-remove-call 1 (`d.unlink(source)`), fs-remove-destructure 1 (`vault-sync.cjs:312` injected key), git-clean 1, git-worktree-remove 2, sh-rm 8, child-rm 0, child-find-delete 0, sh-find-delete 0.
- All 99 inventory rows are among the findings; two are at another line number: `fs-safe.cjs:75` (Wave 1 is editing fs-safe.cjs in the same tree, the site sits at line 58 there; at HEAD it is 75) and `run-suites-proc.sh:444` (a backslash-continued command: the lint reports the first physical line, 439).
- Extras beyond the 99 (the 8 blind-spot lines of the Depth Pass, all found): `intent-approve.cjs:124` (alias `unlink: fs.unlinkSync`), `intent-approve.cjs:303` (`d.unlink(source)`), `vault-sync.cjs:312` (injected key `unlinkSync:`), `xprov-run.cjs:355` (`git clean -fdq`), `worktree.cjs:414` and `intent-worktree.cjs:244` (`git worktree remove`), `bin/run-suites-proc.sh:446` and `:582` (`rmdir`).
- Lines holding two sites (counted twice): `gate-log.cjs:223` (rmSync + rmdirSync), `verify-base.cjs:116` (two rmSync), `vault-mirror.cjs:249` (key `unlinkSync:` + `realFs.unlinkSync`). 107 distinct lines, 110 findings.
- Plan estimate was N near 107; measured N = 110. `BASELINE_MAX=110`.

## 3.4 Wiring
`.a1/verify.json` commands: `{"id": "_test-fixtures/lib/lint-prod-rm.sh", "argv": ["bash", "_test-fixtures/lib/lint-prod-rm.sh"], "reporter": "none"}` right after the lint-tests entry (JSON valid). CI: step "Production deletion guard lint" in job `checks`, after "Test deletion guard lint", plain call, no flags. `bash bin/run-suites.sh --check-groups`: `check-groups: ok, 76 suites in 2 ci jobs`. (R-4: `.github/` is in `ci_evidence.unchanged`; the PR needs a fresh green CI run.)

## 3.5 Planted raw site (SC-006)
Scratch copy inside the hull of the lint, the baseline, `_shared`, `bin`, `skills/a1-ux-studio` and a `.a1/verify.json` trimmed to the one lint command (the full `verify run` is the whole suite set, which this wave must not run):
- unplanted: lint exit 0 (`findings=110 new=0`), `verify run`: `"verdict":"pass"`, exit 0.
- new file with one raw `fs.rm`+`Sync(...)` call: lint `_shared/lib/planted-zz.cjs:3 fs-remove-token ...`, `findings=111 new=1`, exit 1; `verify run`: `"ok":false,"verdict":"fail","reason":"command_failed"`, exit 1.
- one more raw call appended to the baselined `_shared/lib/dashboard.cjs`: lists both lines of the file, `new=1`, exit 1.

## lint-tests.sh
On the committed HEAD snapshot (`git archive`): `LINT-RAN files=588 rules=8 class_count=0`, exit 0. My new files add 0 findings (the first draft of the self-test held one literal `rm -rf` in a printf; split like the existing self-test). On the live working tree lint-tests shows 8 findings in Wave 4's uncommitted files `_test-fixtures/a1-lib-units/cases/xprov-rm-char.cjs` and `rm-char-state.cjs` (raw `fs.rmSync` / `rmdirSync` / the word `rmtree` in a scene name): Wave 4 must route those through `safe-tmp.cjs` or use a marker.
