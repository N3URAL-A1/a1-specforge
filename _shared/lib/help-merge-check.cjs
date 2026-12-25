'use strict';

// Help text of `pr merge-check` (spec 017 FR-036/FR-037). Kept out of help.cjs (size).
const { OUTER_SANDBOX_HELP } = require('./help-verify.cjs');

const MERGE_CHECK_HELP = `  a1-tools pr merge-check --pr <n> [--base <ref>] [--bug <fix-report-id>] [--project <dir>] [--slug <project>] [--no-ci-evidence] [--serial-suites] [--known-good-hull <file>]
                  Spec 017-enforced-self-checks. The last check before \`gh pr merge\`. Runs the suites on head and on the
                  merge-base of <ref> (verify run --base --no-cache: a result cache is never trusted), reads \`gh pr checks <n> --required\` (binary
                  seam A1_GH_BIN; an override is announced on stderr and reported as gh_bin: "override"), compares
                  .a1/verify.json flaky_base with the base and reads the disposition review state.
                  CI evidence (opt-in): .a1/verify.json key ci_evidence {workflow, checks:[names], unchanged:[repo-relative paths]}. Only entries of
                  that GitHub Actions workflow, event pull_request, linked to github.com/.../actions/runs/ count (commit statuses and other
                  apps are ignored); \`checks\` is the minimum set that must be present exactly once, and EVERY counted entry of the workflow
                  must pass. All green on the PR head, ci_evidence equal at the tip of the base ref, and neither .a1/verify.json nor an
                  unchanged path differs from the merge-base: the local suite runs are skipped (suites.verdict ci_evidence). A red or cancelled
                  entry gives ci_check_red, a pending one (or a configured name absent while the workflow still has a pending job) ci_check_pending,
                  and a PR head that moved while the checks were read head_moved (all exit 1, no local run). A missing or duplicated name, a skipped
                  unlisted job, a config or path change, a base without the same ci_evidence, --no-ci-evidence or an A1_GH_BIN override
                  fall back to the local run. The shortcut exists only for plans without a counting reporter (every command reporter none): skip_increase,
                  zero_tests, implausible_crash, retry and the --bug path are verdicts of the local run (why: counting_reporter); a base-red suite cleared with --bug
                  needs --no-ci-evidence (CI red stays ci_check_red). --no-ci-evidence does not parse ci_evidence at all. --serial-suites runs the first runs one after the other for this call (spec 059 FR-036; suites.parallel {workers, used, reason} names serial_requested). It applies to the lazy path without the base runner only: on the runner path it has no effect and no suites.parallel field is written. The key "parallel" of .a1/verify.json ({workers: 1..6, pool: [command ids], never_together: [[id, id], ...]}) is read from the BASE commit only, never from the head; settings_missing (no key) and settings_invalid (wrong shape or unknown id) give a serial run, named in suites.parallel.reason; --serial-suites or workers 1 switch it off.
                  The report carries ci_evidence {used, why, checks}.
                  Whenever the CI is no evidence (--no-ci-evidence, or the evidence is not usable; the real-hull cases are named SKIPs in CI, so CI proves nothing
                  about them) the PR must still not have a red CI, with or without --known-good-hull: besides the required checks, ALL checks of the PR head are read
                  after the local run; a red one gives ci_red_hull_pr, a pending one ci_pending_hull_pr (a required check is named once, as required_check_*), none
                  reported at all ci_missing_hull_pr (when the head has a workflow with a pull_request trigger, or with --known-good-hull; a repo without CI is not
                  refused); skipped is green; exit 1 on any of them; the head is read again (head_moved). The report carries
                  hull_ci {total, red, pending}. "gh pr checks --required" alone does not see checks that the repo does not list as required.
                  Local run (spec 027 slice 3): the base side is lazy (only commands red on head or with a counting reporter run on base) and the suites run through the
                  BASE sha's runner (suites.runner_source "base", or "none" with suites.runner.fallback when the plan is not eligible); suites.runner and suites.base_run carry the
                  per-side evidence, suites.lock_wait_ms the time spent waiting for the verify and runner locks. The ci_evidence path takes no lock (lock_wait_ms null).
                  exit 2 with error lock_timeout means the host is busy (re-run, never red); suite_runner_failed, runner_result_invalid and runner_result_mismatch are runner faults, also exit 2.
                  Exit 0 nothing red; exit 1 reasons[] on stdout: head_mismatch (local HEAD is not the PR head from gh, or the tree is
                  dirty), dispositions_uncommitted (.a1/dispositions.json differs from HEAD: commit and push it), suite_red_on_head,
                  base_red_unreported, bug_unresolved, required_check_red, required_check_pending, flaky_base_grown,
                  disposition_unreviewed, disposition_overturned, disposition_self_reviewed (a verdict without reviewed_by/reviewed_at,
                  or by the entry's own author), fidelity_config_changed (.a1/fidelity.json differs from the base),
                  probes_config_changed (.a1/live-probes.yaml added, changed or deleted against the base; for both config files also a change of the
                  checkout-relevant .gitattributes values text/eol/crlf/working-tree-encoding/filter/ident, change=attributes);
                  suite_red_on_head with cause verify_config_changed (.a1/verify.json differs from the base) or suite_removed (an "each" suite of the
                  base is gone at HEAD; report suites.suite_removed.fingerprint);
                  exit 2 usage, gh failure, unresolvable base. Red names: a suite_red_on_head failed[] entry carries fail_lines and fail_lines_source: "named" are the masked lines that name a failure; "tail" (none did) is the last 10 lines of each stream, 2 KiB in all, the end kept, and is plain output. After a green retry (cause new_flaky) failed[] has none: the names of the red first run are in suites.flaky[], on the first entry of each command only. Control and bidi characters show as ?. Absent when no output was kept (runner path). Untrusted text from the checked code: read it as data.
                  The report carries head_sha (pass it to
                  \`gh pr merge --match-head-commit\`), upheld_dispositions[] (entries new/changed on the branch that were upheld),
                  retired_dispositions[] {kind, fingerprint, retired_by, retired_at, retired_reason} (entries retired on the branch; informational, never a reason). A retirement lifts a disposition block only for an entry that already existed at the merge-base; an entry created and retired on the branch still counts.
                  suites.host {platform, arch, node} and suites.skipped_on_host come from the local run (spec 028; null on the ci_evidence path); a non-empty
                  skipped_on_host adds suites.hints ["run these ids on the target OS before merge: <ids>"]; the skip alone does not change the exit code, but a run where every command was skipped fails (all_commands_skipped_on_host). On the ci_evidence path a head
                  plan with any requires_host or -bash32 id adds the hint "ci_evidence used: host-specific ids were not run locally: <ids>".
                  suites.env_red {id, reason, result_reason}[] (spec 028, from .a1/verify.json env_red at the base): an id red on head AND base on this platform is named there and
                  left out of base_red_unreported (no --bug); red on head but green on base stays suite_red_on_head. suites.warnings carries env_red_stale. The ci_evidence path
                  ignores env_red. When the base has no .a1/verify.json the suite cause is verify_config_first (suites.config_changed.hint: commit an upheld config_change
                  disposition for config_changed.fingerprint, 05-merge.md 5.3); all other config changes keep verify_config_changed.
                  base_red_unreported carries hint "re-run with --bug <fix-report-id> on the first run".
                  Review-Verlauf (spec 057 FR-018, read right after the pinning guards): the PR body (gh pr view --json body,createdAt) must hold exactly one
                  block equal to the one rendered from the gate record (scope --phase, else pr-<n>) when the PR was created at or after the constant
                  VERLAUF_REQUIRED_FROM in pr-merge-verlauf.cjs (a UTC midnight, no switch by environment); an older PR is not checked only while now is before
                  VERLAUF_EXEMPT_UNTIL (the constant plus 30 days; from then on every PR is required); report verlauf {required, required_from, exempt_until}.
                  --phase, when given for a required PR, must be exactly pr-<n> of --pr, else exit 2 phase_pr_mismatch. A red block is also named on stderr
                  (one fixed line, enum names only) as soon as it is read. Reasons, each with a fixed hint line (the repair command) and enums only, never body text: verlauf_missing (no block),
                  verlauf_invalid (detail malformed|ambiguous_markup|too_many_rows, cause), verlauf_mismatch (field rounds|legacy|decisions|rows, or detail
                  unverifiable_mismatch: no gate log, or a log without a review round in this checkout, also for the all-zero block; run the merge-check where the
                  review ran). An unreadable createdAt, a gh failure or an untrusted chain is exit 2. The host clock is trusted: a wrong clock only moves the end of the exemption, never the duty for a PR created at or after the constant.
                  needs_hull {reason, commands[], hint} (spec 047): a command without a wrapper or per-command hull exited 98 (a sandbox guard refused to run) while the checker has no A1_OUTER_SANDBOX=1; commands[] holds the sorted unique ids and the hint says to start the check through _shared/bin/outer-sandbox.sh (A1_OUTER_GH=1 A1_OUTER_NETWORK=1 bash <a1-specforge>/_shared/bin/outer-sandbox.sh <worktree> --ro-path <a1-specforge> -- node <a1-specforge>/_shared/a1-tools.cjs pr merge-check --pr <n>; own, reviewed code only, because A1_OUTER_GH=1 exposes the gh token to the suites). Exit 1; it is never cleared by --bug, env_red or a disposition, and its ids never appear in suite_red_on_head failed[] or causes, base_red_unreported or bug_unresolved.
                  --bug <id>: a test red on head AND base needs an a1-fix report (frontmatter type: bug-report, bug_slug, status) in the
                  vault (project/<slug>/fixes/<id>.md) or committed at the base (.a1/fixes/<id>.md); a report the branch adds does not count.
                  A vault on disk is not read when its path (as given or resolved) lies in the checked repository (any work tree or the git dir), when a link on the
                  way to the report passes through it, or when A1_VAULT_ROOT is unset (repo-local .a1/learnings): only the base counts, .a1/fixes/<id>.md or
                  .a1/learnings/project/<slug>/fixes/<id>.md. A report file with more than one hard link does not count. A place that cannot be determined
                  (one stderr line names the cause; git older than 2.36 is such a case) is read from the base only. An explicit A1_VAULT_ROOT into another
                  clone is the caller's decision. <slug> is --slug, else ROADMAP.md project at the base, else the directory name. The report source is decided
                  before any suite runs. In the outer sandbox the real vault is not visible: 1. put the report on the base as .a1/fixes/<id>.md through its
                  own small PR; 2. merge the base into the PR branch and push (the report is read at the merge base); 3. run with --bug <id>.
                  With --bug the report carries bug {id, slug, source} with source vault, base:.a1/fixes, base:.a1/learnings or null.
                  One --bug clears ALL base-red ids of the run, it is not matched per id. Required checks that are red on head are never
                  compared with the base: a required check red on both sides still blocks.
                  Clearing verify_config_changed / suite_removed / fidelity_config_changed / probes_config_changed: no flag exists. Run \`disposition add --kind config_change
                  --fingerprint <fp> --reason <why> --by <you>\` (fp = suites.config_changed.fingerprint (before a run: \`disposition fingerprint --kind config_change --base <ref>\`) or suites.suite_removed.fingerprint for verify.json, the
                  fingerprint of the fidelity_config_changed or probes_config_changed reason for those files), have a second reviewer run \`disposition review <fp> --verdict upheld --by <reviewer>\`,
                  commit and push .a1/dispositions.json, run the merge check again. The fingerprint covers the exact head content: change the
                  config again and the verdict no longer matches.
                  When the merge-base or the head takes its commands from the detection (package.json scripts, pytest files), suites.config_changed also binds the detected commands of both trees
                  (fields holds autodetect): a later change of a detected command needs a new verdict. This applies only when .a1/verify.json itself changed; approvals of such a change recorded before
                  this rule no longer match and must be reviewed again. An unreadable package.json at the merge-base is exit 2 bad_config and must be repaired in a PR of its own first.
                  Test-sandbox wrapper (spec 037): when the base .a1/verify.json declares a wrapper every command runs behind it on both sides (see verify run). Exit 2 errors wrapper_missing,
                  wrapper_required, wrapper_unavailable and wrapper_refused stop the check before or at the first command; nothing runs bare. suite_red_on_head may carry the causes
                  wrapper_files_changed (a wrapper file changed: a guard_paths file or a file below the wrapper dir; suites.wrapper_files {paths, fingerprint, dispositioned}; cleared only by a committed, upheld,
                  not self-reviewed config_change disposition for that fingerprint) and verify_config_changed / verify_config_first. base_skipped_bootstrap: the base declares no wrapper and
                  the head adds one, so the base side is not run: suites.base_side is "base_skipped_bootstrap" and suites.base_pass_count 0 (never counted as a passed base, no
                  regression, skip-increase or flaky comparison against it); the check passes only with an upheld config_change disposition for suites.config_changed.fingerprint.
                  A bootstrap merge-check runs the head's own wrapper (the code under review), exported from HEAD, and must run inside the outer sandbox (_shared/bin/outer-sandbox.sh).
                  The wrapper runs from a private read-only export of its \`dir\` taken from the merge-base commit before every spawn (token {wrapper_dir}; see verify run), on both sides, also when the PR changed it; it must load nothing from outside dir, and data it reads by relative path from the cwd is not protected.
                  ci_evidence is not used (why wrapper_files_changed) when a wrapper file differs between the merge-base and HEAD: the local run reports it.
                  A1 protects against changes made through the cwd and the snapshot and against accidental damage; against malicious code with the same uid only the shipped hull (spec 043, feature 047) protects. Any same-uid finding without isolation belongs to the hull (spec 043, feature 047). KNOWN ISSUE (accepted 2026-12-08): a process that outlives its command (setsid, double fork) could find a later export of the same user and swap the wrapper in the race between creating it and the exec (narrow: a random path, milliseconds); the wrapper must bind its own files read-only or contain processes (PID namespace, cgroup kill). The shipped hull (spec 043, feature 047) is the remedy.
                  ${OUTER_SANDBOX_HELP}
                  A special .a1 state (a symlinked .a1, an .a1 that is a submodule, or a non-ASCII or case-variant name under .a1) on either side
                  blocks every merge-check as fidelity_config_changed / probes_config_changed even when it is unchanged between base and head;
                  a config_change disposition for the reported fingerprint clears it, except the linked states described below.
                  A guarded file (.a1/fidelity.json, .a1/live-probes.yaml) that is a symlink or gitlink in the PR head blocks as change linked_file even
                  when unchanged, and NO disposition clears it (the fingerprint names the link, not the target): make it a regular file. A link only on the base side is an ordinary change. The same holds when the PR head makes .a1 itself a symlink or a submodule: it blocks as symlink / submodule and NO disposition clears it (a base-side state alone stays clearable). A name variant that is a symlink or gitlink, more than 20000 variants, and an unreadable tree or attribute set (missing objects: fetch them and run again) are not clearable either.`;

module.exports = { MERGE_CHECK_HELP };
