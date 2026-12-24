'use strict';

// ---------------------------------------------------------------------------
// owner-round-class — the owner question class `round-limit` (gate review-round-limit).
//
// A question of this class asks the owner what happens after two review rounds without a clean result. Its record carries
// a `binding` {repo, scope, kind} and the three fixed options. The binding does NOT identify one stop: an answered, unused
// question also fits a later stop of the same repository, scope and kind until it expires. The canonical first sentence is
// built here from the binding; the asker's --question is only context behind it, and a context that would be clipped is
// refused. Only fs and path, no child process, no environment variable.
//
//   ROUND_CLASS          'round-limit'
//   OPTIONS              simplify | split | accept (the only labels of the class, in this order)
//   bindingProblem(rec)  store hook: null | 'bad_record' (checked only when rec.class === ROUND_CLASS)
//   repoRootOf(dir)      realpath of the nearest ancestor of `dir` with a `.git` entry, or null
//   askFields(flags, cwd) the validated fields of `owner ask --class round-limit`: { problem } | { question, options,
//                        recommended, repo, binding }
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const text = require('./owner-text.cjs');

const ROUND_CLASS = 'round-limit';
const OPTIONS = Object.freeze(['simplify', 'split', 'accept']);
const KINDS = Object.freeze(['plan', 'pr']);
const BINDING_KEYS = Object.freeze(['repo', 'scope', 'kind']);
// The same shape as gate-log SCOPE_RE; a copy, because gate-log starts child processes and the owner modules must not.
const SCOPE_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const REPO_MAX_CHARS = 4096;

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isScope = (v) => typeof v === 'string' && SCOPE_RE.test(v) && !v.includes('..');
const isRepo = (v) => typeof v === 'string' && v.startsWith('/') && v.length <= REPO_MAX_CHARS;

function bindingOk(b) {
  return isPlain(b) && Object.keys(b).every((k) => BINDING_KEYS.includes(k)) && isRepo(b.repo) && isScope(b.scope) && KINDS.includes(b.kind);
}

/** The store hook: null for every other class; for `round-limit` null only with a well-formed binding and the fixed options. */
function bindingProblem(rec) {
  if (!isPlain(rec) || rec.class !== ROUND_CLASS) return null;
  const fixed = Array.isArray(rec.options) && rec.options.length === OPTIONS.length && OPTIONS.every((o, i) => rec.options[i] === o);
  return fixed && bindingOk(rec.binding) ? null : 'bad_record';
}

function repoRootOf(dir) {
  let cur;
  try { cur = fs.realpathSync(dir); } catch (_e) { return null; }
  for (;;) {
    if (fs.existsSync(path.join(cur, '.git'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** { question } or { problem }: the whole question is clipped at MAX_TEXT_CHARS by the store, so nothing longer is taken. */
function questionText(binding, context) {
  const head = `Review round limit (${binding.kind}) in ${path.basename(binding.repo)}, scope ${binding.scope}: two rounds without a clean result. simplify, split or accept?`;
  if (context === undefined) return { question: text.cleanText(head) };
  const lead = `${head} Context: `;
  const limit = Math.max(0, text.MAX_TEXT_CHARS - lead.length);
  if (context.length > limit) return { problem: `--question context is ${context.length} characters; at most ${limit} characters fit behind the fixed first sentence` };
  return { question: text.cleanText(`${lead}${context}`) };
}

const last = (flags, name) => (flags[name] ? flags[name][flags[name].length - 1] : undefined);

/** `flags` is the parsed flag map of owner ask ({ name: [values] }); nothing is written here. */
function askFields(flags, cwd) {
  if (flags.option) return { problem: `class ${ROUND_CLASS} takes no --option (fixed: ${OPTIONS.join(', ')})` };
  const scope = last(flags, 'scope');
  if (!isScope(scope)) return { problem: `class ${ROUND_CLASS} needs --scope <the --phase scope of review round>` };
  const kind = last(flags, 'kind');
  if (!KINDS.includes(kind)) return { problem: `class ${ROUND_CLASS} needs --kind ${KINDS.join('|')}` };
  const recommended = last(flags, 'recommended');
  if (!OPTIONS.includes(recommended)) return { problem: `--recommended must be one of ${OPTIONS.join(', ')}` };
  const repo = repoRootOf(last(flags, 'repo') || cwd);
  if (repo === null) return { problem: `class ${ROUND_CLASS} needs a git work tree (--repo or the current directory)` };
  const binding = Object.freeze({ repo, scope, kind });
  const q = questionText(binding, last(flags, 'question'));
  return q.problem ? q : { ...q, options: [...OPTIONS], recommended, repo, binding };
}

module.exports = { ROUND_CLASS, OPTIONS, KINDS, BINDING_KEYS, bindingProblem, repoRootOf, askFields };
