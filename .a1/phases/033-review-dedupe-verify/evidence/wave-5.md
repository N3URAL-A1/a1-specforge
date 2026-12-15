# Wave 5 evidence (033-review-dedupe-verify, spec 054): workflow, skill and agent contract texts

Base: Wave 4 commit 7737739. Every command ran in the outer hull
(`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`); inside the hull `TMPDIR` is `/var/tmp/o`,
the mutant scratch copy was made there with `mk_workdir`. The texts name `pr findings --check|--write` as Wave 4 built it
(flags, exit 0/1/2, `status: verified|unverified|invalid`, `unverified_list[]`, `reasons[]`). **The dispatch line, help block and registry row are
Wave 6, so the command is not callable through `a1-tools` until then** (the tests call only the text; the FC12 stub replaces a1-tools).

## Text decisions

- 2.3 writes each parsed block to `.a1-review/input-<source>-<head_sha>.json` (`.a1-review` a real directory).
- 2.3e (check, one fenced block with explicit 0/1/other branches; `<samuel_args>` placeholder is the `--samuel` pair or empty) sits directly after 2.3.
  Exit 1 is split by the JSON `status`: `invalid` goes to the 2.3 "JSON only" retry, `unverified` to 2.3f. An invalid replacement block: one 2.3 retry, then the
  previous valid block stays (a copy is kept before overwriting) and 2.6 reports it.
- 2.3f: at most once per reviewer per head sha, only the BLOCKERs of his own block, resumed by agent id via `SendMessage`, no new spawn, fixed template
  (placeholders only head, title, file:line, reasons; answers corrected / kept / withdrawn / lower severity). A reviewer that cannot be resumed is not replaced.
- 2.3a moved after 2.3f; command line byte-identical; fail rule reads the final `blocker` array (replacement block included, unverified BLOCKER stays in it).
- 2.4 is one `pr findings --write` block (STOP on non-zero); the `source` tags stay; "never dropped" for unverified BLOCKERs. 2.1b reuse skips 2.3e and 2.3f too.
- 2.6 per-source counts, `merged_count`, unverified BLOCKERs (title, file:line, reasons); 2.6b: an unverified BLOCKER counts as a BLOCKER in the round record.
- 05-merge: precondition sentence plus the retro attribution line `{id: pr-blocker-evidence, verdict, caught}`. SKILL.md: real command, no "via the CLI".
- Agents: `evidence` and `class` optional, `evidence` required on every BLOCKER; Samuel gets a JSON block section (CVE: lockfile line as evidence, `[THEORETICAL]` never a BLOCKER).
- No automatic step removes, lowers, accepts or waives a BLOCKER (2.3e sentence, pinned by FC10c); no new agent, `subagent_type` count stays 2 (FC8c).

## Red proof (tests first)

`cases-findings-contract.sh` (FC1-FC17, 27 cases) written first, RV7 rewritten. On the unchanged texts:
`a1-pr-review: 139 passed, 27 failed` (26 FC cases plus RV7; FC11b, the byte-identity guard of the 2.3a command line, passes on both sides by design).

## Green

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-review` | PASS, `a1-pr-review: 166 passed, 0 failed` (139 before; +27 FC cases) |
| `bash bin/run-suites.sh a1-pr-findings` | PASS 206 |
| `bash bin/run-suites.sh a1-vault-fallback` | PASS 24 |
| `bash bin/run-suites.sh a1-analyze-cli` | PASS 4 (FC4: new fields optional) |
| `bash bin/run-suites.sh a1-review-round` | PASS 31 (2.6b still recorded with `--phase pr-<n>`) |
| `bash bin/run-suites.sh a1-owner a1-plan-major-coverage install-sync` | PASS 1095+132 / 46 / 12 |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2276 text files` |
| `bash _test-fixtures/lib/lint-tests.sh` | exit 0, `new=0 stale=0` |

## Not green, with cause (reported, not worked around)

| Suite | Result | Cause |
|---|---|---|
| `a1-workflow-lint` | 123 passed, 6 failed (W6, W7, PG1, CLI1, RP0, RP3) | `budget_exceeded`: default path of a1-pr-review is 1018 lines, `skills/reading-budget.json` allows 959 (+59 lines over the default path, mostly 02-review 2.3e/2.3f). The file is outside the Wave 5 write set; a budget raise is a main-session decision. `workflow lint` exit 1 for the same finding only. |
| `a1-gates-lint` (run-tests, run-wave13, run-wave14) | W13c, W14e, N1 | W13c/W14e: `02-review.md:143 pr findings: command does not exist in the real CLI`. Expected until Wave 6 adds the dispatch line (green after it). N1 (`README says '75', real count 76`) fails on the Wave 4 base too (checked with the Wave 5 changes stashed): not caused by this wave. |

## Mutants (one line changed in a scratch copy inside the hull; the worktree is never mutated)

Each row turned exactly the named case red (the constant extra `hooks.json shape wrong` failure of the scratch copy comes from the copy lacking `hooks/`, it is also red in the unmutated copy).

| Rule | Mutation | Red label |
|---|---|---|
| one re-prompt per reviewer per head | "once per reviewer per head sha" replaced | FC8a |
| no second re-prompt | sentence replaced by "A second re-prompt is allowed" | FC8b |
| zero new spawns | a second `subagent_type` line in 02-review | FC8c |
| no automatic waive | "No automatic step removes, lowers, accepts or waives a BLOCKER." dropped | FC10c |
| unverified blocks like any other | sentence dropped | FC10b |
| 2.3a final-block fail rule | final-block clause dropped | FC9 |
| fixed template, no extra argument | extra placeholder `<author_note>` | FC5b |
| same-head reuse skips check | 2.1b skip list shortened | FC6 |
| round record counts unverified | 2.6b clause replaced | FC10a |
| 05-merge precondition | sentence replaced | FC15a |
| SKILL.md real command | "via the CLI" restored | FC14 |
| Samuel never BLOCKERs a theoretical finding | sentence dropped | FC3b |
| Reinhard evidence rule | sentence dropped | FC3 |
| order parse, check, re-prompt, verdict, persist | 2.3a section placed before 2.3e | FC11a |
| 2.4 uses the command | prose "writes to .tmp, then mv" restored | RV7 |

## Blocked

No command was blocked. Nothing outside the Wave 5 write set was edited.
