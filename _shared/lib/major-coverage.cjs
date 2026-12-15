'use strict';

/**
 * major-coverage — deterministic check that every open MAJOR id of an a1-adam-auditor
 * AUDIT.md (`verdict: PASS-WITH-MAJORS`) is covered in the sibling PLAN.md (spec 036).
 *
 * Contract (fail closed):
 *   - AUDIT.md ids are the token `[M<n>]` (bold optional) at the head of a list item (`- **[M1]** …`),
 *     case-sensitive and exact, found only inside the `### MAJOR…` section(s). A cross-reference later in
 *     a finding (`> Fix: same root as [M1]`) is not an id. `### Prior findings` and every other section
 *     are ignored.
 *     The parsed count must equal the frontmatter `majors:`; legacy shapes (`**M-1**`, `MAJOR-1`)
 *     are not parsed and therefore end in a count mismatch (exit 2).
 *   - PLAN.md covers an id only inside a `### Task` block under a `## Wave` heading, or under
 *     `## Known Issues` before its first `###` sub-heading. Fenced code (a fence at any indent, so a
 *     fence inside a list item too) and HTML comments never count. A task block runs to the next
 *     heading of level <= 3.
 *   - Verdict PASS or FAIL: exit 0, status `not_applicable`. Any other verdict value (a typo, other
 *     case) and a repeated frontmatter key (`verdict:`, `majors:`) are inconsistent input: exit 2.
 *
 * Exit codes: 0 = covered / not applicable, 1 = uncovered ids (all listed), 2 = usage or hostile input.
 * stdout is one JSON object `{status, verdict, majors, covered, missing}` (plus `reason` on exit 2).
 */

const fs = require('fs');
const path = require('path');
const { parseFlags } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { resolveVaultPath } = require('./io-roots.cjs');

const USAGE = 'usage: a1-tools plan major-coverage --plan <path/to/PLAN.md> --audit <path/to/AUDIT.md> [--phase <phase>]\n';
const APPLICABLE_VERDICT = 'PASS-WITH-MAJORS';
const NOT_APPLICABLE_VERDICTS = Object.freeze(['PASS', 'FAIL']);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ID_RE = /\[M(\d+)\]/g;
const AUDIT_ID_RE = /^\s*[-*+]\s+(?:\*\*)?\[M(\d+)\]/;

class InputError extends Error {}

/** Strip a UTF-8 BOM and normalise CRLF/CR so the rest sees plain LF text. */
function normalise(text) {
  return text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

/**
 * Tag every line with its fence state and, outside fences, its markdown heading level (0 = none).
 * Fences follow CommonMark: the closing fence uses the same character and is at least as long.
 */
function tagLines(text) {
  const tagged = [];
  let open = null;
  let inComment = false;
  for (const line of text.split('\n')) {
    const m = line.match(/^[ \t]*(`{3,}|~{3,})/);
    if (open === null) {
      const startsInComment = inComment;
      const opens = !startsInComment && m && !(m[1][0] === '`' && line.slice(m[0].length).includes('`'));
      if (opens) open = { ch: m[1][0], len: m[1].length };
      const stripped = opens ? { text: '', inComment } : stripComments(line, inComment);
      inComment = stripped.inComment;
      // A heading counts only on visible text: never on a line that starts inside an HTML comment.
      const h = !opens && !startsInComment && stripped.text.match(/^(#{1,6})[ \t]+(.*)$/);
      tagged.push({ line: stripped.text, fenced: Boolean(opens), level: h ? h[1].length : 0, title: h ? h[2].trim() : '' });
    } else {
      const closes = m && m[1][0] === open.ch && m[1].length >= open.len && line.trim() === m[1];
      tagged.push({ line, fenced: true, level: 0, title: '' });
      if (closes) open = null;
    }
  }
  return tagged;
}

/** Remove HTML comment spans (`<!-- … -->`, also across lines); returns the visible text and the carry-over state. */
function stripComments(line, inComment) {
  let rest = line;
  let text = '';
  let open = inComment;
  while (rest.length > 0) {
    if (open) {
      const end = rest.indexOf('-->');
      if (end < 0) return { text, inComment: true };
      rest = rest.slice(end + 3);
      open = false;
    } else {
      const start = rest.indexOf('<!--');
      if (start < 0) return { text: text + rest, inComment: false };
      text += rest.slice(0, start);
      rest = rest.slice(start + 4);
      open = true;
    }
  }
  return { text, inComment: open };
}

/** Frontmatter scalar map of the leading `---` block (flat `key: value` lines only), plus repeated keys. */
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  const out = {};
  const repeated = [];
  if (!m) return { fm: out, repeated };
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*):[ \t]*(.*)$/);
    if (!kv) continue;
    if (Object.prototype.hasOwnProperty.call(out, kv[1])) repeated.push(kv[1]);
    out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { fm: out, repeated };
}

/** Ids matched on one line, as `M<n>` strings. */
function idsOnLine(line) {
  return [...line.matchAll(ID_RE)].map((m) => `M${m[1]}`);
}

/** Open MAJOR ids of an AUDIT.md body: the list-item head id of lines inside `### MAJOR…` sections, fences skipped. */
function auditMajorIds(tagged) {
  const ids = [];
  let inMajor = false;
  for (const t of tagged) {
    if (!t.fenced && t.level > 0 && t.level <= 3) {
      inMajor = t.level === 3 && /^MAJOR/.test(t.title);
      continue;
    }
    const head = inMajor && !t.fenced && t.line.match(AUDIT_ID_RE);
    if (head) ids.push(`M${head[1]}`);
  }
  return ids;
}

/** Set of ids PLAN.md covers: inside a `### Task` block under `## Wave`, or under `## Known Issues` before its first `###`. */
function planCoveredIds(tagged) {
  const covered = new Set();
  let section = ''; // 'wave' | 'known' | 'known-sub' | ''
  let inTask = false;
  for (const t of tagged) {
    if (!t.fenced && t.level > 0) {
      if (t.level <= 2) {
        section = t.level === 2 && /^wave\b/i.test(t.title) ? 'wave' : (t.level === 2 && /^known issues\b/i.test(t.title) ? 'known' : '');
        inTask = false;
      } else if (t.level === 3) {
        inTask = section === 'wave' && /^task\b/i.test(t.title);
        if (section === 'known') section = 'known-sub';
      }
    }
    if (t.fenced) continue;
    if (section === 'known' || (section === 'wave' && inTask)) idsOnLine(t.line).forEach((id) => covered.add(id));
  }
  return covered;
}

/** Ids that occur more than once, in one pass (linear on hostile input). */
function duplicates(ids) {
  const seen = new Set();
  const dup = new Set();
  for (const id of ids) (seen.has(id) ? dup : seen).add(id);
  return [...dup];
}

/**
 * Pure check. Returns `{exit, report}`; never throws on text content.
 * `exit` is 0, 1 or 2; the report is the JSON object for stdout.
 */
function checkMajorCoverage(planText, auditText) {
  const audit = normalise(String(auditText));
  const { fm, repeated } = frontmatter(audit);
  const verdict = fm.verdict || '';
  const base = { status: 'error', verdict, majors: [], covered: [], missing: [] };
  const fail2 = (reason) => ({ exit: 2, report: { ...base, reason } });
  const dupKeys = repeated.filter((k) => k === 'verdict' || k === 'majors');
  if (dupKeys.length > 0) return fail2(`AUDIT.md frontmatter repeats key(s): ${[...new Set(dupKeys)].join(', ')}`);
  if (verdict === '') return fail2('AUDIT.md has no verdict: frontmatter');
  if (NOT_APPLICABLE_VERDICTS.includes(verdict)) return { exit: 0, report: { ...base, status: 'not_applicable' } };
  if (verdict !== APPLICABLE_VERDICT) return fail2(`unknown verdict: ${verdict} (expected PASS, PASS-WITH-MAJORS or FAIL)`);
  const ids = auditMajorIds(tagLines(audit));
  if (ids.length === 0) return fail2('verdict is PASS-WITH-MAJORS but no [M<n>] id parsed under ### MAJOR');
  const dup = duplicates(ids);
  if (dup.length > 0) return fail2(`duplicate MAJOR id in AUDIT.md: ${dup.join(', ')}`);
  if (!/^\d+$/.test(fm.majors || '') || Number(fm.majors) !== ids.length) {
    return fail2(`majors: ${fm.majors === undefined ? '(absent)' : fm.majors} does not match ${ids.length} parsed id(s)`);
  }
  const covered = planCoveredIds(tagLines(normalise(String(planText))));
  const found = ids.filter((id) => covered.has(id));
  const missing = ids.filter((id) => !covered.has(id));
  return {
    exit: missing.length === 0 ? 0 : 1,
    report: { status: missing.length === 0 ? 'pass' : 'fail', verdict, majors: ids, covered: found, missing },
  };
}

function usageError(msg) {
  process.stderr.write(`${msg ? `plan major-coverage: ${msg}\n` : ''}${USAGE}`);
  process.exit(2);
}

/** Validate a path and read it (exit 2 on NUL, `..`, non-file, oversize, read error). Never reaches a shell. */
function readInput(label, arg) {
  if (arg.includes('\0')) throw new InputError(`invalid ${label} path: NUL byte`);
  if (arg.split(/[\\/]+/).includes('..')) throw new InputError(`invalid ${label} path (".." segment not allowed): ${arg}`);
  let fd = null;
  try {
    const target = path.isAbsolute(arg) || fs.existsSync(arg) ? arg : resolveVaultPath(arg);
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new InputError(`${label} is not a regular file: ${arg}`);
    if (st.size > MAX_FILE_BYTES) throw new InputError(`${label} too large: ${st.size} bytes`);
    return fs.readFileSync(fd, 'utf8');
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(`cannot read ${label} ${arg}: ${e.code || e.message}`);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** CLI entry: `plan major-coverage --plan <PLAN.md> --audit <AUDIT.md>`. Owns stdout and the exit code. */
function cmdPlanMajorCoverage(args) {
  const flags = parseFlags(args, { plan: 'value', audit: 'value', phase: 'value' });
  if (flags._.length > 0) usageError(`unexpected argument: ${flags._[0]}`);
  if (!flags.plan) usageError('missing --plan');
  if (!flags.audit) usageError('missing --audit');
  let result;
  try {
    result = checkMajorCoverage(readInput('plan', flags.plan), readInput('audit', flags.audit));
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    const report = { status: 'error', verdict: '', majors: [], covered: [], missing: [], reason: e.message };
    return emitExit(2, JSON.stringify(report, null, 2) + '\n', `plan major-coverage: ${e.message}\n`);
  }
  const stderr = result.exit === 2 ? `plan major-coverage: ${result.report.reason}\n` : '';
  return emitExit(result.exit, JSON.stringify(result.report, null, 2) + '\n', stderr);
}

module.exports = { checkMajorCoverage, cmdPlanMajorCoverage };
