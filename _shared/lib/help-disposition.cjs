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
                  the verdict: merge-check reads HEAD. A retired entry is refused (error retired, nothing written; its audit trail stays as it was).
                  Exit 0 / 1 unknown fingerprint (exact match only) or retired entry / 2 usage.
  a1-tools disposition retire <fingerprint> --reason <text> --by <who> [--project <dir>]
                  Spec 045-stale-dispositions FR-002. Marks one entry retired (retired_at, retired_by, retired_reason, written
                  right after \`by\`). Never deletes an entry: the file gains three lines and loses none, so the history stays in git.
                  A retired entry clears nothing and blocks nothing in merge-check, verify, test-fidelity and class-sweep (in merge-check only an
                  entry that already existed at the merge-base: one created and retired on the branch still counts), and it
                  cannot be added again under the same fingerprint. Needs no second reviewer. Exit 0 retired / 1 refused (JSON
                  \`error\` on stdout: not_found, already_retired) / 2 usage or invalid store.
  a1-tools disposition stale [--base <ref>] [--project <dir>]
                  Spec 045 FR-010. Read-only report (no lock, no write, no .a1 directory): one JSON line with every not-retired
                  entry as stale | live | unevaluated plus a reason, and a summary. stale = proven unneeded (no finding at HEAD for a
                  fidelity entry; no config change since the merge-base with --base, default origin/main, for fidelity-config and
                  probes-config; for verify-config only when the trees of the merge-base and HEAD are identical); live = the finding
                  or change is still there (for verify-config: the entry matches the config change fingerprint of merge-base..HEAD);
                  unevaluated = not provable (dirty tracked file, scan limit, scan_failed when a tree or attribute set cannot be read,
                  unresolved base, verify-config with differing trees and another fingerprint: needs_verify_run, class_sweep,
                  skip_increase, link_not_clearable when the guarded file or .a1 is a symlink, gitlink or submodule in HEAD, a name variant is linked, or more than 20000 variants exist). Never writes, not even .git/index. It never retires anything: retire is
                  a separate call. Exit 0 report / 2 usage or invalid store.
  a1-tools disposition fingerprint --kind config_change [--base <ref>] [--project <dir>]
                  Read-only, no suite runs, no git status, no filter, no lazy fetch: one JSON line with the fingerprint of the .a1/verify.json
                  change between the merge-base and the committed HEAD, chosen by the same functions as the suite run of \`pr merge-check\`
                  (config_changed.fingerprint): {ok, kind, file, base_ref, merge_base, head, changed, fields, fingerprint, inputs, dirty,
                  dirty_files}. --base (default origin/main) must be the PR's base branch: the fingerprint covers the head content and does
                  not bind the base. The reviewer runs the command himself and reads the diff merge_base..head of inputs[]. The value is
                  the one of the local suite run: with ci_evidence merge-check may report no config change.
                  When the merge-base or the head takes its commands from the detection (package.json scripts, pytest files), the value also binds
                  the detected commands of both trees (fields holds autodetect, inputs[] names package.json and the pytest files). This applies
                  only when .a1/verify.json itself changed; approvals of such a change recorded before this rule no longer match and must be
                  reviewed again.
                  No change: changed false, fingerprint null. dirty true (with a hint): a file of inputs[] differs from HEAD in the index
                  or in its raw bytes (autocrlf or a clean filter can cause that too) and the value covers the committed state only.
                  Only this fingerprint: suite_removed, fidelity-config and probes-config come with the full merge-check report; a
                  wrapper_files fingerprint is reported by merge-check before the first spawn.
                  Exit 0 with a report; exit 2 on usage, a --project that is not the top level of its work tree, an unresolved base,
                  a missing object (partial clone) or a config merge-check would refuse.`;

module.exports = { DISPOSITION_HELP };
