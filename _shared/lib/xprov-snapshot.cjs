'use strict';

// ---------------------------------------------------------------------------
// xprov-snapshot — the review target is a fresh, depth-limited fetch, never the
// live tree (spec 009-cross-provider-review-gate, Wave 5; FR-016, FR-017;
// amended 2026-09-24 after a1-samuel-security's W5 review).
//
//   snapshot({ sourceRepo, commit, base, inputs }) → { ok, snapshot,
//     commit, base, depth, files_scanned, base_files_scanned, inputs_scanned,
//     files_skipped (always 0), repo_local_removed, gitleaks, inputs,
//     diff_sha256 }
//     `git init` + `git fetch --depth 1 <sourceRepo> <commit>` + `checkout
//     FETCH_HEAD` (argv arrays via spawnSync, never a shell); with `base`
//     (inspect) base is fetched `--depth 1` as well, so the runner's `git diff
//     <base>` resolves INSIDE the snapshot while no commit between them — and
//     no parent commit's secret — is ever in its object store (MAJOR 6; Wave 7
//     replaced the earlier `rev-list --count base..commit` + 1 depth). Only tracked files exist in the clone (no untracked, no
//     ignored, no worktree gitdir file, no objects/info/alternates).
//     After the checkout the repo-local Codex inputs `.codex/`, `AGENTS.md`,
//     `AGENTS.override.md` are removed from the WORKING TREE (rm, not git rm:
//     both tripwire baselines see the same state) and reported (MAJOR 7).
//     Then the secret scan BEFORE anything is dispatched: EVERY `git ls-files
//     -z` entry is scanned, nothing is skipped (MAJOR 5) — files are read in
//     5 MB windows with a 512-byte overlap and decoded as latin1 (the patterns
//     are ASCII), UTF-16 candidates (BOM or alternating NULs) are decoded as
//     UTF-16 as well, symlinks contribute their link text. `gitleaks detect
//     --no-git --source <dir> --no-banner --redact --config <a1's own toml>`
//     runs when gitleaks is on PATH (the reviewed repo's `.gitleaks.toml` is
//     never loaded). Any hit removes the clone and reports
//     `secret_in_snapshot` with the pattern NAME only.
//
//   cleanupSnapshot(dir) refuses anything that is not a direct `snap-*` child
//     of the snapshots root (realpath compared). CLI: `a1-tools xprov snapshot
//     --repo <path> --commit <rev> [--base <rev>]` or `--remove <dir>`.
//
// Wave 7 (a1-samuel-security, 2 MAJOR, 2026-10-02): EVERYTHING that leaves for
// the provider is scanned, not only the reviewed tree. Measured in the pinned
// runner.py 2.1.0: inspect sends `git diff --no-ext-diff --no-textconv <base>
// --` of the snapshot working tree (runner.py:345) — removed lines, deleted
// files and the base content of stripped repo-local files; the plan from the
// --plan path (:323); the --feedback file verbatim (:349). Hence:
//   * inspect fetches exactly base and head, depth 1 each — intermediate
//     commits' objects are never in the snapshot (plan review: head only);
//   * base side: every path of `git diff --name-only --no-renames -z <base>
//     --` (stripped working tree vs base, so deletions and stripped files are
//     included) is scanned as the `<base>:<path>` blob, side `base`;
//   * inputs: PLAN.md and the dispositions are COPIED into `<snapshot>.inputs/`
//     (0700, a1-owned, outside the snapshot so the runner's untracked-file
//     manifest never sees them), the copies are scanned (side `input`, labelled
//     with their repo path) and the gate passes the copies to the runner;
//   * path NAMES of the snapshot and of every base-side path (deletions, both
//     rename sides) are scanned too, first; a hit is never allowlisted and is
//     reported by pattern and a 12-character sha256 of the path only;
//   * every side meets the same anchored allowlist (xprov-allowlist evaluate,
//     `extra`); gitleaks runs over the base blobs and the inputs as well and is
//     never allowlisted;
//   * the diff the runner will hash is hashed HERE, right after the scan, with
//     a runner-like git environment (empty HOME, GIT_CONFIG_NOSYSTEM=1), and
//     written to `<snapshot>.inputs/diff.sha256`; `xprov run` compares it with
//     the runner's own snapshot.diff_sha256 (runner.py:106-107) — a mismatch
//     is a tripwire (detective TOCTOU check).
//
// Measured 2026-09-24: codex-cli 0.155.1 `features list` is byte-identical
// with and without a repo-local `.codex/config.toml` in the cwd — that proves
// non-reading for [features] only, which is why the files are stripped anyway.
// ---------------------------------------------------------------------------

const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFlags, repoRoot } = require('./io.cjs');
const { isUnder } = require('./xprov-artifacts.cjs');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const AL = require('./xprov-allowlist.cjs');
const SR = require('./xprov-scan-records.cjs');
const EX = require('./xprov-snapshot-exclude.cjs');
const RUN_FEEDBACK = require('./xprov-run-feedback.cjs'); // spec 038 SEC-6: which --feedback the CLI copies
const CH = require('./xprov-consent-hits.cjs');
const HC = require('./xprov-hit-cover.cjs');
const { resolveTool } = require('./xprov-preflight.cjs');
const G = require('./rm-guard.cjs');
// Shared helpers — one definition each, in xprov-common.cjs.
const { DIR_MODE, mkdir0700, writeStdoutSync, gitSpawn: git } = C;
const tail = C.stderrTail;
/** One git call on the snapshot clone `dir` (args carry -C dir), under the pinned config and the clone's own git dir. */
const snapGit = (args, dir, opts) => git(args, { env: C.pinnedGitEnv(null, dir), ...(opts || {}) });

const SNAP_PREFIX = 'snap-';
const GITLEAKS_TMP_PREFIX = 'a1-xprov-gl-';
const GITHOME_TMP_PREFIX = 'a1-xprov-githome-';
const BASE_TMP_PREFIX = 'a1-xprov-base-';
const SCAN_WINDOW = X.MAX_RESULT_BYTES; // 5 MB windows …
const SCAN_OVERLAP = 512; // … with overlap so a token on a window edge is still seen
const UTF16_SNIFF_BYTES = 8000;
// No leading `-`: `--commit --force` must never become a git option.
const REF_RE = /^[A-Za-z0-9._][A-Za-z0-9._/@^~-]{0,199}$/;
// `.agents` (Wave 7, measured): `.agents/skills` at the git root of Codex's cwd is
// a skill root whose text lands in a developer message — the reviewed repo must
// not steer its own reviewer. Only the root counts (nothing above the git root,
// measured), and the snapshot root is the runner's cwd.
const REPO_LOCAL_STRIP = Object.freeze(['.codex', 'AGENTS.md', 'AGENTS.override.md', '.agents']);
const GITLEAKS_CONFIG = path.join(__dirname, 'xprov-gitleaks.toml');
const UPLOAD_PACK_FALLBACK = 'git -c uploadpack.allowAnySHA1InWant=true upload-pack'; // literal, ours — not user input
const INPUTS_SUFFIX = '.inputs';
const DIFF_SHA_FILE = 'diff.sha256';
const NONCE_FILE = 'scan.nonce'; // spec 014 FR-005: the nonce of the scan record, next to the input copies
const INPUTS_RECORD_FILE = 'inputs.json'; // { plan: sha256, feedback: sha256 } of the scanned copies
const INPUT_FILES = Object.freeze({ plan: 'PLAN.md', feedback: 'feedback.md' });
const FILE_MODE = 0o600;


/** ~/.a1-xprov/snapshots/, 0700, never inside the checkout or the vault. */
function ensureSnapshotsRoot() {
  const root = path.resolve(X.snapshotsDir());
  const forbidden = [repoRoot()];
  if (process.env.A1_VAULT_ROOT && process.env.A1_VAULT_ROOT.trim() !== '') forbidden.push(process.env.A1_VAULT_ROOT);
  for (const f of forbidden) {
    if (isUnder(root, f)) throw C.inputError(`snapshots root ${root} would lie under ${f}`, 'snapshots_inside_checkout_or_vault');
  }
  mkdir0700(X.xprovHome());
  mkdir0700(root);
  return root;
}

/** Removes `dir` below `base` (default: the snapshots root); a target outside it is refused by the guard (one FAIL line) and kept. */
function removeDir(dir, base) {
  try {
    const root = base === undefined ? X.snapshotsDir() : base;
    if (fs.existsSync(root)) G.rmTree(dir, { roots: [root], force: true }); // an absent root: nothing to remove (spec 046 M4)
  } catch (_e) { /* best effort; reported by the caller's state */ }
}

// ---------- complete, counting secret scan (FR-017, FR-030 c) ----------
// Every non-overlapping match of every pattern is counted per file and view
// (latin1, plus UTF-16 when the file sniffs as UTF-16), deduplicated by
// (view, pattern, absolute byte offset of the match start) so a match inside a
// window overlap counts once. Each match carries the fingerprint of its line:
// sha256 over the UTF-8 of the whole decoded line, LF (and a CR before it)
// stripped; a line longer than LINE_MAX_CHARS is fingerprinted over the match
// plus LINE_CONTEXT_CHARS on each side, clipped to the line. Lines are read
// from the FILE, not from the window, so a line crossing a window end is read
// whole. A match never leaves this module as text: only its pattern name, its
// fingerprint and a masked excerpt (first EXCERPT_CHARS characters + length).

const LINE_MAX_CHARS = 4096;
const LINE_CONTEXT_CHARS = 256;
const EXCERPT_CHARS = 4;
const POSITION_CHUNK = 1024 * 1024;
const VIEW_UNIT = Object.freeze({ latin1: 1, utf16le: 2, utf16be: 2 });
const GLOBAL_PATTERNS = Object.freeze(X.SECRET_PATTERNS.map((p) => Object.freeze({
  name: p.name, re: new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`),
})));

/** UTF-16 candidate: BOM, or NULs in every other byte of the first bytes. */
function utf16Mode(head) {
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return 'le';
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) return 'be';
  const n = Math.min(head.length, UTF16_SNIFF_BYTES);
  if (n < 4) return null;
  let oddNul = 0;
  let evenNul = 0;
  for (let i = 0; i < n; i++) { if (head[i] === 0) { if (i % 2) oddNul++; else evenNul++; } }
  if (oddNul > n / 4 && evenNul < n / 16) return 'le';
  if (evenNul > n / 4 && oddNul < n / 16) return 'be';
  return null;
}

function swapBytes(buf) {
  const out = Buffer.from(buf);
  for (let i = 0; i + 1 < out.length; i += 2) { const t = out[i]; out[i] = out[i + 1]; out[i + 1] = t; }
  return out;
}

function decodeView(buf, view) {
  if (view === 'latin1') return buf.toString('latin1');
  return (view === 'utf16be' ? swapBytes(buf) : buf).toString('utf16le');
}

/** Random-access byte source: a regular file (fd) or a buffer (symlink text). */
function fdSource(fd, size) {
  return {
    size,
    read(start, end) {
      const s = Math.max(0, start);
      const len = Math.max(0, Math.min(end, size) - s);
      const buf = Buffer.alloc(len);
      if (len > 0) fs.readSync(fd, buf, 0, len, s);
      return buf;
    },
  };
}
const bufferSource = (buf) => ({ size: buf.length, read: (start, end) => buf.subarray(Math.max(0, start), Math.min(end, buf.length)) });

/** The fingerprinted text of the line holding the match at byte `abs`. */
function lineText(src, view, abs, matchChars) {
  const unit = VIEW_UNIT[view];
  const span = (LINE_MAX_CHARS + 1) * unit;
  const backStart = Math.max(0, abs - span);
  const back = decodeView(src.read(backStart, abs), view);
  const nl = back.lastIndexOf('\n');
  const lineStart = nl >= 0 ? backStart + (nl + 1) * unit : backStart === 0 ? 0 : null;
  const fwdEnd = Math.min(src.size, abs + span);
  const fwd = decodeView(src.read(abs, fwdEnd), view);
  const lf = fwd.indexOf('\n');
  const lineEnd = lf >= 0 ? abs + lf * unit : fwdEnd === src.size ? src.size : null;
  const stripCr = (t, atEnd) => (atEnd && t.endsWith('\r') ? t.slice(0, -1) : t);
  if (lineStart !== null && lineEnd !== null) {
    const whole = stripCr(decodeView(src.read(lineStart, lineEnd), view), true);
    if (whole.length <= LINE_MAX_CHARS) return whole;
  }
  const from = Math.max(lineStart === null ? 0 : lineStart, abs - LINE_CONTEXT_CHARS * unit);
  const want = abs + (matchChars + LINE_CONTEXT_CHARS) * unit;
  const to = lineEnd === null ? want : Math.min(lineEnd, want);
  return stripCr(decodeView(src.read(from, to), view), to === lineEnd);
}

/** 1-based line and column of byte `abs` in `view` (propose only). */
function positionOf(src, view, abs) {
  const unit = VIEW_UNIT[view];
  let line = 1;
  let col = 1;
  for (let s = 0; s < abs; s += POSITION_CHUNK * unit) {
    const text = decodeView(src.read(s, Math.min(abs, s + POSITION_CHUNK * unit)), view);
    for (const ch of text) { if (ch === '\n') { line++; col = 1; } else col++; }
  }
  return { line, column: col };
}

function scanWindow(buf, view, offset, seen) {
  const unit = VIEW_UNIT[view];
  const text = decodeView(buf, view);
  for (const p of GLOBAL_PATTERNS) {
    p.re.lastIndex = 0;
    for (let m = p.re.exec(text); m !== null; m = p.re.exec(text)) {
      if (m[0].length === 0) { p.re.lastIndex++; continue; }
      const abs = offset + m.index * unit;
      const key = `${view}\0${p.name}\0${abs}`;
      const prev = seen.get(key);
      if (!prev || prev.chars < m[0].length) seen.set(key, { view, pattern: p.name, abs, chars: m[0].length, head: m[0].slice(0, EXCERPT_CHARS) });
    }
  }
}

/** Keeps one hit per stretch of text: a hit whose start lies inside a kept hit
 * of the same view and pattern is the same match seen again by the next
 * window (e.g. `https://…` at W-3 re-matched as `ps://…` at W). Input must be
 * sorted by (view, pattern, offset). */
function mergeOverlaps(sorted) {
  const kept = [];
  for (const m of sorted) {
    const last = kept[kept.length - 1];
    const same = last && last.view === m.view && last.pattern === m.pattern;
    if (same && m.abs < last.abs + last.chars * VIEW_UNIT[m.view]) continue;
    kept.push(m);
  }
  return kept;
}

/** The match's TRUE length in characters: a window can cut a long match at its
 * buffer end, so the pattern is re-run on the file from the match start. */
function trueChars(src, m) {
  const unit = VIEW_UNIT[m.view];
  const p = X.SECRET_PATTERNS.find((x) => x.name === m.pattern);
  const re = new RegExp(p.re.source, `${p.re.flags}y`);
  const hit = re.exec(decodeView(src.read(m.abs, m.abs + LINE_MAX_CHARS * unit), m.view));
  return hit ? Math.max(hit[0].length, m.chars) : m.chars;
}

/** 1-based line of each byte offset (latin1: one byte, one character) in ONE
 * streaming pass: Map(offset → 1 + number of LF bytes before it). */
function lineNumbers(src, offsets) {
  const sorted = [...new Set(offsets)].sort((a, b) => a - b);
  const lines = new Map();
  let line = 1;
  let pos = 0;
  for (const target of sorted) {
    while (pos < target) {
      const buf = src.read(pos, Math.min(target, pos + POSITION_CHUNK));
      if (buf.length === 0) break;
      for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) line++;
      pos += buf.length;
    }
    lines.set(target, line);
  }
  return lines;
}

/** Every match in one source, in (pattern order, view, offset) order. `withPositions`
 * adds line and column (propose); `withLines` adds `line` and `end_line` (the lines
 * of the match start and of its last character) for latin1-view matches only —
 * allowlist v2 scopes (spec 012 FR-020) need them; a match in a UTF-16 view carries
 * no line, and "no line" counts as a changed line there. */
function scanSource(src, rel, withPositions, withLines) {
  const head = src.read(0, Math.min(src.size, SCAN_WINDOW + SCAN_OVERLAP));
  const mode = utf16Mode(head);
  const views = mode ? ['latin1', mode === 'le' ? 'utf16le' : 'utf16be'] : ['latin1'];
  const seen = new Map();
  for (let offset = 0; ; offset += SCAN_WINDOW) {
    const end = Math.min(src.size, offset + SCAN_WINDOW + SCAN_OVERLAP);
    const buf = src.read(offset, end);
    for (const view of views) scanWindow(buf, view, offset, seen);
    if (end >= src.size) break;
  }
  const order = (name) => X.SECRET_PATTERNS.findIndex((p) => p.name === name);
  const sorted = [...seen.values()].sort((a, b) => order(a.pattern) - order(b.pattern) || a.view.localeCompare(b.view) || a.abs - b.abs);
  const merged = mergeOverlaps(sorted).map((m) => ({ ...m, full: trueChars(src, m) }));
  // a match as long as the re-read bound may be cut short: its last line is unknown, so it gets no line at all
  const lined = (m) => m.view === 'latin1' && m.full < LINE_MAX_CHARS;
  const lineOf = withLines
    ? lineNumbers(src, merged.filter(lined).flatMap((m) => [m.abs, m.abs + Math.max(m.full, 1) - 1]))
    : null;
  return merged.map((m) => Object.freeze({
    path: rel, pattern: m.pattern, view: m.view, offset: m.abs,
    fingerprint: C.sha256(Buffer.from(lineText(src, m.view, m.abs, m.full), 'utf8')),
    excerpt: `${m.head}… (${m.chars} chars)`,
    ...(withPositions ? positionOf(src, m.view, m.abs) : {}),
    ...(lineOf && lined(m) ? { line: lineOf.get(m.abs), end_line: lineOf.get(m.abs + Math.max(m.full, 1) - 1) } : {}),
  }));
}

/** Windowed, counting scan of one tracked entry; never skips, whatever the size. */
function scanEntry(full, st, rel, withPositions, withLines) {
  if (st.isSymbolicLink()) return scanSource(bufferSource(fs.readlinkSync(full, { encoding: 'buffer' })), rel, withPositions, withLines);
  if (!st.isFile()) return [];
  const fd = fs.openSync(full, 'r');
  try { return scanSource(fdSource(fd, st.size), rel, withPositions, withLines); } finally { fs.closeSync(fd); }
}

/** The git blob id (sha1) of `buf`'s bytes. */
function blobIdOf(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

/** The blob id of what is on disk at `full` (a symlink: its target text), or null when absent. Streams. */
function diskBlobId(full) {
  let st;
  try { st = fs.lstatSync(full); } catch (_e) { return null; }
  if (st.isSymbolicLink()) return blobIdOf(fs.readlinkSync(full, { encoding: 'buffer' }));
  if (!st.isFile()) return null;
  const h = crypto.createHash('sha1').update(`blob ${st.size}\0`);
  const fd = fs.openSync(full, 'r');
  try {
    const chunk = Buffer.alloc(1 << 20);
    for (let n = fs.readSync(fd, chunk, 0, chunk.length, null); n > 0; n = fs.readSync(fd, chunk, 0, chunk.length, null)) h.update(chunk.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

/** `git ls-tree -r -z HEAD` of a clone: Map path → blob id (blobs only), or null when git fails. */
function headBlobIds(dir) {
  const ls = snapGit(['-C', dir, 'ls-tree', '-r', '-z', 'HEAD'], dir);
  if (ls.status !== 0) return null;
  const ids = new Map();
  for (const rec of ls.stdout.split('\0')) {
    const tab = rec.indexOf('\t');
    const m = tab > 0 ? /^\d+ blob ([0-9a-f]{40})$/.exec(rec.slice(0, tab)) : null;
    if (m) ids.set(rec.slice(tab + 1), m[1]);
  }
  return ids;
}

/** Matches in `blobMatches` that `diskMatches` do not account for (multiset difference by pattern + fingerprint). */
function surplusMatches(blobMatches, diskMatches) {
  const left = new Map();
  for (const m of diskMatches) { const k = `${m.pattern}\0${m.fingerprint}`; left.set(k, (left.get(k) || 0) + 1); }
  const out = [];
  for (const m of blobMatches) {
    const k = `${m.pattern}\0${m.fingerprint}`;
    const n = left.get(k) || 0;
    if (n > 0) left.set(k, n - 1); else out.push(m);
  }
  return out;
}

const STAGED_ENTRY_RE = /^(\d{6}) ([0-9a-f]{40,64}) (\d)\t([\s\S]+)$/;

/** `git ls-files -s -z` of a clone: { entries: [{ mode, blob, path }], index_sha256 } or { error }. */
function lsFilesStaged(dir) {
  const r = spawnSync(C.gitBin(), ['-C', dir, 'ls-files', '-s', '-z'], { env: C.pinnedGitEnv(null, dir), maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) return { error: tail(String(r.stderr || r.error)) };
  const entries = [];
  for (const raw of r.stdout.toString('utf8').split('\0')) {
    if (raw === '') continue;
    const m = STAGED_ENTRY_RE.exec(raw);
    if (m === null) return { error: 'ls-files -s: unparseable entry' };
    entries.push(Object.freeze({ mode: m[1], blob: m[2], path: m[4] }));
  }
  return { entries, index_sha256: C.sha256(r.stdout) };
}

/** Spec 014 FR-008: sha256 of `git status --porcelain=v1 -z --untracked-files=all --ignored` of the clone, or null. */
function statusSha256(dir) {
  const r = spawnSync(C.gitBin(), ['-C', dir, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored'], { env: C.pinnedGitEnv(null, dir), maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  return r.status === 0 ? C.sha256(r.stdout) : null;
}

/** Entries of a snapshot's `.git` that move git's view elsewhere: `commondir` (config, attributes and clean filters of a
 * foreign repository), `gitdir`, object alternates, `info/grafts`, loose replace refs (`refs/replace`: an object swapped for
 * another one, e.g. the base blob of the outbound diff). A clone a1 builds has none of them. `.git/config` must not include
 * another file (`include.path`, `includeIf.*.path`: its content is outside the metadata hash), and `packed-refs` must not
 * hold a replace ref. → the first problem found, or null; `.git` that is not a real directory counts as `.git`. */
const GIT_DIR_FORBIDDEN = Object.freeze(['commondir', 'gitdir', 'objects/info/alternates', 'objects/info/http-alternates', 'info/grafts', 'refs/replace']);
const CONFIG_INCLUDE_RE = /^\s*\[\s*include(?:if)?\s*(?:\]|")/im;
const PACKED_REPLACE_RE = /^\S+ refs\/replace\//m;

/** git's own parse of the clone's config file (no repository discovery, no includes): true when it names an include. */
function configHasInclude(configPath) {
  const text = fs.readFileSync(configPath, 'utf8');
  if (CONFIG_INCLUDE_RE.test(text)) return true;
  const r = spawnSync(C.gitBin(), ['config', '--file', configPath, '--no-includes', '--list', '--name-only', '-z'], {
    cwd: os.tmpdir(), env: C.pinnedGitEnv(null), encoding: 'utf8', maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status !== 0) return true; // a config git cannot parse is not one a1 wrote
  return r.stdout.split('\0').some((k) => /^include(?:if)?\./i.test(k));
}

function gitDirProblem(dir) {
  const gitDir = path.join(dir, '.git');
  try { if (!fs.lstatSync(gitDir).isDirectory()) return '.git'; } catch (_e) { return '.git'; }
  for (const rel of GIT_DIR_FORBIDDEN) {
    try { fs.lstatSync(path.join(gitDir, rel)); return rel; } catch (_e) { /* absent: fine */ }
  }
  try { if (configHasInclude(path.join(gitDir, 'config'))) return 'config:include'; } catch (_e) { return 'config'; }
  try { if (PACKED_REPLACE_RE.test(fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8'))) return 'packed-refs:refs/replace'; } catch (e) { if (e.code !== 'ENOENT') return 'packed-refs'; }
  return null;
}

// Everything in `.git` a reviewer could plant that git reads outside the objects and the index: the config, hooks, info/*
// (attributes, exclude), every ref, packed-refs and `shallow` (a shallow file changes what history git sees).
const GIT_META_ENTRIES = Object.freeze(['config', 'hooks', 'info', 'refs', 'packed-refs', 'shallow']);

function hashMetaTree(full, rel, out) {
  let st;
  try { st = fs.lstatSync(full); } catch (_e) { return true; } // absent = nothing to bind
  if (st.isSymbolicLink()) { out.push(`${rel}\tlink\t${fs.readlinkSync(full)}`); return true; }
  if (st.isFile()) { out.push(`${rel}\tfile\t${C.sha256(fs.readFileSync(full))}`); return true; }
  if (!st.isDirectory()) { out.push(`${rel}\tother`); return true; }
  out.push(`${rel}\tdir`);
  return fs.readdirSync(full).sort().every((name) => hashMetaTree(path.join(full, name), `${rel}/${name}`, out));
}

/** Spec 014 FR-005 / SEC-2: sha256 over the snapshot clone's git metadata a reviewer could plant — `.git/config`,
 * everything under `.git/hooks`, `.git/info`, `.git/refs`, plus packed-refs and shallow (names, types, content hashes; symlinks by link text). null when
 * `.git` is not a real directory. The record binds it; `xprov run` compares it before it runs any git on the snapshot. */
function gitMetaSha256(dir) {
  const gitDir = path.join(dir, '.git');
  let st;
  try { st = fs.lstatSync(gitDir); } catch (_e) { return null; }
  if (!st.isDirectory()) return null;
  const lines = [];
  for (const name of GIT_META_ENTRIES) if (!hashMetaTree(path.join(gitDir, name), name, lines)) return null;
  return C.sha256(lines.join('\n'));
}

/** Spec 014 Wave 10 / SEC-1 ("Option A"): sha256 over EVERY entry of the clone's work tree outside `.git` — path, type, exec bit and
 * the blob id of the bytes on disk (symlinks: of the link text). Pure node, no git: no clean filter, ident, eol rule, attributes
 * file or fsmonitor can make a changed file look unchanged, and an untracked or ignored file is part of the hash. null when an
 * entry cannot be read. */
function workTreeContentSha256(dir) {
  const lines = [];
  const walk = (full, rel) => {
    for (const name of fs.readdirSync(full).sort()) {
      if (rel === '' && name === '.git') continue;
      const p = path.join(full, name);
      const r = rel === '' ? name : `${rel}/${name}`;
      const st = fs.lstatSync(p);
      if (st.isDirectory()) { lines.push(`D\t${JSON.stringify(r)}`); walk(p, r); continue; }
      const id = diskBlobId(p);
      lines.push(id === null ? `O\t${JSON.stringify(r)}` : `${st.isSymbolicLink() ? 'L' : 'F'}${st.mode & 0o111 ? 'x' : '-'}\t${JSON.stringify(r)}\t${id}`);
    }
  };
  try { walk(dir, ''); } catch (_e) { return null; }
  return C.sha256(lines.join('\n'));
}

/** Scan every tracked entry of a clone. Returns { files_scanned, skipped: 0,
 * tracked: [paths], matches: [{path, pattern, view, offset, fingerprint,
 * excerpt}], missingBlobs: [{path, buf}] }. A tracked path missing from the
 * working tree (a stripped repo-local file — `.codex/config.toml` is a
 * realistic secret carrier) is still readable as `git show HEAD:<path>` from
 * the snapshot's object store, so its HEAD blob is scanned as side head
 * (Codex R1, live inspect 2026-10-03; Samuel: take the fix, keep the blobs).
 * SEC-4 (Samuel, 2026-10-07): a tracked path whose bytes on disk are not its committed blob
 * (two paths that fold to one file on a case-insensitive disk, a working-tree-encoding or eol
 * rewrite, a directory in the way) is ALSO scanned as its blob; only matches the disk scan did
 * not already find are added. `untrusted` lists those paths, `blobIds` is path → blob id at HEAD.
 * Spec 014 FR-007: `entries` is one { mode, blob, path } per tracked path and `index_sha256` the sha256
 * of the raw `git ls-files -s -z` stdout; `tracked` (the path strings) is unchanged. */
function scanTrackedFiles(dir, opts) {
  const withPositions = Boolean(opts && opts.positions);
  const withLines = Boolean(opts && opts.lines);
  const ls = lsFilesStaged(dir);
  if (ls.error) return { files_scanned: 0, skipped: 0, tracked: [], entries: [], index_sha256: null, matches: [], missingBlobs: [], error: ls.error };
  const { entries, index_sha256 } = ls;
  const tracked = entries.map((e) => e.path);
  const blobIds = headBlobIds(dir);
  if (blobIds === null) return { files_scanned: 0, skipped: 0, tracked: [], entries: [], index_sha256: null, matches: [], missingBlobs: [], error: 'ls-tree HEAD failed' };
  let scanned = 0;
  const matches = [];
  const missingBlobs = [];
  const untrusted = new Set();
  for (const rel of tracked) {
    const full = path.join(dir, rel);
    let st = null;
    try { st = fs.lstatSync(full); } catch (_e) { st = null; }
    if (st === null) {
      const spec = `HEAD:${rel}`;
      const type = snapGit(['-C', dir, 'cat-file', '-t', spec], dir);
      if (type.status !== 0 || type.stdout.trim() !== 'blob') continue; // a gitlink: no content in this object store
      const b = spawnSync(C.gitBin(), ['-C', dir, 'cat-file', 'blob', spec], { env: C.pinnedGitEnv(null, dir), maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
      if (b.status !== 0) return { files_scanned: scanned, skipped: 0, tracked, entries, index_sha256, matches, missingBlobs, blobIds, untrusted, error: `cat-file ${rel}: ${tail(String(b.stderr))}` };
      scanned++;
      missingBlobs.push({ path: rel, buf: b.stdout });
      matches.push(...scanSource(bufferSource(b.stdout), rel, withPositions, withLines));
      continue;
    }
    scanned++;
    const own = scanEntry(full, st, rel, withPositions, withLines);
    matches.push(...own);
    const id = blobIds.get(rel);
    if (id === undefined || diskBlobId(full) === id) continue;
    untrusted.add(rel);
    const spec = `HEAD:${rel}`;
    const b = spawnSync(C.gitBin(), ['-C', dir, 'cat-file', 'blob', spec], { env: C.pinnedGitEnv(null, dir), maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
    if (b.status !== 0) return { files_scanned: scanned, skipped: 0, tracked, entries, index_sha256, matches, missingBlobs, blobIds, untrusted, error: `cat-file ${rel}: ${tail(String(b.stderr))}` };
    matches.push(...surplusMatches(scanSource(bufferSource(b.stdout), rel, withPositions, withLines), own));
  }
  return { files_scanned: scanned, skipped: 0, tracked, entries, index_sha256, matches, missingBlobs, blobIds, untrusted };
}

/** gitleaks when on PATH, with a1's own config (never the reviewed repo's). */
function gitleaksScan(dir) {
  const bin = resolveTool('gitleaks'); // absolute path once, like python3 and codex (FR-016)
  if (bin === null) return { available: false, hit: false, findings: [] };
  const rdir = fs.mkdtempSync(path.join(os.tmpdir(), GITLEAKS_TMP_PREFIX));
  try {
    const report = path.join(rdir, 'report.json');
    const r = spawnSync(bin, ['detect', '--no-git', '--source', dir, '--no-banner', '--redact', '--config', GITLEAKS_CONFIG, '--report-format', 'json', '--report-path', report],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.error && r.error.code === 'ENOENT') return { available: false, hit: false, findings: [] };
    return { available: true, hit: r.status !== 0, findings: r.status !== 0 ? gitleaksFindings(report, dir) : [] };
  } finally {
    G.rmTree(rdir, { roots: [os.tmpdir()], prefix: GITLEAKS_TMP_PREFIX, force: true });
  }
}

/** Path + rule of a gitleaks JSON report (never the secret), paths relative to the scanned dir; an unreadable report gives one unplaced finding. */
function gitleaksFindings(report, dir) {
  const unplaced = [{ path: '(unplaced)', rule: 'gitleaks', line: 1, column: 1 }];
  try {
    const roots = [dir, fs.realpathSync(dir)];
    const raw = JSON.parse(fs.readFileSync(report, 'utf8'));
    const prefix = roots.find((p) => Array.isArray(raw) && raw.length > 0 && raw.every((e) => e && typeof e.File === 'string' && e.File.startsWith(`${p}/`)));
    return prefix === undefined ? unplaced : CH.fromGitleaksReport(raw, prefix);
  } catch (_e) { return unplaced; }
}

// ---------- snapshot ----------

function fetchInto(dir, sourceRepo, commit, depth) {
  const env = C.pinnedGitEnv(null, dir);
  const plain = git(['-C', dir, 'fetch', '--quiet', '--depth', String(depth), sourceRepo, commit], { env });
  if (plain.status === 0) return plain;
  // Older git refuses a bare sha as `want` unless the server allows it; for a local path the server is ours.
  return git(['-C', dir, 'fetch', '--quiet', '--depth', String(depth), `--upload-pack=${UPLOAD_PACK_FALLBACK}`, sourceRepo, commit], { env });
}

function stripRepoLocal(dir) {
  const removed = [];
  for (const name of REPO_LOCAL_STRIP) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) { G.rmTree(p, { roots: [dir], force: true }); removed.push(name); }
  }
  return removed;
}

function validateRefs(commit, base) {
  if (!REF_RE.test(commit)) throw C.inputError(`--commit must be a git revision (no leading dash, no whitespace; got ${JSON.stringify(commit.slice(0, 80))})`, 'bad_commit');
  if (base !== null && !REF_RE.test(base)) throw C.inputError(`--base must be a git revision (no leading dash, no whitespace; got ${JSON.stringify(base.slice(0, 80))})`, 'bad_base');
}

/** The clone alone (no scan): { ok, dir, commit, base, depth, repo_local_removed }
 * or { ok: false, reason: snapshot_failed, detail }. Head is fetched depth 1;
 * with `base`, base is fetched depth 1 too — nothing between them. Used by snapshot() and by
 * `allowlist propose|approve` (listing only). */
function cloneSnapshot(sourceRepo, commit, base) {
  const root = ensureSnapshotsRoot();
  const dir = fs.mkdtempSync(path.join(root, SNAP_PREFIX));
  fs.chmodSync(dir, DIR_MODE);
  const failed = (detail) => { removeDir(dir, root); return { ok: false, reason: X.REASONS.snapshot_failed, dir: null, detail }; };
  let baseSha = null;
  if (base) {
    const rb = git(['--no-replace-objects', '-C', sourceRepo, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    if (rb.status !== 0) return failed(`base ${base} does not resolve in ${sourceRepo}`);
    baseSha = rb.stdout.trim();
  }
  // Spec 014 Wave 10 / SEC-2: an EMPTY template dir (`--template=`), and no GIT_TEMPLATE_DIR / init.templateDir through the hermetic env —
  // a template would put a config (with `include.path`), info/attributes or hooks into the clone before any check.
  const init = git(['init', '--quiet', '--template=', dir], { env: C.pinnedGitEnv(null) });
  if (init.status !== 0) return failed(`init: ${tail(init.stderr || String(init.error))}`);
  const fetch = fetchInto(dir, sourceRepo, commit, 1);
  if (fetch.status !== 0) return failed(`fetch ${commit} (depth 1): ${tail(fetch.stderr || String(fetch.error))}`);
  const co = snapGit(['-C', dir, 'checkout', '--quiet', 'FETCH_HEAD'], dir);
  if (co.status !== 0) return failed(`checkout: ${tail(co.stderr)}`);
  const head = snapGit(['-C', dir, 'rev-parse', 'HEAD'], dir);
  if (head.status !== 0) return failed(`rev-parse: ${tail(head.stderr)}`);
  if (baseSha !== null && baseSha !== head.stdout.trim()) {
    const fb = fetchInto(dir, sourceRepo, baseSha, 1);
    if (fb.status !== 0) return failed(`fetch base ${baseSha.slice(0, 12)} (depth 1): ${tail(fb.stderr || String(fb.error))}`);
  }
  return { ok: true, dir, commit: head.stdout.trim(), base: baseSha, depth: 1, repo_local_removed: stripRepoLocal(dir) };
}

/**
 * Spec 025 W5, design review: a snapshot that holds ONLY the named design file. A fresh `git init` (empty template, pinned config) plus one
 * commit of that single file — no other path, no other blob, no history from the repo. `only` = { rel, source } (repo-relative path inside
 * the snapshot, absolute realpath of the file to copy). Same result shape as cloneSnapshot (base null).
 */
function cloneOnly(only) {
  const root = ensureSnapshotsRoot();
  const dir = fs.mkdtempSync(path.join(root, SNAP_PREFIX));
  fs.chmodSync(dir, DIR_MODE);
  const failed = (detail) => { removeDir(dir, root); return { ok: false, reason: X.REASONS.snapshot_failed, dir: null, detail }; };
  const buf = Buffer.isBuffer(only.bytes) ? only.bytes : C.readNoFollow(only.source, X.MAX_RESULT_BYTES * 4); // SEC-2: the bytes the gate already hashed
  if (buf === null) return failed(`design file ${only.rel} is not a readable regular file`);
  const init = git(['init', '--quiet', '--template=', dir], { env: C.pinnedGitEnv(null) });
  if (init.status !== 0) return failed(`init: ${tail(init.stderr || String(init.error))}`);
  const dest = path.join(dir, only.rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: DIR_MODE });
  fs.writeFileSync(dest, buf, { mode: FILE_MODE });
  const who = { GIT_AUTHOR_NAME: 'a1-xprov', GIT_AUTHOR_EMAIL: 'xprov@invalid', GIT_COMMITTER_NAME: 'a1-xprov', GIT_COMMITTER_EMAIL: 'xprov@invalid' };
  const env = { ...C.pinnedGitEnv(null, dir), ...who };
  const add = git(['-C', dir, '--literal-pathspecs', 'add', '--', only.rel], { env });
  if (add.status !== 0) return failed(`add: ${tail(add.stderr)}`);
  const commit = git(['-C', dir, 'commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'a1-xprov design snapshot'], { env });
  if (commit.status !== 0) return failed(`commit: ${tail(commit.stderr)}`);
  const head = snapGit(['-C', dir, 'rev-parse', 'HEAD'], dir);
  if (head.status !== 0) return failed(`rev-parse: ${tail(head.stderr)}`);
  return { ok: true, dir, commit: head.stdout.trim(), base: null, depth: 1, repo_local_removed: [] };
}

// ---------- outbound sides: base blobs, input copies, the diff hash (Wave 7) ----------

/** git with the environment the runner's own git runs under: an empty HOME (no
 * global config), GIT_CONFIG_NOSYSTEM=1, the caller's PATH and locale. Buffer stdout. */
function runnerLikeGit(dir, args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), GITHOME_TMP_PREFIX));
  try {
    const env = { ...C.pinnedGitEnv({}, dir), PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
    for (const [k, v] of Object.entries(process.env)) if (k === 'LANG' || k.startsWith('LC_')) env[k] = v;
    return spawnSync(C.gitBin(), ['-C', dir, ...args], { env, maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    G.rmTree(home, { roots: [os.tmpdir()], prefix: GITHOME_TMP_PREFIX, force: true });
  }
}

/** Base-side blobs of every path the outbound diff touches: { blobs: [{ path,
 * buf }], paths: [every path of the diff, deletions and both rename sides] }. */
function baseSideBlobs(dir, baseSha) {
  const names = runnerLikeGit(dir, ['diff', '--no-ext-diff', '--name-only', '--no-renames', '-z', baseSha, '--']);
  if (names.status !== 0) return { error: `diff --name-only ${baseSha.slice(0, 12)}: ${tail(String(names.stderr))}` };
  const blobs = [];
  const paths = names.stdout.toString('utf8').split('\0').filter(Boolean);
  for (const rel of paths) {
    const spec = `${baseSha}:${rel}`;
    const type = snapGit(['-C', dir, 'cat-file', '-t', spec], dir);
    if (type.status !== 0 || type.stdout.trim() !== 'blob') continue; // added in the wave, or a gitlink (the runner refuses those)
    const b = spawnSync(C.gitBin(), ['-C', dir, 'cat-file', 'blob', spec], { env: C.pinnedGitEnv(null, dir), maxBuffer: C.GIT_MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
    if (b.status !== 0) return { error: `cat-file ${rel}: ${tail(String(b.stderr))}` };
    blobs.push({ path: rel, buf: b.stdout });
  }
  return { blobs, paths };
}

/** Path NAMES leave too (the runner's change manifest and diff headers): the
 * first outbound path that matches a secret pattern, as { pattern, ref } —
 * `ref` is a 12-character sha256 of the path, never the path itself, because
 * the name can be the secret (Codex R1, live inspect 2026-10-03). Path hits
 * are never allowlisted. For the prefix-token patterns
 * (X.PATH_NAME_BOUNDARY_PATTERNS) a match counts only if the character before
 * it is not [A-Za-z0-9] (start, `/`, `.`, `_`, `-`, `=` … still count) —
 * `ta|sk-assignment-…` in a test file name, measured 2026-10-05. Keyword
 * patterns keep no boundary (`dbPassword=…` hits). The two `sk-` patterns carry
 * the boundary in their own definition, so the content scan has it as well. */
const PATH_NAME_PATTERNS = Object.freeze(X.SECRET_PATTERNS.map((s) => Object.freeze({
  name: s.name,
  re: X.PATH_NAME_BOUNDARY_PATTERNS.includes(s.name)
    ? new RegExp(`${X.TOKEN_BOUNDARY}(?:${s.re.source})`, s.re.flags.replace('g', ''))
    : new RegExp(s.re.source, s.re.flags.replace('g', '')),
})));
function pathNameHit(paths) {
  for (const p of paths) {
    const hit = PATH_NAME_PATTERNS.find((s) => s.re.test(p));
    if (hit) return { pattern: hit.name, ref: C.sha256(Buffer.from(p, 'utf8')).slice(0, 12) };
  }
  return null;
}

/** Copies the inputs into `<dir>.inputs/` (0700, files 0600). `inputs` =
 * [{ key: 'plan'|'feedback', source, label }]. Returns { inputsDir, copies,
 * labels } — never reads through a symlinked source. */
function copyInputs(dir, inputs) {
  const inputsDir = `${dir}${INPUTS_SUFFIX}`;
  if (!fs.existsSync(inputsDir)) fs.mkdirSync(inputsDir, { mode: DIR_MODE });
  fs.chmodSync(inputsDir, DIR_MODE);
  const copies = {};
  const labels = [];
  for (const i of inputs || []) {
    if (!Buffer.isBuffer(i.bytes) && !fs.lstatSync(i.source).isFile()) throw C.inputError(`${i.source}: not a regular file`, 'input_not_a_file');
    const dest = path.join(inputsDir, INPUT_FILES[i.key]);
    fs.writeFileSync(dest, Buffer.isBuffer(i.bytes) ? i.bytes : fs.readFileSync(i.source), { mode: FILE_MODE }); // a design review passes the bytes it already read (SEC-2)
    copies[i.key] = dest;
    labels.push({ dest, label: i.label });
  }
  // `xprov run` accepts only these copies and re-hashes them right before the
  // spawn against this record (Codex R1, live inspect 2026-10-03).
  const record = Object.fromEntries(Object.entries(copies).map(([k, p]) => [k, C.sha256(fs.readFileSync(p))]));
  fs.writeFileSync(path.join(inputsDir, INPUTS_RECORD_FILE), `${JSON.stringify(record)}\n`, { mode: FILE_MODE });
  return { inputsDir, copies, labels };
}

/** gitleaks over in-memory blobs, written to a 0700 temp dir that is removed. */
function gitleaksBlobs(blobs) {
  if (blobs.length === 0) return { available: true, hit: false, findings: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), BASE_TMP_PREFIX));
  try {
    blobs.forEach((b, n) => {
      const dest = path.join(tmp, String(n), b.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: DIR_MODE });
      fs.writeFileSync(dest, b.buf, { mode: FILE_MODE });
    });
    return gitleaksScan(tmp);
  } finally {
    G.rmTree(tmp, { roots: [os.tmpdir()], prefix: BASE_TMP_PREFIX, force: true });
  }
}

/** The allowlist fields every snapshot result carries (FR-030 g). */
function allowlistReport(al) {
  return {
    allowlisted_hits: al.allowlisted_hits, allowlist_anchor: al.anchor, allowlist_approved_blob: al.approved_blob,
    allowlist_stale: al.stale, allowlisted: al.allowlisted, uncovered: al.uncovered, allowlist_note: al.note,
    scoped_hits: al.scoped_hits, scoped_uncovered: al.scoped_uncovered, // spec 012 FR-023: counts per (prefix, pattern), never values
  };
}

/** Review target + scan. `primaryRoot` is the checkout every FR-030 git read
 * runs against (default: sourceRepo); `gateKind` is 'plan' or 'inspect'
 * (default: inspect when `base` is given). */
/** Every side that leaves: the tree (incl. stripped HEAD blobs), the base side,
 * path names, the input copies. Returns the pieces, or { fail: { reason, … } }. */
function scanOutbound(dir, cl, inputs, none) {
  const scan = scanTrackedFiles(dir, { lines: true });
  if (scan.error) return { fail: { reason: X.REASONS.snapshot_failed, detail: `ls-files: ${scan.error}`, ...none } };
  // Base side: what the outbound diff carries from <base>.
  const base_ = cl.base === null ? { blobs: [], paths: [] } : baseSideBlobs(dir, cl.base);
  if (base_.error) return { fail: { reason: X.REASONS.snapshot_failed, detail: base_.error, ...none } };
  // Path names first — before any report could list a path (side `path`, never allowlisted).
  const nameHit = pathNameHit([...new Set([...scan.tracked, ...base_.paths])]);
  if (nameHit) {
    return { fail: { reason: X.REASONS.secret_in_snapshot, secret_pattern: nameHit.pattern, secret_side: 'path', reason_detail: 'path_name', detail: `path #${nameHit.ref}`, files_scanned: scan.files_scanned, ...none } };
  }
  // Inputs: the copies the runner will read, scanned under their repo labels.
  let ins;
  try { ins = copyInputs(dir, inputs); } catch (e) { return { fail: { reason: X.REASONS.snapshot_failed, detail: e.message, ...none } }; }
  return {
    scan, base_, ins,
    trust: { head: headTrust(dir, scan), base: { sha: new Map(base_.blobs.map((b) => [b.path, blobIdOf(b.buf)])), untrusted: new Set() } },
    baseMatches: base_.blobs.flatMap((b) => scanSource(bufferSource(b.buf), b.path, false, true)),
    inputMatches: ins.labels.flatMap((l) => scanEntry(l.dest, fs.lstatSync(l.dest), l.label, false)),
  };
}

/** Paths that carry an attribute which rewrites content on checkout. */
const REWRITE_ATTRS = Object.freeze(['working-tree-encoding', 'filter', 'ident']);

/** Paths (of `paths`) with a content-rewriting attribute in the clone; all of them when git cannot say. */
function rewrittenPaths(dir, paths) {
  const r = snapGit(['-C', dir, 'check-attr', '-z', '--stdin', ...REWRITE_ATTRS], dir, { input: paths.join('\0') + '\0', stdio: ['pipe', 'pipe', 'pipe'] });
  if (r.status !== 0 || r.error) return new Set(paths);
  const t = r.stdout.split('\0');
  const hit = new Set();
  for (let i = 0; i + 2 < t.length; i += 3) if (t[i + 2] !== 'unspecified' && t[i + 2] !== 'unset') hit.add(t[i]);
  return hit;
}

/** SEC-1: which scanned head paths are provably their committed blob. { sha: path → blob id at HEAD,
 * untrusted: paths whose bytes on disk differ from that blob (scanTrackedFiles), have no blob id, or carry a
 * rewriting attribute }. Attributes are checked for paths with matches only. */
function headTrust(dir, scan) {
  const paths = [...new Set(scan.matches.map((m) => m.path))];
  const sha = new Map();
  const untrusted = new Set(scan.untrusted);
  const rewritten = paths.length ? rewrittenPaths(dir, paths) : new Set();
  for (const p of paths) {
    const id = scan.blobIds.get(p);
    if (id === undefined || rewritten.has(p)) untrusted.add(p);
    if (id !== undefined) sha.set(p, id);
  }
  return { sha, untrusted };
}

/** FR-030 (e): gitleaks over the tree, the base blobs, the stripped HEAD blobs and
 * the input copies (only the copies — not inputs.json); never allowlisted. */
function gitleaksAll(dir, out) {
  const gl = gitleaksScan(dir);
  const inputBlobs = out.ins.labels.map((l) => ({ path: path.basename(l.dest), buf: fs.readFileSync(l.dest) }));
  const blobs = gitleaksBlobs([...out.base_.blobs, ...out.scan.missingBlobs, ...inputBlobs]);
  // tree findings sit on the head side; blob findings (base, stripped HEAD blobs, inputs) are never excludable
  const findings = [...gl.findings.map((f) => ({ ...f, side: 'head' })), ...blobs.findings.map((f) => ({ ...f, side: 'blob' }))];
  return { available: gl.available, hit: gl.hit || blobs.hit, findings };
}

/** sha256 of the diff the runner will hash (`git diff --binary <base>` under the runner-like env): { sha } or { error }. */
function diffSha256(dir, base) {
  const d = runnerLikeGit(dir, ['diff', '--no-ext-diff', '--no-textconv', '--binary', base, '--']);
  return d.status !== 0 ? { error: `diff --binary: ${tail(String(d.stderr))}` } : { sha: C.sha256(d.stdout) };
}

/** Detective TOCTOU anchor: the diff the runner will hash, hashed now. */
function storeDiffHash(dir, cl, inputsDir) {
  if (cl.base === null) return { sha: null };
  const { sha, error } = diffSha256(dir, cl.base);
  if (error) return { error };
  fs.writeFileSync(path.join(inputsDir, DIFF_SHA_FILE), `${sha}\n`, { mode: FILE_MODE });
  return { sha };
}

/** FR-005: the scan-pass record of a snapshot that passed every check, plus the nonce next to it.
 * { ok: true } or { error } — the caller fails the snapshot and removes the dirs on an error. */
function writeScanPass({ dir, cl, out, hash, gl, repoKey }) {
  const tree = snapGit(['-C', dir, 'rev-parse', 'HEAD^{tree}'], dir);
  const statusSha = statusSha256(dir);
  const inputs = storedInputHashes(dir);
  const gitMeta = gitDirProblem(dir) === null ? gitMetaSha256(dir) : null;
  const content = workTreeContentSha256(dir);
  if (tree.status !== 0 || statusSha === null || inputs === null || gitMeta === null || content === null) return { error: 'scan record: tree, status, git metadata, work-tree content or input hashes unavailable' };
  const nonce = SR.newNonce();
  try {
    fs.writeFileSync(path.join(`${dir}${INPUTS_SUFFIX}`, NONCE_FILE), `${nonce}\n`, { mode: FILE_MODE });
    SR.writeScanRecord(path.basename(dir), {
      version: 1, snapshot: fs.realpathSync(dir), repo_key: repoKey, commit: cl.commit, base: cl.base, tree: tree.stdout.trim(),
      index_sha256: out.scan.index_sha256, status_sha256: statusSha, content_sha256: content, git_meta_sha256: gitMeta, diff_sha256: hash.sha, inputs, gitleaks: gl.available, nonce, ts: new Date().toISOString(),
    });
  } catch (e) {
    return { error: `scan record: ${e.message}` };
  }
  return { ok: true };
}

/** Pattern hits carry no position; the hits record (xprov consent question --kind allowlist) needs line and column. */
function positionedHits(dir, hits) {
  const out = [];
  for (const h of hits) {
    if (h.side !== 'head' || !CH.plainRelPath(h.path)) continue;
    if (Number.isInteger(h.line) && Number.isInteger(h.column)) { out.push(h); continue; }
    const full = path.join(dir, h.path);
    let st = null;
    try { st = fs.lstatSync(full); } catch (_e) { continue; }
    for (const m of scanEntry(full, st, h.path, true, false)) if (m.pattern === h.rule && Number.isInteger(m.line)) out.push({ ...h, line: m.line, column: m.column });
  }
  return out;
}

/** The scan hits record of a stopped scan (changed-line hits), or null when nothing is recordable. */
function writeHitsRecord(dir, cl, hits, repoKey) {
  const usable = positionedHits(dir, hits);
  if (usable.length === 0) return null;
  try {
    CH.writeHits(path.basename(dir), EX.hitsRecordFor({ basename: path.basename(dir), repoKey, commit: cl.commit, hits: usable }));
    return path.basename(dir);
  } catch (_e) { return null; }
}

/** The failed-scan fields of a secret stop: the first hit as before, plus what FR-029 decides (excludable paths, or the recorded changed hits). */
const hitsOf = (al, gl) => [
  ...al.uncovered.map((u) => ({ path: u.path, rule: u.pattern, side: u.side || 'head' })),
  ...gl.findings.map((f) => ({ path: f.path, rule: f.rule, side: f.side, line: f.line, column: f.column })),
];
const classifyHits = (hits, out, canExclude) => EX.classify(hits, { changed: new Set(out.base_.paths), inputs: new Set(out.ins.labels.map((l) => l.label)), tracked: new Set(out.scan.tracked), canExclude });

/**
 * FR-014 / FR-029 (wave 12): the changed-line hits the owner approved in the chat (hit-approvals.json, see xprov-hit-cover.cjs) let the scan
 * through. [{ path, rule, audit }] when EVERY hit of the stop is a changed-line hit with a valid approval of this blob, else null (the stop stands).
 */
function approvedChangedHits({ root, dir, cl, out, al, gl, repoKey, canExclude }) {
  const cls = classifyHits(hitsOf(al, gl), out, canExclude);
  if (cls.excludable.length > 0 || cls.changed.length === 0) return null;
  const counts = new Map();
  for (const h of positionedHits(dir, cls.changed)) counts.set(`${h.path}\t${h.rule}`, (counts.get(`${h.path}\t${h.rule}`) || 0) + 1);
  const cov = HC.coverage(cls.changed, { root, repoKey, commit: cl.commit, counts });
  return cov.covered ? cov.approved : null;
}

function secretStop({ dir, cl, out, al, gl, repoKey, canExclude }) {
  const hits = hitsOf(al, gl);
  const cls = classifyHits(hits, out, canExclude);
  const first = al.uncovered.length
    ? { secret_pattern: al.uncovered[0].pattern, secret_side: al.uncovered[0].side || 'head', reason_detail: al.unresolved ? X.ALLOWLIST_DETAILS.anchor_unresolved : null }
    : { secret_pattern: 'gitleaks', reason_detail: 'gitleaks' };
  const scan = cls.excludable.length ? null : writeHitsRecord(dir, cl, cls.changed.length ? cls.changed : hits, repoKey);
  return { reason: X.REASONS.secret_in_snapshot, ...first, excludable: cls.excludable, scan_record: scan };
}

function snapshotPass(opts, exclude) {
  const sourceRepo = path.resolve(opts.sourceRepo);
  const commit = String(opts.commit);
  const base = opts.base === undefined || opts.base === null ? null : String(opts.base);
  validateRefs(commit, base);
  const primaryRoot = opts.primaryRoot ? path.resolve(opts.primaryRoot) : sourceRepo;
  const gateKind = opts.gateKind || (base === null ? 'plan' : 'inspect');
  const none = allowlistReport(AL.NO_ALLOWLIST);
  // FR-030 (b): the reviewed checkout must share the primary checkout's object store.
  const primaryCommon = C.commonDirOf(primaryRoot);
  if (primaryCommon === null || primaryCommon !== C.commonDirOf(sourceRepo)) {
    return { ok: false, reason: X.REASONS.snapshot_failed, snapshot: null, commit, detail: `${sourceRepo} does not share the git-common-dir of the primary checkout ${primaryRoot}`, ...none };
  }
  // Read before ensureSnapshotsRoot() tightens ~/.a1-xprov: a 0755 directory must count as "no store" (FR-030 j).
  const approvals = AL.readApprovals();
  const cl = opts.only ? cloneOnly(opts.only) : cloneSnapshot(sourceRepo, commit, base); // spec 025 W5: a design review snapshots the one named file only
  if (!cl.ok) return { ok: false, reason: cl.reason, snapshot: null, commit, detail: cl.detail, ...none };
  const dir = cl.dir;
  const failed = (extra) => { removeSnapshotDirs(dir); return { ok: false, snapshot: null, commit, ...extra }; };
  if (exclude) { // FR-029: the second pass runs on a clone without the unchanged files that held a hit
    const ex = EX.excludeFromClone(dir, exclude.map((h) => h.path), [cl.commit, cl.base].filter(Boolean));
    if (!ex.ok) return failed({ reason: X.REASONS.snapshot_failed, detail: ex.detail, ...none });
  }
  const out = scanOutbound(dir, cl, opts.inputs, none);
  if (out.fail) return failed(out.fail);
  const al = AL.evaluate({
    root: primaryRoot, commitSha: cl.commit, gateKind, matches: out.scan.matches, tracked: out.scan.tracked, approvals, baseSha: cl.base, trust: out.trust,
    extra: [{ side: 'base', matches: out.baseMatches }, { side: 'input', matches: out.inputMatches }],
  });
  const report = allowlistReport(al);
  const counts = { files_scanned: out.scan.files_scanned, base_files_scanned: out.base_.blobs.length, inputs_scanned: out.ins.labels.length };
  if (al.fail) return failed({ reason: al.fail.reason, reason_detail: al.fail.reason_detail || null, detail: al.fail.detail || null, ...counts, ...report });
  const gl = gitleaksAll(dir, out);
  let approved = [];
  if (al.uncovered.length || gl.hit) {
    const stopArgs = { dir, cl, out, al, gl, repoKey: primaryCommon, canExclude: exclude === null && cl.base !== null };
    approved = approvedChangedHits({ root: primaryRoot, ...stopArgs }) || [];
    if (approved.length === 0) return failed({ ...secretStop(stopArgs), ...counts, ...report });
  }
  const hash = storeDiffHash(dir, cl, out.ins.inputsDir);
  if (hash.error) return failed({ reason: X.REASONS.snapshot_failed, detail: hash.error, ...none });
  const rec = writeScanPass({ dir, cl, out, hash, gl, repoKey: primaryCommon });
  if (rec.error) return failed({ reason: X.REASONS.snapshot_failed, detail: rec.error, ...none });
  return {
    ok: true, snapshot: dir, commit: cl.commit, base: cl.base, depth: cl.depth, ...counts,
    files_skipped: 0, repo_local_removed: cl.repo_local_removed, gitleaks: gl.available,
    inputs: out.ins.copies, diff_sha256: hash.sha, ...report, ...(approved.length ? { uncovered: [], approved_hits: approved } : {}),
  };
}

/** Review target + scan (see snapshotPass). FR-029: when every hit sits in a file the diff does not change, the clone is made again
 * without those files and scanned again; the result lists them (path + rule id, never a value). */
function snapshot(opts) {
  const first = snapshotPass(opts, null);
  if (first.ok || !Array.isArray(first.excludable) || first.excludable.length === 0) return first;
  const note = EX.noteInputs(opts.inputs, first.excludable); // Samuel W9-2: the reviewer is told which files it did not see
  try { return { ...snapshotPass({ ...opts, inputs: note.inputs }, first.excludable), excluded: first.excludable }; } finally { note.cleanup(); }
}

/** The input-copy hashes `snapshot()` recorded next to the snapshot, or null. */
function storedInputHashes(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(`${dir}${INPUTS_SUFFIX}`, INPUTS_RECORD_FILE), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch (_e) { return null; }
}

/** The diff hash `snapshot()` stored next to the snapshot, or null. */
function storedDiffSha(dir) {
  try { return fs.readFileSync(path.join(`${dir}${INPUTS_SUFFIX}`, DIFF_SHA_FILE), 'utf8').trim(); } catch (_e) { return null; }
}

function removeSnapshotDirs(dir) {
  removeDir(dir);
  removeDir(`${dir}${INPUTS_SUFFIX}`);
  try { SR.removeScanRecord(path.basename(dir)); } catch (_e) { /* a non-snapshot name has no record */ }
}

/** Remove one snapshot; only a direct `snap-*` child of the snapshots root qualifies. */
function cleanupSnapshot(dir) {
  const root = path.resolve(X.snapshotsDir());
  const target = path.resolve(dir);
  const rel = path.relative(root, target);
  const direct = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep);
  if (!direct || !path.basename(target).startsWith(SNAP_PREFIX)) {
    throw C.inputError(`${target} is not a snapshot under ${root}; refusing to remove it`, 'not_a_snapshot');
  }
  if (fs.existsSync(target) && fs.realpathSync(path.dirname(target)) !== fs.realpathSync(root)) {
    throw C.inputError(`${target} does not resolve under ${root}; refusing to remove it`, 'not_a_snapshot');
  }
  removeSnapshotDirs(target);
  return target;
}

// ---------- CLI ----------

// Usage errors are thrown as typed A1_INPUT errors; the facade prints `error: …` and exits 2.
const usage = (msg) => C.usageThrow('snapshot', msg);

function cmdXprovSnapshot(args) {
  const flags = parseFlags(args, { repo: 'str', commit: 'str', base: 'str', remove: 'str', plan: 'str', feedback: 'str' });
  if (flags._.length) usage(`unexpected argument ${JSON.stringify(String(flags._[0]).slice(0, 80))}`);
  if (flags.remove !== undefined) {
    const removed = cleanupSnapshot(flags.remove); // A1_INPUT → facade exit 2
    writeStdoutSync(`${JSON.stringify({ removed }, null, 2)}\n`);
    process.exitCode = X.EXIT_PASS;
    return;
  }
  if (!flags.repo || !flags.commit) usage('--repo <path> and --commit <rev> are required');
  if (!REF_RE.test(String(flags.commit))) usage(`--commit must be a git revision without a leading dash or whitespace (got ${JSON.stringify(String(flags.commit).slice(0, 80))})`);
  if (flags.base !== undefined && !REF_RE.test(String(flags.base))) usage('--base must be a git revision without a leading dash or whitespace');
  const repo = path.resolve(flags.repo);
  if (!fs.existsSync(path.join(repo, '.git'))) usage(`--repo is not a git checkout: ${repo}`);
  const top = C.gitOut(['rev-parse', '--show-toplevel']); // FR-030 (b): the primary checkout is the cwd's
  const primaryRoot = top === null ? repo : top.trim();
  // Wave 7: the inputs `xprov run` will send are copied and scanned here.
  const label = (p) => { const rel = path.relative(primaryRoot, path.resolve(p)); return rel.startsWith('..') || path.isAbsolute(rel) ? path.basename(p) : rel; };
  const inputs = [];
  for (const key of ['plan', 'feedback']) {
    if (flags[key] === undefined) continue;
    if (!fs.existsSync(String(flags[key]))) usage(`--${key} not found: ${flags[key]}`);
    const sourceWrong = key === 'feedback' ? RUN_FEEDBACK.sourceProblem(String(flags[key]), primaryRoot) : null; // spec 038 SEC-6
    if (sourceWrong) usage(sourceWrong);
    inputs.push({ key, source: path.resolve(String(flags[key])), label: label(String(flags[key])) });
  }
  const r = snapshot({ sourceRepo: repo, commit: flags.commit, base: flags.base, primaryRoot, inputs });
  if (!r.ok) {
    process.stderr.write(`xprov snapshot: ${r.reason}${r.reason_detail ? `/${r.reason_detail}` : ''}${r.secret_pattern ? ` (pattern ${r.secret_pattern})` : ''}${r.detail ? ` — ${r.detail}` : ''}\n`);
    for (const u of r.uncovered || []) process.stderr.write(`  uncovered: ${u.path} · ${u.pattern}\n`);
    for (const u of r.scoped_uncovered || []) process.stderr.write(`  scoped_uncovered: ${u.prefix} · ${u.pattern} · count ${u.count} · ${u.reason}${u.side ? ` · ${u.side}` : ''}\n`);
  }
  if (r.allowlist_note) process.stderr.write(`xprov snapshot: allowlist: ${r.allowlist_note}\n`);
  for (const s of r.allowlist_stale || []) process.stderr.write(`xprov snapshot: allowlist_stale: ${s.path} · ${s.pattern}\n`);
  writeStdoutSync(`${JSON.stringify(r, null, 2)}\n`);
  process.exitCode = r.ok ? X.EXIT_PASS : X.EXIT_FAIL;
}

module.exports = {
  snapshot, cloneSnapshot, cleanupSnapshot, removeDir, scanTrackedFiles, utf16Mode, gitleaksScan, ensureSnapshotsRoot, cmdXprovSnapshot,
  pathNameHit, SNAP_PREFIX, REPO_LOCAL_STRIP, GITLEAKS_CONFIG, REF_RE, LINE_MAX_CHARS, LINE_CONTEXT_CHARS,
  INPUTS_SUFFIX, INPUT_FILES, NONCE_FILE, storedDiffSha, storedInputHashes, lsFilesStaged, statusSha256, gitMetaSha256, gitDirProblem, workTreeContentSha256, diffSha256,
};
