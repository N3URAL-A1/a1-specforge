---
name: a1-verify
description: >
  Feature verification map: create and maintain the committed
  `.a1/verify/feature-map.json` that lists, per feature, a read-only
  invocation (`reach`) and its expected result (`expect`), and run it with
  `verify feature`. Two modes: `create` (derive a proposed map from the repo,
  fill it with the owner) and `maintain` (report stale or missing entries,
  sync after the owner decides). Every mechanical step is an `a1-tools verify
  map|feature` call. Invoke with "a1-verify", "verify map", "feature map",
  "create the verification map", "maintain the verify map", "verify feature",
  or "which features are not covered by a probe". Spawns no agent, calls no
  external provider, takes no screenshots, and does not run on merge.
  Do NOT activate for the build/test run itself (`verify run`, part of
  `a1-new-feature` Phase 6 and `a1-execute`), for code review
  (`a1-pr-review`), for live probes (`probe run`) or for web UI checks.
allowed-tools:
  - Read
  - Edit
  - Bash
  - Glob
  - Grep
---

# a1-verify — Feature Verification Map

Language: English-first; German trigger aliases supported.

A single-session skill. It spawns no agent and calls no external provider.
It never runs on merge. Listing, diffing, hashing and validation live in the
CLI; this file only orders the calls and says where the owner decides.
The map is committed (`.a1/verify/feature-map.json`) and travels with every
worktree. `kind: web` projects are refused by the CLI (`unsupported_kind`).

## Mode `create` (no map yet)

1. Show the proposal. Nothing is written:
   ```bash
   node <repo>/_shared/a1-tools.cjs verify map init --project <dir>
   ```
2. Show the owner the derived groups. The owner confirms or trims the list.
3. Write the file (refuses to overwrite an existing map, exit 1):
   ```bash
   node <repo>/_shared/a1-tools.cjs verify map init --write --project <dir>
   ```
4. With the owner, fill `reach`, `expect` and `title` for every entry, then
   clear `proposed`. Use read-only invocations only: no mutating subcommand,
   no network, no real data. An entry the owner cannot fill yet stays
   `proposed` (unrunnable; `verify check` demands it once a diff touches it).
5. Run every entry:
   ```bash
   node <repo>/_shared/a1-tools.cjs verify feature --all --project <dir>
   ```
   Exit 0 ends `create`. A non-zero exit lists the failing or unrunnable
   entries: fix the entry with the owner, re-run.
6. Commit `.a1/verify/feature-map.json` (the owner says when).

## Mode `maintain` (a map exists)

1. Report drift. Nothing is written:
   ```bash
   node <repo>/_shared/a1-tools.cjs verify map check --project <dir>
   ```
   Exit 0 = the map matches the repo. Otherwise the output names stale
   entries (their feature is gone) and missing groups (new, no entry).
2. Show the findings to the owner. The owner decides per finding: keep,
   add, or drop. The skill decides nothing.
3. Apply the owner's decision:
   ```bash
   node <repo>/_shared/a1-tools.cjs verify map sync --project <dir>          # add missing groups as `proposed`
   node <repo>/_shared/a1-tools.cjs verify map sync --prune --project <dir>  # also drop stale entries
   ```
4. Fill any new `proposed` entry as in `create` step 4, then run
   `verify map check` and `verify feature --all` again until both exit 0.

## Running the map

| Call | Use |
|---|---|
| `verify feature <id>` | One entry, e.g. after changing that feature |
| `verify feature --affected [--base <ref>]` | Entries whose files changed against the base (default resolved by the CLI; `--base` overrides); `all_fallback` runs everything but is not targeted coverage |
| `verify feature --all [--no-cache]` | Every entry; `--no-cache` forces a fresh run |
| `... --out <VERIFICATION.md>` | Record the result as `feature_verify` in a VERIFICATION.md |

`.a1/verify.json` key `feature_verify` is `warn` (report) or `block`
(non-zero exit stops the caller). Changing it is the owner's decision, not
this skill's.

## Rules

- No hand-written `feature_verify` block, no hand-edited cache.
- An unrunnable (`proposed`) entry is a finding, never a pass: `verify map check` lists it (exit 1), `verify feature --all|<id>` exits 1, and an affected one is `feature_verify_missing` under `verify check`.
- A probe the map does not hold, any `uncovered` file and any `load_only` file
  of `map check` is a `map gap` (load-only proves it loads, not what it does).
- No screenshots, no browser, no Codex.
- Gate `destructive-test-sandbox-gate`: a bare `verify run` that would execute unguarded destructive test code exits 2 `destructive_tests_bare`; start it through the hull (preflight: `verify destructive-check`, called from a1-pr-review).
