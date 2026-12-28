#!/usr/bin/env node
'use strict';

// outer-bug-report: the host helper of the outer sandbox for fix reports (spec 065 FR-027, FR-028, FR-032).
//
//   outer-bug-report.cjs check   --repo <dir> --id <id> [--slug <slug>] [--config-ref <sha>]
//   outer-bug-report.cjs extract --repo <dir> --id <id> [--slug <slug>] [--config-ref <sha>] --out <file>
//
// Does the real vault hold a trustworthy fix report for <id>? It reads project/<slug>/fixes/<id>.md below A1_VAULT_ROOT, which must be set,
// absolute and outside every work tree and the git dir of <dir> (the rule of PR 323). Every component below the root is a plain folder
// (no link), root and folders follow the owner and write rule of path-trust.cjs, the report is regular, has one hard link, belongs to the
// caller, follows the same write rule, is at most 256 KB, is opened once without following links and passes isFixReportText.
// The slug is --slug, else the project of docs/product/ROADMAP.md at the merge-base (or --config-ref); never the head, the work tree or the
// folder name. All git calls run in a new environment (fixed PATH plus the pins of outer-sandbox.sh).
// `extract` makes the same checks (one code path, no second copy) and then writes the extract of FR-029 to --out: id, slug, type, bug_slug, status,
// red_ids and the SHA-256 of the report file, never a byte of the body. The file is created with the flag wx and the mode 0400; stdout is the SHA-256.
//
// The repository keys are kept: the root AND the full path of the report are walked against them (a work tree below the root, at project/<slug>
// or at its fixes folder, would supply its own report). Any error that is not a named refusal (EIO and the like) is a refusal too: cause
// internal, detail the error code only (never a stack or a host path).
//
// Exit: 0 found (check: stdout JSON; extract: stdout the SHA-256), 3 not there (check), 4 no slug (check), 97 refused (stderr JSON { error: "bug_report_refused", cause, detail }).
// Setup: A1_OUTER_HOST_PATH (absolute directories only) replaces the fixed PATH /usr/bin:/bin; it is a test seam and unset in every real use.

const fs = require('fs');
const path = require('path');
const { checkChain, judgeStat, callerIdentity, makeGetent, FIXED_HOST_PATH } = require('../lib/path-trust.cjs');
const { isFixReportText, walkBelow, readReport, errorCode, buildExtract } = require('../lib/bug-report-file.cjs');
const { repoKeys, baseCommit, roadmapAt } = require('../lib/bug-report-git.cjs');
const { parseNestedFrontmatter } = require('../lib/io-nested-frontmatter.cjs');

const EXIT = Object.freeze({ found: 0, none: 3, noSlug: 4, refused: 97 });
const BUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/; // the id of --bug in pr-merge-check.cjs
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,100}$/;      // the slug rule of project-slug.cjs
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const COMMON_OPTIONS = Object.freeze(['--repo', '--id', '--slug', '--config-ref']);
const OPTIONS = Object.freeze({ check: COMMON_OPTIONS, extract: Object.freeze([...COMMON_OPTIONS, '--out']) });
const EXTRACT_MODE = 0o400;
const USAGE = 'Usage: outer-bug-report.cjs check --repo <dir> --id <id> [--slug <slug>] [--config-ref <sha>]\n'
  + '       outer-bug-report.cjs extract --repo <dir> --id <id> [--slug <slug>] [--config-ref <sha>] --out <file>\n'
  + 'Exit: 0 found, 3 not there (check), 4 no slug (check), 97 refused (stderr: bug_report_refused and the cause)\n';

class Refused extends Error {
  constructor(cause, detail) { super(cause); this.cause = cause; this.detail = detail; }
}

function reply(code, body) {
  process.stdout.write(`${JSON.stringify(body)}\n`);
  return code;
}

function parseOptions(argv) {
  const command = argv[0];
  if (!Object.hasOwn(OPTIONS, command)) throw new Refused('usage', 'the commands are check and extract');
  const known = OPTIONS[command];
  const opts = { command };
  for (let i = 1; i < argv.length; i += 2) {
    if (!known.includes(argv[i]) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Refused('usage', `bad option ${JSON.stringify(String(argv[i]).slice(0, 40))}`);
    if (argv[i + 1] === '' && argv[i] !== '--id') throw new Refused('usage', `${argv[i]} is empty`); // an empty --id is refused as an invalid id (97 bug_report_id), also without a slug
    const key = argv[i].slice(2);
    if (opts[key] !== undefined) throw new Refused('usage', `${argv[i]} twice`);
    opts[key] = argv[i + 1];
  }
  if (opts.repo === undefined || opts.id === undefined) throw new Refused('usage', '--repo and --id are required');
  if (!isDirectory(opts.repo)) throw new Refused('usage', '--repo is not an existing directory');
  if (command === 'extract' && (opts.out === undefined || !path.isAbsolute(opts.out))) throw new Refused('usage', 'extract needs --out, an absolute path');
  return opts;
}

function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch (_e) { return false; }
}

/** The id as the file stem: ONE optional .md goes, the rest follows BUG_RE, a postmortem is not the fix report and a stem that still ends in .md (x.md.md) is no id. */
function reportId(raw) {
  const stem = raw.replace(/\.md$/, '');
  if (!BUG_RE.test(stem) || stem.endsWith('.postmortem') || stem.endsWith('.md')) throw new Refused('bug_report_id', 'the id is not a report id');
  return stem;
}

function hostPathOf() {
  const given = process.env.A1_OUTER_HOST_PATH;
  if (given === undefined) return FIXED_HOST_PATH;
  if (given === '' || given.split(':').some((d) => !path.isAbsolute(d))) throw new Refused('host_path', 'A1_OUTER_HOST_PATH must name absolute directories only');
  return given;
}

/** @returns {string|null} the slug, null when there is none (no --slug and no roadmap project at the merge-base) */
function reportSlug(opts, hostPath) {
  if (opts.slug !== undefined) {
    if (!SAFE_NAME_RE.test(opts.slug)) throw new Refused('bug_report_slug', 'the slug is not a safe name');
    return opts.slug.toLowerCase();
  }
  const base = baseCommit(hostPath, opts.repo, opts['config-ref']);
  if (base.cause) throw new Refused('base_commit', base.cause);
  if (base.sha === null) return null;
  const road = roadmapAt(hostPath, opts.repo, base.sha);
  if (road.cause) throw new Refused('roadmap_unreadable', road.cause);
  if (road.text === null) return null;
  try {
    const fm = parseNestedFrontmatter(road.text).fm;
    return fm && typeof fm.project === 'string' && SLUG_RE.test(fm.project) ? fm.project : null;
  } catch (_e) { return null; } // a roadmap without a readable project names no slug
}

/**
 * The report file below the vault root: the root is set and absolute, and neither the root nor any component of the report path is a work
 * tree or the git dir of the repository. null: there is no root folder.
 * @returns {{root: string, file: string}|null}
 */
function reportPlace(hostPath, repo, slug, id) {
  const root = process.env.A1_VAULT_ROOT;
  if (root === undefined || root === '') throw new Refused('vault_root', 'A1_VAULT_ROOT is not set');
  if (!path.isAbsolute(root)) throw new Refused('vault_root', 'A1_VAULT_ROOT is not an absolute path');
  const places = repoKeys(hostPath, repo);
  if (places.cause) throw new Refused('repo_places', places.cause);
  const at = walkBelow(root, ['project', slug, 'fixes', `${id}.md`], places.keys);
  if (at.place === 'inside') throw new Refused('vault_in_repo', 'the vault root or the report path lies inside the checked repository');
  if (at.place === 'unknown') throw new Refused('vault_place', at.cause.replace(/[\x00-\x1f\x7f]/g, '?'));
  return at.real === null ? null : { root: at.real, file: at.file };
}

/**
 * Every check of the report, for `check` and for `extract` alike.
 * @returns {{kind: 'no_slug'} | {kind: 'not_found'} | {kind: 'found', id: string, slug: string, read: {text: string, sha256: string}}}
 */
function loadReport(opts) {
  const id = reportId(opts.id);
  const hostPath = hostPathOf();
  const slug = reportSlug(opts, hostPath);
  if (slug === null) return { kind: 'no_slug' };
  const place = reportPlace(hostPath, opts.repo, slug, id);
  if (place === null) return { kind: 'not_found' };
  const { root, file } = place;
  const getent = makeGetent(hostPath);
  const chain = checkChain(file, { from: root, getent });
  if (!chain.ok && chain.reason === 'tool_path_missing') return { kind: 'not_found' };
  if (!chain.ok) throw new Refused(chain.reason, chain.component);
  const identity = callerIdentity(getent, process.getuid());
  const read = readReport(file, { judge: (st) => judgeStat(st, identity) });
  if (!read.ok && read.reason === 'report_missing') return { kind: 'not_found' };
  if (!read.ok) throw new Refused(read.reason, read.detail || file);
  if (!isFixReportText(read.text)) throw new Refused('report_type', 'the file is not an a1-fix report');
  return { kind: 'found', id, slug, read };
}

function checkReport(opts) {
  const found = loadReport(opts);
  if (found.kind === 'no_slug') return reply(EXIT.noSlug, { status: 'no_slug' });
  if (found.kind === 'not_found') return reply(EXIT.none, { status: 'not_found' });
  return reply(EXIT.found, { status: 'found', id: found.id, slug: found.slug });
}

/** Creates `out` with the flag wx (never an existing file or link) and the mode 0400. */
function writeExtractFile(out, extract) {
  let fd;
  try { fd = fs.openSync(out, 'wx', EXTRACT_MODE); } catch (e) { throw new Refused('extract_write', errorCode(e)); }
  try {
    fs.writeFileSync(fd, `${JSON.stringify(extract)}\n`);
  } catch (e) {
    throw new Refused('extract_write', errorCode(e));
  } finally {
    fs.closeSync(fd);
  }
}

/** The extract of FR-029: no slug and no report are refusals here (the hull never runs without the report once it was asked for). */
function extractReport(opts) {
  const found = loadReport(opts);
  if (found.kind === 'no_slug') throw new Refused('bug_report_slug', 'there is no --bug-slug and the roadmap at the merge-base names no project');
  if (found.kind === 'not_found') throw new Refused('report_missing', 'there is no fix report for this id');
  const built = buildExtract(found.read.text, { id: found.id, slug: found.slug, sha256: found.read.sha256 });
  if (!built.ok) throw new Refused(built.cause, built.detail);
  writeExtractFile(opts.out, built.extract);
  process.stdout.write(`${built.extract.sha256}\n`);
  return EXIT.found;
}

function main(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { process.stdout.write(USAGE); return EXIT.found; }
  try {
    const opts = parseOptions(argv);
    return opts.command === 'extract' ? extractReport(opts) : checkReport(opts);
  } catch (e) {
    const refusal = e instanceof Refused ? e : new Refused('internal', errorCode(e));
    const detail = String(refusal.detail === undefined ? '' : refusal.detail).replace(/[\x00-\x1f\x7f]/g, '?').slice(0, 300);
    process.stderr.write(`${JSON.stringify({ error: 'bug_report_refused', cause: refusal.cause, detail })}\n`);
    return EXIT.refused;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
