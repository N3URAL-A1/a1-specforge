'use strict';

const fs = require('fs');
const path = require('path');

const { BUG_STATUSES, BUG_SEVERITIES } = require('./status-constants.cjs');
const { usage } = require('./help.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { runIntegrityCheck, runRefresh, isRefreshCall, dirFlagsValid, printedJson, exitCodeFor, stderrNotes, refreshesOfRun } = require('./fix-integrity.cjs');
const {
  vaultRoot,
  peekVaultRoot,
  resolveVaultPath,
  parseFlags,
  readMd,
  writeMdAtomic,
  nowIso,
  fail,
  projectsPath,
  assertSafeSegment,
  serializeScalar,
} = require('./io.cjs');
const { appendPhaseHistory } = require('./spec.cjs');
const { validateFieldValue, validateFiles, validateRemedy } = require('./postmortem-fields.cjs');

// ---------- fix subcommands ----------

function cmdFixNextSuffix(args) {
  const projectSlug = args[0];
  const date = args[1];
  if (!projectSlug || !date) {
    usage('fix next-suffix requires <project-slug> <YYYY-MM-DD>');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    usage(`invalid date "${date}", expected YYYY-MM-DD`);
  }
  const dir = projectsPath(projectSlug, 'fixes');
  let used = new Set(); // suffixes used today, "" + "-2" + "-3" ...
  if (fs.existsSync(dir)) {
    const re = new RegExp(`^${date}-.+?(-(\\d+))?\\.md$`);
    for (const entry of fs.readdirSync(dir)) {
      const m = entry.match(re);
      if (m) {
        used.add(m[2] ? parseInt(m[2], 10) : 1);
      }
    }
  }
  // first bug of day → no suffix; second → -2; third → -3 ...
  let n = 1;
  while (used.has(n)) n++;
  const suffix = n === 1 ? '' : `-${n}`;
  return {
    project: projectSlug,
    date,
    suffix,
    padded: suffix,
    dir,
  };
}

function cmdFixUpdateStatus(args) {
  const bugPathInput = args[0];
  const newStatus = args[1];
  if (!bugPathInput || !newStatus) {
    usage('fix update-status requires <bug-path> <new-status>');
  }
  if (!BUG_STATUSES.has(newStatus)) {
    usage(
      `invalid bug status "${newStatus}". valid: ${[...BUG_STATUSES].join(', ')}`
    );
  }
  const flags = parseFlags(args.slice(2), {
    'recommended-code-agent': 'value',
    'fix-commit': 'value',
    'verify-result': 'value',
    'duplicate-of': 'value',
    project: 'value',
    'enforced-since': 'value',
    'diff-base': 'value',
  });
  const bugPath = resolveVaultPath(bugPathInput);
  if (!fs.existsSync(bugPath)) fail(`bug file not found: ${bugPath}`);
  const { fm, body } = readMd(bugPath);
  // Spec 017 FR-027/FR-030: class_query must be valid; `fixed` also needs a clean class sweep.
  const gate = require('./fix-class-sweep.cjs').statusGate(fm, newStatus, bugPath, flags);
  if (gate) {
    fs.writeSync(1, `${JSON.stringify(gate.body, null, 2)}\n`);
    process.exit(gate.exit);
  }
  fm.status = newStatus;

  // Phase mapping for bug lifecycle.
  const PHASE_MAP = {
    reported: 'report',
    diagnosed: 'diagnose',
    fixing: 'fix-start',
    fixed: 'verify',
    'cant-reproduce': 'cant-reproduce',
    'wont-fix': 'wont-fix',
    duplicate: 'duplicate',
    cancelled: 'cancelled',
  };
  const phase = PHASE_MAP[newStatus];
  if (phase) appendPhaseHistory(fm, phase);

  if (flags['recommended-code-agent'] !== undefined) {
    fm.recommended_code_agent = flags['recommended-code-agent'];
  }
  if (flags['fix-commit'] !== undefined) {
    fm.fix_commit = flags['fix-commit'];
  }
  if (flags['verify-result'] !== undefined) {
    fm.verify_result = flags['verify-result'];
  }
  if (flags['duplicate-of'] !== undefined) {
    fm.duplicate_of = flags['duplicate-of'];
  }

  writeMdAtomic(bugPath, fm, body);
  return {
    bug_path: bugPath,
    status: fm.status,
    phase_history: fm.phase_history,
    recommended_code_agent: fm.recommended_code_agent ?? null,
    fix_commit: fm.fix_commit ?? null,
    verify_result: fm.verify_result ?? null,
    duplicate_of: fm.duplicate_of ?? null,
  };
}

function cmdFixList(args) {
  const projectSlug = args[0];
  if (!projectSlug) usage('fix list requires <project-slug>');
  const flags = parseFlags(args.slice(1), {
    status: 'value',
    severity: 'value',
  });
  const dir = projectsPath(projectSlug, 'fixes');
  if (!fs.existsSync(dir)) {
    return { project: projectSlug, count: 0, bugs: [] };
  }
  const bugs = [];
  for (const entry of fs.readdirSync(dir).sort()) {
    if (!entry.match(/^\d{4}-\d{2}-\d{2}-.+\.md$/)) continue;
    const full = path.join(dir, entry);
    let status = 'unknown';
    let severity = 'unknown';
    let title = entry;
    try {
      const { fm } = readMd(full);
      status = fm.status || 'unknown';
      severity = fm.severity || 'unknown';
      title = fm.title || entry;
    } catch (_e) {
      // ignore
    }
    if (flags.status && status !== flags.status) continue;
    if (flags.severity && severity !== flags.severity) continue;
    bugs.push({ file: entry, path: full, status, severity, title });
  }
  return { project: projectSlug, count: bugs.length, bugs };
}

function cmdFixFindDuplicates(args) {
  const projectSlug = args[0];
  if (!projectSlug) {
    usage('fix find-duplicates requires <project-slug> <symptom-keywords...>');
  }
  const keywords = args.slice(1).filter((s) => s && s.length >= 3);
  if (keywords.length === 0) {
    usage('fix find-duplicates requires at least one keyword (>=3 chars)');
  }
  const dir = projectsPath(projectSlug, 'fixes');
  if (!fs.existsSync(dir)) {
    return { project: projectSlug, window_days: 30, matches: [] };
  }
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const matches = [];
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.match(/^\d{4}-\d{2}-\d{2}-.+\.md$/)) continue;
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoff) continue;
    let content = '';
    try {
      content = fs.readFileSync(full, 'utf8').toLowerCase();
    } catch (_e) {
      continue;
    }
    const hits = keywords.filter((k) => content.includes(k.toLowerCase()));
    if (hits.length > 0) {
      let title = entry;
      let status = 'unknown';
      try {
        const { fm } = readMd(full);
        title = fm.title || entry;
        status = fm.status || 'unknown';
      } catch (_e) {}
      matches.push({
        file: entry,
        path: full,
        title,
        status,
        keyword_hits: hits,
        hit_count: hits.length,
      });
    }
  }
  matches.sort((a, b) => b.hit_count - a.hit_count);
  return { project: projectSlug, window_days: 30, matches };
}

// ---------- fix learning-loop subcommands ----------

// Layout (7-Typen-IA der Vault, seit 2026-09-07): Postmortems liegen beim Projekt
// unter project/<slug>/postmortems/, alles Lern-Maschinerie (Lock, Promote-State,
// Lesson-Suggestions) unter pattern/a1-learnings/. Kein wiki/-Top-Level mehr.
function postmortemsDir(projectSlug) {
  // projectsPath() runs every segment through assertSafeSegment: a slug with a
  // separator or `..` exits 2 instead of joining its way out of the vault.
  if (projectSlug) return projectsPath(projectSlug, 'postmortems');
  return path.join(vaultRoot(), 'project');
}

function learningsMachineryDir(...segments) {
  return path.join(vaultRoot(), 'pattern', 'a1-learnings', ...segments);
}

// A positional value that becomes a path segment AND lands in frontmatter: a line break would inject keys
// (exit 1), a separator or `..` would leave the vault (assertSafeSegment, exit 2).
function safeSegmentArg(value, label) {
  if (/[\r\n]/.test(String(value))) fail(`${label} must not contain a line break`);
  assertSafeSegment(value, label);
  return value;
}

// A frontmatter scalar that reads back unchanged through the production parser. serializeScalar leaves
// `null`, `~`, `true`, `false` bare, and the reader turns them into non-strings; those are quoted instead.
function roundTripScalar(key, value) {
  const { parseFrontmatter } = require('./io-frontmatter.cjs');
  for (const candidate of [serializeScalar(value), JSON.stringify(value)]) {
    const back = parseFrontmatter(`---\n${key}: ${candidate}\n---\n`).fm[key];
    if (back === value) return candidate;
  }
  return fail(`fix init-postmortem: --${key.replace(/_/g, '-')} ${JSON.stringify(String(value).slice(0, 60))} cannot be written as a frontmatter value`);
}

function lastPromotePath() {
  return learningsMachineryDir('_state', 'last_promote.json');
}

const RETRO_MISSING_HINT = 'write the retro via a1-fix workflows/04-verify.md Step 2b';

/**
 * Spec 028 FR-012: is there a retro entry for this fix in <store>/a1-fix.md? Read-only: the store is
 * looked up with peekVaultRoot (no directory is created, no lock is bootstrapped). Exit 1 when missing.
 */
function fixRetroEntryCheck(fixId) {
  assertSafeSegment(fixId, '--fix-id'); // exit 2 on a separator, "..", NUL or an empty value
  const peek = peekVaultRoot();
  const storeFile = peek ? path.join(peek.root, 'pattern', 'a1-learnings', 'a1-fix.md') : null;
  let text = '';
  try { if (storeFile) text = fs.readFileSync(storeFile, 'utf8'); } catch (_e) { /* no store file: missing */ }
  const present = new RegExp(`(^|[^A-Za-z0-9-])${fixId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9-])`, 'm').test(text); // id with boundaries: a prefix of a longer id is not a match
  const result = {
    fix_id: fixId,
    store_file: storeFile,
    retro_entry: present ? 'present' : 'missing',
    ...(present ? {} : { hint: RETRO_MISSING_HINT }),
  };
  const run = refreshesOfFix(fixId);
  if (run.unusable) return emitRetroFailure(2, { ...result, reason: 'audit_unusable' }, 'the audit file is unusable');
  const unnamed = unnamedRefreshes(run.refreshes, text);
  if (unnamed.length > 0) {
    const lines = unnamed.map((r) => `  - ${printable(r.id)} ${printable(r.file)}`).join('\n');
    const hint = [present ? null : RETRO_MISSING_HINT, `name each refresh in the retro entry under lock_refreshes:\n${lines}`];
    const failed = { ...result, unnamed_refreshes: unnamed, hint: hint.filter(Boolean).join('; ') };
    return emitRetroFailure(1, failed, `${unnamed.length} lock refresh(es) of this run are not named in the retro entry for ${fixId}`);
  }
  if (present) return result;
  return emitRetroFailure(1, result, `no retro entry for ${fixId}. Hint: ${RETRO_MISSING_HINT}`);
}

function emitRetroFailure(code, result, message) {
  emitExit(code, printedJson(result), `fix integrity-check: ${message}\n`);
  return result;
}

// The run scope of `<date>-<bug-slug>` is `fix-<bug-slug>`; an id without a date has none (spec 060).
function refreshesOfFix(fixId) {
  const slug = /^\d{4}-\d{2}-\d{2}-(.+)$/.exec(fixId)?.[1];
  return slug ? refreshesOfRun(`fix-${slug}`) : { unusable: false, refreshes: [] };
}

// Ids and keys come from disk; control characters are shown, never passed through.
const printable = (value) => String(value).replace(/\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}/gu, (c) => `<U+${c.codePointAt(0).toString(16).padStart(4, '0')}>`);

// A refresh is named when one line of the store holds both its id and its entry key.
function unnamedRefreshes(refreshes, text) {
  const lines = text.split('\n');
  return refreshes
    .filter((r) => !lines.some((line) => line.includes(printable(r.id)) && line.includes(printable(r.file))))
    .map(({ id, file }) => ({ id, file }));
}

// spec 060: a refresh (or a refused one) ends with the module's exit code; 3 means recorded
function cmdFixIntegrityRefresh(args) {
  const { code, result, note } = runRefresh({ args });
  emitExit(code, printedJson(result), stderrNotes(result) + (note ? `${note}\n` : ''));
  return result;
}

function cmdFixIntegrityCheck(args) {
  if (isRefreshCall(args)) return cmdFixIntegrityRefresh(args);
  if (!dirFlagsValid(args)) {
    const result = { status: 'usage_error', reason: 'arguments_invalid' };
    emitExit(2, printedJson(result), 'fix integrity-check: --agents-dir and --skills-dir need a value\n');
    return result;
  }
  const flags = parseFlags(args, {
    'agents-dir': 'value',
    'skills-dir': 'value',
    'fix-id': 'value',
  });
  if (flags['fix-id'] !== undefined) return fixRetroEntryCheck(flags['fix-id']);
  // spec 060: a check that does not pass ends with its own exit code, which the gate log records
  const result = runIntegrityCheck({ agentsDir: flags['agents-dir'], skillsDir: flags['skills-dir'] });
  const code = exitCodeFor(result);
  // printed here for every code: the facade's own print would not escape; its later emit is a no-op
  emitExit(code, printedJson(result), stderrNotes(result));
  return result;
}

const REMEDY_KIND_HINT = '(pass --remedy-kind lint|ci|test|gate|guard|none)';
// Spec 035: say which flag is wrong. A missing kind says so (never "undefined"); only kind errors get the
// kind hint; target and reason errors name --remedy-target / --remedy-reason.
function remedyFlagError(r) {
  if (typeof r.kind !== 'string') return `--remedy-kind is missing ${REMEDY_KIND_HINT}`;
  const verdict = validateRemedy(r);
  if (verdict.ok) return null;
  if (verdict.reason.startsWith('remedy_kind ')) return `${verdict.reason} ${REMEDY_KIND_HINT}`;
  return verdict.reason.replace(/remedy_(kind|target|reason)/g, '--remedy-$1');
}
function failOnBadRemedy(r) {
  const message = remedyFlagError(r);
  if (message !== null) fail(`fix init-postmortem: ${message}`);
}

function cmdFixInitPostmortem(args) {
  const flags = parseFlags(args, {
    'date': 'value',
    'severity': 'value',
    'root-cause-class': 'value',
    'terminal-status': 'value',
    'one-line-learning': 'value',
    'fix-wave-count': 'value',
    'diagnosis-rounds': 'value',
    'phase-friction': 'value',
    'quak-regression': 'value',
    'fix-required-test-first': 'value',
    'found-by': 'value',
    'should-have-caught': 'value',
    'remedy-kind': 'value',
    'remedy-target': 'value',
    'remedy-reason': 'value',
  });
  const bugSlug = flags._[0];
  const projectSlug = flags._[1];
  if (!bugSlug || !projectSlug) {
    usage('fix init-postmortem <bug-slug> <project-slug> [flags]');
  }
  safeSegmentArg(bugSlug, 'fix init-postmortem: bug slug');
  safeSegmentArg(projectSlug, 'fix init-postmortem: project slug');
  const date = flags['date'] || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`fix init-postmortem: --date must be YYYY-MM-DD, got ${JSON.stringify(date)}`);
  // Every flag value lands on its own frontmatter line: a line break would
  // inject extra keys, so it is refused rather than escaped.
  for (const [key, value] of Object.entries(flags)) {
    if (key !== '_' && typeof value === 'string' && /[\r\n]/.test(value)) {
      fail(`fix init-postmortem: --${key} must not contain a line break`);
    }
  }
  // Spec 018 FR-002/FR-004: closed-set values, checked before anything is created.
  const foundBy = flags['found-by'] === undefined ? 'unknown' : flags['found-by'];
  const shouldHaveCaught = flags['should-have-caught'] === undefined ? 'unknown' : flags['should-have-caught'];
  for (const [field, value] of [['found_by', foundBy], ['should_have_caught', shouldHaveCaught]]) {
    const verdict = validateFieldValue(field, value);
    if (!verdict.ok) fail(`fix init-postmortem: ${verdict.reason}`);
  }
  // Spec 035 FR-001..FR-004/FR-019: remedy is required for every new postmortem, whatever --date says.
  const remedyKind = flags['remedy-kind'];
  const remedyTarget = flags['remedy-target'];
  const remedyReason = flags['remedy-reason'];
  failOnBadRemedy({ kind: remedyKind, target: remedyTarget, reason: remedyReason });
  if (remedyKind !== 'none' && remedyReason !== undefined) {
    process.stderr.write(`fix init-postmortem: warning: --remedy-reason is ignored for kind ${remedyKind}\n`);
  }
  if (remedyKind === 'none' && remedyTarget !== undefined) {
    process.stderr.write('fix init-postmortem: warning: --remedy-target is ignored for kind none\n');
  }
  const remedyLines = remedyKind === 'none'
    ? `remedy_reason: ${roundTripScalar('remedy_reason', remedyReason)}`
    : `remedy_target: ${roundTripScalar('remedy_target', remedyTarget)}`;
  const remedySection = remedyKind === 'none'
    ? `Kind: none\n\nReason: ${remedyReason}`
    : `Kind: ${remedyKind}\n\nTarget: ${remedyTarget}`;
  const lessonSection = remedyKind === 'none'
    ? '<!-- One concrete, actionable rule that would prevent recurrence -->'
    : `This lesson is replaced by the check proposal in remedy_target: ${remedyTarget}. Build it later via a1-quick or a1-new-feature; the fix run only records it.`;
  const dir = postmortemsDir(projectSlug);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const filename = `${date}-${bugSlug}.md`;
  const filePath = path.join(dir, filename);

  const severity = flags['severity'] || 'major';
  const terminalStatus = flags['terminal-status'] || 'fixed';
  const rootCauseClass = flags['root-cause-class'] || 'unknown';
  const oneLineLearning = flags['one-line-learning'] || '';
  const fixWaveCount = flags['fix-wave-count'] || '1';
  const diagnosisRounds = flags['diagnosis-rounds'] || '1';
  const phaseFriction = flags['phase-friction'] || 'diagnose';
  const quakRegression = flags['quak-regression'] || 'skipped';
  const fixRequiredTestFirst = flags['fix-required-test-first'] || 'false';

  const body = `---
type: postmortem
bug_slug: ${bugSlug}
project: ${projectSlug}
date: ${date}
severity: ${severity}
terminal_status: ${terminalStatus}
root_cause_class: [${rootCauseClass}]
found_by: ${foundBy}
should_have_caught: ${shouldHaveCaught}
remedy_kind: ${remedyKind}
${remedyLines}
fix_wave_count: ${fixWaveCount}
diagnosis_rounds: ${diagnosisRounds}
phase_that_produced_most_friction: ${phaseFriction}
quak_regression: ${quakRegression}
fix_required_test_first: ${fixRequiredTestFirst}
one_line_learning: ${serializeScalar(oneLineLearning)}
created_at: ${nowIso()}
---

# Postmortem: ${bugSlug} (${date})

## Bug Summary

<!-- Short description of what was broken -->

## Timeline

| Time | Event |
|------|-------|
| | Reported |
| | Diagnosed |
| | Fixed (commit ) |
| | Verified |

## Root Cause

<!-- One paragraph: what was the technical cause? -->

## Contributing Factors

<!-- What conditions allowed this bug to exist/survive? -->

## What Went Well

<!-- Diagnosis speed, tooling, team response -->

## What Didn't Go Well

<!-- Where did friction come from? -->

## One-Line Learning

${oneLineLearning}

## Remedy

${remedySection}

## Suggested Lesson (for promote-lessons to evaluate)

${lessonSection}
`;

  fs.writeFileSync(filePath, body, 'utf8');
  return {
    path: filePath,
    project: projectSlug,
    bug_slug: bugSlug,
    date,
    filename,
  };
}

// Spec 018 FR-002/FR-003: plain-text report, owns its exit code (0 / 1 invalid / 2 unreadable)
// through process.exitCode, so stdout drains before the process ends.
function cmdFixValidatePostmortem(args) {
  if (args.length === 0) usage('fix validate-postmortem <file> [<file>...]');
  const { lines, code } = validateFiles(args);
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exitCode = code;
}

// Spec 035 FR-016: remedy breakdown of a postmortem file. Never throws: a file whose
// frontmatter does not parse (or cannot be read) is 'unclassified', like a keyless legacy file.
const { HEADLESS_REMEDY_REASON } = require('./intent-constants.cjs');
const REMEDY_TYPES = new Set(['postmortem', 'bugfix']);
function classifyRemedy(file) {
  let fm;
  try {
    fm = require('./io-frontmatter.cjs').parseFrontmatter(fs.readFileSync(file, 'utf8')).fm || {};
  } catch (_e) {
    return 'unclassified';
  }
  if (fm.type !== undefined && !REMEDY_TYPES.has(String(fm.type))) return 'excluded';
  const kind = fm.remedy_kind;
  if (kind === undefined || kind === null || String(kind).trim() === '') return 'unclassified';
  const one = (v) => (Array.isArray(v) ? v.join(',') : v);
  const verdict = validateRemedy({ kind: one(kind), target: one(fm.remedy_target), reason: one(fm.remedy_reason) });
  if (!verdict.ok) return 'unclassified';
  if (String(kind).trim() !== 'none') return 'backed';
  return String(one(fm.remedy_reason)).trim() === HEADLESS_REMEDY_REASON ? 'headless' : 'none';
}

function summarizeRemedy(classes) {
  const tally = { backed: 0, none: 0, headless: 0, unclassified: 0, excluded: 0 };
  for (const c of classes) tally[c] += 1;
  // headless is a subset of none: the headless writer records a valid none that still awaits classification.
  tally.none += tally.headless;
  const total = tally.backed + tally.none + tally.unclassified;
  const share = total === 0 ? '0 of 0' : `${tally.backed} of ${total} (${Math.round((tally.backed / total) * 100)}%)`;
  return { backed: tally.backed, none: tally.none, headless: tally.headless, unclassified: tally.unclassified, share, excluded: tally.excluded };
}

function cmdFixCountPostmortemsSince(args) {
  const flags = parseFlags(args, { 'since': 'value' });
  const sinceStr = flags['since'] || flags._[0];
  if (!sinceStr) {
    usage('fix count-postmortems-since --since <ISO-timestamp>');
  }
  const sinceMs = new Date(sinceStr).getTime();
  if (isNaN(sinceMs)) usage(`invalid timestamp: ${sinceStr}`);

  const root = postmortemsDir();
  if (!fs.existsSync(root)) return { count: 0, since: sinceStr, remedy: summarizeRemedy([]) };

  let count = 0;
  const found = [];
  const classes = [];
  for (const projectDir of fs.readdirSync(root)) {
    const pDir = path.join(root, projectDir, 'postmortems');
    if (!fs.existsSync(pDir) || !fs.statSync(pDir).isDirectory()) continue;
    for (const entry of fs.readdirSync(pDir)) {
      if (!entry.endsWith('.md')) continue;
      const full = path.join(pDir, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs >= sinceMs) {
          count++;
          found.push(path.join(projectDir, entry));
          classes.push(classifyRemedy(full));
        }
      } catch (_e) {}
    }
  }
  return { count, since: sinceStr, files: found, remedy: summarizeRemedy(classes) };
}

function cmdFixUpdatePromoteState(args) {
  const flags = parseFlags(args, { 'at': 'value' });
  const at = flags['at'] || nowIso();
  const stateDir = learningsMachineryDir('_state');
  if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, { recursive: true });
  const p = lastPromotePath();
  const data = { last_promote_at: at, updated_at: nowIso() };
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
  return { last_promote_at: at, path: p };
}

const SUGGESTION_FRONTMATTER_FLAGS = ['title', 'kind', 'no-check-reason', 'source-postmortem', 'skill'];

function cmdFixWriteSuggestion(args) {
  const flags = parseFlags(args, {
    'title': 'value',
    'body-file': 'value',
    'body': 'value',
    'source-postmortem': 'value',
    'skill': 'value',
    'kind': 'value',
    'no-check-reason': 'value',
  });
  const agentName = flags._[0];
  if (!agentName) usage('fix write-suggestion <agent-name> --kind <check|lesson> [--no-check-reason <t>] [--title <t>] [--body-file <path>|--body <text>] [--source-postmortem <path>] [--skill <name>]');
  // Spec 035 FR-009..FR-011: validate everything before the dir or file is created.
  safeSegmentArg(agentName, 'fix write-suggestion: agent name');
  // Only flags that land in frontmatter are single-line; --body and --body-file are free-form body text.
  for (const key of SUGGESTION_FRONTMATTER_FLAGS) {
    if (typeof flags[key] === 'string' && /[\r\n]/.test(flags[key])) {
      fail(`fix write-suggestion: --${key} must not contain a line break`);
    }
  }
  const kind = flags['kind'];
  if (kind !== 'check' && kind !== 'lesson') {
    fail(`fix write-suggestion: --kind must be check or lesson, got ${kind === undefined ? 'nothing' : JSON.stringify(kind)}`);
  }
  const reason = typeof flags['no-check-reason'] === 'string' ? flags['no-check-reason'].trim() : '';
  if (kind === 'lesson' && reason === '') {
    fail('fix write-suggestion: --kind lesson needs a non-blank --no-check-reason');
  }
  if (kind === 'check' && flags['no-check-reason'] !== undefined) {
    process.stderr.write('fix write-suggestion: warning: --no-check-reason is ignored for kind check\n');
  }
  const title = flags['title'] || 'Untitled suggestion';
  let body = '';
  if (flags['body-file']) {
    body = fs.readFileSync(flags['body-file'], 'utf8');
  } else if (flags['body']) {
    body = flags['body'];
  }
  const date = new Date().toISOString().slice(0, 10);
  const slugTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const filename = `${date}-${slugTitle}.md`;
  const dir = learningsMachineryDir('lessons', agentName, '_suggestions');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, filename);
  const content = `---
type: lesson-suggestion
agent: ${agentName}
title: ${serializeScalar(title)}
status: pending
kind: ${kind}
${kind === 'lesson' ? `no_check_reason: ${serializeScalar(reason)}\n` : ''}date: ${date}
source_postmortem: ${serializeScalar(flags['source-postmortem'] || '')}
skill: ${serializeScalar(flags['skill'] || '')}
created_at: ${nowIso()}
---

# ${title}

${body}
`;
  fs.writeFileSync(filePath, content, 'utf8');
  return { path: filePath, agent: agentName, title, date, filename, kind, pending_in_dir: countSuggestionKinds(dir) };
}

// Spec 035 FR-020: a suggestion without a (known) kind is a pre-merge prose lesson. Never rewritten.
function suggestionKind(fm) {
  return fm && fm.kind === 'check' ? 'check' : 'lesson';
}

// Only pending suggestions count: a file without a `status` key counts as pending (like a missing
// kind counts as lesson); promoted, applied and any other status are skipped.
function countSuggestionKinds(dir) {
  const counts = { check: 0, lesson: 0 };
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith('.md')) continue;
    let fm = {};
    try {
      fm = require('./io-frontmatter.cjs').parseFrontmatter(fs.readFileSync(path.join(dir, entry), 'utf8')).fm || {};
    } catch (_e) {}
    if (fm.status !== undefined && fm.status !== null && String(fm.status).trim() !== 'pending') continue;
    counts[suggestionKind(fm)] += 1;
  }
  return counts;
}

module.exports = {
  cmdFixNextSuffix,
  cmdFixUpdateStatus,
  cmdFixList,
  cmdFixFindDuplicates,
  cmdFixIntegrityCheck,
  runIntegrityCheck,
  cmdFixInitPostmortem,
  cmdFixValidatePostmortem,
  cmdFixCountPostmortemsSince,
  cmdFixUpdatePromoteState,
  cmdFixWriteSuggestion,
};
