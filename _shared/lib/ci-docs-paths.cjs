'use strict';
// ci-docs-paths — `a1-tools ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...` (FR-020, spec 036-ci-cost-guard).
//
// Question answered: may these paths be skipped by CI (a docs-only skip)? A candidate is `read` when
// something in the tracked tree refers to it, `unread` otherwise. `unread` is NECESSARY evidence, not
// proof: a dynamic read of a directory (a path built at run time, a glob in a script) is only caught
// through the directory-path rule below. The owner document (_shared/ci-cost-guard.md) says so too.
//
// Rules
//   candidates   Each pattern is expanded in JS over `git ls-files` (no shell globbing). Metacharacters are
//                `*` (not across `/`), `**` (across `/`; `**/` also matches nothing) and `?` (one non-slash
//                character). Everything else (`[`, `(`, `{`, `$`, ...) is literal. A pattern without
//                metacharacters matches the file of that name and every tracked file below it as a directory.
//                A leading `./` is dropped; an absolute path is accepted only when it lies under the repo root
//                (made repo-relative). Candidates are de-duplicated and sorted by path.
//   needles      per candidate: full path, basename, and every ancestor directory path of at least two
//                segments ("a/b" counts, the root segment "a" alone does not).
//   readers      a tracked, non-Markdown (`*.md`), non-binary file other than the candidate that contains a
//                needle as a fixed string (`git grep -F -I`, one process for all candidates). Per candidate
//                at most 5 readers are listed as file:line (first matching line per file), sorted by path;
//                `reader_count` holds the true number.
//   basename     deliberately broad. A very common basename (README.md, index.md, config.json) is `read` as
//                soon as any non-Markdown tracked file mentions that name anywhere. This over-reports `read`,
//                which is the safe direction (CI keeps running for that path); the owner may then decide by
//                hand. It never under-reports.
//
// Exit: 0 all candidates unread, 1 at least one read, 2 usage error, not the top level of a git work tree,
// any pattern that matches no tracked file (fail closed: no partial report), more than MAX_CANDIDATES
// candidates, a hostile value (NUL/control character, leading `-`, `..` or empty or `.` segment,
// backslash, absolute path outside the repo, over-long value), or an internal error.
//
// Process use: this is the only `ci` module that spawns a process; it does so only through git-safe.cjs
// (git, argv array, no shell). The no-process scan of part 04 covers ci-yaml, ci-cli and ci-audit*.cjs and
// does not include this file. The environment is cleaned for git: GIT_* variables are dropped, global and
// system config are ignored and core.fsmonitor is off, so neither the host nor a planted repo config runs code.
// Limits: a tracked file name with a control character is skipped (never a candidate, never a reader);
// git-safe trims the output, so a reader whose name starts with whitespace may be listed trimmed.

const fs = require('fs');
const path = require('path');
const { emitExit } = require('./emit-exit.cjs');
const { gitSafe } = require('./git-safe.cjs');
const { UsageError, parseCiFlags, resolveRepoRoot, runCi } = require('./ci-cli.cjs');

const MAX_CANDIDATES = 1000;
const MAX_READERS = 5;
const MAX_GREP_BYTES = 256 * 1024 * 1024;
const CTRL = /[\u0000-\u001f\u007f]/;
const MARKDOWN = /\.md$/;

function gitEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
}

function git(root, args, extra) {
  const r = gitSafe(root, ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args], { env: gitEnv(), maxBuffer: MAX_GREP_BYTES, allowFail: true, ...extra });
  return r;
}

function failed(r) { return r !== null && typeof r === 'object' && '__error' in r; }

/** The tracked files of the work tree (sorted, unique); throws UsageError when root is not a work-tree top level. */
function listTracked(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (failed(top)) throw new UsageError('not a git work tree');
  let real;
  try { real = fs.realpathSync(top); } catch { throw new UsageError('not a git work tree'); }
  if (real !== root) throw new UsageError('--repo-root must be the top level of the git work tree');
  const out = git(root, ['ls-files', '-z', '--stage']); // "<mode> <sha> <stage>\t<path>" per entry: safe against output trimming
  if (failed(out)) throw new UsageError('git ls-files failed');
  const paths = new Set();
  for (const rec of out.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const p = rec.slice(tab + 1);
    if (p && !CTRL.test(p)) paths.add(p);
  }
  return [...paths].sort();
}

/** Validates and normalises one pattern to a repo-relative form; throws UsageError on a hostile value. */
function normalisePattern(raw, root) {
  let p = raw;
  if (path.isAbsolute(p)) {
    if (p.split('/').includes('..')) throw new UsageError('absolute path with a .. segment');
    const rel = path.relative(root, p);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw new UsageError('absolute path outside the repository');
    p = rel;
  }
  if (p.startsWith('./')) p = p.slice(2);
  if (p.endsWith('/') && p.length > 1) p = p.slice(0, -1);
  if (p === '' || p.startsWith('-') || p.includes('\\') || CTRL.test(p)) throw new UsageError('hostile or empty path value');
  for (const seg of p.split('/')) if (seg === '' || seg === '.' || seg === '..') throw new UsageError('path with an empty, . or .. segment');
  return p;
}

function globToRegExp(p) {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function matchPattern(pattern, tracked) {
  if (!/[*?]/.test(pattern)) return tracked.filter((f) => f === pattern || f.startsWith(`${pattern}/`));
  const rx = globToRegExp(pattern);
  return tracked.filter((f) => rx.test(f));
}

function expandCandidates(patterns, tracked) {
  const chosen = new Set();
  for (const p of patterns) {
    const hits = matchPattern(p, tracked);
    if (hits.length === 0) throw new UsageError(`no tracked file matches ${JSON.stringify(p)}`);
    for (const h of hits) chosen.add(h);
    if (chosen.size > MAX_CANDIDATES) throw new UsageError(`more than ${MAX_CANDIDATES} candidates; narrow the pattern`);
  }
  return [...chosen].sort();
}

function needlesFor(file) {
  const segs = file.split('/');
  const out = [file, segs[segs.length - 1]];
  for (let n = 2; n < segs.length; n++) out.push(segs.slice(0, n).join('/'));
  return [...new Set(out)];
}

/** One git grep for all needles; returns [{file, line, text}] (first match per file and per record). */
function grepAll(root, needles) {
  const args = ['grep', '-F', '-n', '-I', '-z'];
  for (const n of needles) args.push('-e', n);
  args.push('--', '.', ':(exclude)*.md');
  const out = git(root, args);
  if (failed(out)) {
    if (out.__code === 1) return []; // git grep exits 1 when nothing matches (real failures exit 128)
    throw new Error(`git grep failed: ${String(out.__error).split('\n')[0].slice(0, 200)}`);
  }
  const hits = [];
  const rx = /([^\0]*)\0(\d+)\0([^\n]*)(?:\n|$)/g;
  let m;
  while ((m = rx.exec(out)) !== null) hits.push({ file: m[1], line: Number(m[2]), text: m[3] });
  return hits;
}

function readersFor(candidate, hits, needles) {
  const first = new Map();
  for (const h of hits) {
    if (h.file === candidate || MARKDOWN.test(h.file)) continue;
    if (!needles.some((n) => h.text.includes(n))) continue;
    const prev = first.get(h.file);
    if (prev === undefined || h.line < prev) first.set(h.file, h.line);
  }
  return [...first.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([file, line]) => ({ file, line }));
}

function buildReport(root, candidates) {
  const needleMap = new Map(candidates.map((c) => [c, needlesFor(c)]));
  const all = [...new Set([].concat(...needleMap.values()))];
  const hits = grepAll(root, all);
  const entries = candidates.map((c) => {
    const readers = readersFor(c, hits, needleMap.get(c));
    return {
      path: c,
      status: readers.length > 0 ? 'read' : 'unread',
      readers: readers.slice(0, MAX_READERS).map((r) => `${r.file}:${r.line}`),
      reader_count: readers.length,
    };
  });
  const read = entries.filter((e) => e.status === 'read').length;
  return { repo_root: root, candidates: entries, counts: { candidates: entries.length, read, unread: entries.length - read } };
}

function renderText(report) {
  const lines = [];
  for (const e of report.candidates) {
    lines.push(`status: ${e.status}  ${e.path}`);
    for (const r of e.readers) lines.push(`  ${r}`);
    if (e.reader_count > e.readers.length) lines.push(`  (+${e.reader_count - e.readers.length} more readers)`);
  }
  const c = report.counts;
  lines.push(`${c.candidates} candidates: ${c.read} read, ${c.unread} unread (unread is necessary evidence, not proof)`);
  return `${lines.join('\n')}\n`;
}

function cmdCiDocsPaths(rest) {
  return runCi('docs-paths', () => {
    const { values, bools, positional } = parseCiFlags(rest, { value: ['--repo-root'], bool: ['--json'], positional: true });
    if (positional.length === 0) throw new UsageError('at least one path or glob is required');
    const root = resolveRepoRoot(values['--repo-root'], process.cwd());
    const patterns = positional.map((p) => normalisePattern(p, root));
    const tracked = listTracked(root);
    const report = buildReport(root, expandCandidates(patterns, tracked));
    const body = bools['--json'] ? `${JSON.stringify(report, null, 2)}\n` : renderText(report);
    return emitExit(report.counts.read > 0 ? 1 : 0, body, '');
  });
}

module.exports = { cmdCiDocsPaths, needlesFor, globToRegExp };
