'use strict';

/**
 * major-coverage — deterministic check that every open MAJOR id of an a1-adam-auditor
 * AUDIT.md (`verdict: PASS-WITH-MAJORS`) is covered in the sibling PLAN.md (spec 036).
 *
 * Contract (fail closed):
 *   - AUDIT.md ids are the token `[M<n>]` (bold optional), case-sensitive and exact, found only
 *     inside the `### MAJOR…` section(s). `### Prior findings` and every other section are ignored.
 *     The parsed count must equal the frontmatter `majors:`; legacy shapes (`**M-1**`, `MAJOR-1`)
 *     are not parsed and therefore end in a count mismatch (exit 2).
 *   - PLAN.md covers an id only inside a `### Task` block under a `## Wave` heading, or anywhere
 *     under `## Known Issues`. Fenced code never counts. A task block runs to the next heading of
 *     level <= 3.
 *   - Any verdict other than PASS-WITH-MAJORS: exit 0, status `not_applicable`.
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
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ID_RE = /\[M(\d+)\]/g;

class InputError extends Error {}

/** Strip a UTF-8 BOM and normalise CRLF/CR so the rest sees plain LF text. */
function normalise(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

/**
 * Tag every line with its fence state and, outside fences, its markdown heading level (0 = none).
 * Fences follow CommonMark: the closing fence uses the same character and is at least as long.
 */
function tagLines(text) {
  const tagged = [];
  let open = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (open === null) {
      const opens = m && !(m[1][0] === '`' && line.slice(m[0].length).includes('`'));
      if (opens) open = { ch: m[1][0], len: m[1].length };
      const h = !opens && line.match(/^(#{1,6})\s+(.*?)\s*$/);
      tagged.push({ line, fenced: Boolean(opens), level: h ? h[1].length : 0, title: h ? h[2] : '' });
    } else {
      const closes = m && m[1][0] === open.ch && m[1].length >= open.len && line.trim() === m[1];
      tagged.push({ line, fenced: true, level: 0, title: '' });
      if (closes) open = null;
    }
  }
  return tagged;
}

/** Frontmatter scalar map of the leading `---` block (flat `key: value` lines only). */
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*?)\s*$/);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Ids matched on one line, as `M<n>` strings. */
function idsOnLine(line) {
  return [...line.matchAll(ID_RE)].map((m) => `M${m[1]}`);
}

/** Open MAJOR ids of an AUDIT.md body: only lines inside `### MAJOR…` sections, fences skipped. */
function auditMajorIds(tagged) {
  const ids = [];
  let inMajor = false;
  for (const t of tagged) {
    if (!t.fenced && t.level > 0 && t.level <= 3) {
      inMajor = t.level === 3 && /^MAJOR/.test(t.title);
      continue;
    }
    if (inMajor && !t.fenced) ids.push(...idsOnLine(t.line));
  }
  return ids;
}

/** Set of ids PLAN.md covers: inside a `### Task` block under `## Wave`, or under `## Known Issues`. */
function planCoveredIds(tagged) {
  const covered = new Set();
  let section = ''; // 'wave' | 'known' | ''
  let inTask = false;
  for (const t of tagged) {
    if (!t.fenced && t.level > 0) {
      if (t.level <= 2) {
        section = t.level === 2 && /^wave\b/i.test(t.title) ? 'wave' : (t.level === 2 && /^known issues\b/i.test(t.title) ? 'known' : '');
        inTask = false;
      } else if (t.level === 3) {
        inTask = section === 'wave' && /^task\b/i.test(t.title);
      }
    }
    if (t.fenced) continue;
    if (section === 'known' || (section === 'wave' && inTask)) idsOnLine(t.line).forEach((id) => covered.add(id));
  }
  return covered;
}

function duplicates(ids) {
  return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
}

/**
 * Pure check. Returns `{exit, report}`; never throws on text content.
 * `exit` is 0, 1 or 2; the report is the JSON object for stdout.
 */
function checkMajorCoverage(planText, auditText) {
  const audit = normalise(String(auditText));
  const fm = frontmatter(audit);
  const verdict = fm.verdict || '';
  const base = { status: 'error', verdict, majors: [], covered: [], missing: [] };
  const fail2 = (reason) => ({ exit: 2, report: { ...base, reason } });
  if (verdict === '') return fail2('AUDIT.md has no verdict: frontmatter');
  if (verdict !== APPLICABLE_VERDICT) return { exit: 0, report: { ...base, status: 'not_applicable' } };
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
