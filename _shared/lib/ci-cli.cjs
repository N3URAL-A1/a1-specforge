'use strict';
// ci-cli — dispatch and shared helpers for the `a1-tools ci` group (spec 036-ci-cost-guard).
//
//   a1-tools ci audit      [--repo-root <abs>] [--json] [--fail-on error|warn]
//   a1-tools ci template   [--default-branch <name>] [--write <path>]
//   a1-tools ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...
//
// MODULE CONTRACT (Waves 2-4 must provide exactly these exports; the facade only knows cmdCi):
//   ci-audit.cjs       cmdCiAudit(rest)      Wave 1. Also auditRepo(root, opts), exitCodeFor(report, failOn),
//                                            renderText(report), renderJson(report) for Waves 3 and 6.
//   ci-template.cjs    cmdCiTemplate(rest)   Wave 3. Owns its flags (use parseCiFlags), its stdout and its
//                                            exit code (0 ok / 1 --write target exists / 2 usage).
//   ci-docs-paths.cjs  cmdCiDocsPaths(rest)  Wave 4. Owns flags, output and exit code (0 / 1 / 2).
// Every cmdCi* takes the argv tail after the subcommand, runs synchronously up to its first write, and
// ends the process through emitExit (never process.exit directly, never exit 0 after an error).
// A module that does not exist yet makes `ci <sub>` exit 2 with "ci <sub>: module missing".
//
// Hooks inside the audit (loaded by ci-audit.cjs, Waves 2 and 3 provide them, see ci-audit.cjs header):
//   ci-audit-rules.cjs   evaluate(workflow) -> finding[]
//   ci-audit-waiver.cjs  applyWaivers(workflow, findings) -> finding[]
//
// Shared helpers exported for all three modules: UsageError, parseCiFlags, resolveRepoRoot, runCi.

const fs = require('fs');
const path = require('path');
const { emitExit } = require('./emit-exit.cjs');

const SUBCOMMANDS = Object.freeze({
  audit: Object.freeze({ file: './ci-audit.cjs', fn: 'cmdCiAudit' }),
  template: Object.freeze({ file: './ci-template.cjs', fn: 'cmdCiTemplate' }),
  'docs-paths': Object.freeze({ file: './ci-docs-paths.cjs', fn: 'cmdCiDocsPaths' }),
});
const USAGE = 'usage: a1-tools ci <audit|template|docs-paths> [options]\n'
  + '  ci audit      [--repo-root <abs>] [--json] [--fail-on error|warn]\n'
  + '  ci template   [--default-branch <name>] [--write <path>]\n'
  + '  ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...\n';
const MAX_VALUE_LENGTH = 4096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

class UsageError extends Error {}

/**
 * parseCiFlags(argv, spec) -> { values, bools, positional }.
 * spec: { value: ['--x', ...] (take one value), bool: ['--y', ...], positional: boolean }.
 * Unknown flags, a missing value (end of argv or another flag), duplicates and control characters
 * in a value throw UsageError. After `--` everything is positional (when allowed).
 */
function parseCiFlags(argv, spec) {
  const values = {};
  const bools = {};
  const positional = [];
  const valueFlags = new Set(spec.value || []);
  const boolFlags = new Set(spec.bool || []);
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (typeof a !== 'string' || CONTROL_CHARS.test(a) || a.length > MAX_VALUE_LENGTH) throw new UsageError('argument is empty, too long or holds control characters');
    if (a === '--') {
      if (!spec.positional) throw new UsageError('unexpected argument after --');
      positional.push(...argv.slice(k + 1));
      break;
    }
    if (a.startsWith('--')) {
      if (valueFlags.has(a)) {
        const v = argv[k + 1];
        if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} requires a value`);
        if (Object.prototype.hasOwnProperty.call(values, a)) throw new UsageError(`${a} given twice`);
        values[a] = v; k++;
      } else if (boolFlags.has(a)) {
        if (Object.prototype.hasOwnProperty.call(bools, a)) throw new UsageError(`${a} given twice`);
        bools[a] = true;
      } else throw new UsageError(`unknown flag: ${a}`);
    } else if (spec.positional) positional.push(a);
    else throw new UsageError(`unexpected argument: ${a}`);
  }
  return { values, bools, positional };
}

function findGitTop(startDir) {
  let d = startDir;
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d; // directory, or a file in a linked worktree
    const parent = path.dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

/** The real path of --repo-root (absolute, an existing directory) or of the git top-level of the cwd. */
function resolveRepoRoot(given, cwd) {
  if (given === undefined) {
    const top = findGitTop(cwd);
    if (!top) throw new UsageError('no .git found above the working directory; pass --repo-root <abs>');
    return fs.realpathSync(top);
  }
  if (!path.isAbsolute(given)) throw new UsageError('--repo-root must be an absolute path');
  let st;
  try { st = fs.statSync(given); } catch { throw new UsageError('--repo-root is not an existing directory'); }
  if (!st.isDirectory()) throw new UsageError('--repo-root is not an existing directory');
  return fs.realpathSync(given);
}

/** runCi(name, fn) — runs fn() and turns UsageError into exit 2 (usage) and any other throw into exit 2 (internal). */
function runCi(name, fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof UsageError) return emitExit(2, '', `ci ${name}: ${e.message}\n${USAGE}`);
    return emitExit(2, '', `ci ${name}: internal error: ${e && e.message ? e.message : String(e)}\n${process.env.A1_DEBUG && e && e.stack ? `${e.stack}\n` : ''}`);
  }
}

function loadSubcommand(entry) {
  try {
    return require(entry.file);
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes(entry.file.replace('./', ''))) return null;
    throw e;
  }
}

function cmdCi(sub, rest) {
  if (typeof sub !== 'string' || !Object.prototype.hasOwnProperty.call(SUBCOMMANDS, sub)) {
    return emitExit(2, '', `ci: unknown or missing subcommand${typeof sub === 'string' && sub ? `: ${JSON.stringify(sub).slice(0, 60)}` : ''}\n${USAGE}`);
  }
  const entry = SUBCOMMANDS[sub];
  return runCi(sub, () => {
    const mod = loadSubcommand(entry);
    if (!mod) return emitExit(2, '', `ci ${sub}: module missing (${entry.file.replace('./', '')})\n`);
    if (typeof mod[entry.fn] !== 'function') return emitExit(2, '', `ci ${sub}: module missing its ${entry.fn} export\n`);
    return mod[entry.fn](Array.isArray(rest) ? rest : []);
  });
}

module.exports = { cmdCi, UsageError, parseCiFlags, resolveRepoRoot, runCi, USAGE };
