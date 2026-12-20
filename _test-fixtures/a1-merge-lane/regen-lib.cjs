'use strict';
// Helper (not a check file) of the a1-merge-lane suite, Wave 6 (`product merge-regen`): builds the parallel history of two docs/product PRs
// in a throwaway git repo and the serial result of the REAL product CLI (the oracle), under a frozen clock.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lane = require('./lane-lib.cjs');
const { mkWork } = require('../lib/safe-tmp.cjs');

const { assert, cli, git, newRepo } = lane;
const FAKE_CLOCK = path.join(__dirname, 'fake-clock.cjs');
const PRODUCT_REL = path.join('docs', 'product');
const DAY0 = '2026-12-01T10:00:00.000Z';
const DAY2 = '2026-12-02T09:00:00.000Z';
const DAY2_LATER = '2026-12-02T15:30:00.000Z';
const DAY3 = '2026-12-03T09:00:00.000Z';
const { CHANGELOG_ROTATION_LIMIT: WINDOW_LIMIT } = require('../../_shared/lib/product-txn.cjs');

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function clockEnv(iso) { return { A1_FAKE_NOW: iso, A1_VAULT_ROOT: '', NODE_OPTIONS: `--require ${FAKE_CLOCK}` }; }

/** One real `product` call under the frozen clock `iso`; throws with the child's stderr when it does not exit 0. */
function prod(repo, iso, args) {
  const r = cli(repo, ['product', ...args], clockEnv(iso));
  assert.strictEqual(r.code, 0, `product ${args.join(' ')} exit ${r.code}: ${(r.err || r.out).slice(0, 300)}`);
  return r;
}

function applyOps(repo, iso, ops) { for (const args of ops) prod(repo, iso, args); }

function commitAll(repo, msg) {
  git(repo, ['add', '-A']);
  const c = git(repo, ['commit', '-q', '--allow-empty', '-m', msg]);
  assert.strictEqual(c.code, 0, `commit failed: ${c.err}`);
  return git(repo, ['rev-parse', 'HEAD']).out.trim();
}

let templateDir = null;

/** The base state every pair starts from (one milestone, two features with feature.md), built once with the real CLI. */
function template() {
  if (templateDir !== null) return templateDir;
  const repo = newRepo('regen-tpl');
  applyOps(repo, DAY0, [
    ['init', '--project', 'demo', '--title', 'Demo'],
    ['add-milestone', '--id', 'm1', '--title', 'One'],
    ['add-feature', '--id', '001-alpha', '--milestone', 'm1', '--title', 'Alpha', '--goal', 'first'],
    ['add-feature', '--id', '002-beta', '--milestone', 'm1', '--title', 'Beta', '--goal', 'second'],
    ['feature-init', '--id', '001-alpha'],
    ['feature-init', '--id', '002-beta'],
  ]);
  commitAll(repo, 'base');
  templateDir = path.dirname(repo);
  return templateDir;
}

/** A private copy of the template (own scratch dir, own HOME), returned as the repo path. */
function copyTemplate(label) {
  const dest = mkWork(label);
  fs.cpSync(template(), dest, { recursive: true });
  return path.join(dest, 'repo');
}

const ENTRY_RE = /^- \*\*\d{4}-\d{2}-\d{2}\*\* —/;

/** Grow the changelog window of the base to exactly `total` entries with filler lines (fixture text, not a CLI call). */
function fillChangelog(repo, total) {
  const file = path.join(repo, PRODUCT_REL, 'ROADMAP.md');
  const text = fs.readFileSync(file, 'utf8');
  const have = text.split('\n').filter((l) => ENTRY_RE.test(l)).length;
  assert.ok(have <= total, `base already holds ${have} entries`);
  const extra = [];
  for (let i = 0; i < total - have; i += 1) extra.push(`- **2026-11-${String(1 + (i % 28)).padStart(2, '0')}** — filler ${String(i).padStart(3, '0')} — fixture`);
  const head = text.indexOf('\n## Changelog\n');
  assert.ok(head !== -1, 'no changelog section in the base');
  const next = text.indexOf('\n## ', head + 1);
  const end = next === -1 ? text.length : next;
  const section = text.slice(head, end).trimEnd();
  fs.writeFileSync(file, `${text.slice(0, head)}${section}\n${extra.join('\n')}\n${text.slice(end).replace(/^\n*/, '\n')}`);
}

/** Generated files of a product dir on disk: relative path (below docs/product) -> sha256. */
function hashes(repo) {
  const dir = path.join(repo, PRODUCT_REL);
  const out = new Map();
  const add = (rel) => { const f = path.join(dir, rel); if (fs.existsSync(f)) out.set(rel, sha256(fs.readFileSync(f))); };
  for (const rel of ['ROADMAP.md', 'index.json', 'NEXT.md', 'CHANGELOG-archive.md']) add(rel);
  const fd = path.join(dir, 'features');
  if (fs.existsSync(fd)) for (const id of fs.readdirSync(fd).sort()) add(path.join('features', id, 'feature.md'));
  return out;
}

/** Every file below the repo except .git: path -> sha256 (the whole-tree identity for the "nothing written" checks). */
function treeHash(repo) {
  const out = new Map();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(repo, p), e.isSymbolicLink() ? `link:${fs.readlinkSync(p)}` : sha256(fs.readFileSync(p)));
    }
  };
  walk(repo);
  return JSON.stringify([...out.entries()].sort());
}

/**
 * The parallel history of one pair plus the oracle. spec = { prep?(repo), a: ops, b: ops, dayA, dayB } where ops is a list of
 * `product` argument lists. Returns { repo, O, A, H, expected } with the worktree left at B's head H (the state a rebase starts from).
 * expected = the real CLI applied to main's tip A, then B's ops, under B's clock (the serial application in main order).
 */
function buildPair(label, spec) {
  const repo = copyTemplate(label);
  if (spec.prep) { spec.prep(repo); }
  const O = commitAll(repo, 'prep');
  git(repo, ['checkout', '-q', '-b', 'pr-a']);
  applyOps(repo, spec.dayA, spec.a);
  const A = commitAll(repo, 'pr a');
  git(repo, ['checkout', '-q', '-b', 'pr-b', O]);
  applyOps(repo, spec.dayB, spec.b);
  const H = commitAll(repo, 'pr b');
  let expected = null; // a pair with a real conflict has no serial result (the CLI itself refuses the second PR)
  if (!spec.noSerial) {
    if (spec.swap) { // the head ran on an EARLIER clock than the base: the serial truth applies the ops in clock order, B then A
      git(repo, ['checkout', '-q', '-b', 'serial', O]);
      applyOps(repo, spec.dayB, spec.b);
      applyOps(repo, spec.dayA, spec.a);
    } else {
      git(repo, ['checkout', '-q', '-b', 'serial', A]);
      applyOps(repo, spec.dayB, spec.b);
    }
    expected = hashes(repo);
    commitAll(repo, 'serial result');
  }
  git(repo, ['checkout', '-q', 'pr-b']);
  return { repo, O, A, H, expected };
}

let variantCount = 0;

/** A new commit on a new branch on top of `from` (default: the old base O) whose docs/product files are changed by fn(productDir); returns the sha. */
function variantOn(p, fn, from) {
  variantCount += 1;
  git(p.repo, ['checkout', '-q', '-f', '-b', `variant-${variantCount}`, from || p.O]);
  fn(path.join(p.repo, PRODUCT_REL));
  const sha = commitAll(p.repo, 'variant');
  git(p.repo, ['checkout', '-q', '-f', 'pr-b']);
  return sha;
}

/** Replace the first match of re in a file (the pattern must exist). */
function editFile(file, re, to) {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(re.test(text), `fixture pattern not found in ${file}`);
  fs.writeFileSync(file, text.replace(re, to));
}

function regen(p, extra, refs) {
  const r = refs || { old: p.O, base: p.A, head: p.H };
  return cli(p.repo, ['product', 'merge-regen', '--old-base', r.old, '--base', r.base, '--head', r.head, ...(extra || [])]);
}

/** Parse the one JSON stdout line of merge-regen (throws with the raw text otherwise). */
function parsed(res) { return lane.oneJsonLine(res.out); }

/** path -> sha256 of the `files` list of a merge-regen answer (paths relative to docs/product). */
function printed(json) {
  assert.ok(Array.isArray(json.files), 'no files list in the answer');
  return new Map(json.files.map((f) => [f.path.replace(/\\/g, '/'), f.sha256]));
}

function sameMap(a, b) {
  const ka = [...a.keys()].sort();
  const kb = [...b.keys()].sort();
  assert.deepStrictEqual(ka, kb, `file lists differ: ${ka.join(',')} vs ${kb.join(',')}`);
  for (const k of ka) assert.strictEqual(a.get(k), b.get(k), `sha256 differs for ${k}`);
}

module.exports = {
  ...lane, DAY0, DAY2, DAY2_LATER, DAY3, WINDOW_LIMIT, ENTRY_RE, PRODUCT_REL, sha256, prod, applyOps, commitAll, copyTemplate,
  variantOn, editFile, fillChangelog, hashes, treeHash, buildPair, regen, parsed, printed, sameMap,
};
