#!/usr/bin/env node
'use strict';

// check-agent-rules — spec 061: every agent file ends with the rule "Blocked: stop and report".
// The canonical text stands in <root>/_shared/spawn-policy.md between the two marker lines below and nowhere else
// is it read from. An agent file (every <root>/agents/*.md, not hidden, not recursive) is good when it ends with an
// empty line, the canonical text and exactly one newline, and holds its heading line and its first sentence once each.
// Finding kinds, first match wins: duplicated (heading line or first sentence more than once), missing (neither),
// changed (any other difference). Read-only, no fix mode.
// Usage: check-agent-rules.cjs [--root <dir>]   (default: the repo this script lies in)
// Output: stdout "<n> agent files, 0 findings", or one "agents/<file>: <kind>" line per bad file.
// Exit 0 no finding, 1 findings, 2 cannot judge (reason on stderr; wins over findings).

const fs = require('fs');
const path = require('path');

const OPEN_MARKER = '<!-- a1-agent-rule:blocked -->';
const CLOSE_MARKER = '<!-- /a1-agent-rule:blocked -->';
const POLICY_FILE = '_shared/spawn-policy.md';
const AGENT_DIR = 'agents';
const AGENT_EXT = '.md';

class CannotJudge extends Error {}

function parseRoot(argv) {
  if (argv.length === 0) return path.join(__dirname, '..');
  if (argv[0] !== '--root') throw new CannotJudge(`unknown argument: ${argv[0]}`);
  if (!argv[1]) throw new CannotJudge('--root needs a directory');
  if (argv.length > 2) throw new CannotJudge(`unknown argument: ${argv[2]}`);
  return argv[1];
}

function read(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch (err) {
    throw new CannotJudge(`cannot read ${rel}: ${err.code || err.message}`);
  }
}

function markerLine(lines, marker) {
  const hits = lines.reduce((acc, line, i) => (line === marker ? [...acc, i] : acc), []);
  if (hits.length !== 1) {
    throw new CannotJudge(`marker ${marker} occurs ${hits.length} times in ${POLICY_FILE}, expected once`);
  }
  return hits[0];
}

// -> { text, heading, firstSentence }, all taken from the policy file
function canonical(root) {
  const lines = read(root, POLICY_FILE).split('\n');
  const open = markerLine(lines, OPEN_MARKER);
  const close = markerLine(lines, CLOSE_MARKER);
  if (close < open) throw new CannotJudge(`closing marker before the opening one in ${POLICY_FILE}`);
  const body = lines.slice(open + 1, close);
  const text = body.join('\n');
  if (text.trim() === '') throw new CannotJudge(`empty canonical text in ${POLICY_FILE}`);
  const [heading, blank, ...rest] = body;
  const paragraph = rest.join('\n');
  const stop = paragraph.indexOf('.');
  if (!heading.startsWith('## ') || blank !== '' || !rest[0] || stop < 0) {
    throw new CannotJudge(`canonical text in ${POLICY_FILE} needs a heading and a paragraph`);
  }
  return { text, heading, firstSentence: paragraph.slice(0, stop + 1) };
}

function agentFiles(root) {
  let names;
  try {
    names = fs.readdirSync(path.join(root, AGENT_DIR));
  } catch (err) {
    throw new CannotJudge(`cannot read ${AGENT_DIR}/: ${err.code || err.message}`);
  }
  const files = names.filter((n) => n.endsWith(AGENT_EXT) && !n.startsWith('.')).sort();
  if (files.length === 0) throw new CannotJudge(`no agent file in ${AGENT_DIR}/`);
  return files.map((n) => `${AGENT_DIR}/${n}`);
}

// -> finding kind, or null for a good file
function judge(content, rule) {
  const headings = content.split('\n').filter((line) => line === rule.heading).length;
  const sentences = content.split(rule.firstSentence).length - 1;
  if (headings > 1 || sentences > 1) return 'duplicated';
  if (headings === 0 && sentences === 0) return 'missing';
  const good = headings === 1 && sentences === 1 && content.endsWith(`\n\n${rule.text}\n`);
  return good ? null : 'changed';
}

function main(argv) {
  const root = parseRoot(argv);
  const rule = canonical(root);
  const files = agentFiles(root);
  const findings = files
    .map((file) => ({ file, kind: judge(read(root, file), rule) }))
    .filter((f) => f.kind !== null);
  if (findings.length === 0) {
    process.stdout.write(`${files.length} agent files, 0 findings\n`);
    return 0;
  }
  process.stdout.write(findings.map((f) => `${f.file}: ${f.kind}\n`).join(''));
  return 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  if (!(err instanceof CannotJudge)) process.stderr.write(`${err.stack}\n`);
  else process.stderr.write(`check-agent-rules: ${err.message}\n`);
  process.exitCode = 2;
}
