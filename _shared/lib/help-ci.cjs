'use strict';

// Help text of the `ci` group (spec 036-ci-cost-guard). Kept out of help.cjs.
const CI_HELP = `  a1-tools ci audit [--repo-root <abs>] [--json] [--fail-on error|warn] [--phase <scope>]
                  Spec 036-ci-cost-guard. Audits .github/workflows/*.yml and
                  *.yaml (non-recursive) against 14 cost rules (CI-000..CI-013):
                  double runs on push + pull_request, no cancelling concurrency
                  group, heavy jobs without docs-only skip or draft gate, no
                  timeout-minutes, and more. Offline; the audit reads files only
                  and spawns no process (a1-tools logs the gate with git in the
                  cwd repo). Default root: the git top-level of the cwd.
                  --repo-root must be an absolute path to an existing directory.
                  --json prints {status, repo_root, files, findings, counts}.
                  --fail-on warn also fails on warnings (default: error).
                  --phase <scope> names the gate-log scope (a1-checklist,
                  a1-new-project, a1-pr-review pass it).
                  A finding is waived in the workflow file itself:
                  "# ci-audit-waive: <IDs> reason: <text of 10+ characters>".
                  Exit: 0 no unwaived finding at or above --fail-on / 1 at least
                  one / 2 usage, unknown flag, hostile value or internal error.
                  Rules, severities and waiver syntax: _shared/ci-cost-guard.md.
  a1-tools ci template [--default-branch <name>] [--write <path>]
                  Renders the reference workflow (_shared/templates/ci/
                  ci.yml.template) with the default branch filled in (default
                  main; letters, digits, . _ / - only). Without --write the
                  render goes to stdout. With --write it creates <path> and
                  never overwrites. Exit: 0 / 1 --write target exists / 2 usage
                  or bad branch name. The render audits clean (CI-012 warning).
  a1-tools ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...
                  Before a docs-only CI skip: reports per path whether anything
                  in the tracked tree reads it (read / unread, with up to 5
                  readers as file:line). unread is necessary evidence for a skip,
                  not proof. Globs: * (not across /), ** (across /), ? only.
                  Exit: 0 all unread / 1 at least one read / 2 usage error, not a
                  git work tree, or internal error.`;

module.exports = { CI_HELP };
