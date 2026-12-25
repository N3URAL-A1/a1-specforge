#!/usr/bin/env node
'use strict';
// github-remote.cjs - the GitHub remote of a freshly scaffolded project (a1-new-project, Phase 1).
//
//   check  --root <dir>
//   create --root <dir> --host <h> --account <a> --owner <o> --name <n> --visibility private|public
//
// Prints one JSON object. Exit 0 done, 1 refused or failed with a named reason, 2 usage error.
// Order: every local check, then gh; the commit that will leave is scanned before the repo is created,
// and the push names exactly that commit id. Nothing is ever deleted.
// Remaining risk: a pre-push hook (also the one git-lfs installs) runs after the last check.
// The gh behaviour (lookup answer, repo create, credential helper) was run once against GitHub (2026-12-25: private
// repo of an organisation, HTTPS remote, no workflow file in the push); the tests use a fake gh.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', '..', '..', '_shared', 'lib');
const { filterOutput } = require(path.join(LIB, 'xprov-filter.cjs'));
const { pathNameHit, utf16Mode } = require(path.join(LIB, 'xprov-snapshot.cjs'));
const { SECRET_PATTERNS } = require(path.join(LIB, 'xprov.cjs'));
const { envWithoutGitRedirects } = require(path.join(LIB, 'git-env.cjs'));

const MIB = 1024 * 1024;
const MAX_FILE_BYTES = 100 * MIB; // GitHub refuses a larger file, after the repo exists
const WINDOW_BYTES = 5 * MIB;
const OVERLAP_BYTES = 512;
const LIST_BUFFER = 64 * MIB;
const MESSAGE_BUFFER = MIB;
const BATCH_BYTES = 64 * MIB;
const BATCH_HEADER_BYTES = 200;
const DETAIL_CHARS = 2000;
const DEFAULT_LIMITS = Object.freeze({ gh: 30000, git: 30000, commit: 120000, create: 60000, push: 240000 });
const SUBJECT = 'chore: initial scaffold';
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const NAME_RE = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/;
const HTTPS_RE = /^https:\/\/(?:[^/@]*@)?([^/]+)\//i;
const SIGNATURE_MARKER_RE = /-----(?:BEGIN|END) (?:PGP SIGNATURE|SSH SIGNATURE|SIGNED MESSAGE)-----/g;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}(?::\d{1,5})?$/;
const HTML_URL_RE = /^https:\/\/([^/]+)\//;
const CREDENTIAL_FILES = Object.freeze(['.envrc', '.netrc', '.pgpass']);
const DROPPED_ENV_RE = /^(DEBUG|GIT_CURL_VERBOSE|GIT_TRACE.*)$/;
const IDENT_RE = /^(.+) <(.+)> \d+ [+-]\d+$/;
const REFUSED_CONFIG = Object.freeze([
  ['url.*.insteadOf', /^url\..*\.insteadof$/i],
  ['url.*.pushInsteadOf', /^url\..*\.pushinsteadof$/i],
  ['http.*', /^http\./i],
  ['credential.*', /^credential\./i],
  ['core.sshCommand', /^core\.sshcommand$/i],
  ['core.gitProxy', /^core\.gitproxy$/i],
  ['core.askPass', /^core\.askpass$/i],
  ['includeIf.hasconfig:*', /^includeif\.hasconfig:/i],
  ['lfs.url', /^lfs\.url$/i],
  ['lfs.pushurl', /^lfs\.pushurl$/i],
  ['lfs.<url>.*', /^lfs\..*[:/].*\.[^.]+$/i],
  ['remote.<name>.lfsurl', /^remote\..*\.lfs(push)?url$/i],
  ['filter.*.clean', /^filter\..*\.clean$/i],
  ['filter.*.smudge', /^filter\..*\.smudge$/i],
  ['filter.*.process', /^filter\..*\.process$/i],
]);
/** The families a .lfsconfig file can use to name another server. */
const LFS_FAMILIES = Object.freeze(REFUSED_CONFIG.filter(([name]) => /lfs/.test(name)));
const FLAGS = Object.freeze({
  check: Object.freeze(['root']),
  create: Object.freeze(['root', 'host', 'account', 'owner', 'name', 'visibility']),
});
const USAGE = 'usage: github-remote.cjs check --root <dir>\n'
  + '       github-remote.cjs create --root <dir> --host <h> --account <a> --owner <o> --name <n> --visibility private|public';

class UsageError extends Error {}

/** A refusal or a failure with a named reason; ${fields} go into the JSON answer. */
class Stop extends Error {
  constructor(reason, fields = {}) {
    super(reason);
    this.answer = Object.freeze({ ok: false, reason, ...fields });
  }
}

// ---------- arguments ----------

const validName = (v) => NAME_RE.test(v) && v !== '.' && v !== '..' && !/\.git$/i.test(v);
const VALIDATORS = Object.freeze({
  root: (v) => v !== '',
  host: (v) => HOST_RE.test(v),
  account: (v) => LOGIN_RE.test(v),
  owner: (v) => LOGIN_RE.test(v),
  name: validName,
  visibility: (v) => v === 'private' || v === 'public',
});

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.prototype.hasOwnProperty.call(FLAGS, command)) throw new UsageError('unknown or missing subcommand');
  const entries = [];
  for (let i = 0; i < rest.length; i += 2) {
    const key = FLAGS[command].find((f) => rest[i] === '--' + f);
    if (!key) throw new UsageError('unknown argument for ' + command);
    if (entries.some(([k]) => k === key)) throw new UsageError('repeated flag --' + key);
    const value = rest[i + 1];
    if (value === undefined || !VALIDATORS[key](value)) throw new UsageError('missing or invalid value for --' + key);
    entries.push([key, value]);
  }
  const missing = FLAGS[command].filter((f) => !entries.some(([k]) => k === f));
  if (missing.length) throw new UsageError('missing --' + missing.join(', --'));
  return Object.freeze({ command, ...Object.fromEntries(entries) });
}

// ---------- child processes ----------

function childEnv(source) {
  const { GH_FORCE_TTY, ...base } = envWithoutGitRedirects(source);
  return {
    ...Object.fromEntries(Object.entries(base).filter(([key]) => !DROPPED_ENV_RE.test(key))),
    GH_DEBUG: '', // set and empty: with it unset gh falls back to DEBUG
    GIT_NO_LAZY_FETCH: '1', // a missing object must not start a promisor remote's program
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1', // set after the drop list, which removes it: scan and push must see the same objects
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
  };
}

/** One child process, no shell. ${ctx} holds root, env and limits. */
function run(ctx, bin, args, { limit = ctx.limits.git, maxBuffer = MESSAGE_BUFFER, input } = {}) {
  const res = spawnSync(bin, args, {
    cwd: ctx.root, env: ctx.env, timeout: limit, maxBuffer, input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  const error = res.error ? res.error.code : null;
  return {
    ok: !error && res.status === 0,
    error,
    limit,
    stdout: res.stdout || Buffer.alloc(0),
    stderr: res.stderr || Buffer.alloc(0),
  };
}

const git = (ctx, args, options) => run(ctx, 'git', ['-c', 'core.fsmonitor=false', ...args], options);
const gh = (ctx, args, options) => run(ctx, 'gh', args, { limit: ctx.limits.gh, ...options });
const line = (res) => res.stdout.toString('utf8').replace(/\r?\n$/, '');
const quoted = (text) => "'" + text.replace(/'/g, "'\\''") + "'";
const gitAt = (root) => 'git -C ' + quoted(root);
const amendHint = (root) => 'The local commit stays, nothing is on GitHub. Fix the file or the hook, then run: '
  + gitAt(root) + ' add -A && ' + gitAt(root) + ' commit --amend -m "' + SUBJECT + '"';

/** The NUL-terminated records of an output, as Buffers. */
function splitNul(buf) {
  const out = [];
  let start = 0;
  for (let end = buf.indexOf(0); end !== -1; end = buf.indexOf(0, start)) {
    out.push(buf.subarray(start, end));
    start = end + 1;
  }
  return out;
}

/** The original error text: filtered over the full text first, cut afterwards. */
function errorFields(res) {
  const notes = [];
  if (res.error === 'ETIMEDOUT') notes.push('no answer within ' + res.limit / 1000 + ' s');
  if (res.error === 'ENOBUFS') return { detail: 'output larger than the limit' };
  const text = Buffer.concat([res.stderr, res.stdout]).toString('utf8').trim();
  const found = filterOutput([text]);
  if (found.hit) {
    return { pattern: found.pattern_name, detail: [...notes, 'original text withheld, it matches a secret pattern'].join(': ') };
  }
  return { detail: [...notes, text.slice(0, DETAIL_CHARS)].join(': ') };
}

const failed = (reason, res, hint) => {
  const fields = errorFields(res);
  return new Stop(reason, hint ? { ...fields, detail: fields.detail + '\n' + hint } : fields);
};

// ---------- paths and content ----------

/** A path as it may be printed: from the first pattern match on, only a hash of the whole path. */
function safePath(file) {
  const starts = SECRET_PATTERNS.map(({ re }) => re.exec(file)).filter(Boolean).map((m) => m.index);
  if (starts.length === 0) return file;
  const directories = file.slice(0, file.lastIndexOf('/', Math.min(...starts) - 1) + 1);
  return directories + '[hidden:' + crypto.createHash('sha256').update(file).digest('hex').slice(0, 12) + ']';
}

const unreadable = (file, detail) => new Stop('file_unreadable', { path: safePath(file), detail });

function secretFound(file, pattern) {
  const detail = pattern === 'scan_cap_reached'
    ? 'no secret was found, but the file is too large for the filter and was not fully checked'
    : 'change or ignore the file, then run the step again';
  return new Stop('secret_found', { ...(file === null ? {} : { path: safePath(file) }), pattern, detail });
}

/** Refusals that the path alone decides. */
function checkName(file) {
  const hit = pathNameHit([file]);
  if (hit) throw secretFound(file, hit.pattern);
  const last = path.posix.basename(file).toLowerCase();
  if (last !== '.env.example' && (last.endsWith('.env') || last.startsWith('.env.'))) throw secretFound(file, 'env_file');
  if (CREDENTIAL_FILES.includes(last)) throw secretFound(file, 'credential_file');
}

const decode = (buf, view) => {
  if (view !== 'utf16be') return buf.toString(view);
  return Buffer.from(buf.subarray(0, buf.length - (buf.length % 2))).swap16().toString('utf16le');
};

const isJson = (text) => {
  try {
    JSON.parse(text);
    return true;
  } catch (_err) {
    return false; // not JSON: the raw-text scan is the whole scan
  }
};

/** A JSON file above one window: its parsed values were never scanned. */
function unscannedJson(size, head, read, views) {
  if (size <= head.length || !views.some((view) => /^\s*[[{"]/.test(decode(head, view)))) return false;
  const whole = read(0, size);
  return views.some((view) => isJson(decode(whole, view)));
}

/** The first pattern name in the content, read in overlapping windows, or null. */
function contentHit(size, read) {
  const head = read(0, Math.min(size, WINDOW_BYTES + OVERLAP_BYTES));
  const mode = utf16Mode(head);
  const views = mode ? ['latin1', mode === 'le' ? 'utf16le' : 'utf16be'] : ['latin1'];
  for (let offset = 0; ; offset += WINDOW_BYTES) {
    const end = Math.min(size, offset + WINDOW_BYTES + OVERLAP_BYTES);
    const window = offset === 0 ? head : read(offset, end);
    for (const view of views) {
      const found = filterOutput([decode(window, view)]);
      if (found.hit) return found.pattern_name;
    }
    if (end >= size) return unscannedJson(size, head, read, views) ? 'scan_cap_reached' : null;
  }
}

function checkBytes(file, bytes) {
  const pattern = contentHit(bytes.length, (start, end) => bytes.subarray(start, end));
  if (pattern) throw secretFound(file, pattern);
}

const tooLarge = (file, size) => unreadable(file, size + ' bytes, above 100 MiB, GitHub refuses such a file');

// ---------- scan A: the working tree, writes nothing ----------

function readFully(fd, start, end) {
  const buf = Buffer.alloc(end - start);
  let done = 0;
  while (done < buf.length) {
    const n = fs.readSync(fd, buf, done, buf.length - done, start + done);
    if (n === 0) break;
    done += n;
  }
  return buf.subarray(0, done);
}

function fileHit(absolute, size) {
  const fd = fs.openSync(absolute, 'r');
  try {
    return contentHit(size, (start, end) => readFully(fd, start, end));
  } finally {
    fs.closeSync(fd);
  }
}

function lstatOrNull(absolute, file) {
  try {
    return fs.lstatSync(absolute);
  } catch (err) {
    if (err.code === 'ENOENT') return null; // tracked but deleted: not a candidate
    throw unreadable(file, 'cannot be read (' + err.code + ')');
  }
}

/** Checks one candidate; false when it is no longer there. */
function scanCandidate(ctx, relative) {
  const file = relative.toString('utf8');
  const absolute = Buffer.concat([Buffer.from(ctx.root + path.sep), relative]);
  const stat = lstatOrNull(absolute, file);
  if (stat === null) return false;
  checkName(file);
  if (stat.isDirectory()) throw unreadable(file, 'nested repository or submodule');
  if (!stat.isFile() && !stat.isSymbolicLink()) throw unreadable(file, 'not a regular file');
  if (stat.size > MAX_FILE_BYTES) throw tooLarge(file, stat.size);
  try {
    if (stat.isSymbolicLink()) checkBytes(file, fs.readlinkSync(absolute, { encoding: 'buffer' }));
    else {
      const pattern = fileHit(absolute, stat.size);
      if (pattern) throw secretFound(file, pattern);
    }
  } catch (err) {
    if (err instanceof Stop) throw err;
    throw unreadable(file, 'cannot be read (' + err.code + ')');
  }
  return true;
}

/** Scans every candidate file and returns how many there are. */
function scanWorktree(ctx) {
  const res = git(ctx, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: LIST_BUFFER });
  if (res.error === 'ENOBUFS') throw new Stop('file_unreadable', errorFields(res));
  if (!res.ok) throw failed('file_unreadable', res);
  const warning = /could not open directory '(.*)'/.exec(res.stderr.toString('utf8'));
  if (warning) throw unreadable(warning[1], 'the directory cannot be read');
  const unique = new Map(splitNul(res.stdout).map((b) => [b.toString('latin1'), b]));
  return [...unique.values()].filter((relative) => scanCandidate(ctx, relative)).length;
}

// ---------- scan B: the commit that will leave ----------

const headerOf = (raw) => raw.slice(0, raw.indexOf('\n\n') + 1 || raw.length);
const hasParent = (raw) => /^parent /m.test(headerOf(raw));
const subjectOf = (raw) => raw.slice(headerOf(raw).length + 1).split('\n')[0];

/** The commit object without the marker texts of its signature; the rest of the signature stays. */
function withoutSignatureMarkers(raw) {
  const header = headerOf(raw);
  let signature = false;
  const lines = header.split('\n').map((l) => {
    if (!l.startsWith(' ')) signature = l.startsWith('gpgsig');
    return signature ? l.replace(SIGNATURE_MARKER_RE, '') : l;
  });
  return lines.join('\n') + raw.slice(header.length);
}

function readCommit(ctx, sha, reason) {
  const res = git(ctx, ['cat-file', 'commit', sha], { maxBuffer: MESSAGE_BUFFER });
  if (!res.ok) throw failed(reason, res);
  return res.stdout.toString('utf8');
}

function treeEntries(ctx, sha) {
  const res = git(ctx, ['ls-tree', '-r', '-l', '-z', '--full-tree', sha], { maxBuffer: LIST_BUFFER });
  if (!res.ok) throw failed('file_unreadable', res);
  return splitNul(res.stdout).map((record) => {
    const text = record.toString('utf8');
    const tab = text.indexOf('\t');
    const [mode, , oid, size] = text.slice(0, tab).split(/ +/);
    return Object.freeze({ mode, oid, size: Number(size), file: text.slice(tab + 1) });
  });
}

function checkEntry(entry) {
  checkName(entry.file);
  if (entry.mode === '160000') throw unreadable(entry.file, 'nested repository or submodule');
  if (entry.size > MAX_FILE_BYTES) throw tooLarge(entry.file, entry.size);
}

/** Groups of at most BATCH_BYTES; a larger blob is alone in its group. */
function batches(entries) {
  const groups = [];
  let bytes = 0;
  for (const entry of entries) {
    if (groups.length === 0 || bytes + entry.size > BATCH_BYTES) {
      groups.push([]);
      bytes = 0;
    }
    groups[groups.length - 1].push(entry);
    bytes += entry.size;
  }
  return groups;
}

function scanBatch(ctx, group) {
  const res = git(ctx, ['cat-file', '--batch'], {
    input: group.map((e) => e.oid + '\n').join(''),
    maxBuffer: group.reduce((sum, e) => sum + e.size + BATCH_HEADER_BYTES, 0),
  });
  if (!res.ok) throw failed('file_unreadable', res);
  let at = 0;
  for (const entry of group) {
    const start = res.stdout.indexOf(10, at) + 1;
    const header = res.stdout.toString('utf8', at, start - 1);
    if (header !== entry.oid + ' blob ' + entry.size) throw unreadable(entry.file, 'git cannot deliver this file');
    checkBytes(entry.file, res.stdout.subarray(start, start + entry.size));
    at = start + entry.size + 1;
  }
}

/** Author and committer of a commit object must both be the identity that the question shows. */
function requireCommitIdentity(ctx, sha, raw, who) {
  const same = ['author', 'committer'].every((role) => {
    const match = new RegExp('^' + role + ' (.*) <(.*)> \\d+ [+-]\\d+$', 'm').exec(headerOf(raw));
    return match?.[1] === who.commit_name && match?.[2] === who.commit_email;
  });
  if (same) return;
  throw new Stop('committer_differs', {
    detail: 'the author or committer name or email of the local commit ' + sha + ' differs from the current git identity '
      + 'and would be published unseen; the commit stays, nothing is on GitHub. Run: ' + gitAt(ctx.root)
      + ' commit --amend --reset-author --no-edit',
  });
}

/** Scans commit object and files of ${sha}; ${parentReason} names a commit that is not alone. */
function scanCommit(ctx, sha, parentReason, who) {
  const raw = readCommit(ctx, sha, parentReason);
  if (hasParent(raw)) throw new Stop(parentReason, { detail: 'the commit has a parent, more than one commit would leave' });
  const found = filterOutput([withoutSignatureMarkers(raw)]);
  if (found.hit) {
    throw new Stop('secret_found', { pattern: found.pattern_name, detail: 'in the commit message or identity' });
  }
  requireCommitIdentity(ctx, sha, raw, who);
  const entries = treeEntries(ctx, sha);
  entries.forEach(checkEntry);
  batches(entries).forEach((group) => scanBatch(ctx, group));
}

// ---------- local preconditions ----------

function topLevel(root, env, limits) {
  let real;
  try {
    real = fs.realpathSync(root);
  } catch (err) {
    throw new UsageError('--root cannot be resolved (' + err.code + ')');
  }
  const res = git({ root: real, env, limits }, ['rev-parse', '--show-toplevel']);
  if (!res.ok || line(res) !== real) throw new UsageError('--root is not the top level of a git repository');
  return real;
}

const refusedFamily = (families, key) => families.find(([, re]) => re.test(key));

/** git-lfs reads this file too, and it travels with the folder. */
function checkLfsConfig(ctx) {
  if (!fs.existsSync(path.join(ctx.root, '.lfsconfig'))) return;
  const res = git(ctx, ['config', '--file', '.lfsconfig', '--name-only', '-z', '--list'], { maxBuffer: LIST_BUFFER });
  if (!res.ok) throw new Stop('local_config_redirect', { detail: 'git cannot read .lfsconfig' });
  const hit = splitNul(res.stdout).map((b) => refusedFamily(LFS_FAMILIES, b.toString('utf8'))).find(Boolean);
  if (hit) {
    throw new Stop('local_config_redirect', { detail: '.lfsconfig names another LFS server with ' + hit[0] + '; remove it' });
  }
}

/** Refuses config of this project that redirects the push or an upload, or runs a program. */
function checkLocalConfig(ctx) {
  checkLfsConfig(ctx);
  const res = git(ctx, ['config', '--show-scope', '--name-only', '-z', '--list'], { maxBuffer: LIST_BUFFER });
  if (!res.ok) throw failed('local_config_redirect', res);
  const fields = splitNul(res.stdout).map((b) => b.toString('utf8'));
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [scope, key] = [fields[i], fields[i + 1]];
    if (scope !== 'local' && scope !== 'worktree') continue;
    const family = refusedFamily(REFUSED_CONFIG, key);
    if (family) {
      throw new Stop('local_config_redirect', {
        detail: 'git config key family ' + family[0] + ' is set in ' + scope + ' scope; remove it, '
          + 'or set it globally if it is meant for all repos',
      });
    }
  }
}

function checkNoOrigin(ctx) {
  const listed = git(ctx, ['remote']);
  if (!listed.ok) throw failed('origin_exists', listed);
  const named = line(listed).split('\n').includes('origin');
  const hasUrl = git(ctx, ['remote', 'get-url', 'origin']).ok;
  if (!named && !hasUrl) return;
  const cause = hasUrl ? '' : '; it has no url, so a remote.origin.* key in your global git config may be the cause';
  throw new Stop('origin_exists', { detail: 'a remote named origin already exists' + cause });
}

function checkBranch(ctx) {
  const res = git(ctx, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!res.ok || line(res) !== 'main') throw new Stop('branch_not_main', { detail: 'the current branch is not main' });
}

const refuseHistory = (detail) => new Stop('existing_history', { detail });

/** null without any commit, else the id of the one scaffold commit that an earlier run left. */
function scaffoldCommit(ctx) {
  const all = git(ctx, ['rev-list', '--all'], { maxBuffer: LIST_BUFFER });
  if (!all.ok) throw failed('existing_history', all);
  const commits = line(all).split('\n').filter(Boolean);
  if (commits.length === 0) return null;
  const head = git(ctx, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (commits.length !== 1 || !head.ok || line(head) !== commits[0]) throw refuseHistory('the repo has its own history');
  const raw = readCommit(ctx, commits[0], 'existing_history');
  if (subjectOf(raw) !== SUBJECT || hasParent(raw)) throw refuseHistory('the repo has its own history');
  const status = git(ctx, ['status', '--porcelain', '-z', '--untracked-files=all'], { maxBuffer: LIST_BUFFER });
  if (!status.ok) throw failed('existing_history', status);
  if (status.stdout.length > 0) {
    throw refuseHistory('the scaffold commit exists, but the folder has changes. ' + amendHint(ctx.root));
  }
  return commits[0];
}

/** The question shows one name and email, so both lines of a commit must carry them. */
function requireOneIdentity(author, committer) {
  if (author.commit_name === committer.commit_name && author.commit_email === committer.commit_email) return;
  throw new Stop('committer_differs', {
    detail: 'the git committer name or email differs from the author and would be published unseen; '
      + 'make committer.* and GIT_COMMITTER_* match user.name and user.email',
  });
}

function identity(ctx) {
  const [author, committer] = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].map((name) => {
    const res = git(ctx, ['-c', 'user.useConfigOnly=true', 'var', name]);
    const match = res.ok ? IDENT_RE.exec(line(res)) : null;
    if (!match) throw new Stop('git_identity_missing', { detail: 'set user.name and user.email for git' });
    return { commit_name: match[1], commit_email: match[2] };
  });
  requireOneIdentity(author, committer);
  return author;
}

/** The login and the host that gh really talks to. */
function activeAccount(ctx) {
  const res = gh(ctx, ['api', 'user', '--jq', '.login, .html_url']);
  if (res.error === 'ENOENT') throw new Stop('gh_missing', { detail: 'install gh, then run the step again' });
  const [account, url] = line(res).split('\n');
  const host = HTML_URL_RE.exec(url || '');
  if (!res.ok || !LOGIN_RE.test(account) || !host) throw failed('gh_not_ready', res);
  return Object.freeze({ account, host: host[1] });
}

/** After a hit on an existing scaffold commit: the way to get the fixed file into it. */
function withAmendHint(ctx, scan) {
  try {
    return scan();
  } catch (err) {
    if (!(err instanceof Stop) || !['secret_found', 'file_unreadable'].includes(err.answer.reason)) throw err;
    const { ok, reason, detail, ...rest } = err.answer;
    throw new Stop(reason, { ...rest, detail: detail + '. ' + amendHint(ctx.root) });
  }
}

/** Every check that needs no target; writes nothing. */
function preconditions(ctx) {
  checkLocalConfig(ctx);
  checkNoOrigin(ctx);
  checkBranch(ctx);
  const commit = scaffoldCommit(ctx);
  const who = identity(ctx);
  if (commit !== null) requireCommitIdentity(ctx, commit, readCommit(ctx, commit, 'existing_history'), who);
  const scan = () => scanWorktree(ctx);
  const files = commit === null ? scan() : withAmendHint(ctx, scan);
  return Object.freeze({ commit, who, files, ...activeAccount(ctx) });
}

// ---------- check and create ----------

function check(ctx) {
  const ready = preconditions(ctx);
  const orgs = gh(ctx, ['api', 'user/orgs', '--paginate', '--jq', '.[].login']);
  const organisations = orgs.ok ? line(orgs).split('\n').filter((o) => LOGIN_RE.test(o)) : [];
  return { ok: true, account: ready.account, host: ready.host, organisations, ...ready.who, files: ready.files };
}

/** The active account and host must be the confirmed ones. */
function checkConfirmed(args, active) {
  if (active.host.toLowerCase() !== args.host.toLowerCase()) {
    throw new Stop('host_mismatch', { detail: 'gh talks to ' + active.host + ', confirmed was ' + args.host });
  }
  if (active.account.toLowerCase() !== args.account.toLowerCase()) {
    throw new Stop('account_mismatch', {
      detail: 'the active gh account is ' + active.account + ', confirmed was ' + args.account,
    });
  }
}

function checkTarget(ctx, args, active) {
  checkConfirmed(args, active);
  const res = gh(ctx, ['api', '--include', '--silent', 'repos/' + args.owner + '/' + args.name]);
  if (res.ok) throw new Stop('repo_exists', { detail: args.owner + '/' + args.name + ' exists on GitHub' });
  if (!/^HTTP\/[\d.]+ 404\b/.test(res.stdout.toString('utf8'))) throw failed('lookup_failed', res);
}

function commitScaffold(ctx) {
  for (const step of [['add', '-A'], ['-c', 'user.useConfigOnly=true', 'commit', '-m', SUBJECT]]) {
    const res = git(ctx, step, { limit: ctx.limits.commit });
    if (!res.ok) throw failed('commit_failed', res);
  }
}

/** Scan B on the new or reused commit; returns its id. */
function scannedHead(ctx, reused, who) {
  const head = git(ctx, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!head.ok) throw failed('commit_failed', head);
  const sha = line(head);
  withAmendHint(ctx, () => scanCommit(ctx, sha, reused ? 'existing_history' : 'commit_failed', who));
  return sha;
}

function createRepo(ctx, args) {
  const target = args.owner + '/' + args.name;
  const res = gh(ctx, ['repo', 'create', target, '--' + args.visibility, '--source', ctx.root, '--remote', 'origin'],
    { limit: ctx.limits.create });
  const url = res.ok ? git(ctx, ['remote', 'get-url', 'origin']) : res;
  if (!url.ok) throw failed('create_failed', url, 'The repo ' + target + ' may exist, look before you retry.');
  return line(url);
}

/** The git arguments of the one push: the scanned id, nothing from push.* config, gh as https login. */
function pushArgs(originUrl, sha) {
  const https = HTTPS_RE.exec(originUrl);
  const helper = https ? 'credential.https://' + https[1] + '.helper=' : null;
  return [
    '-c', 'push.pushOption=', '-c', 'push.gpgSign=false', '-c', 'push.followTags=false',
    ...(helper ? ['-c', helper, '-c', helper + '!gh auth git-credential'] : []),
    'push', 'origin', sha + ':refs/heads/main',
  ];
}

function push(ctx, url, sha, target) {
  const res = git(ctx, pushArgs(url, sha), { limit: ctx.limits.push });
  if (!res.ok) {
    const hint = 'The repo ' + target + ' exists. Repeat with: ' + gitAt(ctx.root) + ' push origin ' + sha + ':refs/heads/main'
      + (HTTPS_RE.test(url) ? ' (if the login fails: gh auth setup-git, or gh auth refresh -s workflow)' : '');
    throw failed('push_failed', res, hint);
  }
  const upstream = git(ctx, ['branch', '--set-upstream-to=origin/main', 'main']);
  if (upstream.ok) return {};
  return { note: 'pushed; set the upstream by hand: ' + gitAt(ctx.root) + ' branch --set-upstream-to=origin/main main' };
}

function create(ctx, args) {
  const ready = preconditions(ctx);
  checkTarget(ctx, args, ready);
  if (ready.commit === null) commitScaffold(ctx);
  const sha = scannedHead(ctx, ready.commit !== null, ready.who);
  checkNoOrigin(ctx); // a hook of the commit can change both
  checkLocalConfig(ctx);
  checkConfirmed(args, activeAccount(ctx)); // gh can be switched while the commit and the scan run
  const url = createRepo(ctx, args);
  const target = args.owner + '/' + args.name;
  const extra = push(ctx, url, sha, target);
  return { ok: true, repo: target, commit: sha, ...extra };
}

// ---------- entry ----------

/** Runs one subcommand, prints the answer and returns the exit code. */
function main(argv, { limits = {} } = {}) {
  try {
    const args = parseArgs(argv);
    const env = childEnv(process.env);
    const merged = Object.freeze({ ...DEFAULT_LIMITS, ...limits });
    const ctx = Object.freeze({ root: topLevel(args.root, env, merged), env, limits: merged });
    const answer = args.command === 'check' ? check(ctx) : create(ctx, args);
    process.stdout.write(JSON.stringify(answer) + '\n');
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(err.message + '\n' + USAGE + '\n');
      return 2;
    }
    if (!(err instanceof Stop)) throw err;
    process.stdout.write(JSON.stringify(err.answer) + '\n');
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main, pushArgs };
