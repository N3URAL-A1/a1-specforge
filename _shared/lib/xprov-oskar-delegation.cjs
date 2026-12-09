'use strict';

// ---------------------------------------------------------------------------
// xprov-oskar-delegation — verifies the source `delegation:<path>` of an Oskar consent answer (spec 041 FR-010; feature 051, wave 4).
//
//   verifyDelegation(source, vaultRoot) -> { ok: true, path, sha256, root } | { ok: false, reason }
//       reason: bad_source          the source is not `delegation:<clean relative path>` (owner-consent-class.sourceOkForClass)
//               delegation_mismatch the path is not the allowlisted one, a component is a symlink, the file is no regular file, is over
//                                   1 MiB, has other frontmatter, or its sha256 is not in the pin list
//               delegation_missing  no vault root, or the file (or one of its directories) does not exist
//       The path must equal an entry of DELEGATION_RECORDS (xprov-oskar-pin.cjs). It is resolved below the realpath of `vaultRoot`:
//       every component is lstat-ed (a symlink anywhere is a mismatch), the file is opened O_NOFOLLOW, must be a regular file of at
//       most 1 MiB, its frontmatter (the block between the first two `---` lines) must carry every key of REQUIRED_FRONTMATTER with exactly
//       that value (a repeated key with another value fails), and the sha256 of the bytes must be in DELEGATION_RECORD_SHA256.
//       `root` is the realpath the answer pins and the claim re-checks; the claim passes the recorded root and reads no environment variable.
//
// Read-only: lstat and one bounded read. No child process, no network, no environment, no module state. Never throws.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CC = require('./owner-consent-class.cjs');
const PIN = require('./xprov-oskar-pin.cjs');

const MAX_RECORD_BYTES = 1024 * 1024;
const FENCE = '---';
const F = fs.constants;
const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:(.*)$/;

const fail = (reason) => Object.freeze({ ok: false, reason });

/** One bounded O_NOFOLLOW read of the regular file. { bytes } | { reason }. */
function readRecord(file) {
  let fd;
  try { fd = fs.openSync(file, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK); } catch (e) {
    return { reason: e && e.code === 'ENOENT' ? 'delegation_missing' : 'delegation_mismatch' };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_RECORD_BYTES) return { reason: 'delegation_mismatch' };
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < buf.length) {
      const n = fs.readSync(fd, buf, off, buf.length - off, off);
      if (n === 0) break;
      off += n;
    }
    return off === buf.length ? { bytes: buf } : { reason: 'delegation_mismatch' };
  } catch (_e) { return { reason: 'delegation_mismatch' }; } finally { try { fs.closeSync(fd); } catch (_e) { /* closed */ } }
}

/** null | 'delegation_missing' | 'delegation_mismatch': no component of `rel` below `root` is missing or a symlink. */
function componentsProblem(root, rel) {
  let cur = root;
  for (const seg of rel.split('/')) {
    cur = path.join(cur, seg);
    let st;
    try { st = fs.lstatSync(cur); } catch (e) { return e && e.code === 'ENOENT' ? 'delegation_missing' : 'delegation_mismatch'; }
    if (st.isSymbolicLink()) return 'delegation_mismatch';
  }
  return null;
}

/** The `key: value` pairs of the frontmatter block as { key: [values] }, or null when the text has no closed block. */
function frontmatterOf(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== FENCE) return null;
  const end = lines.indexOf(FENCE, 1);
  if (end < 0) return null;
  const out = {};
  for (const line of lines.slice(1, end)) {
    const m = KEY_RE.exec(line);
    if (m === null) continue;
    const v = m[2].trim();
    const value = /^(["']).*\1$/.test(v) && v.length >= 2 ? v.slice(1, -1) : v;
    out[m[1]] = [...(out[m[1]] || []), value];
  }
  return out;
}

const frontmatterOk = (fm) => fm !== null && Object.entries(PIN.REQUIRED_FRONTMATTER).every(([k, v]) => Array.isArray(fm[k]) && fm[k].length > 0 && fm[k].every((x) => x === v));

function verify(source, vaultRoot) {
  const src = CC.sourceOkForClass(source);
  if (!src.ok) return fail('bad_source');
  if (!PIN.DELEGATION_RECORDS.includes(src.path)) return fail('delegation_mismatch');
  if (typeof vaultRoot !== 'string' || !path.isAbsolute(vaultRoot)) return fail('delegation_missing');
  let root;
  try { root = fs.realpathSync(vaultRoot); } catch (_e) { return fail('delegation_missing'); }
  const comp = componentsProblem(root, src.path);
  if (comp !== null) return fail(comp);
  const rec = readRecord(path.join(root, src.path));
  if (rec.bytes === undefined) return fail(rec.reason);
  if (!frontmatterOk(frontmatterOf(rec.bytes.toString('utf8')))) return fail('delegation_mismatch');
  const sha256 = crypto.createHash('sha256').update(rec.bytes).digest('hex');
  if (!PIN.DELEGATION_RECORD_SHA256.includes(sha256)) return fail('delegation_mismatch');
  return Object.freeze({ ok: true, path: src.path, sha256, root });
}

function verifyDelegation(source, vaultRoot) {
  try { return verify(source, vaultRoot); } catch (_e) { return fail('delegation_mismatch'); }
}

module.exports = { MAX_RECORD_BYTES, verifyDelegation };
