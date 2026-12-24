'use strict';

const {
  SPEC_STATUSES, BUG_STATUSES, BUG_SEVERITIES,
  ANALYSIS_STATUSES, ANALYSIS_FOCUSES, ANALYSIS_SEVERITIES,
  CONSTITUTION_STATUSES,
  RECONCILE_STATUSES, RECONCILE_SCOPE_MODES, RECONCILE_DRIFT_CLASSES,
} = require('./status-constants.cjs');
const { SPEC_INIT_HELP, VAULT_HELP } = require('./help-vault.cjs');
const { INTENT_HELP } = require('./help-intent.cjs');
const { XPROV_HELP } = require('./help-xprov.cjs');
const { GATES_HELP } = require('./help-gates.cjs');
const { CI_HELP } = require('./help-ci.cjs');
const { VERIFY_HELP } = require('./help-verify.cjs');
const { FIDELITY_HELP } = require('./help-fidelity.cjs');
const { DISPOSITION_HELP } = require('./help-disposition.cjs');
const { FIX_SWEEP_HELP } = require('./help-fix-sweep.cjs');
const { MERGE_CHECK_HELP } = require('./help-merge-check.cjs');
const { METRICS_HELP } = require('./help-metrics.cjs');
const { RUN_HELP } = require('./help-run.cjs');
const { LEAN_HELP } = require('./help-lean.cjs');
const { PROBE_HELP } = require('./help-probe.cjs');
const { DASHBOARD_HELP } = require('./help-dashboard.cjs');
const { PROFILE_HELP } = require('./help-profile.cjs');

function usage(msg) {
  process.stderr.write(`usage error: ${msg}\n`);
  process.stderr.write(`\n${HELP}\n`);
  process.exit(1);
}

const HELP = `a1-tools — file-ops helper for a1-* skills

Usage:
  a1-tools spec next-number <project-slug>
${SPEC_INIT_HELP}
  a1-tools spec update-status <spec-path> <new-status> [flags]
                  Writes only the spec file given as <spec-path>, on any
                  host, whatever its per-project writer is (spec lifecycle,
                  not a mirror or hub write — unlike spec init above).
  a1-tools spec set-size <spec-path> <S|M|L>
  a1-tools spec list <project-slug> [--status=<s>]

  a1-tools fix next-suffix <project-slug> <YYYY-MM-DD>
  a1-tools fix update-status <bug-path> <new-status> [flags]
                  Flags: --recommended-code-agent --fix-commit --verify-result --duplicate-of --project <dir> --diff-base <ref>.
                  "fixed" repeats the class sweep; --diff-base <ref> replaces the recorded class_sweep_base for this check only (it is not
                  written to the file, and ignored for other statuses). A base (recorded or given) that is not a commit of the project is
                  refused: exit 1 class_sweep_base_missing.
  a1-tools fix list <project-slug> [--status=<s>] [--severity=<s>]
  a1-tools fix find-duplicates <project-slug> <keyword> [<keyword>...]
  a1-tools fix integrity-check [--agents-dir <dir>] [--skills-dir <dir>] --phase fix-<bug-slug>
                  Compares agent and skill files with this host's lock and writes nothing. Exit 0 ok, 1 drift or no baseline,
                  2 unusable lock or audit file, refused refresh or usage error, 3 refresh recorded (run a plain check next).
                  --refresh <entry key> --reason "<why>" sets one entry of the lock (audited).
                  --refresh-all --reason "<why>" replaces all entries: owner only, at a terminal, answer yes.
  a1-tools fix integrity-check --fix-id <YYYY-MM-DD>-<bug-slug>
                  Read-only: retro_entry present|missing in <store>/a1-fix.md; exit 1 + hint when missing or when an
                  agent refresh of that run is not named in an entry, exit 2 on a bad stem or an unusable audit file.

  a1-tools analyze next-slot <project-slug> <focus> [--date YYYY-MM-DD]
  a1-tools analyze init <project-slug> <focus> [--project-path /abs] [--date YYYY-MM-DD] [--title <text>]
  a1-tools analyze update-status <analysis-path> <new-status> [--phase-data <json>]
  a1-tools analyze discover <project-path>
  a1-tools analyze add-finding <analysis-path> <severity> <category> <location> <description> [--recommendation <text>]
  a1-tools analyze add-findings <analysis-path> --json <file|->   (batch: JSON array of finding objects)
  a1-tools analyze list <project-slug> [--status=<s>] [--focus=<s>]

  a1-tools check reservations --claim <type>:<value> --by <spec-id> [--file <path>]
  a1-tools check reservations --list [--file <path>]
                  Cross-run claim registry (.a1/reservations.json) for migration
                  numbers, route paths, etc. Conflicting claim (held by another
                  spec) exits 1; same-spec re-claim is idempotent (exit 0).
  a1-tools check reservations --release --by <spec-id> [--claim <type>:<value>] [--file <path>]
                  release own claims; foreign claim -> exit 1; missing claim -> idempotent exit 0
  a1-tools code-scope claim --by <feature-id> --scope <path>[,<path>...] [--replace] [--file <path>]
                  Path-list scope claim (same .a1/reservations.json registry).
                  Warns on stderr (exit unchanged) when --by is not a ROADMAP.md
                  features[].id; silent without a roadmap.
                  Deterministic prefix/glob overlap check against every other
                  in-flight feature's code_scope. Overlap -> exit 1, JSON
                  {status:"CONFLICT", overlaps:[...]}, stderr names holder(s).
                  No overlap -> atomic write, exit 0. Same-feature identical
                  re-claim is idempotent (exit 0). A trailing "/" or "/." marks a
                  directory. Re-claiming a stored file-like path with the directory
                  form (docs/v1.2 -> docs/v1.2/) widens the stored scope (keeps at,
                  stage); it is checked against other features first and may exit 1
                  CONFLICT, leaving the stored scope unchanged.
                  A re-claim that would drop a stored path (not repeated and not
                  below a new directory path) -> exit 1, nothing written, JSON
                  {status:"PATHS_DROPPED", dropped:[...]}; pass the full list, or
                  --replace to narrow on purpose (output lists dropped). CONFLICT
                  wins. After origin-cleanup/done the re-claim starts fresh.
                  Without --replace, a stored directory form repeated without its
                  slash keeps the stored spelling.
  a1-tools code-scope check --by <feature-id> --scope <path>[,<path>...] [--file <path>]
                  Dry-run variant of claim: same overlap comparison, never writes.
                  It does not report PATHS_DROPPED.
  a1-tools code-scope stage --by <feature-id> --set <stage> [--file <path>]
                  Advances the lifecycle stage on a feature's code_scope entry.
                  <stage> one of: started|complete|review|verify|merge|
                  origin-cleanup|done. Unknown feature-id -> exit 1. Invalid
                  stage -> exit 1. Rebuilds the reservation immutably, atomic
                  write, exit 0.
                  Forward-only monotonic transitions: the new stage's index in
                  the list above must be >= the current stage's index. Moving
                  BACKWARD (e.g. verify -> review) -> exit 1 with a clear
                  message. Skipping AHEAD (e.g. started -> merge) is allowed;
                  the JSON output then includes a "skipped": [...] warning
                  array listing the stage names that were bypassed.
  a1-tools code-scope release --by <feature-id> [--file <path>]
                  Removes a feature's code_scope reservation entirely, freeing
                  its scope for other features to claim (auto-unblock).
                  Idempotent: no matching entry -> exit 0, {released:false}.
  a1-tools code-scope list [--file <path>] [--stale-days <n>]
                  Lists all code_scope reservations (feature, stage, paths).
                  With --stale-days <n>: adds stale:true/false per entry based
                  on deterministic date math against <n> days ago (no
                  auto-release). Stale entries also get a hint field:
                  "release via a1-tools code-scope release --by <id>".

  a1-tools checklist run <project-slug>[/<feature-id>] [--format json|human] [--save] [--vault <path>] [--only <ids>]
                  --only 9,10,11 = a1-new-feature Gate 4.5 subset: #9 FR
                  coverage + #10 frontmatter link (former "check run") + #11
                  spec_roadmap_status_coherent (spec status vs roadmap feature
                  status; BLOCKER on a terminal disagreement, warning otherwise).
                  No roadmap for the project, or the feature not on it ->
                  PASS. A roadmap of this project that exists but cannot be
                  read or parsed -> FAIL, naming the file and the parse
                  error. A broken roadmap counts as this project's when it
                  is in the current directory or the vault mirror (unless its
                  text names another project), or in a code-root checkout
                  whose text names this project. --only without 11 does not
                  evaluate check #11 at all (no roadmap lookup, no code-roots
                  scan). Exit: 0 PASS,
                  1 FAIL (BLOCKER), 2 ERROR (setup). #11 is new with spec
                  010 (FR-029): its entry in the JSON output is a documented
                  FR-037 exception to "no vault, no change".
                  Check #9 also adds non-blocking warnings (clause_not_carried: an FR/SC
                  clause without a content token in the plan) and an edge_cases count,
                  both only when non-empty; they never change result or exit code.
                  Pre-flight checklist: 11 structural checks before implementation.
                  Severities: BLOCKER (exit 1), MAJOR/MINOR (exit 0, warnings).
                  Exit: 0 PASS or PASS_WITH_WARNINGS, 1 FAIL (blocker), 2 ERROR (setup).
                  With --save: writes report to project/<slug>/checklist/<###>-<date>.md.
  a1-tools checklist list <project-slug> [--vault <path>]
                  List recent saved checklist reports for a project.

  a1-tools constitution init <project-slug> [--title <text>]
                  The initial version continues the history (same value as
                  next-version) instead of starting at 1.
  a1-tools constitution discover <project-slug> [--project-path <abs>]
  a1-tools constitution update-status <constitution-path> <new-status>
  a1-tools constitution set-body <constitution-path> --body-file <path>
  a1-tools constitution next-version <project-slug>
  a1-tools constitution archive-current <project-slug> [--date YYYY-MM-DD]
  a1-tools constitution write-mirror <project-slug> --repo-root <abs>
  a1-tools constitution link-claudemd <project-slug> --repo-root <abs>
  a1-tools constitution list [--status=<s>]

  a1-tools worktree prepare <repo-root> <slug> [--branch <name>] [--base <branch>] [--force-reset]
                  Pre-Flight validation + registry entry. Exit: 0 PASS, 1 BLOCKER, 2 ERROR.
                  Name collision: if another repo's non-cleaned entry holds the same id or path, the id gets the suffix -<repo>-<hash6> and/or the path becomes <repo>-<hash6>-<slug>.
                  Env: A1_WORKTREE_REGISTRY = registry file; A1_NOW_OVERRIDE = ISO time for the id stamp (tests).
  a1-tools worktree enter <id>
                  Runs 'git worktree add'. Registry: prepared -> active.
  a1-tools worktree status <id>
                  Reports commit_count, has_uncommitted, branch_ahead/behind.
  a1-tools worktree exit <id> --mode <keep|discard|handoff> [--force-discard]
                  keep: remove worktree, keep branch. discard: remove both (refuses on unmerged commits without --force-discard). handoff: keep both for a1-pr-review.
                  keep/discard also refuse (exit 1) while a gate log has no 'run record' (gate_log_unpreserved); --force-discard skips that check.
  a1-tools worktree list [--status=<s>] [--repo-root=<abs>]
  a1-tools worktree gc [--dry-run]
                  Reconcile registry with on-disk state. Mark missing worktrees as cleaned.
  a1-tools worktree adopt <repo-root> <slug> [--worktree-path <abs>] [--branch <name>] [--base <branch>]
                  Register an EXISTING git worktree (created outside a1) as status=active, fields from git truth.
  a1-tools worktree reconcile <repo-root> [--prune]
                  Diff registry vs 'git worktree list' both ways. Read-only by default; --prune marks orphaned registry entries cleaned. Unregistered worktrees are listed as adopt candidates.

  a1-tools pr list-handoff [--repo-root=<abs>]
                  List registry entries with status=handoff (ready for review).
  a1-tools pr mark-status <id-or-slug> <handoff|in-review|reviewed|pr-open>
                  Update worktree status during the review lifecycle.
  a1-tools pr mark-pr-open <id-or-slug> <pr-url>
                  Mark a worktree as having an open PR (terminal status).
  a1-tools pr findings-summary <id-or-slug> | --worktree-path <abs>
                  Read <worktree>/.a1-review/findings.json and return counts + markdown
                  snippets for blocker_md, major_md, inline_minor_md.
  a1-tools pr findings (--check|--write) --worktree <abs> --head <40-hex> --base <40-hex> --reinhard <file> [--samuel <file>] [--previous-reinhard <file>] [--previous-samuel <file>] [--phase pr-<n>]
                  Validate the reviewer blocks, check each BLOCKER's file/line/evidence against git, merge by evidence.
                  Every file sits directly in <worktree>/.a1-review. --previous-<source>: the block before the re-prompt;
                  reports dropped_blockers[] (verified, lost: --write restores them) and withdrawn_blockers[] (unverified, gone).
                  --check: JSON status verified|unverified|invalid, one gate-log line (pr-blocker-evidence). --write: findings.json v2.
                  Exit 0 ok, 1 unverified BLOCKER or invalid block (--write: invalid block, nothing written), 2 usage/hostile input/git failure.

  a1-tools phantom check <plan-path> [--repo-path <abs>] [--since <git-ref>]
                          [--format json|human]
                  Detect [X]-tasks in PLAN.md that have no corresponding code-change
                  in git diff. Warning-level: always exits 0. Status is clean,
                  phantoms_found or no_input (no completed tasks, nothing checked;
                  hint "plan has no completed tasks to check"). Tasks tagged with
                  "# no-code" are skipped. Default --since is the commit before the
                  one that last modified the PLAN file.
  a1-tools phantom list-tasks <plan-path>
                  Debug helper: parse PLAN.md and list all checkbox tasks with line
                  numbers, completed flag and no-code flag.

  a1-tools reconcile next-slot <project-slug> [--date YYYY-MM-DD]
                  Compute next free drift-<date>[-N].md slot for the project.
  a1-tools reconcile init <project-slug> --scope <single|project|vault-sync>
                          [--spec <###-feature-slug>] [--project-path /abs]
                          [--date YYYY-MM-DD] [--title <text>]
                  Create a drift report with frontmatter and empty body skeleton.
                  For --scope single, --spec is required.
  a1-tools reconcile parse-spec <drift-path>
                  Extract FR-### + inline-code anchors (file/function/endpoint)
                  from each scope target's spec. Computes STALE pre-filter via git.
                  Writes parsed_targets[] and stale_candidates[].
  a1-tools reconcile update-status <drift-path> <new-status> [--phase-data <json>]
                  Atomic frontmatter status transition. Appends phase_history.
  a1-tools reconcile add-drift <drift-path> <MISSING|EXTRA|DIVERGED|STALE>
                              <artifact> <description>
                              [--recommendation <text>] [--spec-ref <FR-###>]
                              [--code-ref <path:line>]
                  Append one drift to drifts[]. Auto-IDs (D-001, …). Recomputes
                  drifts_count.
  a1-tools reconcile list <project-slug> [--status=<s>]
                  List drift reports for a project. Use slug "_vault-sync" for
                  the cross-project sweep folder.

  a1-tools modernize next-slot <project-slug> [<focus>] [--date YYYY-MM-DD]
                  Compute next free modernize run slot for the project.
  a1-tools modernize init <project-slug> <mode> [--project-path /abs]
                          [--date YYYY-MM-DD]
                  Create a modernize master file (mode: spec-only|full) with
                  frontmatter and empty body skeleton.
  a1-tools modernize update-status <master-path> <new-status>
                          [--phase-data <json>] [--approved-by <human|harness:reason>]
                  Atomic frontmatter status transition. Appends phase_history.
  a1-tools modernize discover-stack <project-path>
                  Deterministic tech-stack + LOC + file-count scan of a
                  project on disk, for Phase 1 (Discover) context.
  a1-tools modernize add-proposal <master-path> --title <t> --rationale <r>
                          --risk low|medium|high --effort <e> --rollback <rb>
                  Append one modernization proposal to proposals[]. Auto-IDs.
  a1-tools modernize approve-proposal <master-path> <proposal-id>
                          approved|rejected|deferred [--reason <text>]
                          [--approved-by <human|harness:reason>]
                  Record a human decision on a proposal.
  a1-tools modernize add-wave <master-path> --title <t>
                          [--depends-on W-01,W-02]
                  Append one execution wave to waves[]. Auto-IDs (W-01, …).
  a1-tools modernize snapshot-behavior <master-path>
                          [--baseline-tests <path>] [--manual-smoke <path>]
                  Record the pre-modernization behavior snapshot used later
                  for parity verification.
  a1-tools modernize start-wave <master-path> <wave-id>
                          [--approved-by <human|harness:reason>]
                  Mark a wave as started. Requires prior human approval gate.
  a1-tools modernize complete-wave <master-path> <wave-id>
                          --snapshot-replay pass|fail [--replay-file <path>]
                          --fr-ac-checks <json>
                  Mark a wave complete with replay + FR/AC evidence.
  a1-tools modernize verify-parity <master-path>
                  Goal-backward check: does the modernized codebase still do
                  what the behavior snapshot says it did?
  a1-tools modernize publish-notion <master-path> [--notion-parent <page-id>]
                  Export the master file to Notion, or to a local
                  modernize-export/ fallback dir if no Notion parent is set.
  a1-tools modernize list [<project-slug>] [--status=<s>] [--slug=<s>]
                  List modernize runs for a project, or all projects if no
                  slug is given.

  a1-tools schema-check run --migrations <dir> [--tables t1,t2]
                            [--trigger-pattern 'audit|log'] [--json]
                  Deterministic schema pre-gate: (A) audit trigger exists per
                  table, (B) RLS enabled (warn if no FORCE), (C) FK column type
                  matches referenced PK type. Per-table PASS/FAIL + summary;
                  --json emits structured findings.
                  Exit: 0 pass, 1 findings, 2 error (dir/pattern/setup).
  a1-tools schema-check parse --migrations <dir> [--json]
                  Debug: dump the parsed SQL schema model (tables, columns, PKs,
                  FKs, triggers, RLS) as JSON.
                  Supported SQL subset: top-level semicolon-terminated statements;
                  '…' strings and $$…$$ bodies are opaque; no quoted identifiers;
                  CREATE TABLE (inline + table-level PK/FK), ALTER TABLE ADD
                  CONSTRAINT … FOREIGN KEY, ALTER TABLE … ENABLE/FORCE ROW LEVEL
                  SECURITY, CREATE TRIGGER … ON <table> (header only). Unsupported
                  constructs are skipped, never crash.

  a1-tools cost run --project ~/.claude/projects/<project-dir> [--since ISO] [--until ISO] [--json]
                  Aggregate token spend from Claude Code session JSONL logs
                  (~/.claude/projects/<flattened-cwd>/). Dedups streamed
                  assistant events by message.id, includes sub-agent logs
                  (<sessionId>/subagents/*.jsonl), skips malformed lines with a
                  warning counter. Per-session table + summary line
                  "Cost: N tokens (in X, out Y, cache Z)"; --json for machines.
                  Exit: 0 ok, 2 error (dir missing / no JSONL files).

  a1-tools lane-split check --plan <path/to/PLAN.md> [--imports <repo-root>]
                  Validate a PLAN.md lanes block before waves run in parallel:
                  pairwise owns-overlap, wave coverage, cross-lane dependency,
                  and cutover waves sitting inside a lane.
                  Plans with no lanes (or "lanes: none") pass untouched.
                  Exit: 0 pass, 1 blockers found, 2 usage/parse error.

  a1-tools plan depth-check --plan <path/to/PLAN.md>
                  Check the "## Depth Pass" section of a plan: heading present,
                  five sub-headings, no empty/TBD/<...> answer, and answer 4
                  names an oracle outside planner and user. Prints a JSON report.
                  Exit: 0 pass, 1 finding, 2 usage/read error (bad path, > 5 MiB).

  a1-tools plan major-coverage --plan <path/to/PLAN.md> --audit <path/to/AUDIT.md> [--phase <phase>]
                  For an AUDIT.md with verdict PASS-WITH-MAJORS: check that every open
                  MAJOR id [M<n>] (section "### MAJOR", count equal to majors:) sits in a
                  "### Task" block under a "## Wave" heading of PLAN.md, or under
                  "## Known Issues". JSON report; PASS/FAIL: not_applicable, else exit 2.
                  Exit: 0 covered, 1 uncovered ids (all listed), 2 usage/input error.

  a1-tools realpath-check run --diff-base <git-ref> [--project <dir>]
                              [--evidence <file>] [--real-markers <pattern>] [--json]
                  Gate 0.7: scan the diff <base>..HEAD for real-backend surfaces
                  (SQL shapes / RLS / external non-localhost HTTP; SQL means statements,
                  clause tokens and driver calls, not English words). If found, require a
                  test-evidence file (default .a1/realpath-evidence.md) with a
                  '## <category>' section per detected surface, containing a
                  command + non-mock output + a real-execution marker (default
                  /postgres|postgresql://|HTTP/|rows|Connected/i).
                  Exit: 0 pass (no surfaces or all proven), 1 lacking proof,
                  2 bad args / no git.

  a1-tools pack validate <dir>
                  Validate a Gate-Pack (ADR 2026-07-05): pack.yaml required
                  fields (name, semver version, stacks[], provenance{occurrences,
                  severity,date_range,source}, anonymization A1|A2|A3, patterns[],
                  requires_cli), every listed pattern file exists with required
                  fields (id, class, trigger_signature, target{kind∈brief-line|
                  gate-step|cli-check, skill, anchor}, diff, evidence_schema), and
                  checks/ contains ONLY .json/.args.json (no executable payloads).
                  Exit: 0 valid, 1 invalid, 2 error (dir/manifest missing).
  a1-tools pack import <dir> [--dest <repo>]
                  validate → copy to <repo>/.a1/packs/<name>/ → stops. NEVER
                  applies (application happens only via a1-evolve, provenance
                  capped at 2). Re-import same version: idempotent (0). Different
                  version: replaces. Exit: 0 staged, 1 invalid, 2 error.
  a1-tools pack export --patterns <id,..> --anonymize A2|A3 --out <dir>
                       [--source <label>]
                  Build a pack skeleton from Vault patterns.md entries. Enforces
                  the anonymization deny-regex (/Users/, vault paths, e-mails,
                  tenant names) — a hit in generated output → exit 1 listing the
                  leak (nothing written). A3 additionally strips code blocks from
                  diffs. Exit: 0 exported, 1 leak/usage, 2 error (Vault missing).

  a1-tools product status [--dir docs/product]
                  Read-only. Prints { project, milestones, features, next }
                  parsed from <dir>/ROADMAP.md frontmatter, merging in
                  <dir>/features/<id>/feature.md (feature_md_path) when
                  present. Never writes any file. Exit: 0 ok, 1 ROADMAP.md
                  missing.
  a1-tools product stage --by <feature-id> --set <stage> [--dir docs/product]
                  Transactional stage transition (schema v1, see
                  docs/product/SCHEMA.md). <stage> reuses CODE_SCOPE_STAGES:
                  started|complete|review|verify|merge|origin-cleanup|done.
                  Forward-only (backward -> exit 1, nothing written).
                  Same-stage re-set is idempotent (exit 0, dates untouched,
                  no changelog line appended). On an actual stage change,
                  auto-appends a "<feature-id> -> <stage>" changelog line
                  (see 'product changelog'). Under one lock
                  (docs/product/.product-stage.lock.json): updates
                  ROADMAP.md frontmatter, mirrors features/<id>/feature.md
                  if it exists, mirrors a matching code_scope reservation's
                  .stage in .a1/reservations.json if one exists, regenerates
                  index.json + NEXT.md. All writes are staged as .tmp files
                  first and renamed only after every tmp write succeeds —
                  any failure rolls back with none of the originals
                  touched. Exit: 0 ok, 1 usage/validation/write error.
  a1-tools product cancel --by <feature-id> [--reason <text>] [--dir docs/product]
                  Sets status 'cancelled' and stage null in ROADMAP.md and
                  features/<id>/feature.md (when present), resets a 'next'
                  cursor that names the feature to the first eligible
                  feature (or null), regenerates NEXT.md/index.json and
                  appends "feature '<id>' cancelled — <reason, or via
                  product cancel>". Dependents stay blocked and are listed
                  with the hint 'product edit --by <id> --depends-on <ids>'.
                  Unknown id or a done feature: exit 1, nothing written.
                  Second call: status already_cancelled, exit 0, nothing
                  written. One product lock + all-or-nothing transaction.
  a1-tools product cancel --milestone <m-slug> --reason <text> [--dir docs/product]
                  Cancels a whole milestone ('cancelled' in ROADMAP.md and
                  index.json; NEXT.md stops listing it). --reason is mandatory
                  and --milestone is mutually exclusive with --by; a missing
                  or blank reason, both/neither flag, an unknown id, a 'done'
                  milestone or one with a non-terminal feature (listed in
                  the message): exit 1, nothing written. Appends one
                  changelog line "milestone '<m-slug>' cancelled — <reason>".
                  Second call: status already_cancelled, exit 0, nothing
                  written. One product lock + all-or-nothing transaction.
  a1-tools product edit --by <feature-id> --depends-on <ids> [--dir docs/product]
  a1-tools product edit --by <feature-id> --title <text> [--dir docs/product]
  a1-tools product edit --by <feature-id> --spec-path <p|null> [--dir docs/product]
  a1-tools product edit --by <feature-id> --plan-path <p|null> [--dir docs/product]
  a1-tools product edit --milestone <m-slug> --target <YYYY-MM|null> [--dir docs/product]
                  Replaces a feature's depends_on (comma list; an empty value
                  clears it) in ROADMAP.md and feature.md, a feature's title
                  in ROADMAP.md, index.json and feature.md frontmatter, or a
                  milestone's target in ROADMAP.md and index.json. Unknown
                  ids, self-dependency, cycles and a bad target: exit 1,
                  nothing written. --title refuses (exit 1, nothing written)
                  an empty value, leading or trailing whitespace, a line
                  break or other control character, a value that does not
                  read back as the same text (null, true, false, 123) and any
                  mix with --depends-on, --milestone or --target, a value
                  that starts with -- (looks like a flag) and extra
                  arguments (quote a multi-word title); it has no length cap. Identical values: status unchanged, exit 0,
                  nothing written. One changelog line per call (a title call
                  logs the JSON-quoted new title).
                  --spec-path / --plan-path set one path field per call in
                  ROADMAP.md, index.json and feature.md (when it exists);
                  the literal null clears it. The value is a vault-relative
                  path; refused (exit 1, nothing written): empty, leading or
                  trailing whitespace, control character or line separator,
                  leading --, more than 512 characters, backslash, URL scheme,
                  drive letter, leading ~, absolute path, a '..' segment, a
                  value that does not read back as the same text. The file is not
                  checked for existence. Every mode refuses unknown flags and
                  extra arguments.
  a1-tools product markers [--dir docs/product] [--level project|milestone|feature --id <id>]
                  Read-only report (no --set) of the 3 marker levels:
                  project-level 'next' cursor + 'status', per-milestone
                  'status', per-feature 'stage'. Flags inconsistencies as
                  warnings[] (e.g. 'next' pointing at a done/cancelled
                  feature, or an in-flight feature missing a code_scope
                  reservation / with a null stage). Never writes any file in
                  this mode. Exit: 0 ok, 1 ROADMAP.md missing.
  a1-tools product markers --level <project|milestone|feature> [--id <id>] --set <value> [--dir docs/product]
                  Writer mode: updates the marker at the given level under
                  the same lock + tmp/rename transaction as 'product stage'
                  / 'product changelog' (a cancelled milestone is set only
                  through 'product cancel --milestone'; its status is not
                  changed here), appends a changelog line, and
                  regenerates index.json + NEXT.md. --id required except at
                  project level. --set values: project ->
                  active|paused|done; milestone -> planned|in-progress|done;
                  feature -> reuses CODE_SCOPE_STAGES (same set as 'product
                  stage'), but does NOT enforce forward-only transitions or
                  mirror reservations.json/feature.md — use 'product stage'
                  for those guarantees. Exit: 0 ok, 1 usage/validation/write
                  error.
  a1-tools product changelog --entry "<what>" --why "<why>" [--dir docs/product]
                  Appends "- **YYYY-MM-DD** — <what> — <why>" under
                  ROADMAP.md's '## Changelog' section and regenerates
                  index.json + NEXT.md, under the same lock + tmp/rename
                  transaction as 'product stage'. When the Changelog holds
                  more than 100 entries, the oldest overflow is rotated
                  (append-only) into docs/product/CHANGELOG-archive.md in
                  the same transaction. Exit: 0 ok, 1 usage/write error.
  a1-tools product init --project <slug> --title <title> [--dir docs/product]
                  Scaffold a brand-new docs/product/ROADMAP.md (schema v1,
                  empty milestones[]/features[]) + NEXT.md + index.json.
                  Refuses (exit 1) if ROADMAP.md already exists — use
                  add-milestone/add-feature to extend an existing roadmap
                  instead. Exit: 0 ok, 1 usage/already-exists/write error.
  a1-tools product add-milestone --id <slug> --title <title>
                  [--target YYYY-MM] [--goal <text>]
                  [--status <planned|in-progress|done>] [--dir docs/product]
                  Append a new milestone to an existing ROADMAP.md
                  milestones[] list; auto-appends a changelog line and
                  regenerates index.json/NEXT.md. Exit: 0 ok, 1 usage/
                  duplicate-id/write error.
  a1-tools product add-feature --id <###-slug> --milestone <m-slug>
                  --title <title> [--goal <text>] [--depends-on a,b]
                  [--status <status>] [--dir docs/product]
                  Append a new feature to an existing ROADMAP.md features[]
                  list (schema-v1 shape); requires the milestone to already
                  exist. Auto-appends a changelog line and regenerates
                  index.json/NEXT.md. Exit: 0 ok, 1 usage/missing-
                  milestone/duplicate-id/write error.
  a1-tools product feature-init --id <###-slug> [--spec-path <p|null>]
                  [--plan-path <p|null>] [--dir docs/product]
                  Creates docs/product/features/<id>/feature.md (schema-v1
                  frontmatter: id/project/milestone/title/status/stage/
                  depends_on/spec_path/plan_path), mirrored from the
                  feature's existing ROADMAP.md features[] entry (which
                  must already exist — add it first via 'product
                  add-feature'). When feature.md already exists and
                  --spec-path and/or --plan-path is given, sets those fields
                  like 'product edit' (both in one transaction; status OK or
                  unchanged); without a path flag it refuses. Path values are
                  checked as for 'product edit'. --phase <value> is accepted
                  and ignored; any other unknown argument is refused.
                  Auto-appends a changelog line and regenerates
                  index.json/NEXT.md. Exit: 0 ok, 1 usage/missing-feature/
                  already-exists/write error.
  a1-tools product vision-init --title <text>
                  --pillar id:title:summary [--pillar ...] [--dir docs/product]
                  Scaffolds docs/product/VISION.md (schema v1.1: schema_
                  version/type/project/title/updated/pillars[]). At least
                  one --pillar is required (empty/omitted pillars[] is
                  invalid per schema v1.1 — see 'product validate').
                  Refuses (exit 1, no write) if VISION.md already exists —
                  use 'product vision-touch' to bump 'updated' instead.
                  Regenerates index.json (vision block becomes non-null)
                  under the same lock/tmp/rename transaction as every other
                  product-mutating command. Exit: 0 ok, 1 usage/already-
                  exists/write error.
  a1-tools product vision-touch [--dir docs/product]
                  Bumps VISION.md's frontmatter 'updated' field to today's
                  date and regenerates index.json — a targeted textual
                  replace of ONLY the 'updated:' line, so the prose body
                  and every other frontmatter field (including pillars[])
                  stay byte-for-byte unchanged. Refuses (exit 1) if
                  VISION.md does not exist yet — run 'product vision-init'
                  first. Same lock/tmp/rename transaction as every other
                  product-mutating command. Exit: 0 ok, 1 usage/missing-
                  file/write error.
  a1-tools product audit-publish --analysis <path> [--project <slug>]
                  [--dir docs/product]
                  Parses an a1-analyze result's frontmatter findings[] into a
                  new docs/product/audits/<date>-<focus>.md (schema v1.1:
                  schema_version/type/project/focus/date/source/verdict/
                  counts/findings[]/last_validated). Every finding starts at
                  status: open / fixed_commit: null / feature: null. Refuses
                  (exit 1, no write) if a file for the same date+focus
                  already exists — audits are append-only history, one file
                  per analyze-run, never overwritten. A zero-findings
                  analysis still produces a valid empty-findings[] audit
                  file. Regenerates index.json (audits[] gains an entry)
                  under the same lock/tmp/rename transaction as every other
                  product-mutating command. Exit: 0 ok, 1 usage/analysis-
                  unreadable/already-exists/write error.
  a1-tools product audit-set --audit <path> --finding F-0NN
                  --status <open|fixed|obsolete|accepted> [--commit <sha>]
                  [--feature <id>] [--dir docs/product]
                  Mutates EXACTLY the named finding's status/fixed_commit/
                  feature fields (every other finding, and every other
                  frontmatter field, stay byte-unchanged — a targeted
                  textual replace, not a full re-serialize) and appends a
                  one-line changelog entry to the audit file's body. Fails
                  (exit 1, no write) if --finding doesn't match any finding
                  id in the target file, or if --feature names an id absent
                  from ROADMAP.md (hard validation, no warning-only mode —
                  same cross-check 'product validate' runs). A transition
                  FROM 'fixed' back TO 'open' (regression re-open) is a
                  legal transition, not blocked. Regenerates index.json
                  (derived open/fixed counts) under the same lock/tmp/rename
                  transaction as every other product-mutating command.
                  Exit: 0 ok, 1 usage/not-found/unknown-finding/unknown-
                  feature/write error.
  a1-tools product validate [--dir docs/product] [--spec-status] [--ci] [--require-vault]
                  Read-only. Validates <dir>/ROADMAP.md frontmatter against
                  the schema-v1 contract (docs/product/SCHEMA.md section 1 /
                  index.schema.json): required fields, enums, id/date
                  patterns, milestone/feature cross-references. Also runs a
                  best-effort FR-016 English-only lint (German-marker
                  heuristic: umlauts/ß or common German function words)
                  over the file content, surfaced as warnings[] — never
                  affects valid/exit code (flag, not a hard block). Prints
                  { valid, errors[], warnings[], file }. Never writes any
                  file. Exit: 0 valid,
                  1 invalid or ROADMAP.md missing.
                  --spec-status (spec 010 Wave 7, FR-028): also compares every
                  roadmap feature with its spec (spec_path, else
                  project/<slug>/spec/<id>*.md under the learnings root) and
                  adds spec_status {vault_root, violations, warnings,
                  unlinked}. Terminal disagreement (one side done/cancelled)
                  = violation naming the reconciling command, exit 1;
                  non-terminal = warning; no resolvable spec = unlinked
                  (info, exit unchanged). Without A1_VAULT_ROOT the root is
                  the repo-local tier, resolved read-only (nothing is
                  created, nothing announced on stderr). Without the flag
                  the output is unchanged.
                  --ci (spec 017 FR-033, with --spec-status): vault-free half
                  of the check; a roadmap feature that is done or in-flight
                  must name its spec_path. No roadmap = exit 0.
                  --require-vault (FR-034, implies --spec-status): exit 2
                  when A1_VAULT_ROOT is unset; excludes --ci.
  a1-tools product import --file <path> --project <slug>
                  [--title <text>] [--dir docs/product]
                  Migrate a legacy hand-rolled roadmap into a fresh
                  schema-v1 ROADMAP.md (FR-021/FR-022, Wave 6). ONE code
                  path auto-detects and handles both observed legacy
                  shapes — no per-consumer parser:
                    - hand-written HTML (Niimo-style): a Frappe-Gantt page
                      with a "const tasks = [...]" array; each task becomes
                      one feature under a single synthesized milestone.
                    - data.json + generator (A1/office-style): a JSON doc
                      with S4_phases.phases[].epics[].stories[]; each phase
                      becomes a milestone, each story a feature.
                  Content with no schema-v1 field (story points, epic/agent
                  groupings, vision/architecture/dispatch sections, gate/
                  blocker hints, legend text, …) is preserved verbatim under
                  '## Appendix — migrated details' — never dropped (FR-022).
                  Validates its own output against "product validate" before
                  writing (SC-006 round-trip); refuses to write on a
                  validation failure. Refuses to overwrite an existing
                  ROADMAP.md (same guard as "product init"). Writes through
                  regenerateDerived + the same lock/tmp/rename transaction
                  as every other product-mutating command, so index.json/
                  NEXT.md regenerate correctly. Exit: 0 ok, 1 usage/
                  unrecognized-shape/already-exists/validation/write error.

  a1-tools quick eligibility --intent <text> --files <n> --diff-lines <n>
                              --scope <path>[,<path>...] --no-migration
                              --no-new-route --no-new-dep [--by <spec-id>]
                              [--repo-root <abs>] [--file <path>]
                  Spec 004-xs-quick-lane, Wave 1 (FR-001/002/003). Deterministic
                  (no LLM, no network) XS-lane eligibility gate: ALL of intent
                  <= 2 sentences, --files <= 2, --diff-lines <= 50, no forbidden-
                  surface path in --scope (auth/payment/tenant/security/
                  migration), --no-migration/--no-new-route/--no-new-dep all
                  asserted, clean working tree at --repo-root (default cwd),
                  and no conflicting code_scope reservation (same registry as
                  'code-scope claim', checked in-process). Missing/unparseable
                  flags or an unclassifiable intent fail closed (exit 1).
                  Prints {status: "ELIGIBLE"|"NOT_ELIGIBLE", reasons: [...]} —
                  reasons[] lists every failing criterion, not just the first.
                  Exit: 0 eligible, 1 not eligible.

  a1-tools learnings roots [--json]
                  Print the resolved project-checkout roots and the collect
                  globs derived from them. Resolution: A1_CODE_ROOTS
                  (colon-separated, hard-fails if none of its paths exist) >
                  autodetect (~/claude-projects, ~/code, ~/projects, ~/src,
                  ~/repos, ~/dev — all that exist) > the current git repo's
                  parent. Exit: 0 with roots, 3 when nothing resolves, 2 on a
                  bad A1_CODE_ROOTS. a1-evolve's collect phase calls this
                  instead of hardcoding a path: exit 3 must abort the run,
                  never be read as "0 new entries".

  a1-tools learnings count-since-watermark [--projects-root <path>] [--json]
                  M11-P4 learning-loop counter. Counts new learning entries
                  since the watermark recorded in patterns.md's frontmatter
                  ('updated: YYYY-MM-DD'), across all three entry formats:
                  retro 'date:' frontmatter/body blocks (repeatable per
                  file), a1-fix.md '## YYYY-MM-DD' H2 headers, and postmortem
                  'date:' frontmatter fields. Files under postmortems/ are
                  counted only when their 'type:' is absent (legacy) or
                  postmortem/bugfix. EVERY other type (record, feature-note,
                  note, anything new) is excluded and reported as
                  excluded_non_defect_entries — never silently dropped. A file
                  without frontmatter counts as undated and is skipped, so
                  prose can neither date nor disqualify an entry. (The
                  2026-08-02 rule finally reached the code 2026-09-11.)
                  --projects-root defaults to the first resolved code root
                  (see 'learnings roots'); watermark source is
                  <projects-root>/a1-skills/.a1/learnings/pattern/a1-learnings/patterns.md.
                  Watermark comparison is DATE-ONLY (YYYY-MM-DD string
                  compare) with strict '>' (exclusive) — deliberate, not a
                  bug: this matches a1-evolve's own double-count-avoidance
                  logic, and same-day promptness isn't goal-critical for a
                  weekly/session-cadence check. Consequence: an entry dated
                  today is invisible to this counter until the calendar date
                  advances past today — a guaranteed one-day lag for
                  same-day entries.
                  Prints { count, new_since_date, watermark, sources:
                  { date_blocks, h2_blocks, postmortems } } as JSON to stdout.
                  Exit: 0 ok, 2 watermark file found but 'updated:' field
                  missing/malformed, 3 watermark source missing or unreadable.

  a1-tools retro validate <retro-path> [--registry <path>] [--gate-log <path>]... [--enforced-since YYYY-MM-DD] [--defer-to-machine <spec>#<pr>]
                  Spec 007-retro-gate-id-validator, Wave 2. Parses every
                  gates_fired[].id in <retro-path> and checks it against
                  _shared/gates-registry.md's id table (gate-ids.cjs, Wave 1):
                  ok (registered, literal or range), drift (known misspelling
                  — stderr names the canonical id), or unknown (neither —
                  stderr instructs adding a registry row per invariant 7).
                  Prints {file, entries: [{id, status, canonical?, line}],
                  valid, drift, unknown} as JSON to stdout; every fix
                  instruction and diagnostic goes to stderr only.
                  Exit 1 also covers a bad/missing ARGUMENT (shared
                  usage() convention across all subcommands) — tell the two
                  apart by stdout: a real run emits the JSON report there, a
                  usage error does not.
                  ASYMMETRY: a MISSING gates_fired field is exit 0 (read-only
                  reporter skills legitimately omit it, per
                  retro-template.md) — but a PRESENT-and-unparseable one is
                  exit 2, never silently treated as "no gates" (that would
                  reproduce the exact silent-discard defect this command
                  exists to kill).
                  Exit: 0 all ids registered (or field absent), 1 at least
                  one drift/unknown id, 2 retro file not found /
                  registry unreadable / gates_fired present but unparseable.
                  --gate-log <path> (spec 017 FR-009) also compares every
                  deterministic entry with the gate log; call sites pass the
                  scope's log and run under --phase retro-<scope>. Repeat
                  --gate-log for a run that crossed two scopes (spec 028):
                  the logs are read together, the same file twice counts once,
                  a missing or broken log is exit 2.
                  --defer-to-machine <spec>#<pr>: only a1-new-feature's close-out
                  prose retro passes it. A block with retro_of (no gates_fired)
                  skips the blocking-fail check only when the flag equals its
                  retro_of, <spec> holds a code_scope reservation (.a1/reservations.json
                  of the repo or its primary checkout) and the two --gate-log paths are
                  .a1/phases/<spec>/ and .a1/phases/pr-<pr>/gate-log.jsonl under the repo
                  root (realpath, no links). Else bad_retro_of. A raw line of the
                  file starting with kind: machine or machine_record: is exit 1.
                  --registry overrides the repo-resolved
                  _shared/gates-registry.md — test-only escape hatch (SC-002),
                  production call sites never pass it.

  a1-tools workflow lint [--root <path>]
                  Spec 007-retro-gate-id-validator, Wave 3. Scans
                  <root>/skills/*/workflows/*.md (fenced \`\`\`bash blocks
                  only — prose is immune) for a pipeline whose STATUS is
                  tested where \$?/|| actually reads the PARSER's exit code,
                  not the piped command's. Two predicates, not one regex:
                  status-testing (\$? read after a pipe, || exit/abort/return)
                  vs value-defaulting (|| echo <literal>, || true, || :) — a
                  naive "pipe near ||" matcher would false-positive on
                  the value-default idiom \`grep -c ... || echo 0\`. That
                  predicate has no live true positive today — it is
                  forward-looking, not currently load-bearing.
                  Rule vault-sync-step (spec 010 Wave 4, FR-008): when <root>
                  is an a1 skills tree (skills/a1-plan/ or skills/a1-execute/
                  exists), each of skills/a1-plan/workflows/04-audit.md,
                  skills/a1-execute/workflows/02-execute.md and
                  skills/a1-execute/workflows/03-verify.md must exist and hold
                  a line INSIDE a \`\`\`bash fence matching
                  "a1-tools.cjs vault sync .* --phases" (a prose mention does
                  not count). Missing file or fence -> finding {file, rule:
                  "vault-sync-step", reason}, exit 1.
                  Prints {root, scanned, vault_sync_checked, findings:
                  [{file, line, snippet} | {file, rule, reason}]} as JSON to
                  stdout; every finding line goes to stderr only.
                  vault_sync_checked is 3 on a skills tree and 0 otherwise;
                  the key is new with spec 010 (FR-008) and a documented
                  FR-037 exception to "no vault, no change".
                  \`scanned\` is the file count actually walked — assert it,
                  not just exit 0: a glob typo returns 0 files and also
                  exits 0 (the dead-glob class, self-applied to this scan).
                  --root defaults to the repo root (git rev-parse
                  --show-toplevel); test suites override it to point at a
                  planted fixture tree.
                  Exit: 0 no findings, 1 at least one finding OR an
                  unrecognised flag (a typo like --roo must not silently
                  scan the repo instead of the intended --root)
                  / 2 --root not found or not a directory / hostile --root
                  value (oversized, NUL byte).
                  No live true positive today (the 2026-09-11 defect this
                  guard exists to prevent the return of was fixed the same
                  morning) — RED proof is fixture-based under
                  _test-fixtures/a1-workflow-lint/snippets/, not a live catch.

${GATES_HELP}

${CI_HELP}

${VERIFY_HELP}

${FIDELITY_HELP}

${DISPOSITION_HELP}

${FIX_SWEEP_HELP}

${MERGE_CHECK_HELP}

${METRICS_HELP}
${RUN_HELP}
${LEAN_HELP}

${PROBE_HELP}

${DASHBOARD_HELP}

${PROFILE_HELP}

${XPROV_HELP}

${VAULT_HELP}

${INTENT_HELP}

Spec statuses: ${[...SPEC_STATUSES].join(', ')}
Bug statuses:  ${[...BUG_STATUSES].join(', ')}
Bug severities: ${[...BUG_SEVERITIES].join(', ')}
Analysis statuses: ${[...ANALYSIS_STATUSES].join(', ')}
Analysis focuses:  ${[...ANALYSIS_FOCUSES].join(', ')}
Analysis severities: ${[...ANALYSIS_SEVERITIES].join(', ')}
Constitution statuses: ${[...CONSTITUTION_STATUSES].join(', ')}
Reconcile statuses: ${[...RECONCILE_STATUSES].join(', ')}
Reconcile scope modes: ${[...RECONCILE_SCOPE_MODES].join(', ')}
Reconcile drift classes: ${[...RECONCILE_DRIFT_CLASSES].join(', ')}

Learning store root: repo-local ".a1/learnings/" by default; env A1_VAULT_ROOT
overrides this to point at an external vault (e.g. Obsidian).
Exit codes: 0 success, 1 user/usage error, 2 internal error.`;

module.exports = { usage, HELP };
