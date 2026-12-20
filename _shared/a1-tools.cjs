#!/usr/bin/env node
/**
 * a1-tools.cjs — shared deterministic file-ops helper for a1-* skills.
 *
 * Subcommand hierarchy:
 *
 *   a1-tools spec next-number <project-slug>
 *       → JSON { project, next, padded, dir }
 *
 *   a1-tools spec update-status <spec-path> <new-status> [flags]
 *       Flags:
 *         --wave-plan-path <path>         set frontmatter wave_plan_path
 *         --verify-failures-file <path>   replace verify_failures with JSON array from file
 *         --clear-verify-failures         set verify_failures to []
 *       → JSON { spec_path, status, phase_history, wave_plan_path, verify_failures }
 *
 *   a1-tools spec list <project-slug> [--status=<s>]
 *       → JSON { project, count, specs: [...] }
 *
 *   a1-tools fix next-suffix <project-slug> <YYYY-MM-DD>
 *       → JSON { project, date, suffix, padded, dir }
 *         suffix is "" for first bug of day, "-2" / "-3" for follow-ups.
 *
 *   a1-tools fix update-status <bug-path> <new-status> [flags]
 *       Flags:
 *         --recommended-code-agent <name>  set frontmatter recommended_code_agent
 *         --fix-commit <hash>              set frontmatter fix_commit
 *         --verify-result <text>           set frontmatter verify_result (string)
 *         --duplicate-of <path>            set frontmatter duplicate_of
 *       → JSON { bug_path, status, phase_history, ...changed }
 *
 *   a1-tools fix list <project-slug> [--status=<s>] [--severity=<s>]
 *       → JSON { project, count, bugs: [...] }
 *
 *   a1-tools fix find-duplicates <project-slug> <symptom-keywords...>
 *       → JSON { project, window_days: 30, matches: [...] }
 *         grep over project/<slug>/fixes/*.md within 30 days, case-insensitive.
 *
 *   a1-tools fix integrity-check [--agents-dir <abs>] [--skills-dir <abs>]
 *       → JSON { status: "ok"|"mismatch"|"bootstrapped", mismatches: [], files_checked }
 *         On first run: bootstraps pattern/a1-learnings/_canonical/agents.lock.json from current state.
 *         On subsequent runs: compares SHA256 hashes. status="mismatch" means skill STOPS.
 *
 *   a1-tools fix init-postmortem <bug-slug> <project-slug> [flags]
 *       Flags: --date --severity --root-cause-class --terminal-status --one-line-learning
 *              --fix-wave-count --diagnosis-rounds --phase-friction --quak-regression
 *              --fix-required-test-first --found-by --should-have-caught
 *              --remedy-kind --remedy-target --remedy-reason (spec 035, required)
 *       → JSON { path, project, bug_slug, date, filename }
 *         Creates project/<project>/postmortems/<date>-<bug-slug>.md with YAML frontmatter.
 *         --found-by / --should-have-caught (spec 018) default to "unknown" and are validated
 *         before any file is written (charset, closed set, registered gate ID, reviewer:<agent>).
 *
 *   a1-tools fix validate-postmortem <file> [<file>...]
 *       → one line per file: "<file>: legacy|valid|invalid <reason>" (plain text)
 *         legacy = neither found_by nor should_have_caught. Exit 0 legacy/valid, 1 invalid, 2 unreadable.
 *
 *   a1-tools metrics escaped --project <slug> [--last <N>] [--json] [--group-by should-have-caught]
 *                            [--fail-above <n>]
 *       Escaped-BLOCKER count over the last N runs (spec 018). Report: exit 0 unless --fail-above.
 *
 *   a1-tools metrics cost [--project <slug>] [--last <N>] [--json]
 *       Token total per phase VERIFICATION.md and fixed fix report, with unreported runs (spec 018).
 *
 *   a1-tools probe run --project <dir> [--phase <scope>] [--wait <seconds>] [--json]
 *       Live probes from <dir>/.a1/live-probes.yaml (spec 020). Exit 0 pass or no_probes / 1 fail / 2 usage or hostile file.
 *
 *   a1-tools dashboard build [<slug> | --slug <slug>] [--json]
 *       One read-only overview note, <vault>/project/<slug>/dashboard.md (spec 021). Exit 0 written or skipped on a non-writer host / 1 usage / 2 unsafe path, slug mismatch, no vault root, foreign note, write failure.
 *
 *   a1-tools profile resolve|set|ears-check|nfr-inject|threat-model-check|simulate-roles|simulate-check|trigger-check ...
 *       SpecForge folded into a1 as an opt-in `kritis` profile (spec 006): fail-closed profile
 *       resolution/persistence, EARS check, NIS2/KRITIS NFR injection, STRIDE threat-model check,
 *       stakeholder simulation, trigger-collision check. See `a1-tools --help` for the full
 *       per-subcommand contract. Wave 1: all eight subcommands are stubs in six modules (exit 2,
 *       `profile <sub>: not_implemented`); Waves 2-7 replace them one at a time.
 *
 *   a1-tools fix count-postmortems-since --since <ISO-timestamp>
 *       → JSON { count, since, files: [...] }
 *         Counts postmortem files in project/<slug>/postmortems/ modified after the given timestamp.
 *
 *   a1-tools fix update-promote-state [--at <ISO-timestamp>]
 *       → JSON { last_promote_at, path }
 *         Writes pattern/a1-learnings/_state/last_promote.json with promote timestamp.
 *
 *   a1-tools fix write-suggestion <agent-name> --kind <check|lesson> [--no-check-reason <t>]
 *                                              [--title <t>] [--body-file <path>|--body <text>]
 *                                              [--source-postmortem <path>] [--skill <name>]
 *       → JSON { path, agent, title, date, filename, kind, pending_in_dir: { check, lesson } } (pending only)
 *         Creates pattern/a1-learnings/lessons/<agent>/_suggestions/<date>-<slug>.md. NEVER writes _active.md.
 *
 *   a1-tools analyze next-slot <project-slug> <focus> [--date YYYY-MM-DD]
 *       → JSON { project, focus, date, suffix, filename, path, dir }
 *
 *   a1-tools analyze init <project-slug> <focus> [flags]
 *       Flags: --project-path <abs> --date <YYYY-MM-DD> --title <text>
 *       → JSON { path, project, focus, status }
 *         Creates analyses/<date>-<focus>[-N].md with status=scoped.
 *
 *   a1-tools analyze update-status <analysis-path> <new-status> [--phase-data <json>]
 *       phase-data is merged into frontmatter based on target status:
 *         discovered → fills `discover` from object
 *         analyzed   → fills `agents_dispatched` from .agents_dispatched[]
 *         synthesized → fills `findings_count` from .findings_count
 *         reported   → fills `suggested_next` from .suggested_next[]
 *       → JSON { analysis_path, status, phase_history, ... }
 *
 *   a1-tools analyze discover <project-path>
 *       → JSON { tech_stack[], loc, file_count, last_commit, branch, commit_count_30d }
 *
 *   a1-tools analyze add-finding <analysis-path> <severity> <category> <location> <description> [--recommendation <text>]
 *       severity: BLOCKER | MAJOR | MINOR
 *       → JSON { analysis_path, finding_id, total_findings }
 *
 *   a1-tools analyze add-findings <analysis-path> --json <file|->
 *       batch mode: JSON array of {severity, category, location, description, recommendation?}
 *       '-' reads from stdin. Single atomic write, no shell-quoting pitfalls.
 *       → JSON { analysis_path, finding_ids[], added, total_findings }
 *
 *   a1-tools analyze list <project-slug> [--status=<s>] [--focus=<s>]
 *       → JSON { project, count, analyses: [...] }
 *
 *   a1-tools constitution init <project-slug> [--title <text>]
 *       → JSON { path, project, status, version }
 *
 *   a1-tools constitution discover <project-slug> [--project-path <abs>]
 *       → JSON { project, project_path, claudemd_present, claudemd_excerpt,
 *                repo_constitution_present, global_rules: [...],
 *                has_link_to_constitution }
 *
 *   a1-tools constitution update-status <constitution-path> <new-status>
 *       → JSON { constitution_path, status, version, phase_history, last_written_at }
 *
 *   a1-tools constitution set-body <constitution-path> --body-file <path>
 *       → JSON { constitution_path, body_bytes }
 *
 *   a1-tools constitution next-version <project-slug>
 *       → JSON { project, next, history_dir }
 *
 *   a1-tools constitution archive-current <project-slug> [--date YYYY-MM-DD]
 *       → JSON { project, snapshot, new_version }
 *         Copies current constitution.md to history/YYYY-MM-DD-vN.md,
 *         increments version in live file.
 *
 *   a1-tools constitution write-mirror <project-slug> --repo-root <abs>
 *       → JSON { project, mirror_path, bytes, version }
 *         Writes stripped-down mirror to <repo-root>/constitution.md atomically.
 *
 *   a1-tools constitution link-claudemd <project-slug> --repo-root <abs>
 *       → JSON { project, claudemd_path, action: 'appended' | 'updated' }
 *         Idempotent: managed block delimited by HTML comment markers.
 *
 *   a1-tools constitution list [--status=<s>]
 *       → JSON { count, constitutions: [...] }
 *
 *   a1-tools schema-check run --migrations <dir> [--tables t1,t2]
 *                             [--trigger-pattern 'audit|log'] [--json]
 *       Deterministic schema pre-gate (audit trigger, RLS, FK type match).
 *       Owns exit code: 0 pass, 1 findings, 2 error.
 *
 *   a1-tools schema-check parse --migrations <dir> [--json]
 *       → JSON schema model { files, tables, triggers, rls, skippedStatements }
 *         Debug mode for the bounded SQL parser (see supported subset in HELP).
 *
 *   a1-tools cost run --project ~/.claude/projects/<project-dir> [--since ISO] [--until ISO] [--json]
 *       Token spend aggregation per session (+ sub-agent logs), dedup by
 *       message.id. Contract: _shared/cost-format-notes.md.
 *       Owns exit code: 0 ok, 2 error.
 *
 *   a1-tools realpath-check run --diff-base <git-ref> [--project <dir>]
 *                               [--evidence <file>] [--real-markers <pattern>] [--json]
 *       Gate 0.7 — kills the mock-test blind spot. Greps the wave diff for
 *       real-backend surfaces (SQL / RLS / external HTTP) and, if any are
 *       present, requires a test-evidence file proving each category ran
 *       against the real backend (non-mock output + real-execution marker).
 *       Owns exit code: 0 pass (no surfaces or all proven), 1 lacking proof,
 *       2 bad args / no git.
 *
 *   a1-tools check reservations --claim <type>:<value> --by <spec-id> [--file <path>]
 *   a1-tools check reservations --list [--file <path>]
 *       P7 cross-run coordination registry (.a1/reservations.json). Claim a
 *       migration number / route / etc. for a spec. Claiming a value already
 *       held by ANOTHER spec → exit 1 (holder info). Same spec re-claim → exit 0
 *       (idempotent). Atomic tmp+rename write.
 *
 * Learning store root: repo-local ".a1/learnings/" by default; env
 * A1_VAULT_ROOT overrides this to point at an external vault (e.g. Obsidian).
 * All writes are atomic: read → modify → write to <path>.tmp.<pid> → rename.
 *
 * Exit codes: 0 success, 1 user/usage error, 2 internal error.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { emitExit } = require(path.join(__dirname, 'lib', 'emit-exit.cjs'));

// Spec 011 FR-041 — intent child mode. Runs before any other module loads and
// before any subcommand code: in a child of `intent run` only the action's
// allowlisted subcommands with in-project paths pass, else exit 77. Outside
// child mode it returns without effect.
require(path.join(__dirname, 'lib', 'intent-child.cjs')).guardDispatch(process.argv.slice(2));

// ---------- valid status sets (lib/status-constants.cjs) ----------
const {
  SPEC_STATUSES, BUG_STATUSES, BUG_SEVERITIES,
  ANALYSIS_STATUSES, ANALYSIS_FOCUSES, ANALYSIS_SEVERITIES,
  CONSTITUTION_STATUSES,
  RECONCILE_STATUSES, RECONCILE_SCOPE_MODES, RECONCILE_DRIFT_CLASSES,
  MODERNIZE_STATUSES, MODERNIZE_MODES, MODERNIZE_PROPOSAL_DECISIONS, MODERNIZE_WAVE_STATUSES,
} = require(path.join(__dirname, 'lib', 'status-constants.cjs'));

// ---------- core I/O, frontmatter parsing, flag parsing (lib/io.cjs) ----------
const {
  vaultRoot,
  resolveVaultPath,
  parseFrontmatter,
  serializeScalar,
  detectKeyOrder,
  serializeFrontmatter,
  readMd,
  writeMdAtomic,
  nowIso,
  writeTextAtomic,
  parseScalarToken,
  parseNestedFrontmatter,
  serializeNestedFrontmatter,
  writeNestedMdAtomic,
  parseFlags,
  fail,
} = require(path.join(__dirname, 'lib', 'io.cjs'));

// ---------- reservations lock machinery + transactional writes (lib/locks.cjs) ----------
const {
  writeJsonAtomic,
  acquireReservationsLock,
  releaseReservationsLock,
  exitWithLock,
  failWithLock,
  reservationsFile,
  loadReservations,
  isLockStale,
  isPidDead,
  sleepSyncMs,
  writeAllOrNothing,
} = require(path.join(__dirname, 'lib', 'locks.cjs'));

// ---------- safe git exec (argv-array, no shell) + metachar guard (lib/git-safe.cjs) ----------
const { gitSafe, assertNoShellMetachar } = require(path.join(__dirname, 'lib', 'git-safe.cjs'));


// ---------- product command group (lib/product.cjs, lazily required below) ----------


// ---------- spec group (lib/spec.cjs) ----------
const {
  appendPhaseHistory,
  cmdSpecInit,
  cmdSpecNextNumber,
  cmdSpecUpdateStatus,
  cmdSpecSetSize,
  cmdSpecList,
} = require(path.join(__dirname, 'lib', 'spec.cjs'));

// ---------- fix group (lib/fix.cjs) ----------
const {
  cmdFixNextSuffix,
  cmdFixUpdateStatus,
  cmdFixList,
  cmdFixFindDuplicates,
  cmdFixIntegrityCheck,
  cmdFixInitPostmortem,
  cmdFixValidatePostmortem,
  cmdFixCountPostmortemsSince,
  cmdFixUpdatePromoteState,
  cmdFixWriteSuggestion,
} = require(path.join(__dirname, 'lib', 'fix.cjs'));

// ---------- analyze group (lib/analyze.cjs) ----------
const {
  cmdAnalyzeNextSlot,
  cmdAnalyzeInit,
  cmdAnalyzeUpdateStatus,
  cmdAnalyzeDiscover,
  cmdAnalyzeAddFinding,
  cmdAnalyzeAddFindings,
  cmdAnalyzeList,
} = require(path.join(__dirname, 'lib', 'analyze.cjs'));

// ---------- constitution group (lib/constitution.cjs) ----------
const {
  cmdConstitutionInit,
  cmdConstitutionDiscover,
  cmdConstitutionUpdateStatus,
  cmdConstitutionSetBody,
  cmdConstitutionNextVersion,
  cmdConstitutionArchiveCurrent,
  cmdConstitutionWriteMirror,
  cmdConstitutionLinkClaudemd,
  cmdConstitutionList,
} = require(path.join(__dirname, 'lib', 'constitution.cjs'));

// ---------- checklist group (lib/checklist.cjs) ----------
const { cmdChecklistRun, cmdChecklistList } = require(path.join(__dirname, 'lib', 'checklist.cjs'));

// ---------- worktree group (lib/worktree.cjs) ----------
const {
  cmdWorktreePrepare,
  cmdWorktreeEnter,
  cmdWorktreeStatus,
  cmdWorktreeExit,
  cmdWorktreeList,
  cmdWorktreeGc,
  cmdWorktreeAdopt,
  cmdWorktreeReconcile,
} = require(path.join(__dirname, 'lib', 'worktree.cjs'));

// ---------- pr group (lib/pr.cjs) ----------
const {
  cmdPrListHandoff,
  cmdPrMarkStatus,
  cmdPrMarkPrOpen,
  cmdPrFindingsSummary,
} = require(path.join(__dirname, 'lib', 'pr.cjs'));

// ---------- modernize group (lib/modernize.cjs) ----------
const {
  cmdModernizeNextSlot,
  cmdModernizeInit,
  cmdModernizeUpdateStatus,
  cmdModernizeDiscoverStack,
  cmdModernizeAddProposal,
  cmdModernizeApproveProposal,
  cmdModernizeAddWave,
  cmdModernizeSnapshotBehavior,
  cmdModernizeStartWave,
  cmdModernizeCompleteWave,
  cmdModernizeVerifyParity,
  cmdModernizePublishNotion,
  cmdModernizeList,
} = require(path.join(__dirname, 'lib', 'modernize.cjs'));

// ---------- reconcile group (lib/reconcile.cjs) ----------
const {
  cmdReconcileNextSlot,
  cmdReconcileInit,
  cmdReconcileParseSpec,
  cmdReconcileUpdateStatus,
  cmdReconcileAddDrift,
  cmdReconcileList,
} = require(path.join(__dirname, 'lib', 'reconcile.cjs'));

// ---------- schema-check group (lib/schema-check.cjs) ----------
const { cmdSchemaCheckParse, cmdSchemaCheckRun } = require(path.join(__dirname, 'lib', 'schema-check.cjs'));

// ---------- cost group (lib/cost.cjs) ----------
const { cmdCostRun } = require(path.join(__dirname, 'lib', 'cost.cjs'));

// ---------- realpath-check group (lib/realpath-check.cjs) ----------
const { cmdRealpathCheckRun } = require(path.join(__dirname, 'lib', 'realpath-check.cjs'));

// ---------- check-reservations group (lib/check-reservations.cjs) ----------
const { cmdCheckReservations } = require(path.join(__dirname, 'lib', 'check-reservations.cjs'));

// ---------- check group ----------
// `check run` retired in M13 — the spec↔plan consistency gate lives in
// `checklist run --only 9,10,11` (lib/checklist.cjs reuses lib/check.cjs
// primitives). Only `check reservations` remains in this group.

// ---------- code-scope group (lib/code-scope.cjs) ----------
const {
  cmdCodeScopeClaim,
  cmdCodeScopeStage,
  cmdCodeScopeRelease,
  cmdCodeScopeList,
  cmdCodeScopeCheck,
} = require(path.join(__dirname, 'lib', 'code-scope.cjs'));

const { usage, HELP } = require(path.join(__dirname, 'lib', 'help.cjs'));
const { cmdPhantomCheck, cmdPhantomListTasks } = require(path.join(__dirname, 'lib', 'phantom.cjs'));

const { cmdPackValidate, cmdPackImport, cmdPackExport } = require(path.join(__dirname, 'lib', 'pack.cjs'));

// ---------- learnings group (lib/learnings.cjs) ----------
const { cmdLearningsCountSinceWatermark, cmdLearningsRoots } = require(path.join(__dirname, 'lib', 'learnings.cjs'));

// ---------- retro group (lib/retro-validate.cjs) ----------
// Spec 007-retro-gate-id-validator, Wave 2.
const { cmdRetroValidate } = require(path.join(__dirname, 'lib', 'retro-validate.cjs'));

// ---------- workflow group (lib/workflow-lint.cjs) ----------
// Spec 007-retro-gate-id-validator, Wave 3.
const { cmdWorkflowLint } = require(path.join(__dirname, 'lib', 'workflow-lint.cjs'));
const { installGateLog } = require(path.join(__dirname, 'lib', 'gate-log.cjs'));

/** The registry this CLI ships with; unreadable means no gate log, never a crash. */
function readRegistryText() {
  try {
    return fs.readFileSync(path.join(__dirname, 'gates-registry.md'), 'utf8');
  } catch (_e) {
    return '';
  }
}

function main() {
  // Spec 017 Wave 2 (FR-008): a subcommand named in a registry `invoke` cell
  // gets `--phase <scope>` stripped and one gate-log line appended at exit.
  const argv = installGateLog(process.argv.slice(2), readRegistryText());
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    // The help text can exceed a pipe buffer (64 KiB): emitExit exits only after stdout drained.
    return emitExit(0, `${HELP}\n`, '');
  }
  const [group, sub, ...rest] = argv;
  let result;
  try {
    if (group === 'spec') {
      if (sub === 'next-number') result = cmdSpecNextNumber(rest);
      else if (sub === 'init') result = cmdSpecInit(rest);
      else if (sub === 'update-status') result = cmdSpecUpdateStatus(rest);
      else if (sub === 'set-size') result = cmdSpecSetSize(rest);
      else if (sub === 'list') result = cmdSpecList(rest);
      else usage(`unknown spec subcommand: ${sub}`);
    } else if (group === 'fix') {
      if (sub === 'next-suffix') result = cmdFixNextSuffix(rest);
      else if (sub === 'update-status') result = cmdFixUpdateStatus(rest);
      else if (sub === 'list') result = cmdFixList(rest);
      else if (sub === 'find-duplicates') result = cmdFixFindDuplicates(rest);
      else if (sub === 'integrity-check') result = cmdFixIntegrityCheck(rest);
      else if (sub === 'init-postmortem') result = cmdFixInitPostmortem(rest);
      else if (sub === 'validate-postmortem') {
        cmdFixValidatePostmortem(rest); // spec 018: owns its exit code and plain-text stdout
        return;
      }
      else if (sub === 'count-postmortems-since') result = cmdFixCountPostmortemsSince(rest);
      else if (sub === 'update-promote-state') result = cmdFixUpdatePromoteState(rest);
      else if (sub === 'write-suggestion') result = cmdFixWriteSuggestion(rest);
      else if (sub === 'class-sweep') {
        require(path.join(__dirname, 'lib', 'fix-class-sweep.cjs')).cmdFixClassSweep(sub, rest);
        return; // unreachable — the command exits itself
      }
      else usage(`unknown fix subcommand: ${sub}`);
    } else if (group === 'analyze') {
      if (sub === 'next-slot') result = cmdAnalyzeNextSlot(rest);
      else if (sub === 'init') result = cmdAnalyzeInit(rest);
      else if (sub === 'update-status') result = cmdAnalyzeUpdateStatus(rest);
      else if (sub === 'discover') result = cmdAnalyzeDiscover(rest);
      else if (sub === 'add-finding') result = cmdAnalyzeAddFinding(rest);
      else if (sub === 'add-findings') result = cmdAnalyzeAddFindings(rest);
      else if (sub === 'list') result = cmdAnalyzeList(rest);
      else usage(`unknown analyze subcommand: ${sub}`);
    } else if (group === 'check') {
      // `check reservations` is an independent subcommand (owns exit 0/1).
      if (sub === 'reservations') {
        cmdCheckReservations(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      }
      usage(
        `unknown check subcommand: ${sub} (the spec↔plan gate moved to "checklist run <slug>/<feature> --only 9,10,11" in M13)`
      );
    } else if (group === 'code-scope') {
      // code-scope claim/check own their exit code (0/1) and JSON output.
      if (sub === 'claim') {
        cmdCodeScopeClaim(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'check') {
        cmdCodeScopeCheck(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'stage') {
        cmdCodeScopeStage(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'release') {
        cmdCodeScopeRelease(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'list') {
        cmdCodeScopeList(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else {
        usage(`unknown code-scope subcommand: ${sub}`);
      }
    } else if (group === 'realpath-check') {
      if (sub === 'run') {
        // owns its own exit code (0 pass / 1 findings / 2 error) and stdout
        cmdRealpathCheckRun(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown realpath-check subcommand: ${sub}`);
    } else if (group === 'lane-split') {
      if (sub === 'check') {
        // Lazy require — only paid when `lane-split ...` is actually invoked.
        const { cmdLaneSplitCheck } = require(path.join(__dirname, 'lib', 'lane-split.cjs'));
        // owns its own exit code (0 pass / 1 blockers / 2 error) and stdout
        cmdLaneSplitCheck(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown lane-split subcommand: ${sub}`);
    } else if (group === 'review') {
      // review-round-limit gate (a1-evolve 2026-12-03): owns its exit code (0 / 1 owner decision / 2 usage).
      if (sub === 'round') { require(path.join(__dirname, 'lib', 'review-round.cjs')).cmdReviewRound(rest); return; }
      // review-sweep gate (spec 057): the class sweep of a fix round; `--check` is the exit-code test the workflow uses.
      if (sub === 'sweep') { require(path.join(__dirname, 'lib', 'review-sweep.cjs')).cmdReviewSweep(rest); return; }
      // Review-Verlauf block of the PR body (spec 057): read-only over the trusted chain, no gate-log line; see review-verlauf-cli.cjs.
      if (sub === 'verlauf') { require(path.join(__dirname, 'lib', 'review-verlauf-cli.cjs')).cmdReviewVerlauf(rest); return; }
      return emitExit(2, '', `review: unknown subcommand: ${sub || '(none)'}\nusage: a1-tools review round|sweep|verlauf --kind plan|pr ... --phase <scope>\n`);
    } else if (group === 'plan') {
      if (sub === 'depth-check') {
        // Lazy require — only paid when `plan depth-check ...` is actually invoked.
        const { cmdPlanDepthCheck } = require(path.join(__dirname, 'lib', 'depth-pass.cjs'));
        // owns its own exit code (0 pass / 1 finding / 2 usage error) and stdout
        cmdPlanDepthCheck(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      }
      if (sub === 'major-coverage') {
        // plan-major-coverage gate (spec 036): owns its exit code (0 covered / 1 uncovered ids / 2 usage or hostile input).
        require(path.join(__dirname, 'lib', 'major-coverage.cjs')).cmdPlanMajorCoverage(rest);
        return;
      }
      // Usage errors are exit 2 (usage() exits 1, the "finding" branch of a gate).
      return emitExit(2, '', `plan: unknown subcommand: ${sub || '(none)'}\nusage: a1-tools plan depth-check --plan <path/to/PLAN.md>\n       a1-tools plan major-coverage --plan <path/to/PLAN.md> --audit <path/to/AUDIT.md>\n`);
    } else if (group === 'checklist') {
      if (sub === 'run') {
        // checklist run owns its own exit code (0/1/2) and report format.
        require(path.join(__dirname, 'lib', 'reuse-hash.cjs')).checklistRunWithReuse(rest, cmdChecklistRun);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'list') {
        result = cmdChecklistList(rest);
      } else {
        usage(`unknown checklist subcommand: ${sub}`);
      }
    } else if (group === 'constitution') {
      if (sub === 'init') result = cmdConstitutionInit(rest);
      else if (sub === 'discover') result = cmdConstitutionDiscover(rest);
      else if (sub === 'update-status') result = cmdConstitutionUpdateStatus(rest);
      else if (sub === 'set-body') result = cmdConstitutionSetBody(rest);
      else if (sub === 'next-version') result = cmdConstitutionNextVersion(rest);
      else if (sub === 'archive-current') result = cmdConstitutionArchiveCurrent(rest);
      else if (sub === 'write-mirror') result = cmdConstitutionWriteMirror(rest);
      else if (sub === 'link-claudemd') result = cmdConstitutionLinkClaudemd(rest);
      else if (sub === 'list') result = cmdConstitutionList(rest);
      else usage(`unknown constitution subcommand: ${sub}`);
    } else if (group === 'worktree') {
      if (sub === 'prepare') result = cmdWorktreePrepare(rest);
      else if (sub === 'enter') result = cmdWorktreeEnter(rest);
      else if (sub === 'status') result = cmdWorktreeStatus(rest);
      else if (sub === 'exit') result = cmdWorktreeExit(rest);
      else if (sub === 'list') result = cmdWorktreeList(rest);
      else if (sub === 'gc') result = cmdWorktreeGc(rest);
      else if (sub === 'adopt') result = cmdWorktreeAdopt(rest);
      else if (sub === 'reconcile') result = cmdWorktreeReconcile(rest);
      else usage(`unknown worktree subcommand: ${sub}`);
    } else if (group === 'pr') {
      if (sub === 'list-handoff') result = cmdPrListHandoff(rest);
      else if (sub === 'mark-status') result = cmdPrMarkStatus(rest);
      else if (sub === 'mark-pr-open') result = cmdPrMarkPrOpen(rest);
      else if (sub === 'findings-summary') result = cmdPrFindingsSummary(rest);
      else if (sub === 'merge-check') {
        require(path.join(__dirname, 'lib', 'pr-merge-check.cjs')).cmdPrMergeCheck(sub, rest);
        return; // unreachable — the command exits itself
      }
      else if (sub === 'review-record' || sub === 'review-evidence') { require(path.join(__dirname, 'lib', 'pr-review-record.cjs')).cmdPrReview(sub, rest); return; }
      else if (sub === 'findings') { require(path.join(__dirname, 'lib', 'pr-findings.cjs')).cmdPrFindings(rest); return; }
      else if (sub === 'branch-delete') { require(path.join(__dirname, 'lib', 'pr-branch-delete.cjs')).cmdPrBranchDelete(rest); return; }
      else if (sub === 'lane') { require(path.join(__dirname, 'lib', 'pr-lane.cjs')).cmdPrLane(rest); return; }
      else usage(`unknown pr subcommand: ${sub}`);
    } else if (group === 'phantom') {
      if (sub === 'check') {
        // owns its own exit code and stdout (json or human)
        cmdPhantomCheck(rest);
        return; // unreachable
      } else if (sub === 'list-tasks') {
        result = cmdPhantomListTasks(rest);
      } else {
        usage(`unknown phantom subcommand: ${sub}`);
      }
    } else if (group === 'reconcile') {
      if (sub === 'next-slot') result = cmdReconcileNextSlot(rest);
      else if (sub === 'init') result = cmdReconcileInit(rest);
      else if (sub === 'parse-spec') result = cmdReconcileParseSpec(rest);
      else if (sub === 'update-status') result = cmdReconcileUpdateStatus(rest);
      else if (sub === 'add-drift') result = cmdReconcileAddDrift(rest);
      else if (sub === 'list') result = cmdReconcileList(rest);
      else usage(`unknown reconcile subcommand: ${sub}`);
    } else if (group === 'modernize') {
      if (sub === 'next-slot') result = cmdModernizeNextSlot(rest);
      else if (sub === 'init') result = cmdModernizeInit(rest);
      else if (sub === 'update-status') result = cmdModernizeUpdateStatus(rest);
      else if (sub === 'discover-stack') result = cmdModernizeDiscoverStack(rest);
      else if (sub === 'add-proposal') result = cmdModernizeAddProposal(rest);
      else if (sub === 'approve-proposal') result = cmdModernizeApproveProposal(rest);
      else if (sub === 'add-wave') result = cmdModernizeAddWave(rest);
      else if (sub === 'snapshot-behavior') result = cmdModernizeSnapshotBehavior(rest);
      else if (sub === 'start-wave') result = cmdModernizeStartWave(rest);
      else if (sub === 'complete-wave') result = cmdModernizeCompleteWave(rest);
      else if (sub === 'verify-parity') result = cmdModernizeVerifyParity(rest);
      else if (sub === 'publish-notion') result = cmdModernizePublishNotion(rest);
      else if (sub === 'list') result = cmdModernizeList(rest);
      else usage(`unknown modernize subcommand: ${sub}`);
    } else if (group === 'schema-check') {
      if (sub === 'parse') result = cmdSchemaCheckParse(rest);
      else if (sub === 'run') {
        // owns its own exit code (0 pass / 1 findings / 2 error) and stdout
        cmdSchemaCheckRun(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown schema-check subcommand: ${sub}`);
    } else if (group === 'cost') {
      if (sub === 'run') {
        // owns its own exit code (0 ok / 2 error) and stdout (table or json)
        cmdCostRun(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown cost subcommand: ${sub}`);
    } else if (group === 'product') {
      // Lazy require — only paid when `product ...` is actually invoked.
      const product = require(path.join(__dirname, 'lib', 'product.cjs'));
      // product status/stage own their exit code (0/1) and JSON output.
      if (sub === 'status') {
        product.cmdProductStatus(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'stage') {
        product.cmdProductStage(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'cancel') {
        product.cmdProductCancel(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'edit') {
        product.cmdProductEdit(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'markers') {
        product.cmdProductMarkers(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'changelog') {
        product.cmdProductChangelog(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'init') {
        product.cmdProductInit(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'add-milestone') {
        product.cmdProductAddMilestone(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'add-feature') {
        product.cmdProductAddFeature(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'feature-init') {
        product.cmdProductFeatureInit(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'vision-init') {
        product.cmdProductVisionInit(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'vision-touch') {
        product.cmdProductVisionTouch(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'audit-publish') {
        product.cmdProductAuditPublish(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'audit-set') {
        product.cmdProductAuditSet(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'audit-mirror') {
        product.cmdProductAuditMirror(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'import') {
        product.cmdProductImport(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'merge-regen') {
        require('./lib/product-merge-regen.cjs').cmdProductMergeRegen(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'validate') {
        product.cmdProductValidate(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else {
        usage(`unknown product subcommand: ${sub}`);
      }
    } else if (group === 'pack') {
      // pack subcommands own their exit codes (0/1/2) and stdout.
      if (sub === 'validate') {
        cmdPackValidate(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'import') {
        cmdPackImport(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'export') {
        cmdPackExport(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown pack subcommand: ${sub}`);
    } else if (group === 'quick') {
      // Lazy require — only paid when `quick ...` is actually invoked.
      const quick = require(path.join(__dirname, 'lib', 'quick.cjs'));
      // quick eligibility owns its own exit code (0 eligible / 1 not
      // eligible) and JSON output (spec 004-xs-quick-lane, Wave 1).
      if (sub === 'eligibility') {
        quick.cmdQuickEligibility(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'stats') {
        // quick stats owns its own exit code (always 0 — a report, not a
        // gate) and JSON output (spec 004-xs-quick-lane, Wave 5, FR-018).
        quick.cmdQuickStats(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else {
        usage(`unknown quick subcommand: ${sub}`);
      }
    } else if (group === 'learnings') {
      if (sub === 'count-since-watermark') {
        // owns its own exit code (0 ok / 2 malformed watermark field / 3
        // watermark source missing/unreadable) and JSON stdout
        cmdLearningsCountSinceWatermark(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'roots') {
        // owns its own exit code (0 roots found / 3 nothing resolved) and JSON
        // stdout — a1-evolve's collect phase asks instead of hardcoding a path.
        cmdLearningsRoots(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown learnings subcommand: ${sub}`);
    } else if (group === 'retro') {
      if (sub === 'validate') {
        // owns its own exit code (0 all registered / 1 drift-or-unknown /
        // 2 usage-or-unreadable-or-malformed) and JSON stdout — spec
        // 007-retro-gate-id-validator, Wave 2.
        cmdRetroValidate(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else usage(`unknown retro subcommand: ${sub}`);
    } else if (group === 'workflow') {
      if (sub === 'lint') {
        // owns its own exit code (0 clean / 1 finding / 2 usage-or-hostile-root)
        // and JSON stdout — spec 007-retro-gate-id-validator, Wave 3.
        cmdWorkflowLint(rest);
        return; // the command emits its result and sets the exit code itself (emitExit)
      } else if (sub === 'budget') { require(path.join(__dirname, 'lib', 'workflow-budget.cjs')).cmdWorkflowBudget(rest); return;
      } else usage(`unknown workflow subcommand: ${sub}`);
    } else if (group === 'gates') {
      // Spec 017-enforced-self-checks, Wave 1: lib/gates-cli.cjs owns the
      // group's dispatch and every exit code (0 / 1 / 2). Lazy require.
      require(path.join(__dirname, 'lib', 'gates-cli.cjs')).cmdGates(sub, rest);
      return; // the command emits its result and sets the exit code itself (emitExit)
    } else if (group === 'ci') {
      // Spec 036-ci-cost-guard, Wave 1: lib/ci-cli.cjs owns the group's dispatch (audit, template,
      // docs-paths) and every exit code (0 / 1 / 2). Lazy require.
      require(path.join(__dirname, 'lib', 'ci-cli.cjs')).cmdCi(sub, rest);
      return; // the command emits its result and sets the exit code itself (emitExit)
    } else if (group === 'verify') {
      // Spec 017 Wave 2: fail-closed stub (exit 2); wave 3 builds run/check.
      require(path.join(__dirname, 'lib', 'verify-cli.cjs')).cmdVerify(sub, rest);
      return;
    } else if (group === 'test-fidelity') {
      require(path.join(__dirname, 'lib', 'test-fidelity.cjs')).cmdTestFidelity(sub, rest); // wave 4
      return;
    } else if (group === 'disposition') {
      require(path.join(__dirname, 'lib', 'disposition.cjs')).cmdDisposition(sub, rest); // wave 8
      return;
    } else if (group === 'xprov') {
      // Spec 009-cross-provider-review-gate, Wave 1 — the facade's ONLY edit
      // for that spec. lib/xprov.cjs owns the full dispatch table; every
      // subcommand owns its exit code (0 pass / 1 fail with stdout JSON
      // `reason` / 2 usage or not-yet-implemented, no stdout JSON). Lazy
      // require: unrelated commands never load the adapter modules.
      const { cmdXprov } = require(path.join(__dirname, 'lib', 'xprov.cjs'));
      cmdXprov(sub, rest);
      return; // the command emits its result and sets the exit code itself (emitExit)
    } else if (group === 'owner') {
      // Spec 040-owner-questions-via-oskar — the facade's ONLY edit for that spec. lib/owner-cli.cjs pre-registers
      // all subcommands; each owns its exit code via process.exitCode (0 ok / 2 usage or not_implemented, others per
      // command). Lazy require.
      require(path.join(__dirname, 'lib', 'owner-cli.cjs')).run(sub, rest);
      return;
    } else if (group === 'vault') {
      // Spec 010-vault-cockpit-contract, Wave 1 — the facade's ONLY edits for
      // that spec are this branch and the next. lib/vault-cli.cjs owns both
      // dispatch tables; later waves add one line THERE, never here. Lazy
      // require: unrelated commands never load the vault modules.
      result = require(path.join(__dirname, 'lib', 'vault-cli.cjs')).dispatchVault(sub, rest);
    } else if (group === 'schema') {
      result = require(path.join(__dirname, 'lib', 'vault-cli.cjs')).dispatchSchema(sub, rest);
    } else if (group === 'intent') {
      // Spec 011-intent-queue-consumer, Wave 1 — the facade's ONLY edit for
      // that spec. lib/intent-cli.cjs pre-registers all 13 subcommands; each
      // owns its exit code (0 ok / 1 invalid, stdout JSON / 2 usage or not
      // implemented yet) via process.exitCode. Lazy require.
      require(path.join(__dirname, 'lib', 'intent-cli.cjs')).run(sub, rest);
      return;
    } else if (group === 'metrics') {
      // Spec 018-pipeline-metrics, Wave 1: lib/metrics.cjs routes escaped / cost and
      // owns every exit code (0 / 1 / 2). Lazy require.
      require(path.join(__dirname, 'lib', 'metrics.cjs')).cmdMetrics(sub, rest);
      return;
    } else if (group === 'run') { require(path.join(__dirname, 'lib', 'run-record.cjs')).cmdRun(sub, rest); return;
    } else if (group === 'wave') { require(path.join(__dirname, 'lib', 'wave.cjs')).cmdWave(sub, rest); return;
    } else if (group === 'feature') { require(path.join(__dirname, 'lib', 'feature.cjs')).cmdFeature(sub, rest); return;
    } else if (group === 'probe') {
      // Spec 020-live-probes, Wave 1: lib/probe.cjs owns `probe run` and every exit code (0 / 1 / 2). Lazy
      // require: the network module is loaded only after the probe file parsed.
      require(path.join(__dirname, 'lib', 'probe.cjs')).cmdProbe(sub, rest);
      return;
    } else if (group === 'dashboard') {
      // Spec 021-dashboard, Wave 1: lib/dashboard.cjs owns `dashboard build` and every exit code (0 / 1 / 2). Lazy require.
      require(path.join(__dirname, 'lib', 'dashboard.cjs')).cmdDashboard(sub, rest);
      return;
    } else if (group === 'profile') {
      // Spec 006-specforge-kritis-profile, Wave 1: lib/profile.cjs owns the `profile`
      // dispatch table (resolve, set, ears-check, nfr-inject, threat-model-check,
      // simulate-roles, simulate-check, trigger-check) and every exit code (0 / 1 / 2).
      // All eight subcommands are still stubs, carried by six modules (Waves 2-7 replace them one at a
      // time). Lazy require: a call to one subcommand never loads another's module.
      require(path.join(__dirname, 'lib', 'profile.cjs')).cmdProfile(sub, rest);
      return;
    } else if (group === 'git') {
      // Spec 011 Wave 6 (FR-048): git for the intent child only, through a
      // fixed grammar and hardened options; exit 2 outside child mode.
      require(path.join(__dirname, 'lib', 'intent-git.cjs')).cmdGit(sub, rest);
      return;
    } else {
      usage(`unknown command group: ${group} (expected "spec", "fix", "analyze", "check", "checklist", "constitution", "worktree", "pr", "phantom", "reconcile", "modernize", "schema-check", "cost", "pack", "product", "quick", "learnings", "retro", "workflow", "gates", "ci", "verify", "test-fidelity", "disposition", "intent", "owner", "metrics", "run", "probe", "dashboard", "profile", "git", "wave", "feature", "review", or "realpath-check"). fix supports: next-suffix, update-status, list, find-duplicates, integrity-check, init-postmortem, validate-postmortem, count-postmortems-since, update-promote-state, write-suggestion. Spec 018 adds: fix validate-postmortem, metrics escaped, metrics cost. Spec 020 adds: probe run. Spec 021 adds: dashboard build. Spec 006 adds: profile resolve, profile set, profile ears-check, profile nfr-inject, profile threat-model-check, profile simulate-roles, profile simulate-check, profile trigger-check. Spec 027 adds: run record, metrics phase-time. Spec 027 slice 4 adds: pr review-record, pr review-evidence, wave next-check, wave checks, feature plan-steps, feature close. Spec 027 slice 5 adds: workflow budget, xprov --help <topic>, feature close --issues`);
    }
  } catch (e) {
    // Input-validation errors (e.g. path-traversal guard) are user errors,
    // not internal faults — same exit 2, honest prefix.
    const prefix = e && e.code === 'A1_INPUT' ? 'error' : 'internal error';
    emitExit(2, '', `${prefix}: ${e.message}\n` + (process.env.A1_DEBUG ? `${e.stack}\n` : ''));
    return;
  }
  emitExit(0, JSON.stringify(result, null, 2) + '\n');
}

main();
