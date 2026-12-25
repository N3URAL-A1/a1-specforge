'use strict';

// Help text of spec 027 slice 4 PR A (FR-019..FR-021). Kept out of help.cjs (size).
// Every usage block starts with two spaces and `a1-tools` and lists its flags: the call-site sweep treats a
// two-word block as strict. The reuse paragraph below has no `a1-tools` prefix and follows an empty line,
// so the sweep reads none of its flags as accepted by `wave next-check`.
const LEAN_HELP = `  a1-tools pr review-record --head <sha> --verdict <pass|fail> --phase <scope>
                  Spec 027 FR-019. Writes one \`pr-reinhard\` gate-log line for the head sha Reinhard reviewed.
                  --head must be 40 hex digits and equal \`git rev-parse HEAD\` of the working directory, else exit 2
                  head_mismatch (no pass is ever recorded for a head the reviewer did not see). --phase is required
                  (stripped by the gate-log hook); without it the call exits 2 phase_required, and the hook writes only
                  an error line into the _unscoped log. stdout: {"ok","gate","head_sha","verdict","scope"}.
                  Exit 0 pass / 1 fail / 2 usage error. Flags other than the three named exit 2.
  a1-tools pr review-evidence --head <sha> --phase <scope>
                  Spec 027 FR-019. Writes nothing. Reads <repo>/.a1/phases/<scope>/gate-log.jsonl and exits 0 only when
                  the LAST \`pr-reinhard\` record for that head sha is a pass, so a second review of the same head can be
                  skipped. Exit 1 no log, untrusted (broken chain) log, or no pass for this head / 2 usage error.
  a1-tools wave next-check <slug> <wave> --since <iso> [--project <dir>] [--plan <file>] [--checkpoint-each-wave]
                  Spec 027 FR-021. Names the reason a run must stop before the next wave, else prints \`continue\`.
                  stdout \`continue\` (exit 0) or \`stop:<reason>\` (exit 1), one stderr line with the detail, exit 2 usage.
                  --since is the ISO-8601 UTC time the wave was dispatched. Missing source = stop. Checks, first stop wins:
                  owner_requested (--checkpoint-each-wave); wave 0 (before Wave 1) runs only the agent check;
                  gate_red (gate log missing, untrusted, no record since --since, or the last verdict of a gate since then
                  is fail/error); deviation (observations.jsonl missing or malformed, or a deviation/blocker line of this wave);
                  scope_change (GOAL.md missing, no "## Decisions" heading, or a row at or after --since; a date-only row
                  stops for the whole day, rewrite it with an ISO timestamp to clear it); agent_unnamed (the next wave has
                  no named agent: a plan with \`lanes:\` needs an agent per lane, a plan without \`lanes:\` and without --plan
                  is read as \`lanes: none\` (Erik), a wave-plan given with --plan needs "### Suggested agent(s)" per wave).
  a1-tools wave checks <slug> <wave> --diff-base <ref> [--project <dir>] [--migrations <dir>] [--phase <slug>]
                  Spec 027 FR-024. Runs the three per-wave gates as children of this CLI, always all three, in this order:
                  \`realpath-check run\` (gate-0.7-realpath), \`schema-check run\` (gate-0.6-schema, only with --migrations,
                  else reported as skipped: no_migrations), \`test-fidelity\`. Each child runs with the project dir as its
                  working directory and gets --phase <slug>, so each writes its own gate-log line into the project's log.
                  --phase, when given, must equal <slug>. stdout: {"ok","slug","wave","checks":[{"gate","argv","exit",...}]}.
                  Exit 2 when any child exited 2 or timed out (10 minutes each), else 1 when any exited non-zero, else 0.
  a1-tools feature plan-steps <spec-path>
                  Spec 027 FR-025. Prints the step list of a feature run for the spec's size (frontmatter S, M or L):
                  {"spec","size","steps":[{"id","kind","agent|gate","model","phase","when?","resume?"}],"spawns","gates"}.
                  steps[] holds every fixed and every conditional step; a step with "when" runs when its phase workflow
                  finds that condition true. "spawns" counts the unconditional spawns. No size in the spec: exit 1 no_size.
                  Exit 2 usage error.
  a1-tools feature close --by <spec-id> --pr <n> [--repo <dir>] [--spec <path>] [--worktree <id>] [--check-only] [--issues <tags>]
                  Spec 027 FR-026. Closes a feature after its PR merged. Run it from the primary checkout (a linked worktree
                  exits 1 run_from_worktree). Steps in order, each skipped when already done: check the PR is MERGED and its
                  remote branch gone; record every gate-log scope of the worktree (run record); append one machine record
                  per PR to <learning store>/a1-new-feature.md (spec 027 FR-031: gates_fired from the merged gate logs of every
                  scope except retro-*; no store = warning, an unsafe store path = step_failed before the exit); then \`worktree exit --mode
                  discard\`; advance the reservation stages and \`code-scope release --by <spec-id>\`; advance docs/product through merge,
                  origin-cleanup and done (\`product stage\`, forward-only; skipped when docs/product is missing, does not list the
                  id or the feature is cancelled); set the spec to done;
                  \`git fetch --prune\` and sweep local branches. A failed step exits 1 {"ok":false,"reason","step"} and runs
                  nothing after it. Branch sweep: a branch is deleted (compare-and-swap on its tip) when its tip is an ancestor of
                  origin/<base> (this also deletes non-PR branches the base already contains, no commit is lost) or when a merged
                  PR's head equals its tip; everything else is listed in kept[] (commit+revert and empty-commit branches too).
                  The default branch and the PR base are never deleted. --check-only runs only the refusals that change nothing
                  (spec file, PR MERGED, branch name, worktree match) and exits 0 without touching state. The command commits nothing: when
                  .a1/reservations.json is tracked and changed it prints \`reservations_commit_pending\`, and \`product_commit_pending\` lists the changed or untracked docs/product paths, for the caller to commit.
                  Output carries \`retro\` {gates_fired, result, prose_required, reasons} in both modes: prose_required is true when a gate
                  caught something (caught:<id>), the result is fail (result:fail), --issues <tags> names an issue (issues; 1-20 comma-
                  separated tags a-z 0-9 _ -, not with --cleanup-only), a gate log is unreadable (gate_log_unreadable) or no record
                  exists (no_record). --check-only reads the worktree logs, or the stored record once the worktree is gone.
                  gh is taken from the A1_GH_BIN seam (default gh; an override must be an absolute path, is named on stderr and as
                  gh_bin in the JSON, and its merged-PR verdicts only keep unless A1_FEATURE_CLOSE_TEST=1 is set by a fixture).
                  Exit 0 ok / 1 failed step / 2 usage error (--pr must be 1-7 digits, --by a safe scope name).
  a1-tools feature close --cleanup-only [--repo <dir>]
                  Spec 027 FR-026. Runs only the branch sweep and the fetch --prune of \`feature close\`.

  a1-tools workflow budget [--root <dir>] [--write] [--base <ref>]
                  Spec 027 slice 5 FR-027. Counts the default reading path of every skill: SKILL.md plus each workflows/*.md
                  whose first line is not a conditional header, in newline characters (wc -l). Without flags it checks every
                  skill against skills/reading-budget.json (finding budget_exceeded:<skill>, budget_file_missing). --write
                  writes the file from the measured sizes (atomic, keys sorted). --base <ref> is the ratchet: a skill whose
                  budget entry grew against <ref> needs a \`budget-raise: <skill>\` trailer in <ref>..HEAD, else finding
                  budget_raised:<skill>. A root without skills/ or without _shared/a1-tools.cjs prints scope "out" and exits 0.
                  Exit 0 clean / 1 finding / 2 usage, git or I/O error (base_unresolved, base_budget_invalid).
  a1-tools review round --kind <plan|pr> --blockers <n> --majors <n> [--minors <n>] [--size <n>] --phase <scope>
  a1-tools review round --kind <plan|pr> --qid <qid> [--transcript <file>] [--decision <simplify|split|accept>] --phase <scope>
  a1-tools review round --kind <plan|pr> --decision <simplify|split|accept> --dialog-unverified --phase <scope>
                  Gate review-round-limit. Records one audit (plan) or review (pr) round in the phase gate log and
                  counts rounds across invocations. A plan round passes with 0 BLOCKER, a pr round with 0 BLOCKER and
                  0 MAJOR. stdout JSON {ok, state, verdict, rounds_without_pass, rounds_left, split_candidate, growth_pct,
                  next, scope_first_seen}; state proceed|revise (exit 0), owner_decision on the 2nd round without a pass and
                  owner_decision_pending on any later round until a decision is recorded (exit 1). A decision is accepted
                  only while one is pending (else exit 2 no_decision_pending); simplify and split reset the count,
                  accept ends the loop. It needs a proof: --qid of an answered \`owner ask --class round-limit\` question
                  bound to this repository, scope and kind (the label is read from the answer, the qid is used up), or
                  --dialog-unverified where the orchestrator route is not available (else exit 2 qid_required); without
                  either exit 2 proof_required. The counts-only form for kind pr is kept only for a scope that already
                  holds counts-only pr rounds (else exit 2 findings_required); kind plan in a pr-<n> scope is exit 2
                  kind_scope_mismatch. --size (plan lines) sets split_candidate when the plan grew > 25 % since the first
                  failed round. Exit 2 usage error, missing --phase, or an untrusted gate log. The log is per checkout:
                  a host switch, a new worktree, deleting the log or cutting lines from its end restart the count
                  (a self-limit for agents; a deliberate log edit can undo it). accept for kind pr exits 2
                  blocker_not_acceptable while the last round has a BLOCKER.
  a1-tools review round --kind pr --findings <head_sha> --phase <scope>
                  Spec 057. Counts and one pinned row per finding come from <git root>/.a1-review/findings.json (schema 2,
                  head equal to <head_sha> and to HEAD); rows live in .a1/phases/<scope>/review-rows.jsonl, pinned by
                  \`rows_sha\` on the gate line. After a round with a BLOCKER or MAJOR row this call exits 1
                  \`sweep_required\` (no row, nothing counted) until \`review sweep\` recorded the sweep or an owner decision
                  followed; owner_decision_pending is evaluated first. Once a scope holds rows, the counts-only form for
                  kind pr exits 2 \`findings_required\` (it would record a round without rows); legacy scopes keep it.
  a1-tools review sweep --kind pr --round <n> --file sweep-<n>.json --phase <scope>
                  Gate review-sweep. Validates <git root>/.a1-review/sweep-<n>.json (at most 64 KiB; entries for every
                  BLOCKER and MAJOR key of the last round once each, class echoed, fixed, instances, forms, counter_tests
                  at least the forms, probe, fix_diff_rechecked) and records one sweep row per entry. Exit 0 recorded;
                  exit 2 with {reason, keys} (missing_key, unknown_key, duplicate_key, class_mismatch, ...,
                  sweep_not_owed, sweep_already_recorded, json_duplicate_key, rows_untrusted, rows_without_pin, untrusted_log); never any text of the file.
                  Only the last round owes a sweep: a round that is no longer the last is sweep_not_owed (FR-010).
  a1-tools review sweep --check --kind pr --phase <scope>
                  Exit 0 sweep_complete or no_sweep_owed, 1 sweep_required (round and owed keys), 2 usage or an untrusted
                  gate log or rows file. Writes and logs nothing; the workflow runs it before the re-review spawn.
  a1-tools review verlauf render --kind pr [--out <file>] --phase <scope>
  a1-tools review verlauf check --kind pr --pr-body-file <file> --phase <scope>
  a1-tools review verlauf splice --kind pr --body-file <in> --out <file> --phase <scope>
  a1-tools review verlauf parse --pr-body-file <file>
                  Spec 057. The Review-Verlauf block of a PR body, rendered only from the trusted gate-log chain and the
                  pinned rows file (a changed byte or a removed log line is exit 2 rows_untrusted or untrusted_log). No lock,
                  no gate-log line. render prints the block (or writes it with --out); --out is a plain file name directly
                  inside <git root>/.a1-review/ (else exit 2 out_invalid). check exits 0 only when the block of the body equals
                  the rendered block byte for byte; exit 1 {reason: missing, ambiguous_markup (hint), malformed (detail),
                  mismatch (field rounds|legacy|decisions|rows), unverifiable_mismatch}. With no gate log in this checkout
                  nothing can be verified: render prints the all-zero block, check is green (verifiable false) only for that
                  block, splice refuses (exit 1 no_gate_log). splice puts the rendered block in place of the located block, or
                  appends it after a blank line, into --out; two names or an orphan fence name is exit 1 ambiguous_markup
                  and nothing is written. parse prints the grammar fields of the block. More than 500 rows is exit 1
                  too_many_rows. Exit 2: unknown_subcommand, unknown_flag, missing_value, duplicate_flag, kind_invalid,
                  phase_required, body_file_required, body_file_untrusted (a link, a non-regular file), out_required,
                  out_invalid, model_invalid (a value the grammar cannot carry, with detail), rows_untrusted, rows_without_pin (rows, no pin line: log deleted or first round crashed), untrusted_log,
                  not_a_repo, internal_error. Never any text of a body, a finding or a sweep file; a body that reads null
                  is empty. Write the word as Verlauf-Block in prose: a PR text that names the block twice is refused.
  a1-tools pr branch-delete --pr <n> [--project <dir>]
                  Spec 059 FR-024. Deletes the head branch of PR <n> only after GitHub reports the PR MERGED; run it as a
                  step of its own, never chained to \`gh pr merge\` (workflow lint rule branch_delete_chained). Reads
                  \`gh pr view\` (state, mergedAt, mergeCommit, isCrossRepository, head branch and head commit, base branch,
                  url), \`gh repo view\` (default branch; its repository must be the one in the PR url) and the branch tip
                  (\`gh api repos/<r>/git/ref/heads/<b>\`) through the A1_GH_BIN seam, checks that the push URL of origin
                  (\`git remote get-url --push --all origin\`: exactly one URL, https, ssh:// or scp-like, no brackets, no second '@', an ssh user that is a plain name, no port but 443 or 22; a local path passes only under
                  A1_BRANCH_DELETE_LOCAL_OK=1, tests only, never set it in a skill run) is the repository of the PR url, then makes
                  exactly one call from
                  --project (FR-032, FR-026: the one delete path of every skill): \`git push
                  --force-with-lease=refs/heads/<b>:<headRefOid> origin --delete refs/heads/<b>\`. stdout is one JSON line of enums {ok, state?, result:
                  deleted|already_gone|refused|unverifiable, reason?}; it never carries a branch name, a repo name or any PR
                  text. Exit 0 deleted (the push exited 0 and a last tip read shows the branch gone or moved), or already_gone (the tip
                  read answered 404, or the push failed and a second tip read answers 404) / 1 refused, state known: not_merged (OPEN,
                  CLOSED), merge_unproven (no mergedAt or no 40-hex merge commit), fork, protected_branch (head is the base or
                  the default branch), branch_moved (the tip is not the merged PR's head commit, or it moved before the push and the lease refused it) /
                  2 unverifiable: usage (also a repeated --pr), gh_failed, gh_output_invalid (unparsable answer or a missing
                  field), branch_name_invalid, repo_invalid (also: the push URL of origin is not the PR's repository, 0 push calls); nothing
                  was deleted for all of these. delete_failed is NOT one of them: the delete outcome is unknown, look at the remote
                  before a retry (the push failed or timed out with the tip unchanged; the push exited 0 but GitHub still shows the
                  merged head; or the tip read after the push failed). Exit 77: an intent child (the command is on no allowlist).
  a1-tools pr lane --pr <n> --repo <owner/name> --repo-dir <main clone>
                  Spec 059 FR-001..FR-004. Decides from git objects only whether PR <n> may take the docs lane; the PR work
                  tree is never opened. <owner/name> must be in PR_LANE_REPOS, <main clone> an absolute canonical path with a
                  real \`.git\` directory (not a gitfile). gh runs in a neutral cwd with --repo and HOME, PATH, GH_TOKEN,
                  GITHUB_TOKEN only (XDG_CONFIG_HOME, GH_CONFIG_DIR, proxy and DBUS variables are not passed: a gh that needs
                  them fails there and shows as ref_unresolved, with one stderr line naming the failing call): \`pr view <n>
                  --json baseRefName,baseRefOid,headRefOid\` (never PR text), the live base tip from \`api
                  repos/<owner/name>/branches/<base>\` (local origin/* refs are not used) and, for a local docs verdict, \`api
                  repos/<owner/name>/compare/<live tip>...<head>\`, which must list exactly the same path set (fewer than 300
                  files, every path and previous_filename in the allowlist, status added/modified/removed/renamed). All git
                  reads are plumbing on \`--git-dir=<main clone>/.git\` with a replaced environment, no config, replace
                  objects, grafts, commit graph or attributes. The diff is what GitHub's squash applies: \`merge-tree
                  --write-tree\` of the live tip and the head against the live tip (older git: merge-base --all against the
                  head). The clone is never written: GIT_OBJECT_DIRECTORY is a per-run scratch directory below the temp dir
                  (removed at the end) and the clone's objects are an alternate. One 25 s deadline covers the whole run. stdout is one JSON object
                  {lane: docs|full, reason, files (a count), head_sha (headRefOid), base_sha (the live base tip), base (the
                  base branch name), base_oid (baseRefOid), ci_evidence: not_configured, carry: none}. Lane docs needs a base
                  in PR_LANE_BASES (main), every path in the allowlist (the docs product files, .a1/reservations.json, a
                  case-sensitive *.md under docs/; no code-like file) and every entry A, M or D with mode 100644. Reasons of
                  lane full: disabled, repo_not_allowed, repo_state_suspect (shallow, grafts, alternates, replace refs, a
                  config key outside the plain-clone allowlist; diagnose with \`git config --file .git/config --list\` in the
                  clone), ref_unresolved, base_not_allowed, not_fetched (the head, the live tip or baseRefOid is not in the
                  clone: fetch and retry), base_stale (baseRefOid is not in the live tip's history), compare_unreadable
                  (GitHub's compare failed, is not JSON, has 300 or more files or a field of the wrong shape),
                  compare_mismatch (GitHub lists a path outside the allowlist or another path set than the local diff),
                  merge_conflict, merge_base_ambiguous, diff_unreadable, empty_diff, too_many_files (over 500), path_invalid
                  (control bytes, invalid UTF-8, invisible and bidi characters, a BOM, \`..\`, case variants), rename_or_copy
                  (defence in depth only: the diff never reports renames, a move is a D and an A), type_change, submodule, symlink, mode_change, path_outside_allowlist. Exit 0 for both lanes; exit 2 usage
                  (also a repeated flag or a bad --repo-dir). Kill switch: PR_LANE_ENABLED in pr-lane.cjs. Exit 77: an intent
                  child.
  a1-tools product merge-regen --old-base <sha> --base <sha> --head <sha> [--write | --check] [--project <dir>]
                  Spec 059 FR-017..FR-019. After a rebase over a generated-file conflict: a deterministic structured 3-way merge
                  of docs/product read from the three commits (old base = common ancestor, base = main tip, head = the PR head;
                  40-hex shas only; the old base must be the ONE result of \`git merge-base --all <base> <head>\`: an older ancestor
                  or a criss-cross history is ref_not_ancestor). ROADMAP.md frontmatter merges per id
                  (milestones, features), each field from the side that changed it, \`updated\` = the later date; the \`next\`
                  cursor is recomputed over the merged features (first eligible, else null) when the head moved it and the base
                  did not, and when it points at a cancelled feature, else the changed side's value stays; features/<id>/feature.md the same; the
                  changelog window is the base window plus the head's new lines (counted against the old base, ordered by date,
                  the head's own order within a date; a line a side removed or rewrote is a conflict), overflow beyond 100 lines
                  rotates into CHANGELOG-archive.md by the CLI rule; index.json and NEXT.md come from regenerateDerived over the
                  merged files plus VISION.md and audits/ of the head commit, stamped with the later \`generated\` of the two
                  index.json files. Same inputs give the same bytes. Without a flag it prints the file list
                  with sha256 and writes nothing; --write writes the files that differ (one all-or-nothing transaction, only
                  the generated set); --check writes nothing: exit 0 when the worktree equals the merge, exit 1 \`differs\`
                  with \`differing\`. stdout is one JSON line {ok, mode, files[{path,sha256}], written? | differing?} or {ok:false,
                  result, ...}. Exit 1: conflict (\`conflicts\`: [{id, field}], the same field of the same id changed
                  differently, never resolved by taking a side), schema (a source fails the product schema; \`reason\`),
                  modules_in_use, unsupported_removal (a generated file would have to be deleted), differs. Exit 2: usage
                  (also a repeated flag or --write with --check), ref_unreadable, ref_not_ancestor, project_not_toplevel
                  (--project must be the top level of the work tree), path_outside_set (an entry outside the generated set, an
                  audits/ file the CLI would not read, a link or a non-100644 mode), write_failed (a target is a link or the write
                  could not finish; everything rolled back), write_failed_partial (the rollback itself failed: check the files),
                  internal_error. \`detail\` is only a field name. A refusal writes nothing. Exit 77: an intent
                  child (the command is on no allowlist).

  Input-hash reuse (spec 027 FR-020): \`checklist run <slug>/<feature> --only 9,10,11\`, \`lane-split check\` and
                  \`fix class-sweep --verify\` reuse the last pass when the input hash is unchanged. The key covers the
                  gate's inputs (spec and wave plan and roadmap; the plan; the bug file), the call arguments and the gate
                  code: the entry modules plus their local requires, depth 2 (deeper or computed requires are not in
                  the key). It needs --phase, a verified gate log of this checkout (logs are per checkout), and for the
                  two code-reading gates the same HEAD with a clean tracked tree. A reused call prints \`reused: <gate> @ <hash>\`
                  and logs \`reused: true\`.`;

module.exports = { LEAN_HELP };
