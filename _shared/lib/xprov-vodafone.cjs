'use strict';

// ---------------------------------------------------------------------------
// xprov-vodafone — the Vodafone check of the Oskar consent route (spec 041 FR-006; feature 051, wave 2).
//
//   vodafoneRefusal(repoRoot, vaultRoot) -> null | frozen { reason: 'vodafone_repo', detail }
//       A repository of a Vodafone project is never sent to Codex. The project is found by its vault hub
//       `<vaultRoot>/project/<name>.md`, `<name>` = the directory name of the MAIN checkout (`basename(dirname(commonDirOf(root)))`, plan
//       decision D-10: a linked worktree under a1-worktrees/<slug>/ must not look up a hub named after its own folder).
//       The check FAILS CLOSED. detail: hub_cluster (a `cluster:` value is vodafone), hub_tags (a `tags:` entry is vodafone), hub_conflict (the key appears with different values),
//       hub_missing (no hub file, or the repository has no main checkout name), hub_unreadable (unreadable vault root, a symlink or
//       non-regular file, over 256 KiB, any read error), hub_no_frontmatter (no `---` block at the top that closes).
//       Only the frontmatter block counts: a hub body that mentions `cluster: vodafone` is no reason (ai-harness.md does).
//       Any `cluster:` line of the block is read (the key can appear twice); a value is read unquoted, without a ` #` comment, case-folded.
//       Fail closed on shapes this reader does not parse: a `cluster:` value that is empty, a null form (`''`, `~`, `null`, any case, quotes stripped) or starts with a YAML
//       indicator (block list, `>` / `|` scalar, flow list, anchor, tag ...), an indented continuation line right after the key, and any quoted key
//       (`"cluster":`) are hub_unreadable (a quoted key with a vodafone value is hub_cluster). `cluster:` counts only at column 0 (optionally `- `): a nested
//       `meta:\n  cluster: tooling` is no key. A frontmatter without any `cluster:` key is hub_no_cluster (same class, fail closed; the message says: add a
//       `cluster:` line to the hub). A `tags:` entry naming vodafone (scalar, flow or block list) is hub_tags.
//
// Never throws. Read-only: one O_NOFOLLOW read of one file. No network, no child process of its own (commonDirOf runs git, read-only),
// no module state. The vault root is a parameter: it is read from the environment by the caller, never here.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const C = require('./xprov-common.cjs');

const REASON = 'vodafone_repo';
const MAX_HUB_BYTES = 256 * 1024;
const FENCE = '---';
const CLUSTER_RE = /^(?:-[ \t]+)?cluster[ \t]*:(.*)$/;
const QUOTED_CLUSTER_RE = /^(?:-[ \t]+)?(["'])cluster\1[ \t]*:(.*)$/;
const CONTINUATION_RE = /^[ \t]+\S/;
const NULL_VALUES = new Set(['', '~', 'null']);
const COMMENT_RE = /[ \t]+#.*$/;
const VODAFONE_RE = /vodafone/i;
const INDICATOR_RE = /^[>|\[\]{}&*!?%@`,#-]/;
const TAGS_RE = /^tags[ \t]*:(.*)$/;
const KEY_LINE_RE = /^[A-Za-z_][A-Za-z0-9_-]*[ \t]*:/;
const LIST_LINE_RE = /^[ \t]*(-|$)|^[ \t]/;
const F = fs.constants;

const refusal = (detail) => Object.freeze({ reason: REASON, detail });

/** The directory name of the main checkout, or null. */
function hubNameOf(root) {
  const key = C.commonDirOf(root);
  if (key === null) return null;
  const name = path.basename(path.dirname(key));
  return name === '' || name === '.' || name === '..' || name === path.sep ? null : name;
}

/** { text } | { detail } — one bounded O_NOFOLLOW read of a regular file. */
function readHub(file) {
  let fd;
  try { fd = fs.openSync(file, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK); } catch (e) {
    return { detail: e && e.code === 'ENOENT' ? 'hub_missing' : 'hub_unreadable' };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_HUB_BYTES) return { detail: 'hub_unreadable' };
    const buf = Buffer.alloc(MAX_HUB_BYTES + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return n > MAX_HUB_BYTES ? { detail: 'hub_unreadable' } : { text: buf.subarray(0, n).toString('utf8') };
  } catch (_e) { return { detail: 'hub_unreadable' }; } finally { try { fs.closeSync(fd); } catch (_e) { /* closed */ } }
}

/** The lines between the first two `---` lines, or null when the text does not start with one or the block never closes. */
function frontmatterOf(textBody) {
  const lines = textBody.split(/\r?\n/);
  if (lines[0] !== FENCE) return null;
  const end = lines.indexOf(FENCE, 1);
  return end < 0 ? null : lines.slice(1, end);
}

const unquote = (v) => (/^(["']).*\1$/.test(v) ? v.slice(1, -1) : v).trim().toLowerCase();

/**
 * Reads the top-level `cluster` keys of the block: { values, odd, quoted }. `odd` is true for a shape this reader does not parse (empty value, YAML
 * indicator, null form `''` `~` `null`, an indented continuation line right after the key); `quoted` is true when a quoted key (`"cluster":`) appears.
 * Only column 0 (or `- `) counts: a nested `meta:\n  cluster: tooling` is no key.
 */
function clusterKeys(block) {
  const out = { values: [], odd: false, quoted: false };
  block.forEach((line, i) => {
    const q = QUOTED_CLUSTER_RE.exec(line);
    const m = q === null ? CLUSTER_RE.exec(line) : null;
    if (q === null && m === null) return;
    if (q !== null) out.quoted = true;
    const v = (q === null ? m[1] : q[2]).replace(COMMENT_RE, '').trim();
    const next = block[i + 1];
    if (v === '' || INDICATOR_RE.test(v) || (next !== undefined && CONTINUATION_RE.test(next))) out.odd = true;
    const plain = unquote(v);
    if (NULL_VALUES.has(plain)) out.odd = true;
    if (!out.odd) out.values.push(plain);
  });
  return out;
}

/** True when the `tags:` key of the block (scalar, flow list or block list, also a list at column 0) names vodafone. */
function tagsNameVodafone(block) {
  for (let i = 0; i < block.length; i++) {
    const m = TAGS_RE.exec(block[i]);
    if (m === null) continue;
    if (VODAFONE_RE.test(m[1])) return true;
    for (let j = i + 1; j < block.length && !KEY_LINE_RE.test(block[j]) && LIST_LINE_RE.test(block[j]); j++) {
      if (VODAFONE_RE.test(block[j])) return true;
    }
  }
  return false;
}

function check(repoRoot, vaultRoot) {
  if (typeof vaultRoot !== 'string' || !path.isAbsolute(vaultRoot)) return refusal('hub_unreadable');
  const name = hubNameOf(repoRoot);
  if (name === null) return refusal('hub_missing');
  const hub = readHub(path.join(vaultRoot, 'project', `${name}.md`));
  if (hub.detail !== undefined) return refusal(hub.detail);
  const block = frontmatterOf(hub.text);
  if (block === null) return refusal('hub_no_frontmatter');
  const keys = clusterKeys(block);
  const { values } = keys;
  if (keys.odd) return refusal('hub_unreadable');
  if (new Set(values).size > 1) return refusal('hub_conflict');
  if (values.some((v) => VODAFONE_RE.test(v))) return refusal('hub_cluster');
  if (keys.quoted) return refusal('hub_unreadable');
  if (values.length === 0) return refusal('hub_no_cluster');
  return tagsNameVodafone(block) ? refusal('hub_tags') : null;
}

const NO_CLUSTER_HINT = ' (add a `cluster:` line to the hub)';

/** The refusal sentence of both callers (ask and claim); a hub without a cluster key also tells the owner what to add. */
function refusalMessage(r) {
  return `a Vodafone repository (or its hub is unusable: ${r.detail}${r.detail === 'hub_no_cluster' ? NO_CLUSTER_HINT : ''}) never goes to Codex; nothing written`;
}

function vodafoneRefusal(repoRoot, vaultRoot) {
  try { return check(repoRoot, vaultRoot); } catch (_e) { return refusal('hub_unreadable'); }
}

module.exports = { REASON, vodafoneRefusal, refusalMessage };
