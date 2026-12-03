'use strict';

// `verify feature (<id> | --all | --affected) [--base <ref>] [--out <VERIFICATION.md>] [--no-cache] [--project <dir>]`
// (spec 033 FR-004, FR-006, FR-007). Exit 0 all selected entries pass / 1 any fail or an unrunnable entry under
// `<id>`/`--all` / 2 usage, bad map or config, unsupported kind, unresolvable --base. stdout is one JSON object.
// `--out` writes the key `feature_verify` into the frontmatter of that VERIFICATION.md; every other byte stays.

const fs = require('fs');
const path = require('path');
const { parseFlags } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { readMd } = require('./io-frontmatter.cjs');
const { writeTextAtomic } = require('./fs-safe.cjs');
const { VerifyError, assertSafeOut } = require('./verify-base.cjs');
const { loadFeatureMap, readProjectConfig } = require('./verify-feature-map.cjs');
const { runFeatures } = require('./verify-feature-run.cjs');

const KNOWN_FLAGS = { project: 'string', base: 'string', out: 'string', 'no-cache': 'bool', all: 'bool', affected: 'bool' };
const MAX_ARG_LENGTH = 4096;
const USAGE = 'usage: verify feature (<id> | --all | --affected) [--base <ref>] [--out <VERIFICATION.md>] [--no-cache] [--project <dir>]';

function fail(reason, message) {
  return emitExit(2, `${JSON.stringify({ ok: false, error: reason, message })}\n`, `verify feature: ${reason}: ${message}\n`);
}

function parseArgs(args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  for (const [k, v] of Object.entries(flags)) {
    if (k === '_' || typeof v === 'boolean') continue;
    if (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0')) throw new VerifyError('usage', `--${k} needs a plain value`);
  }
  const ids = flags._;
  if (ids.length > 1 || (ids.length === 1 && (ids[0].startsWith('-') || ids[0].length > MAX_ARG_LENGTH || ids[0].includes('\0')))) throw new VerifyError('usage', `unexpected argument ${JSON.stringify(ids[ids.length > 1 ? 1 : 0])}. ${USAGE}`);
  const picked = [ids.length === 1, flags.all === true, flags.affected === true].filter(Boolean).length;
  if (picked !== 1) throw new VerifyError('usage', `name exactly one of <id>, --all, --affected. ${USAGE}`);
  if (flags.base !== undefined && flags.affected !== true) throw new VerifyError('usage', '--base only applies to --affected');
  let mode = 'id';
  if (flags.all === true) mode = 'all';
  else if (flags.affected === true) mode = 'affected';
  return { project: path.resolve(process.cwd(), flags.project || '.'), mode, id: ids[0], base: flags.base, out: flags.out, noCache: flags['no-cache'] === true };
}

/** Per-feature records merged over an earlier `feature_verify` (a record of another feature id is kept as is). */
function mergeRecord(previous, result) {
  const prior = previous && typeof previous === 'object' && !Array.isArray(previous) && previous.features && typeof previous.features === 'object' ? previous.features : {};
  const fresh = Object.fromEntries(result.features.map((f) => [f.id, { status: f.status, exit_code: f.exit_code, head_sha: result.head_sha, scope: result.scope, selection: result.selection, ...(result.load_only_files ? { load_only_files: result.load_only_files } : {}) }]));
  return { map_hash: result.map_hash, features: { ...prior, ...fresh } };
}

/**
 * Text-level edit of the frontmatter: only the `feature_verify` line is replaced or appended. A parse/serialize round trip
 * would re-quote other keys (a one-line JSON `verify_run` comes back escaped), and the spec requires every other key and
 * the body byte-unchanged. A multi-line `feature_verify` (indented continuation lines) is replaced as a whole.
 */
function spliceFeatureLine(text, line) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (!/^---\r?\n/.test(text)) return `---${eol}${line}${eol}---${eol}${text}`;
  const lines = text.split('\n');
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) { if (/^---\r?$/.test(lines[i])) { close = i; break; } }
  if (close === -1) throw new VerifyError('usage', 'the --out file has frontmatter without a closing "---"');
  const out = [];
  let replaced = false;
  for (let i = 1; i < close; i += 1) {
    if (/^feature_verify:/.test(lines[i])) {
      if (!replaced) { out.push(`${line}${eol === '\r\n' ? '\r' : ''}`); replaced = true; }
      while (i + 1 < close && /^(\s|- )/.test(lines[i + 1])) i += 1;
    } else out.push(lines[i]);
  }
  if (!replaced) out.push(`${line}${eol === '\r\n' ? '\r' : ''}`);
  return [lines[0], ...out, ...lines.slice(close)].join('\n');
}

/** Writes `feature_verify` into the frontmatter of `file` (created when absent); every other byte stays. */
function writeFeatureOut(file, result, project) {
  const abs = path.resolve(process.cwd(), file);
  assertSafeOut(abs, project, true);
  const text = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
  let previous = null;
  if (text !== '') {
    try { previous = readMd(abs).fm.feature_verify; } catch (e) { throw new VerifyError('usage', `--out frontmatter is unreadable: ${e.message}`); }
    if (typeof previous === 'string') { try { previous = JSON.parse(previous); } catch (_e) { previous = null; } }
  }
  writeTextAtomic(abs, spliceFeatureLine(text, `feature_verify: ${JSON.stringify(mergeRecord(previous, result))}`));
  return abs;
}

function cmdVerifyFeature(args) {
  let opts;
  try { opts = parseArgs(args); } catch (e) {
    if (e instanceof VerifyError) return fail(e.reason, e.message);
    throw e;
  }
  let st = null;
  try { st = fs.statSync(opts.project); } catch (_e) { /* reported below */ }
  if (st === null || !st.isDirectory()) return fail('usage', `--project is not a directory: ${opts.project}`);
  let result;
  let written = null;
  try {
    if (opts.out) assertSafeOut(path.resolve(process.cwd(), opts.out), opts.project, true); // before any entry runs
    const loaded = loadFeatureMap(opts.project, readProjectConfig(opts.project));
    if (loaded === null) return fail('no_map', 'no feature map found; create one with: verify map init --write');
    result = runFeatures(loaded, opts);
    if (opts.out) written = writeFeatureOut(opts.out, result, opts.project);
  } catch (e) {
    if (e instanceof VerifyError) return fail(e.reason, e.message);
    return fail('internal', e.message);
  }
  const { exit, ...rest } = result;
  return emitExit(exit, `${JSON.stringify({ ok: exit === 0, ...rest, out: written })}\n`, '');
}

module.exports = { cmdVerifyFeature, mergeRecord, spliceFeatureLine };
