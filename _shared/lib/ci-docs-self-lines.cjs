'use strict';
// ci-docs-self-lines — the lines of a workflow file that `ci docs-paths` must not count as readers
// (bug fix docs-paths-self-reader). A workflow that lists a path in its own docs-only classifier
// (`env.DOCS_PATHS`) or in `paths-ignore` DEFINES the skip; it does not read the file. A full-line
// `# ci-audit-waive:` comment may name a path in its reason; that is prose, not a read.
//
// Fail-safe: when in doubt a line stays a reader (an over-reported `read` keeps CI running).
//   - Only a regular, non-symlink file `.github/workflows/<name>.yml|.yaml` of at most 1 MiB, valid UTF-8,
//     that parses with ci-yaml, is examined. Anything else: no line is excluded.
//   - Excluded, nothing else:
//     1. the value lines of the entry `DOCS_PATHS` in the ROOT mapping's `env` (the position of the template's
//        classifier): the body lines of a block scalar (not its header), the lines of the scalar items of a
//        block sequence, or the key line of a single-line scalar / flow list. `env` of a job, a step, a service
//        or a container is a reader: a step there passes the value to a tool (`npx markdownlint $DOCS_PATHS`);
//     2. the value lines of `on.<event>.paths-ignore`, same three forms (`paths` stays a reader);
//     3. full-line comments (the raw line starts with `#`) that parseWaivers() returns, whatever the reason.
//   - The key set is narrow on purpose: a key such as `ignore-file: .trivyignore` names a file an action reads.
//   - A line shared with another entry (a flow mapping `env: { DOCS_PATHS: a, X: b }`) is never excluded:
//     the surrounding mapping must be a block mapping whose entries sit on distinct, later lines.
//   - A value with `${{` on any of its lines is never excluded, none of its lines (an expression may read a file:
//     `hashFiles('x')`, and it may span several lines of a block scalar).
//   - A trailing waiver on a code line (`run: x # ci-audit-waive: ...`) is not excluded.
// ACCEPTED LIMIT: a root-level `DOCS_PATHS` that a step of ANOTHER job reads through `$DOCS_PATHS` in a `run:`
// cannot be told apart from the classifier; its value lines are dropped (the template's classifier is the
// intended consumer). Review such a workflow by hand.
// Pure apart from reading the one file; no process is spawned.

const fs = require('fs');
const path = require('path');
const ciYaml = require('./ci-yaml.cjs');
const { parseWaivers } = require('./ci-audit-waiver.cjs');

const WORKFLOW_FILE_RE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const MAX_FILE_BYTES = 1048576; // 1 MiB, the same cap as `ci audit` (ci-audit.cjs MAX_FILE_BYTES)
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const FULL_LINE_COMMENT = /^\s*#/;

/** True when the mapping's entries sit on distinct lines, all after the line of the key that holds it. */
function isBlockMapping(node, keyLine) {
  if (node.t !== 'm' || keyLine === null) return false;
  let prev = keyLine;
  for (const e of node.entries) {
    if (e.line <= prev) return false;
    prev = e.line;
  }
  return true;
}

/**
 * Adds the value lines of one mapping entry (the three forms of the header) to `out`.
 * All or nothing: when any line of the value contains `${{`, no line of that entry is added (an expression may
 * span several lines of a block scalar, so its continuation lines must stay readers too).
 */
function addValueLines(entry, out, lines) {
  const node = entry.node;
  const own = [];
  if (node.t === 's') {
    if (node.end === undefined) own.push(entry.line);
    else for (let l = node.line + 1; l <= node.end; l++) own.push(l);
  } else if (node.t === 'q' && node.items.every((i) => i.t === 's' && i.end === undefined)) {
    for (const i of node.items) own.push(i.line);
  }
  if (own.some((l) => (lines[l - 1] || '').includes('${{'))) return;
  for (const l of own) out.add(l);
}

function addRootEnvDocsPaths(root, out, lines) {
  const env = root.entries.find((e) => e.key === 'env');
  if (!env || !isBlockMapping(env.node, env.line)) return;
  for (const e of env.node.entries) if (e.key === 'DOCS_PATHS') addValueLines(e, out, lines);
}

function addPathsIgnore(root, out, lines) {
  const on = root.entries.find((e) => e.key === 'on');
  if (!on || !isBlockMapping(on.node, on.line)) return;
  for (const event of on.node.entries) {
    if (!isBlockMapping(event.node, event.line)) continue;
    for (const e of event.node.entries) if (e.key === 'paths-ignore') addValueLines(e, out, lines);
  }
}

/** The set of 1-based line numbers of `text` that are not readers; empty when the text does not parse. */
function selfLineSet(text) {
  const out = new Set();
  const r = ciYaml.parse(text);
  if (!r.ok || r.node.t !== 'm') return out;
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n/);
  addRootEnvDocsPaths(r.node, out, lines);
  addPathsIgnore(r.node, out, lines);
  for (const w of parseWaivers(r.comments)) {
    if (FULL_LINE_COMMENT.test(lines[w.line - 1] || '')) out.add(w.line);
  }
  return out;
}

/** fs and decoder errors carry a string `code` (ENOENT, EACCES, ERR_ENCODING_INVALID_ENCODED_DATA, ...). */
const isIoError = (e) => e instanceof Error && typeof e.code === 'string';

/** The file text, or null when it cannot be examined (unreadable, vanished, not UTF-8): fail-safe, no exclusion. */
function readTextOrNull(root, rel) {
  try { return readWorkflowText(root, rel); } catch (e) { if (isIoError(e)) return null; throw e; }
}

function readWorkflowText(root, rel) {
  const abs = path.join(root, rel);
  const st = fs.lstatSync(abs);
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return null; // a symlink or a special file: not examined
  const buf = fs.readFileSync(abs);
  return buf.length > MAX_FILE_BYTES ? null : UTF8.decode(buf);
}

/** selfLineChecker(root) -> (file, line) => boolean; one read and parse per workflow file. */
function selfLineChecker(root) {
  const cache = new Map();
  const linesOf = (file) => {
    if (!cache.has(file)) {
      let set = new Set();
      if (WORKFLOW_FILE_RE.test(file)) {
        const text = readTextOrNull(root, file);
        if (text !== null) set = selfLineSet(text); // a programming error in here surfaces (exit 2)
      }
      cache.set(file, set);
    }
    return cache.get(file);
  };
  return (file, line) => linesOf(file).has(line);
}

module.exports = { selfLineChecker, selfLineSet, WORKFLOW_FILE_RE };
