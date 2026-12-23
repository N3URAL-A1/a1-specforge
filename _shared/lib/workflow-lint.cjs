'use strict';

const fs = require('fs');
const path = require('path');
const { parseFlags, repoRoot } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');

// ---------------------------------------------------------------------------
// workflow lint — Wave 3 of spec 007-retro-gate-id-validator.
//
// `node a1-tools.cjs workflow lint [--root <path>]` scans every documented
// shell snippet under `<root>/skills/*/workflows/*.md` for a pipeline whose
// STATUS is tested where the PIPELINE'S exit code, not the first command's,
// is what `$?` (or a `||` right-hand side) actually reads. Robert's OQ-004
// decision: a CLI check, not a reviewer checklist item.
//
// THE CONSTRAINT THAT DECIDES WHETHER THIS GUARD IS REAL (measured
// 2026-09-11/12): the live repo has ZERO true positives. The defect this
// guard exists to catch was fixed the same morning it was found
// (01-collect.md), and the one line a naive matcher flags is a `grep -c`
// invocation whose `\|` is an escaped BRE alternation INSIDE a quoted pattern,
// not a shell pipe at all — a FALSE POSITIVE, worse than no guard, because
// such a matcher fires only wrongly. (The `grep -c ... || echo 0` shape is
// also a legitimate value-defaulting idiom where it does follow a real pipe;
// see the honesty note below for how little that predicate currently earns.)
// So the matcher is deliberately built as TWO small predicates, not one regex:
//
//   - isStatusTesting(line): the RIGHT-HAND SIDE of a pipeline's exit status
//     is being inspected — `$?` read on this or the next line, or `|| exit`,
//     `|| abort`, `|| return` directly on the pipeline. This is the
//     swallowed-exit shape: the pipeline's own success/failure is what is
//     being asked about.
//   - isValueDefaulting(line): the `||` right-hand side substitutes a
//     LITERAL VALUE for a command that legitimately exits non-zero on "no
//     match" (`|| echo <literal>`, `|| true`, `|| :`) — no exit status is
//     being tested here, only a value is being defaulted. `grep -c` exiting 1
//     on zero matches is the textbook case.
//
//     HONESTY NOTE (2026-09-12, a1-reinhard-reviewer): this predicate has NO
//     live true positive in this repo, and the line first cited as its
//     motivation — `03-verify.md:140` — does not even reach it. That line's
//     `\|` is grep's escaped alternation INSIDE a quoted pattern, not a shell
//     pipe, so `PARSER_STAGE_RE` never matches it (measured: false). Disabling
//     this predicate entirely leaves the live scan at 0 findings and kills only
//     the synthetic W3 fixture. It is therefore a FORWARD-LOOKING guard, kept
//     because the value-default idiom is common in shell and will appear, not
//     because it currently saves a real line. Same honest framing as the
//     zero-catch disclosure in the registry row.
//
// A pipe is flagged only when it contains a parser stage (python3, `node
// -e`, jq, awk, sed, grep) AND isStatusTesting() matches AND
// isValueDefaulting() does NOT match for the same right-hand side. Scanning
// is restricted to lines inside ```bash fenced blocks — prose describing this
// very bug (01-collect.md line ~20) must stay clean (W5).
//
// Because there is no live true positive, the RED proof for this guard
// cannot come from the repo — it comes from committed fixture snippets under
// `_test-fixtures/a1-workflow-lint/snippets/`, per CONVENTIONS.md's RED-proof
// section (FR-007). The registry row says so explicitly.
//
// Exit codes (documented again in help.cjs, per invariant 7):
//   0  no findings (a clean scan) — see W7 for why `scanned` must ALSO be
//      asserted: a glob typo returns 0 files and would also exit 0.
//   1  at least one finding.
//   2  usage error, or a hostile/unreadable --root value.
//
// Stdout is the JSON machine contract: { root, scanned, vault_sync_checked,
// findings: [...] } (vault-sync-step findings carry {file, rule, reason}).
// All diagnostics go to stderr only.
// ---------------------------------------------------------------------------

const MAX_ROOT_LEN = 4096;

// Parser stages that a pipeline commonly delegates parsing to. A bare `|` with
// no such stage on the right is not what this guard is about (e.g. `foo | bar`
// piping between two arbitrary commands is not a documented parse-then-check
// shape anywhere in this repo today).
const PARSER_STAGE_RE = /\|\s*(?:python3?\b|node\s+-e\b|jq\b|awk\b|sed\b|grep\b)/;

// Value-defaulting predicate: the `||` right-hand side supplies a literal
// value (echo/printf of a literal, `true`, or `:`) rather than testing an
// exit status. Checked BEFORE isStatusTesting() in isSwallowedExitPipe() — if
// it matches, the line is never flagged regardless of what isStatusTesting()
// would also match, because the right-hand side never actually inspects the
// pipeline's status; it substitutes a value for a command (like `grep -c`)
// that legitimately exits non-zero on "no match".
function isValueDefaulting(line) {
  return /\|\|\s*(?:echo\b[^|]*|printf\b[^|]*|true\s*$|:\s*$)/.test(line);
}

// Status-testing predicate: something on this line (or on the assumption that
// the very next line continues the same statement) actually inspects a
// pipeline's exit status. Deliberately broad — `$?` on this/the next line, OR
// ANY `||` right-hand side at all (a bare "pipe with a trailing ||" is the
// NAIVE first-pass matcher this guard starts from, per the wave brief: "a
// naive matcher that flags pipe-on-a-line-with-|| produces exactly one
// finding and it is a false positive"). isValueDefaulting() is what narrows
// this naive matcher down to real catches — it runs FIRST in
// isSwallowedExitPipe() and excludes the `|| echo <literal>` / `|| true` /
// `|| :` shapes that this predicate alone would otherwise treat as a status
// test.
function isStatusTesting(line, nextLine) {
  if (/\$\?/.test(line)) return true;
  if (nextLine !== undefined && /\$\?/.test(nextLine)) return true;
  if (/\|\|/.test(line)) return true;
  return false;
}

// A pipe line is a real finding when it has a parser stage, status-testing
// applies, and value-defaulting does NOT — the two predicates are checked in
// this order so W3 (value-default) and W1/W4 (status-testing) can be killed
// independently by an isolated mutation (see the wave's mutation table).
function isSwallowedExitPipe(line, nextLine) {
  if (!PARSER_STAGE_RE.test(line)) return false;
  if (isValueDefaulting(line)) return false;
  return isStatusTesting(line, nextLine);
}

// Extract [{lineNo, text}] for every line inside a ```bash ... ``` fenced
// block, 1-indexed against the whole file (so reported line numbers are
// directly greppable). Prose outside fences is never returned — this is what
// makes W5 (prose immunity) hold structurally rather than by matcher luck.
function extractBashFenceLines(content) {
  const lines = content.split('\n');
  const out = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!inFence && /^```bash\s*$/.test(trimmed)) {
      inFence = true;
      continue;
    }
    if (inFence && /^```\s*$/.test(trimmed)) {
      inFence = false;
      continue;
    }
    if (inFence) {
      out.push({ lineNo: i + 1, text: lines[i] });
    }
  }
  return out;
}

// Join backslash-continued lines into ONE logical line before matching.
//
// Why this exists: the linter shipped line-local, and a1-victor-verifier proved
// on 2026-09-12 that it therefore did NOT flag the very defect it was built for.
// The real 2026-09-11 snippet spreads the pipeline across three physical lines:
//
//     ROOTS=$(node ... learnings roots \
//             | python3 -c '...') \
//       || { echo "no project roots"; exit 3; }
//
// `| python3` sits on line 2 and `||` on line 3, joined only by continuations,
// so neither `text` nor its immediate `next` ever contained both halves. The
// fixture passed because it had been reconstructed from the plan's prose
// ("$?-after-pipe") instead of taken from git history — a green test over a
// guard that could not fire, which is the exact class this whole spec exists to
// remove. Reported by the verifier, not by any suite.
//
// Line numbers stay those of the FIRST physical line, so findings remain
// greppable. Returns a new array; never mutates its input.
function joinContinuations(fenceLines) {
  const out = [];
  let i = 0;
  while (i < fenceLines.length) {
    let { lineNo, text } = fenceLines[i];
    // A trailing backslash continues onto the next line. Strip the backslash
    // and splice in the follower, repeating while the result still continues.
    while (/\\\s*$/.test(text) && i + 1 < fenceLines.length) {
      text = text.replace(/\\\s*$/, ' ') + fenceLines[i + 1].text.trim();
      i += 1;
    }
    out.push({ lineNo, text });
    i += 1;
  }
  return out;
}

// Scan a single file's fenced-bash lines for swallowed-exit pipes. Returns
// [{file, line, snippet}] — one entry per matching line.
function scanFileForFindings(filePath, content) {
  const fenceLines = joinContinuations(extractBashFenceLines(content));
  const findings = [];
  for (let i = 0; i < fenceLines.length; i++) {
    const { lineNo, text } = fenceLines[i];
    const next = fenceLines[i + 1] ? fenceLines[i + 1].text : undefined;
    if (isSwallowedExitPipe(text, next)) {
      findings.push({ file: filePath, line: lineNo, snippet: text.trim() });
    }
  }
  return findings;
}

// Same glob shape as the facade's own convention (`skills/*/workflows/*.md`)
// but walked natively rather than shelled to `ls -d` — this module has no
// other reason to spawn a subprocess, and a native walk cannot suffer the
// quoting/glob-expansion class of bug this whole feature exists to guard
// against. `scanned` counts files actually read, which is what W7 asserts —
// a glob typo (e.g. singular "workflow") would make this walk find nothing
// and `scanned` would correctly read 0, catching the dead-glob class
// self-applied to this very command.
function listWorkflowFiles(root) {
  const skillsDir = path.join(root, 'skills');
  let skillDirs;
  try {
    skillDirs = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch (_e) {
    return [];
  }
  const files = [];
  for (const entry of skillDirs) {
    if (!entry.isDirectory()) continue;
    const workflowsDir = path.join(skillsDir, entry.name, 'workflows');
    let wfEntries;
    try {
      wfEntries = fs.readdirSync(workflowsDir, { withFileTypes: true });
    } catch (_e) {
      continue;
    }
    for (const wf of wfEntries) {
      if (wf.isFile() && wf.name.endsWith('.md')) {
        files.push(path.join(workflowsDir, wf.name));
      }
    }
  }
  return files;
}


// ---------------------------------------------------------------------------
// Rule `vault-sync-step` — spec 010-vault-cockpit-contract, Wave 4 (FR-008).
//
// The three skill steps that write `.a1/phases/<phase>/` must each call
// `a1-tools.cjs vault sync <slug> --phases` so the vault cockpit sees the
// phase artifacts. The promise is "a phase-writing step without the call
// fails the lint", so the check is a presence test per named file: the file
// must exist under --root AND one line INSIDE a ```bash fence must match
// VAULT_SYNC_CALL_RE. A prose mention of the command does not count — the
// workflow text can describe the step and still have lost the step itself
// (fixture W12 keeps that prose and removes only the fence).
//
// Scope: the rule applies only when --root is an a1 skills tree, i.e. when
// `skills/a1-plan/` or `skills/a1-execute/` exists. The pipeline-exit fixtures
// (W1-W5, W9, W10) scan synthetic roots holding a single fake skill; demanding
// the two files there would turn every one of them red for a reason that
// has nothing to do with what they test. Deleting a whole required file (or
// its fence) inside a real skills tree is still caught — the owning skill
// directory is present. `vault_sync_checked` reports how many files the rule
// examined (2 on a skills tree, 0 otherwise), so a scope check that silently
// matches nothing is visible in the JSON (fixture W11 asserts 2).
// ---------------------------------------------------------------------------

const REQUIRED_VAULT_SYNC_FILES = Object.freeze([
  'skills/a1-plan/workflows/04-audit.md',
  'skills/a1-execute/workflows/03-verify.md',
]);

const VAULT_SYNC_CALL_RE = /a1-tools\.cjs vault sync .* --phases/;

const VAULT_SYNC_SCOPE_DIRS = Object.freeze(['skills/a1-plan', 'skills/a1-execute']);

function isSkillsTree(root) {
  return VAULT_SYNC_SCOPE_DIRS.some((rel) => {
    try {
      return fs.statSync(path.join(root, rel)).isDirectory();
    } catch (_e) {
      return false;
    }
  });
}

function hasVaultSyncFence(content) {
  return extractBashFenceLines(content).some(({ text }) => VAULT_SYNC_CALL_RE.test(text));
}

/**
 * Check every REQUIRED_VAULT_SYNC_FILES entry under root.
 * @param {string} root absolute scan root
 * @returns {{checked: number, findings: Array<{file: string, rule: string, reason: string}>}}
 */
function checkVaultSyncSteps(root) {
  if (!isSkillsTree(root)) return { checked: 0, findings: [] };
  const findings = REQUIRED_VAULT_SYNC_FILES.flatMap((rel) => {
    const file = path.join(root, rel);
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (_e) {
      return [{ file, rule: 'vault-sync-step', reason: 'file missing or unreadable' }];
    }
    if (hasVaultSyncFence(content)) return [];
    return [{ file, rule: 'vault-sync-step', reason: 'no ```bash fence calls a1-tools.cjs vault sync … --phases' }];
  });
  return { checked: REQUIRED_VAULT_SYNC_FILES.length, findings };
}

// Hostile-input guard on --root (CONVENTIONS.md, mandatory for every new CLI
// subcommand). Same shape as retro-validate.cjs's rejectHostilePath: reject
// control-character/NUL/oversized shapes up front, before any fs call
// touches the string, then require the resolved path to be an existing
// DIRECTORY (not "inside a store" — a --root is an opaque path like a retro
// path, not a slug joined into one).
function rejectHostileRoot(raw) {
  if (raw.length > MAX_ROOT_LEN) {
    const err = new Error(`--root too long (${raw.length} chars, max ${MAX_ROOT_LEN})`);
    err.code = 'A1_INPUT';
    throw err;
  }
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    const err = new Error('--root contains a control character');
    err.code = 'A1_INPUT';
    throw err;
  }
}

/**
 * Resolve and validate the scan root from argv. Owns the usage/hostile exits
 * (1 for a bad argument, 2 for an unusable --root) so `cmdWorkflowLint` reads
 * as scan-then-report. Split out 2026-09-12 per the 50-line rule in
 * coding-style.md (a1-reinhard-reviewer NIT).
 * @param {string[]} argv
 * @returns {string} absolute, existing directory
 */
function resolveScanRoot(argv) {
  const flags = parseFlags(argv, { root: 'value' });

  // Reject anything left over. `parseFlags` collects unrecognised tokens in
  // `_` without complaining, and this command takes no positional arguments —
  // so without this check a typo silently changes WHAT IS SCANNED: measured
  // 2026-09-12, `workflow lint --roo /tmp/x` ignored the flag, scanned the
  // real repo's 64 files instead of the intended target, and exited 0. A green
  // run over the wrong input is the same "silently do the wrong thing and
  // report success" class this whole spec exists to remove.
  //
  // CORRECTION (a1-reinhard-reviewer, 2026-09-12): this comment first claimed
  // this was the only command in the facade behaving that way. Measured
  // cleanly, `learnings roots --bogus`, `quick stats --bogus` and
  // `retro validate <file> --bogus` ALL exit 0 — my original measurement used
  // an unquoted `$c` in a shell loop and tested something other than what I
  // thought. The silent-ignore was facade-wide; this command and
  // `retro validate` are now the two that reject leftovers.
  if (flags._.length > 0) {
    process.stderr.write(
      `usage error: workflow lint takes no positional arguments; unrecognised: ${flags._.join(' ')}\n` +
        '  did you mean --root <path>?\n'
    );
    process.exit(1);
  }

  const rootRaw = flags.root || repoRoot();

  try {
    rejectHostileRoot(rootRaw);
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exit(2);
  }

  return path.resolve(process.cwd(), rootRaw);
}

function formatFinding(f) {
  if (f.rule === 'vault-sync-step') {
    return `finding: ${f.file} — vault-sync-step: ${f.reason}`;
  }
  if (f.rule) return `finding: ${f.file}${f.line ? ':' + f.line : ''} — ${f.rule}: ${f.reason}`;
  return `finding: ${f.file}:${f.line} — pipeline exit status swallowed: ${f.snippet}`;
}

/**
 * `workflow lint [--root <path>]` — see module header for the full contract.
 * @param {string[]} argv
 */
function cmdWorkflowLint(argv) {
  const root = resolveScanRoot(argv);

  let stat;
  try {
    stat = fs.statSync(root);
  } catch (_e) {
    process.stderr.write(`error: --root not found: ${root}\n`);
    process.exit(2);
  }
  if (!stat.isDirectory()) {
    process.stderr.write(`error: --root is not a directory: ${root}\n`);
    process.exit(2);
  }

  const files = listWorkflowFiles(root);
  let findings = [];
  for (const file of files) {
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (_e) {
      continue; // unreadable file — skip, do not crash the whole scan
    }
    findings = findings.concat(scanFileForFindings(file, content));
  }

  const vaultSync = checkVaultSyncSteps(root);
  findings = findings.concat(vaultSync.findings);
  const verifyLint = require('./workflow-lint-verify.cjs');
  const verifyScope = verifyLint.checkVerifyScope(root, isSkillsTree, { extractBashFenceLines, joinContinuations });
  const reuseBan = verifyLint.checkReuseBan(root, isSkillsTree);
  const quietHost = verifyLint.checkQuietHostPoll(root, isSkillsTree);
  findings = findings.concat(verifyScope.findings, reuseBan.findings, quietHost.findings);
  const parLint = require('./workflow-lint-parallel.cjs');
  const flowLint = require('./workflow-lint-flow.cjs');
  const early = flowLint.checkEarlyReview(root, isSkillsTree), checkpoint = flowLint.checkWaveCheckpoint(root, isSkillsTree), prConfirm = flowLint.checkPrConfirmation(root, isSkillsTree);
  findings = findings.concat(early.findings, checkpoint.findings, prConfirm.findings);
  const par = parLint.checkParallelGroups(root, isSkillsTree), bg = parLint.checkBackgroundMarkers(root, isSkillsTree);
  findings = findings.concat(par.findings, bg.findings);
  const rp = require('./workflow-lint-read.cjs').checkReadingPath(root, { extractBashFenceLines, VAULT_SYNC_CALL_RE }); findings = findings.concat(rp.findings);
  const bd = require('./workflow-lint-branch.cjs').checkBranchDeleteChained(root, { joinContinuations, listWorkflowFiles }); findings = findings.concat(bd.findings);

  const out = {
    root,
    scanned: files.length,
    vault_sync_checked: vaultSync.checked,
    verify_scope_checked: verifyScope.checked,
    reuse_ban_checked: reuseBan.checked,
    quiet_host_checked: quietHost.checked,
    flow_checked: early.checked + checkpoint.checked + prConfirm.checked,
    parallel_checked: par.checked,
    background_checked: bg.checked,
    reading_path: rp.checked,
    branch_delete_checked: bd.checked,
    findings,
  };
  const err = findings.map((f) => formatFinding(f) + '\n').join('');
  return emitExit(findings.length > 0 ? 1 : 0, JSON.stringify(out) + '\n', err);
}

module.exports = {
  cmdWorkflowLint,
  isStatusTesting,
  isValueDefaulting,
  isSwallowedExitPipe,
  extractBashFenceLines,
  joinContinuations,
  listWorkflowFiles,
  checkVaultSyncSteps,
  REQUIRED_VAULT_SYNC_FILES,
  VAULT_SYNC_CALL_RE,
};
