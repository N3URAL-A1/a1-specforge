'use strict';

// Help text of the `metrics` group and `fix validate-postmortem` (spec 018). Kept out of help.cjs (size).
const METRICS_HELP = `  a1-tools fix write-suggestion <agent-name> --kind <check|lesson> [--no-check-reason <t>] [--title <t>]
                  [--body-file <path>|--body <text>] [--source-postmortem <path>] [--skill <name>]
                  Spec 035. --kind is required: check = a proposed mechanical check, lesson = prose rule
                  (needs a non-blank --no-check-reason). Writes nothing and exits 1 on a bad kind or reason.
                  Prints pending_in_dir {check, lesson}: only pending suggestions (a file without status counts as pending);
                  a suggestion without kind counts as lesson. --no-check-reason with --kind check warns and is ignored.
  a1-tools fix count-postmortems-since --since <ISO-timestamp>
                  Prints count, since, files and a remedy breakdown {backed, none, headless, unclassified, share};
                  headless = the subset of none written by the a1-intent executor, still awaiting manual classification;
                  postmortems without remedy_kind (legacy) or with unreadable frontmatter are unclassified.
  a1-tools fix validate-postmortem <file> [<file>...]
                  Spec 018-pipeline-metrics. Checks the postmortem keys found_by and should_have_caught.
                  Prints "<file>: legacy|valid|invalid <reason>" per file. legacy = neither key (old files
                  are fine). Allowed values: found_by in {user, post-merge-ci, production, unknown,
                  registered gate ID, reviewer:<agent>}; should_have_caught in {none, unknown, registered
                  gate ID, reviewer:<agent>}; only [A-Za-z0-9:._-]. fix init-postmortem takes the same
                  values as --found-by / --should-have-caught (default unknown) and writes nothing on a bad one.
                  Spec 035: fix init-postmortem also requires --remedy-kind <lint|ci|test|gate|guard|none>,
                  --remedy-target <text> (required unless none; gate: registered ID or new:<id>) and
                  --remedy-reason <text> (required for none); it exits 1 and writes nothing without them,
                  whatever --date says. validate-postmortem reports a file with remedy_kind by the same
                  rules; a file without it is legacy when dated before the cutoff, invalid on or after it.
                  Exit 0 legacy or valid / 1 invalid / 2 unreadable file.
  a1-tools metrics escaped --project <slug> [--last <N>] [--json] [--group-by should-have-caught]
                  [--fail-above <n>]
                  Spec 018. Counts escaped BLOCKER postmortems (severity blocker, found_by user /
                  post-merge-ci / production, should_have_caught a gate or reviewer) dated inside the span
                  of the last N finished runs (N default 10; done specs + fixed fix reports). Prints
                  runs, escaped, the evidence list and the unknown/legacy count. Vault from A1_VAULT_ROOT.
                  Exit 0 (a report) / 1 --fail-above breach (escaped > n) or usage error / 2 vault absent or I/O error.
  a1-tools metrics cost [--project <slug>] [--last <N>] [--json]
                  Spec 018. Sums the "Cost: N tokens" line of each project/<slug>/phases/*/VERIFICATION.md
                  and of each fixed fix report. Prints one row per run, the total, coverage r/t (p%) and
                  the unreported runs. Without --project: every project in the vault.
                  --last N keeps the newest N phases AND the newest N fixes (up to 2N runs), by date.
                  Exit 0 / 1 usage error / 2 vault absent or I/O error.
  a1-tools metrics phase-time [--repo <path>] [--scope <scope>] [--last <N>] [--json] [--include-unscoped] [--baseline --verify-report <file> --merge-report <file> --host-context <file> --host-label <label> [--force]]
                  Spec 027. Sums the measured duration_ms per scope and gate from two sources: live
                  (<repo>/.a1/phases/*/gate-log.jsonl) and store (pattern/a1-learnings/_runs/<project>.jsonl,
                  written by run record). A record without duration_ms is counted in no_duration, never as 0.
                  A scope that the store holds is shown from live with also_in_store and left out of the totals.
                  Prints the pr-merge-check ci_evidence_why counts (unknown = record without the field).
                  --baseline writes <repo>/.a1/phases/027-lean-pipeline/BASELINE.json from two existing verify run
                  reports (head-only, and with --base), a host-context JSON file and a host label. The file
                  host-context holds exactly {verify_head_only, merge_check_long_path}, each {load5_start,
                  load5_end, cpus, host_busy, checks}. A second write needs --force. No run is started.
                  Exit 0 / 1 usage error or refused baseline input / 2 unreadable repo or refused write path.`;

module.exports = { METRICS_HELP };
