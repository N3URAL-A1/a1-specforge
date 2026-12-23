'use strict';
// workflow-lint rule `branch_delete_chained` (spec 059 FR-025, roadmap 066, threat T8).
// A skill text must never merge a PR and delete its branch in ONE command: `gh pr merge --delete-branch` removes the folder behind the registry
// or fails locally after the remote merge (05-merge.md 5.4), and a delete chained to the merge runs even when the merge outcome is unclear.
// The delete is its own step, `a1-tools pr branch-delete --pr <n>`, which reads MERGED from GitHub first.
//
// Scope: every fenced block tagged bash, sh, shell or zsh in skills/*/workflows/*.md. Each logical line (backslash continuations joined) is
// normalised before it is read: quoted words that are plain words lose their quotes ("--delete-branch" -> --delete-branch), other quoted text
// (without a command substitution) and `#` comments are blanked, redirects (2>&1, &>f, > f) are cut, and `$(`, `(`, `)`, `{`, `}` and the
// backtick count as command separators, like `&&`, `||`, `;`, `|` and `&`. The inner text of `bash|sh|zsh -c '...'` and `eval '...'` is read as a
// line of its own (three levels deep). A piece is a merge when it names `gh` (any path prefix) then `pr` then `merge`, with only flags (and their
// values) between them. Findings:
//   - a merge piece with `--delete-branch` or a short flag cluster holding `d`; or `--delete-branch` anywhere in a line that holds a merge;
//   - a merge piece and, in another piece of the same line, `pr branch-delete`, `git push ... --delete` (or `-d`, or a `:ref` / `+:ref` refspec),
//     `git branch -d/-D/--delete`, or `gh api ... -X DELETE` (`--method DELETE`);
//   - block level: one fenced block (one Bash call) holding a merge line AND, on another line, one of those raw delete forms. Reported only when
//     no line of the block is already a finding.
// A line that carries `lint-allow: forbidden-example` (a documented bad example) is skipped entirely. A command typed by hand outside the skill
// texts is out of reach (no hook, threat T8). No require of workflow-lint.cjs (no import cycle): the file helpers come in as `deps`.

const fs = require('fs');

const RULE = 'branch_delete_chained';
const ALLOW_MARKER = 'lint-allow: forbidden-example';
const MAX_DEPTH = 3;
const FENCE_OPEN_RE = /^```(?:bash|sh|shell|zsh)\s*$/;
const FENCE_CLOSE_RE = /^```\s*$/;
const GH_TOKEN_RE = /(^|\/)gh$/;
const LONG_DELETE_RE = /^--delete-branch(=.*)?$/;
const SHORT_DELETE_RE = /^-[A-Za-z]*d[A-Za-z]*$/;
const DELETE_PIECE_RES = Object.freeze([
  /(^|[\s/])branch-delete(\s|$)/,
  /\bgit\b.*\bpush\b.*(\s--delete(\s|=|$)|\s-d(\s|$)|\s\+?:[^\s:])/,
  /\bgit\b.*\bbranch\b.*\s(-[A-Za-z]*[dD][A-Za-z]*|--delete)(\s|$)/,
  /\bgh\s+api\b.*(-X\s*|--method[=\s]+)DELETE\b/i,
]);
const SPLIT_RE = /&&|\|\||[;|&]/;
const SEPARATOR_CHARS_RE = /[(){}`]/g;
const QUOTED_RE = /'[^']*'|"(?:[^"\\]|\\.)*"/g;
const SIMPLE_QUOTED_RE = /(['"])([A-Za-z0-9_./=:+-]+)\1/g;
const SHELL_C_RE = /\b(?:bash|sh|zsh|dash|ksh)\s+(?:-[A-Za-z-]+\s+)*?-[A-Za-z]*c\s+(?:--\s+)?(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
const EVAL_RE = /\beval\s+(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
const REDIRECT_RES = Object.freeze([/\d*[<>]&\d+/g, /&>>?\s*[^\s;&|]*/g, /\d*>>?\s*[^\s;&|]+/g]);
const MERGE_REASON = 'gh pr merge carries --delete-branch; delete the branch in its own step with a1-tools pr branch-delete';
const CHAIN_REASON = 'gh pr merge is chained to a branch delete in one command; run a1-tools pr branch-delete as a step of its own, after the MERGED check';
const BLOCK_REASON = 'this fenced block holds gh pr merge and a branch delete; the delete is a step (a block) of its own: a1-tools pr branch-delete after the MERGED check';

const combine = (a, b) => ({ merges: a.merges + b.merges, mergeFlag: a.mergeFlag || b.mergeFlag, deletes: a.deletes || b.deletes });

/** The texts that `bash -c '<text>'` or `eval '<text>'` would run, unescaped. */
function innerShells(text) {
  const out = [];
  for (const re of [SHELL_C_RE, EVAL_RE]) {
    for (const m of text.matchAll(re)) out.push(m[1] === '"' ? m[2].replace(/\\(["\\$`])/g, '$1') : m[2]);
  }
  return out;
}

/** The command pieces of one text: quotes, comments and redirects removed, substitutions and groups turned into separators. */
function pieceTexts(text) {
  let s = text.replace(SIMPLE_QUOTED_RE, '$2').replace(QUOTED_RE, (q) => (/\$\(|`/.test(q) ? q : '""'));
  const hash = s.search(/(^|\s)#/);
  if (hash !== -1) s = s.slice(0, hash);
  for (const re of REDIRECT_RES) s = s.replace(re, ' ');
  return s.replace(SEPARATOR_CHARS_RE, ';').split(SPLIT_RE).filter((p) => p.trim() !== '');
}

const onlyFlags = (tokens) => tokens.every((t, i) => t.startsWith('-') || (i > 0 && tokens[i - 1].startsWith('-')));

/** Index of the `merge` token of a `gh [flags] pr [flags] merge` command in the tokens, else -1. */
function mergeIndex(tokens) {
  const g = tokens.findIndex((t) => GH_TOKEN_RE.test(t));
  if (g === -1) return -1;
  const rest = tokens.slice(g + 1);
  const p = rest.indexOf('pr');
  if (p === -1 || !onlyFlags(rest.slice(0, p))) return -1;
  const m = rest.indexOf('merge', p + 1);
  return m === -1 || !onlyFlags(rest.slice(p + 1, m)) ? -1 : g + 1 + m;
}

/** What one text (and the shell texts inside it) holds: merge pieces, a delete flag on a merge, a raw delete piece. */
function analyze(text, depth) {
  const inner = depth < MAX_DEPTH ? innerShells(text).map((t) => analyze(t, depth + 1)) : [];
  const pieces = pieceTexts(text).map((p) => ({ text: p, tokens: p.trim().split(/\s+/) }));
  const merges = pieces.map((p) => ({ ...p, at: mergeIndex(p.tokens) })).filter((p) => p.at !== -1);
  const mergePieces = new Set(merges.map((p) => p.text));
  const flagOnMerge = merges.some((p) => p.tokens.slice(p.at + 1).some((t) => LONG_DELETE_RE.test(t) || SHORT_DELETE_RE.test(t)));
  const flagAnywhere = merges.length > 0 && pieces.some((p) => p.tokens.some((t) => LONG_DELETE_RE.test(t)));
  const deletes = pieces.some((p) => !mergePieces.has(p.text) && DELETE_PIECE_RES.some((re) => re.test(p.text)));
  return inner.reduce(combine, { merges: merges.length, mergeFlag: flagOnMerge || flagAnywhere, deletes });
}

/** Reason string when the analysed line merges and deletes in one command, else null. */
function lineReason(a) {
  if (a.mergeFlag) return MERGE_REASON;
  return a.merges > 0 && a.deletes ? CHAIN_REASON : null;
}

/** [[{lineNo, text}]] one entry per fenced shell block; an unclosed fence ends with the file. */
function shellBlocks(content) {
  const blocks = [];
  let cur = null;
  content.split('\n').forEach((raw, i) => {
    const trimmed = raw.trim();
    if (cur === null) {
      if (FENCE_OPEN_RE.test(trimmed)) cur = [];
    } else if (FENCE_CLOSE_RE.test(trimmed)) {
      blocks.push(cur);
      cur = null;
    } else {
      cur.push({ lineNo: i + 1, text: raw });
    }
  });
  return cur === null ? blocks : [...blocks, cur];
}

/** Findings of one block: the line findings, else the block-level one (a merge line plus a delete on another line). */
function blockFindings(file, lines) {
  const rows = lines.filter((l) => !l.text.includes(ALLOW_MARKER)).map((l) => ({ lineNo: l.lineNo, a: analyze(l.text, 0) }));
  const byLine = rows.filter((r) => lineReason(r.a) !== null).map((r) => ({ file, rule: RULE, line: r.lineNo, reason: lineReason(r.a) }));
  if (byLine.length > 0) return byLine;
  const merge = rows.find((r) => r.a.merges > 0);
  const hasOtherDelete = merge !== undefined && rows.some((r) => r !== merge && r.a.deletes);
  return hasOtherDelete ? [{ file, rule: RULE, line: merge.lineNo, reason: BLOCK_REASON }] : [];
}

/**
 * @param {string} root scan root
 * @param {{joinContinuations: Function, listWorkflowFiles: Function}} deps
 * @returns {{checked: number, findings: Array<{file: string, rule: string, line: number, reason: string}>}}
 */
function checkBranchDeleteChained(root, deps) {
  const files = deps.listWorkflowFiles(root);
  const findings = [];
  for (const file of files) {
    let content;
    try { content = fs.readFileSync(file, 'utf8'); } catch (_e) { continue; } // unreadable: the main scan skips it too
    for (const block of shellBlocks(content)) findings.push(...blockFindings(file, deps.joinContinuations(block)));
  }
  return { checked: files.length, findings };
}

module.exports = { checkBranchDeleteChained, RULE };
