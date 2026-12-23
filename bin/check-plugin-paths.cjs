#!/usr/bin/env node
'use strict';

// check-plugin-paths — spec 062: instruction files resolve the CLI, the templates and the agents from the
// installed plugin. Scanned: skills/**/*.md, agents/*.md, _shared/**/*.md, packs/**/*.md, without _learning.md.
// Rules: paths_line, repo_meaning, cli_path, home_path, agent_type. Open lines of features 065 and 066 are listed in
// EXEMPTIONS (by file, rule and full line text) and printed as "open"; an entry that matches nothing is the finding
// stale_exemption. Read-only, no fix mode.
// Usage: check-plugin-paths.cjs [--root <dir>]   (default: the repo this script lies in)
// Output: "<file>:<line>: <rule>" per finding, "<file>:<line>: open <rule> (<holder>)" per tolerated line,
// then "<n> files, <m> findings".
// Exit 0 no finding, 1 findings, 2 cannot judge (reason on stderr; wins over findings).

const fs = require('fs');
const path = require('path');

// Byte-identical to the line in spec 062; every Path user carries it once.
const PATHS_LINE = '**Paths:** `<repo>` is the a1-specforge install: `${CLAUDE_PLUGIN_ROOT}`. If this shows a variable name instead of a path, use the output of `cd -P ~/.claude/skills/_shared/.. && pwd`. Put the absolute path in before you run a command or write a brief, also in files you read later. `_shared/...` means `<repo>/_shared/...`, `templates/...` means `<repo>/skills/<this skill>/templates/...`. `<project_root>` is the root of the project you work on. If `<repo>/_shared/a1-tools.cjs` does not exist, stop and report.';

const EXEMPTIONS = [
  { holder: '065', file: 'skills/a1-verify/SKILL.md', rule: 'paths_line', text: 'Language: English-first; German trigger aliases supported.' },
  { holder: '066', file: 'skills/a1-worktree/workflows/03-exit.md', rule: 'repo_meaning', text: '   git -C <repo> ls-remote --heads origin <branch>' },
  { holder: '066', file: 'skills/a1-worktree/workflows/03-exit.md', rule: 'repo_meaning', text: '   git -C <repo> push origin --delete <branch>' },
];

const SCAN_DIRS = [
  { dir: 'skills', optional: false, deep: true },
  { dir: 'agents', optional: false, deep: false },
  { dir: '_shared', optional: true, deep: true },
  { dir: 'packs', optional: true, deep: true },
];
const HISTORY_FILE = '_learning.md';

const SKILL_FILE = /^skills\/[^/]+\/SKILL\.md$/;
const AGENT_FILE = /^agents\/[^/]+\.md$/;
const STUB_FILE = /^skills\/[^/]+\/agents\/[^/]*-link\.md$/;
const LANGUAGE_LINE = /^Language:/;

const PATH_USE = /<repo>|_shared\/|a1-tools/;
const GITHUB_SLUG = /<owner>\/<repo>/g;
const OTHER_REPO = /<repo>(?!\/(?:_shared|skills|agents|hooks|bin|packs)\/)/;
// Allow rule: the CLI has one spelling. A node call or an assignment that names a1-tools.cjs uses it, and no
// other prefix may stand before _shared/a1-tools.cjs or make up a <token>/_shared/ path, in prose too.
const CLI_PATH = '<repo>/_shared/a1-tools.cjs';
const CLI_USES = [ // capture 1: the path as written
  /\bnode\s+(?:-\S+\s+)*["'`]?([^\s"'`;]*a1-tools\.cjs)/g,
  /\b[A-Za-z_]\w*=["']?([^\s"'`;]*a1-tools\.cjs)/g,
];
const CLI_PREFIXED = /([^\s"'`()[\]=,;:|*]*)_shared\/a1-tools\.cjs/g; // capture 1: the prefix
const OTHER_SHARED = /<(?!repo>)[\w-]+>\/_shared\//;
const CLI_PATTERNS = [
  /A1_TOOLS=(?!"<repo>\/_shared\/a1-tools\.cjs")/,
  /CLAUDE_PROJECT_DIR/,
  OTHER_SHARED,
];
const HOME = String.raw`(?:~|\$HOME|\$\{HOME\}|/root|/(?:home|Users)/[^/\s]+)/\.claude/`;
const HOME_PATTERNS = [
  new RegExp(`${HOME}(?:skills/(?:a1-|_shared)|agents/a1-)`),
  new RegExp(String.raw`${HOME}skills(?![\w-])[^\n]*?(?:_learning\.md|learnings-index\.md)`),
];
// "subagent_type", then punctuation (a table cell | too) and at most one short word ("of", "is", "e.g.") up to
// the name, which may stand on the next line
const SHORT_TYPE = /subagent_type[\s:="'`*(|]*(?:[a-z][a-z.]{0,3}[\s:="'`*(|]+)?(a1-[a-z0-9-]+)/g;
const PREFIXED = /a1-specforge:(a1-[a-z0-9-]+)/g;
const STUB_NAME = /-link\.md/;

class CannotJudge extends Error {}

function parseRoot(argv) {
  if (argv.length === 0) return path.join(__dirname, '..');
  if (argv[0] !== '--root') throw new CannotJudge(`unknown argument: ${argv[0]}`);
  if (!argv[1]) throw new CannotJudge('--root needs a directory');
  if (argv.length > 2) throw new CannotJudge(`unknown argument: ${argv[2]}`);
  return argv[1];
}

// Runs one file system read; a failure means the tree cannot be judged.
function onDisk(rel, read) {
  try {
    return read();
  } catch (err) {
    throw new CannotJudge(`cannot read ${rel}: ${err.code || err.message}`);
  }
}

function entries(root, rel, optional) {
  if (optional && !fs.existsSync(path.join(root, rel))) return [];
  return onDisk(rel, () => fs.readdirSync(path.join(root, rel)));
}

// -> relative paths of the *.md files below rel (a directory named *.md counts as an unreadable file)
function markdownFiles(root, rel, deep, optional) {
  return entries(root, rel, optional).flatMap((name) => {
    const child = `${rel}/${name}`;
    if (name.endsWith('.md')) return name === HISTORY_FILE ? [] : [child];
    const isDir = deep && onDisk(child, () => fs.statSync(path.join(root, child)).isDirectory());
    return isDir ? markdownFiles(root, child, deep, false) : [];
  });
}

function loadTree(root) {
  const names = SCAN_DIRS.flatMap((s) => markdownFiles(root, s.dir, s.deep, s.optional)).sort();
  if (!names.some((n) => SKILL_FILE.test(n))) throw new CannotJudge('no SKILL.md in the tree');
  const files = names.map((file) => ({
    file,
    lines: onDisk(file, () => fs.readFileSync(path.join(root, file), 'utf8')).split('\n'),
  }));
  const agents = new Set(names.filter((n) => AGENT_FILE.test(n)).map((n) => path.basename(n, '.md')));
  const skills = new Set(names.filter((n) => SKILL_FILE.test(n)).map((n) => n.split('/')[1]));
  return { files, agents, skills };
}

// -> index of the first heading after the frontmatter, or -1
function firstHeading(lines) {
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  return lines.findIndex((line, i) => i > end && line.startsWith('#'));
}

function holdsAtPlace(lines, anchor, isAgent) {
  if (anchor < 0) return false;
  if (!isAgent) return lines[anchor].endsWith(` ${PATHS_LINE}`);
  return lines[anchor - 2] === PATHS_LINE && lines[anchor - 1] === '';
}

function pathsLineFindings({ file, lines }) {
  const isAgent = AGENT_FILE.test(file);
  const isEntry = isAgent || SKILL_FILE.test(file);
  const text = lines.join('\n');
  const count = text.split(PATHS_LINE).length - 1;
  const user = isEntry && PATH_USE.test(text.split(PATHS_LINE).join(''));
  if (!user && count === 0) return [];
  const anchor = isAgent ? firstHeading(lines) : lines.findIndex((l) => LANGUAGE_LINE.test(l));
  if (user && count === 1 && holdsAtPlace(lines, anchor, isAgent)) return [];
  return [{ file, line: Math.max(anchor, 0) + 1, rule: 'paths_line', text: lines[Math.max(anchor, 0)] }];
}

function unknownType(line, next, tree) {
  const short = [...`${line}\n${next}`.matchAll(SHORT_TYPE)]
    .some((m) => m.index < line.length && tree.agents.has(m[1]));
  const bad = [...line.matchAll(PREFIXED)].some((m) => !tree.agents.has(m[1]) && !tree.skills.has(m[1]));
  return short || bad || STUB_NAME.test(line);
}

function wrongCli(line) {
  const used = CLI_USES.some((use) => [...line.matchAll(use)].some((m) => m[1] !== CLI_PATH));
  const prefixed = [...line.matchAll(CLI_PREFIXED)].some((m) => m[1] !== '' && m[1] !== '<repo>/');
  return used || prefixed || CLI_PATTERNS.some((p) => p.test(line));
}

// `bare` is the line without the one tolerated copy of the Paths line
function lineRules(bare, next, tree) {
  return [
    OTHER_REPO.test(bare.replace(GITHUB_SLUG, '')) && 'repo_meaning',
    wrongCli(bare) && 'cli_path',
    HOME_PATTERNS.some((p) => p.test(bare)) && 'home_path',
    unknownType(bare, next, tree) && 'agent_type',
  ].filter(Boolean);
}

function lineFindings({ file, lines }, tree) {
  const copyAt = lines.findIndex((l) => l.includes(PATHS_LINE));
  const bare = lines.map((l, i) => (i === copyAt ? l.replace(PATHS_LINE, () => '') : l));
  const stub = STUB_FILE.test(file) ? [{ file, line: 1, rule: 'agent_type', text: lines[0] }] : [];
  const found = bare.flatMap((line, i) => lineRules(line, bare[i + 1] || '', tree)
    .filter((rule) => !(stub.length && i === 0 && rule === 'agent_type'))
    .map((rule) => ({ file, line: i + 1, rule, text: lines[i] })));
  return [...stub, ...found];
}

// -> new list: the first finding per entry is marked open, an unused entry becomes stale_exemption
function applyExemptions(findings) {
  const holders = new Map();
  const stale = [];
  for (const entry of EXEMPTIONS) {
    const hit = findings.find((f) => !holders.has(f)
      && f.file === entry.file && f.rule === entry.rule && f.text === entry.text);
    if (hit) holders.set(hit, entry.holder);
    else stale.push({ file: entry.file, line: 0, rule: 'stale_exemption' });
  }
  const marked = findings.map((f) => (holders.has(f) ? { ...f, holder: holders.get(f) } : f));
  const unique = stale.filter((s, i) => stale.findIndex((o) => o.file === s.file) === i);
  return [...marked, ...unique];
}

const byPlace = (a, b) => (a.file === b.file
  ? a.line - b.line || a.rule.localeCompare(b.rule)
  : a.file < b.file ? -1 : 1);

const format = (f) => (f.holder
  ? `${f.file}:${f.line}: open ${f.rule} (${f.holder})`
  : `${f.file}:${f.line}: ${f.rule}`);

function main(argv) {
  const tree = loadTree(parseRoot(argv));
  const raw = tree.files.flatMap((f) => [...pathsLineFindings(f), ...lineFindings(f, tree)]);
  const results = [...applyExemptions(raw)].sort(byPlace);
  const count = results.filter((f) => !f.holder).length;
  const out = [...results.map(format), `${tree.files.length} files, ${count} findings`];
  process.stdout.write(`${out.join('\n')}\n`);
  return count === 0 ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    if (!(err instanceof CannotJudge)) process.stderr.write(`${err.stack}\n`);
    else process.stderr.write(`check-plugin-paths: ${err.message}\n`);
    process.exitCode = 2;
  }
}

module.exports = { PATHS_LINE };
