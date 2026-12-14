'use strict';

// ---------------------------------------------------------------------------
// rm-guard — the one choke point for deletions in shipped code (spec 046).
//
// Every call names the allowed roots of its call site. Before anything is
// deleted the target must be an absolute, normalized path strictly below one
// root (after realpath of its parent chain), and neither the roots nor (for a
// tree) the target may be a protected path: `/`, `/home`, `/Users`, `/root`,
// the real home (account database, never only $HOME) and every ancestor of it,
// `$HOME` itself. A fake $HOME strictly below realpath(os.tmpdir()) does not
// protect its own ancestors when the root is at or below that tmpdir (the rule
// of _test-fixtures/lib/tmp.sh: the suite runner puts a fake HOME below TMPDIR).
//
// A refusal writes ONE line `FAIL rm-guard: target=<t> reason=<id> roots=<r,..>`
// to stderr, then throws RmGuardError (code E_RM_GUARD), so a caller that
// swallows errors still leaves a visible line. A refusal never returns.
//
// Only node core (fs, path, os); nothing happens at require time. POSIX only.
// Threat model: mistakes (empty variable, wrong parent), not a racing attacker:
// the check runs on realpath, the primitive then runs on the normalized path.
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const path = require('path');

const BASIC_PROTECTED = Object.freeze(['/', '/home', '/Users', '/root']);
const KIND_TREE = 'tree';
const KIND_FILE = 'file';
const KIND_DIR = 'dir';
const GIT_KINDS = Object.freeze(['worktree-remove', 'clean']);
const GIT_CLEAN_DEFAULT_FLAGS = Object.freeze(['-fdq']);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

class RmGuardError extends Error {
  constructor(message, reason, target, roots) {
    super(message);
    this.name = 'RmGuardError';
    this.code = 'E_RM_GUARD';
    this.reason = reason;
    this.target = target;
    this.roots = Array.isArray(roots) ? roots.slice() : roots;
  }
}

// ---- path helpers (moved verbatim from fs-safe.cjs, PD-1) -----------------

function lexists(p) {
  try { fs.lstatSync(p); return true; } catch (_e) { return false; }
}

/** The closest path at or above `p` that exists (lstat — a dangling link counts). */
function nearestExistingAncestor(p) {
  let cur = path.resolve(p);
  while (!lexists(cur)) {
    const up = path.dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
  return cur;
}

function insideLexically(candidate, root) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

// ---- refusal ---------------------------------------------------------------

function show(v) {
  if (typeof v === 'string') {
    return v.replace(CONTROL_CHARS, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  }
  return v === null ? '<null>' : `<${typeof v}>`;
}

function refuse(reason, target, roots) {
  const list = Array.isArray(roots) ? roots.map(show).join(',') : show(roots);
  const line = `FAIL rm-guard: target=${show(target)} reason=${reason} roots=${list}`;
  process.stderr.write(`${line}\n`);
  throw new RmGuardError(line, reason, target, roots);
}

// ---- protected paths ------------------------------------------------------

function physical(p) {
  try { return fs.realpathSync(p); } catch (_e) { return null; }
}

function canon(p) {
  return physical(p) || path.resolve(p);
}

function strictlyBelow(child, parent) {
  return child !== parent && insideLexically(child, parent === '/' ? '' : parent);
}

function isAncestor(a, d) {
  return a !== d && (a === '/' || d.startsWith(`${a}/`));
}

function accountHome() {
  let h = '';
  try { h = os.userInfo().homedir || ''; } catch (_e) { h = ''; }
  if (!h) { try { h = os.homedir() || ''; } catch (_e) { h = ''; } }
  return h;
}

function homeForms(h) {
  if (typeof h !== 'string' || h === '' || !path.isAbsolute(h)) return [];
  const lex = path.resolve(h);
  const ph = canon(lex);
  return ph === lex ? [lex] : [lex, ph];
}

/** What is protected right now (read at call time, never cached: tests and fake homes change it). */
function protectionContext() {
  const tmp = os.tmpdir();
  return {
    realHomes: homeForms(accountHome()),
    envHomes: homeForms(process.env.HOME),
    tmp: path.isAbsolute(tmp) ? canon(tmp) : null,
  };
}

function isProtected(ctx, p, tmpRooted) {
  if (BASIC_PROTECTED.includes(p)) return true;
  if (ctx.realHomes.some((h) => p === h || isAncestor(p, h))) return true;
  return ctx.envHomes.some((h) => {
    if (p === h) return true;
    const fakeBelowTmp = tmpRooted && ctx.tmp !== null && strictlyBelow(h, ctx.tmp);
    return isAncestor(p, h) && !fakeBelowTmp;
  });
}

// ---- roots -----------------------------------------------------------------

function checkRoot(ctx, raw, all, target) {
  if (typeof raw !== 'string') return refuse('root-not-string', target, all);
  if (raw === '') return refuse('root-empty', target, all);
  if (raw.includes('\u0000')) return refuse('root-nul', target, all);
  if (!path.isAbsolute(raw)) return refuse('root-not-absolute', target, all);
  const lex = path.resolve(raw);
  if (BASIC_PROTECTED.includes(lex)) return refuse('root-protected', target, all);   // before the existence check: /Users is protected on Linux too
  const real = physical(lex);
  if (real === null) return refuse('root-missing', target, all);
  let st;
  try { st = fs.statSync(real); } catch (_e) { return refuse('root-missing', target, all); }
  if (!st.isDirectory()) return refuse('root-not-dir', target, all);
  const tmpRooted = ctx.tmp !== null && (real === ctx.tmp || strictlyBelow(real, ctx.tmp));
  if (isProtected(ctx, lex, tmpRooted) || isProtected(ctx, real, tmpRooted)) return refuse('root-protected', target, all);
  return { lex, real, tmpRooted };
}

function checkRoots(ctx, roots, target) {
  if (roots === undefined || roots === null) return refuse('roots-empty', target, []);
  if (!Array.isArray(roots)) return refuse('roots-not-array', target, roots);
  if (roots.length === 0) return refuse('roots-empty', target, roots);
  return roots.map((r) => checkRoot(ctx, r, roots, target));
}

// ---- target ----------------------------------------------------------------

function checkTargetString(target, roots) {
  if (typeof target !== 'string') return refuse('target-not-string', target, roots);
  if (target === '') return refuse('target-empty', target, roots);
  if (target.includes('\u0000')) return refuse('target-nul', target, roots);
  if (!path.isAbsolute(target)) return refuse('target-relative', target, roots);
  if (target.split('/').includes('..')) return refuse('target-dotdot', target, roots);
  return path.resolve(target);
}

/** Physical form of the candidate: realpath of the parent chain, the final name is NOT followed. */
function physicalCandidate(candidate, target, roots) {
  const parent = path.dirname(candidate);
  const anc = nearestExistingAncestor(parent);
  const realAnc = physical(anc);
  if (realAnc === null) return refuse('ancestor-unresolvable', target, roots);
  const rest = path.relative(anc, parent);
  return path.join(realAnc, rest, path.basename(candidate));
}

function relationToRoots(real, rootList) {
  if (rootList.some((r) => real === r.real)) return 'target-is-root';
  if (rootList.some((r) => isAncestor(real, r.real))) return 'target-ancestor-of-root';
  return 'target-outside-root';
}

function checkPrefixOption(prefix, target, roots) {
  if (prefix === undefined) return;
  if (typeof prefix !== 'string' || prefix === '' || prefix.includes('/') || prefix.includes('\u0000')) {
    refuse('bad-prefix', target, roots);
  }
}

function checkTarget(ctx, target, rawRoots, rootList, opts) {
  const candidate = checkTargetString(target, rawRoots);
  const anyTmp = rootList.some((r) => r.tmpRooted);
  if (opts.kind === KIND_TREE && isProtected(ctx, candidate, anyTmp)) refuse('target-protected', target, rawRoots);
  const real = physicalCandidate(candidate, target, rawRoots);
  if (opts.kind === KIND_TREE && isProtected(ctx, real, anyTmp)) refuse('target-protected', target, rawRoots);
  const hits = rootList.filter((r) => strictlyBelow(real, r.real));
  if (hits.length === 0) refuse(relationToRoots(real, rootList), target, rawRoots);
  if (opts.prefix !== undefined) {
    const ok = hits.some((r) => real.slice(r.real.length + 1).split('/')[0].startsWith(opts.prefix));
    if (!ok) refuse('prefix-mismatch', target, rawRoots);
  }
  return candidate;
}

function checkFileKind(candidate, target, roots) {
  let st = null;
  try { st = fs.lstatSync(candidate); } catch (_e) { st = null; }
  if (st && st.isDirectory()) refuse('is-directory', target, roots);
}

function resolveCheck(target, options, kind) {
  const o = options || {};
  const rawRoots = o.roots;
  const ctx = protectionContext();
  const rootList = checkRoots(ctx, rawRoots, target);
  checkPrefixOption(o.prefix, target, rawRoots);
  const candidate = checkTarget(ctx, target, rawRoots, rootList, { kind, prefix: o.prefix });
  if (kind === KIND_FILE) checkFileKind(candidate, target, rawRoots);
  return candidate;
}

// ---- public API ------------------------------------------------------------

/** Throws RmGuardError for a hostile target or root; else returns the normalized absolute target. Deletes nothing. */
function assertRemovable(target, options) {
  return resolveCheck(target, options, KIND_TREE);
}

/** Recursive removal (fs.rmSync). A symlink target is removed as a link. `force` only swallows ENOENT, as before. */
function rmTree(target, options) {
  const { roots, prefix, force, ...rest } = options || {};
  const candidate = resolveCheck(target, { roots, prefix }, KIND_TREE);
  return fs.rmSync(candidate, { ...rest, recursive: true, force: Boolean(force) });
}

/** Single file or link removal (fs.unlinkSync); refuses a directory. */
function rmFile(target, options) {
  const { roots, prefix, force } = options || {};
  const candidate = resolveCheck(target, { roots, prefix }, KIND_FILE);
  try {
    fs.unlinkSync(candidate);
  } catch (e) {
    if (!(force && e && e.code === 'ENOENT')) throw e;
  }
}

/** Empty-directory removal (fs.rmdirSync); same errors as the raw call. */
function rmDir(target, options) {
  const { roots, prefix } = options || {};
  const candidate = resolveCheck(target, { roots, prefix }, KIND_DIR);
  fs.rmdirSync(candidate);
}

/** argv (without the git binary) of a removal done by git, after the same checks: 'worktree-remove' or 'clean'. */
function gitRemovalArgv(kind, target, options) {
  const o = options || {};
  if (!GIT_KINDS.includes(kind)) refuse('bad-kind', target, o.roots);
  const flags = o.flags === undefined ? [] : o.flags;
  if (!Array.isArray(flags) || !flags.every((f) => typeof f === 'string' && f.startsWith('-') && !f.includes('\u0000'))) {
    refuse('bad-flags', target, o.roots);
  }
  const candidate = resolveCheck(target, { roots: o.roots, prefix: o.prefix }, KIND_TREE);
  // git follows a symlink in the final name (`git -C <link> clean`, `git worktree remove <link>`), unlike the tree removal: refuse it
  let st = null;
  try { st = fs.lstatSync(candidate); } catch (_e) { st = null; }
  if (st && st.isSymbolicLink()) refuse('target-is-symlink', target, o.roots);
  if (kind === 'worktree-remove') return ['worktree', 'remove', ...flags, candidate];
  return ['-C', candidate, 'clean', ...(flags.length > 0 ? flags : GIT_CLEAN_DEFAULT_FLAGS)];
}

module.exports = {
  assertRemovable,
  rmTree,
  rmFile,
  rmDir,
  RmGuardError,
  gitRemovalArgv,
  lexists,
  nearestExistingAncestor,
  insideLexically,
};
