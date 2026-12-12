'use strict';

// Help text of `disposition add | review | retire | stale` (spec 017 FR-025, spec 045 FR-015). Kept out of help.cjs (size).
const DISPOSITION_HELP = `  a1-tools disposition add --kind <fidelity|skip_increase|class_sweep|config_change>
                  (--fingerprint <fp> | --rule <id> --file <path> [--line <n> | --text <t>])
                  --reason <text> --by <who> [--project <dir>]
                  Spec 017-enforced-self-checks FR-025. Records an entry in .a1/dispositions.json
                  with review: pending. The fingerprint is <rule>:<file>:<16 hex of the
                  whitespace-normalised line>; it clears exactly one rule in one file for one line
                  content. --line reads the line from the file. Rules per kind: fidelity =
                  mock-of-subject | skipped-test | early-return-guard | test-not-in-ci (file-level,
                  no --line); unresolved_ci_match (needs --text <the finding's detail>, so a changed cause resurfaces; prefer a ci_globs entry in .a1/fidelity.json when the runner is only unmodelled); skip_increase = skip-increase (file = verify command id, text =
                  "<base>-><head>" skipped counts); class_sweep = class-sweep; config_change =
                  fidelity-config (file = .a1/fidelity.json) | verify-config (file = .a1/verify.json) | probes-config (file = .a1/live-probes.yaml); the
                  fingerprint is printed by \`pr merge-check\` (fidelity_config_changed, probes_config_changed, suites.config_changed).
                  Exit 0 recorded / 1 duplicate fingerprint / 2 usage or invalid store (empty
                  reason, unknown kind, rule of another kind, glob or ".." in the path).
                  No --skip or --ignore option exists on any check.
  a1-tools disposition review <fingerprint> --verdict <upheld|overturned> --reason <text> --by <who>
                  Records the reviewer's verdict (a1-pr-review, Reinhard). An overturned entry clears
                  nothing. --by is required (exit 2 without it): merge-check refuses a verdict without reviewed_by/reviewed_at and one whose
                  reviewer is the entry's own author (disposition_self_reviewed). Commit and push the file after
                  the verdict: merge-check reads HEAD. Exit 0 / 1 unknown fingerprint (exact match only) / 2 usage.
  a1-tools disposition retire <fingerprint> --reason <text> --by <who> [--project <dir>]
                  Spec 045-stale-dispositions FR-002. Marks one entry retired (retired_at, retired_by, retired_reason, written
                  right after \`by\`). Never deletes an entry: the file gains three lines and loses none, so the history stays in git.
                  A retired entry clears nothing and blocks nothing in merge-check, verify, test-fidelity and class-sweep, and it
                  cannot be added again under the same fingerprint. Needs no second reviewer. Exit 0 retired / 1 refused (JSON
                  \`error\` on stdout: not_found, already_retired) / 2 usage or invalid store.
  a1-tools disposition stale [--base <ref>] [--project <dir>]
                  Spec 045 FR-010. Read-only report (no lock, no write, no .a1 directory): one JSON line with every not-retired
                  entry as stale | live | unevaluated plus a reason, and a summary. stale = proven unneeded (no finding at HEAD for a
                  fidelity entry; no config change since the merge-base with --base, default origin/main, for fidelity-config and
                  probes-config); live = the finding or change is still there; unevaluated = not provable (dirty tracked file,
                  scan limit, unresolved base, verify-config, class_sweep, skip_increase). It never retires anything: retire is
                  a separate call. Exit 0 report / 2 usage or invalid store.`;

module.exports = { DISPOSITION_HELP };
