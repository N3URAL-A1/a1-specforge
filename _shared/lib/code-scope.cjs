'use strict';

// ---------------------------------------------------------------------------
// code-scope — path-list reservation claims with deterministic overlap gate.
//
// Extends the reservations registry (same .a1/reservations.json file) with a
// new claim shape: { type: "code_scope", paths: [...], by, at, stage }.
// Unlike scalar `check reservations --claim <type>:<value>` (exact-match),
// code-scope compares whole path LISTS for prefix/glob overlap so a new
// feature's declared file scope can be checked against every in-flight
// feature's declared scope before Implementation starts (FR-004..007, 017).
// Deterministic: no filesystem reads beyond the registry file itself, no git.
// ---------------------------------------------------------------------------

const path = require('path');
const { parseFlags, nowIso } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { usage } = require('./help.cjs');
const {
  reservationsFile,
  loadReservations,
  acquireReservationsLock,
  exitWithLock,
  failWithLock,
  writeJsonAtomic, emitExitWithLock } = require('./locks.cjs');
const {
  scopePathsOverlap,
  validateScopePath,
  ScopeLimitError,
  scopeKey,
  scopeSegments,
  isGlobSegment,
  hasDirSignal,
  normalizeScopePath,
} = require('./segment-glob.cjs');

// Path normalization, glob matching and overlap math live in segment-glob.cjs
// (shared with quick.cjs). `scopePathsOverlap` is re-exported below for
// lane-split.cjs.

/** Find all code_scope reservation entries (excluding a given feature id)
 * whose declared paths overlap the candidate paths. Returns a flat list of
 * { feature, path, with } describing each overlapping pair. */
function findScopeOverlaps(reservations, candidatePaths, excludeBy) {
  const overlaps = [];
  for (const r of reservations) {
    if (r.type !== 'code_scope') continue;
    if (r.by === excludeBy) continue;
    const otherPaths = Array.isArray(r.paths) ? r.paths : [];
    for (const cand of candidatePaths) {
      for (const other of otherPaths) {
        try {
          if (scopePathsOverlap(cand, other)) {
            overlaps.push({ feature: r.by, path: cand, with: other });
          }
        } catch (e) {
          if (!(e instanceof ScopeLimitError)) throw e;
          // A stored entry over the input bounds cannot be compared: fail
          // closed and report it as a conflict with its holder and the reason.
          overlaps.push({ feature: r.by, path: cand, with: other, reason: `stored scope unusable: ${e.message}` });
        }
      }
    }
  }
  return overlaps;
}

function parseScopeList(raw) {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Fail closed (rc 1, INVALID_SCOPE) when a --scope path violates the input
 * bounds. Shared by claim and check. Returns true when it emitted the failure:
 * the caller must then return. */
function exitOnInvalidScope(paths, file, by) {
  for (const sp of paths) {
    const limitErr = validateScopePath(sp);
    if (limitErr) {
      emitExit(1,
        JSON.stringify({ status: 'INVALID_SCOPE', file, claim: { by, paths }, error: limitErr }, null, 2) + '\n',
        `invalid scope (fail closed): ${limitErr}\n`);
      return true; // the caller must stop: the exit happens after the streams flush
    }
  }
  return false;
}

const CODE_SCOPE_STAGES = ['started', 'complete', 'review', 'verify', 'merge', 'origin-cleanup', 'done'];

/** Merge a same-key re-claim into the stored paths. Per scopeKey the directory
 * signal is stored OR candidate. Returns null when nothing widens (stored list
 * unchanged), else a new path list (stored order; widened entries take the
 * candidate's spelling). */
function widenStoredPaths(stored, candidate) {
  const dirByKey = new Map();
  for (const c of candidate) {
    if (hasDirSignal(normalizeScopePath(c))) dirByKey.set(scopeKey(c), c);
  }
  let widened = false;
  const merged = stored.map((sp) => {
    const cand = dirByKey.get(scopeKey(sp));
    if (cand !== undefined && !hasDirSignal(normalizeScopePath(sp))) {
      widened = true;
      return cand;
    }
    return sp;
  });
  return widened ? merged : null;
}

/** True if the new path keeps everything the stored path claimed: the same
 * scopeKey, or a literal directory path above it. One-way on purpose
 * (scopePathsOverlap is symmetric). Unclear cases count as not covered. */
function coversStoredPath(candidate, stored) {
  if (scopeKey(candidate) === scopeKey(stored)) return true;
  const norm = normalizeScopePath(candidate);
  if (!hasDirSignal(norm) || validateScopePath(stored) !== null) return false;
  const dir = scopeSegments(norm);
  const segs = scopeSegments(normalizeScopePath(stored));
  if (dir.some(isGlobSegment) || segs.includes('..')) return false;
  return dir.length <= segs.length && dir.every((seg, i) => seg === segs[i]);
}

// A claim at one of these stages has ended: a re-claim starts fresh.
const ENDED_STAGES = ['origin-cleanup', 'done'];

/** Stored paths of the holder's still-active claims, without duplicates. */
function findActivePaths(reservations, by) {
  const stored = reservations
    .filter((r) => r.type === 'code_scope' && r.by === by && !ENDED_STAGES.includes(r.stage))
    .flatMap((r) => (Array.isArray(r.paths) ? r.paths : []));
  return [...new Set(stored)];
}

/** Compare a new list with the stored active paths. A stored directory form
 * that is repeated without its signal keeps the stored spelling; with
 * --replace the caller's spelling wins and the stored form counts as dropped. */
function reconcilePaths(stored, paths, replace) {
  const isDir = (p) => hasDirSignal(normalizeScopePath(p));
  const sameKey = (a, b) => scopeKey(a) === scopeKey(b);
  const weakened = stored.filter((sp) => isDir(sp) && paths.some((p) => sameKey(p, sp)) &&
    !paths.some((p) => isDir(p) && coversStoredPath(p, sp)));
  const lost = stored.filter((sp) => !paths.some((p) => coversStoredPath(p, sp)));
  if (replace) return { paths, dropped: [...lost, ...weakened] };
  return { paths: paths.map((p) => weakened.find((sp) => sameKey(p, sp)) || p), dropped: lost };
}

/** True if --replace with this list would release something the claim holds
 * (a key-identical list can still lose a directory signal). */
function dropsStoredPath(existing, paths) {
  return reconcilePaths(existing.paths || [], paths, true).dropped.length > 0;
}

function emitConflict(lockPath, file, claim, overlaps, subject) {
  const out = { status: 'CONFLICT', file, claim, overlaps };
  const featureIds = [...new Set(overlaps.map((o) => o.feature))];
  return emitExitWithLock(lockPath, 1, JSON.stringify(out, null, 2) + '\n', `conflict: ${subject} overlaps in-flight feature(s): ${featureIds.join(', ')}\n`);
}

function emitPathsDropped(lockPath, file, claim, dropped) {
  const out = { status: 'PATHS_DROPPED', file, claim, dropped };
  const msg = `paths dropped (fail closed): this claim would release stored path(s): ${dropped.join(', ')}; pass the full list, or add --replace to narrow on purpose\n`;
  return emitExitWithLock(lockPath, 1, JSON.stringify(out, null, 2) + '\n', msg);
}

/** spec 028 FR-015: stderr warning when `by` is no ROADMAP.md features[].id. Silent without a readable roadmap or features. */
function warnIfNotProductFeatureId(file, by) {
  try {
    const dir = path.dirname(file);
    const root = path.basename(dir) === '.a1' ? path.dirname(dir) : dir;
    const roadmap = require('./product-derived.cjs').readProductRoadmap(path.join(root, 'docs', 'product'));
    const features = roadmap && Array.isArray(roadmap.fm.features) ? roadmap.fm.features : [];
    if (features.length === 0 || features.some((f) => f && f.id === by)) return;
    process.stderr.write(`[a1-tools] warning: id is not a product-CLI feature id: ${by}; use a ROADMAP.md features[].id (product status)\n`);
  } catch (_e) {
    // an unreadable roadmap gives no check and no warning
  }
}

function cmdCodeScopeClaim(args) {
  const flags = parseFlags(args, { by: 'value', scope: 'value', file: 'value', replace: 'bool' });
  const file = reservationsFile(flags);
  if (!flags.by || !flags.scope) {
    usage('code-scope claim requires --by <feature-id> --scope <path>[,<path>...]');
  }
  const paths = parseScopeList(flags.scope);
  if (paths.length === 0) {
    usage('code-scope claim requires at least one --scope path');
  }
  const by = flags.by;
  if (exitOnInvalidScope(paths, file, by)) return;
  warnIfNotProductFeatureId(file, by);

  const lockPath = acquireReservationsLock(file);
  const data = loadReservations(file);
  const existingSame = data.reservations.find((r) => r.type === 'code_scope' && r.by === by);

  if (existingSame && !ENDED_STAGES.includes(existingSame.stage)) {
    const existingNorm = (existingSame.paths || []).map(scopeKey).sort();
    const candidateNorm = paths.map(scopeKey).sort();
    const identical =
      existingNorm.length === candidateNorm.length &&
      existingNorm.every((p, i) => p === candidateNorm[i]);
    if (identical && !(flags.replace && dropsStoredPath(existingSame, paths))) {
      const merged = widenStoredPaths(existingSame.paths || [], paths);
      if (merged === null) {
        const out = { status: 'OK', idempotent: true, file, reservation: existingSame };
        return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
      }
      return widenReservation(lockPath, file, data, existingSame, merged);
    }
  }

  const next = reconcilePaths(findActivePaths(data.reservations, by), paths, flags.replace);
  const claim = { by, paths: next.paths };
  const overlaps = findScopeOverlaps(data.reservations, claim.paths, by);
  if (overlaps.length > 0) return emitConflict(lockPath, file, claim, overlaps, 'scope');
  if (next.dropped.length > 0 && !flags.replace) return emitPathsDropped(lockPath, file, claim, next.dropped);
  return storeClaim(lockPath, file, data, existingSame, { ...claim, dropped: next.dropped });
}

/** The candidate adds a directory signal the stored form lacks: check the
 * widened scope against every other feature before storing it (fail safe). */
function widenReservation(lockPath, file, data, existing, merged) {
  const overlaps = findScopeOverlaps(data.reservations, merged, existing.by);
  if (overlaps.length > 0) return emitConflict(lockPath, file, { by: existing.by, paths: merged }, overlaps, 'widened scope');
  const widened = { ...existing, paths: merged };
  const next = { reservations: data.reservations.map((r) => (r === existing ? widened : r)) };
  writeJsonAtomic(file, next);
  const out = { status: 'OK', idempotent: true, widened: true, file, reservation: widened };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

/** Replace the holder's entry with the new claim. A re-claim keeps the stage
 * already reached, except after the lifecycle ended (evolve run 10). */
function storeClaim(lockPath, file, data, existing, { by, paths, dropped }) {
  const keep = existing && CODE_SCOPE_STAGES.includes(existing.stage) && !ENDED_STAGES.includes(existing.stage);
  const reservation = { type: 'code_scope', paths, by, at: nowIso(), stage: keep ? existing.stage : 'started' };
  const remaining = data.reservations.filter((r) => !(r.type === 'code_scope' && r.by === by));
  writeJsonAtomic(file, { reservations: [...remaining, reservation] });
  const out = { status: 'OK', idempotent: false, file, reservation, ...(dropped.length > 0 && { dropped }) };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

function cmdCodeScopeStage(args) {
  const flags = parseFlags(args, { by: 'value', set: 'value', file: 'value' });
  const file = reservationsFile(flags);
  if (!flags.by || !flags.set) {
    usage('code-scope stage requires --by <feature-id> --set <stage>');
  }
  const stage = flags.set;
  if (!CODE_SCOPE_STAGES.includes(stage)) {
    usage(`code-scope stage --set must be one of: ${CODE_SCOPE_STAGES.join('|')} (got: ${stage})`);
  }
  const by = flags.by;
  const lockPath = acquireReservationsLock(file);
  const data = loadReservations(file);
  const existing = data.reservations.find((r) => r.type === 'code_scope' && r.by === by);
  if (!existing) {
    failWithLock(lockPath, `code-scope stage: no in-flight code_scope reservation found for feature '${by}'`);
  }

  const currentIdx = CODE_SCOPE_STAGES.indexOf(existing.stage);
  const nextIdx = CODE_SCOPE_STAGES.indexOf(stage);
  if (currentIdx !== -1 && nextIdx < currentIdx) {
    failWithLock(
      lockPath,
      `code-scope stage: backward transition rejected for '${by}' ` +
        `(current stage '${existing.stage}' is ahead of requested '${stage}'). ` +
        `Stage transitions must be forward-only: ${CODE_SCOPE_STAGES.join(' -> ')}.`
    );
  }
  const skipped =
    currentIdx !== -1 && nextIdx - currentIdx > 1
      ? CODE_SCOPE_STAGES.slice(currentIdx + 1, nextIdx)
      : [];

  const updated = { ...existing, stage };
  const next = {
    reservations: data.reservations.map((r) =>
      r.type === 'code_scope' && r.by === by ? updated : r
    ),
  };
  writeJsonAtomic(file, next);
  const out = { status: 'OK', file, reservation: updated };
  if (skipped.length > 0) out.skipped = skipped;
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

function cmdCodeScopeRelease(args) {
  const flags = parseFlags(args, { by: 'value', file: 'value' });
  const file = reservationsFile(flags);
  if (!flags.by) {
    usage('code-scope release requires --by <feature-id>');
  }
  const by = flags.by;
  const lockPath = acquireReservationsLock(file);
  const data = loadReservations(file);
  const existing = data.reservations.find((r) => r.type === 'code_scope' && r.by === by);
  if (!existing) {
    const out = { status: 'OK', file, released: false };
    return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
  }
  const remaining = data.reservations.filter((r) => !(r.type === 'code_scope' && r.by === by));
  const next = { reservations: remaining };
  writeJsonAtomic(file, next);
  const out = { status: 'OK', file, released: true, reservation: existing };
  return emitExitWithLock(lockPath, 0, JSON.stringify(out, null, 2) + '\n', '');
}

function cmdCodeScopeList(args) {
  const flags = parseFlags(args, { file: 'value', 'stale-days': 'value' });
  const file = reservationsFile(flags);
  const data = loadReservations(file);
  const scopes = data.reservations.filter((r) => r.type === 'code_scope');
  const staleDaysRaw = flags['stale-days'];
  let reservations = scopes;
  if (staleDaysRaw !== undefined) {
    const staleDays = Number(staleDaysRaw);
    if (!Number.isFinite(staleDays) || staleDays < 0) {
      usage(`code-scope list --stale-days must be a non-negative number (got: ${staleDaysRaw})`);
    }
    const thresholdMs = staleDays * 24 * 60 * 60 * 1000;
    const now = Date.now();
    reservations = scopes.map((r) => {
      const atMs = Date.parse(r.at);
      const stale = Number.isFinite(atMs) ? (now - atMs) > thresholdMs : false;
      const entry = { ...r, stale };
      if (stale) {
        entry.hint = `release via a1-tools code-scope release --by ${r.by}`;
      }
      return entry;
    });
  }
  const out = { file, count: reservations.length, reservations };
  return emitExit(0, JSON.stringify(out, null, 2) + '\n', '');
}

function cmdCodeScopeCheck(args) {
  const flags = parseFlags(args, { by: 'value', scope: 'value', file: 'value' });
  const file = reservationsFile(flags);
  if (!flags.by || !flags.scope) {
    usage('code-scope check requires --by <feature-id> --scope <path>[,<path>...]');
  }
  const paths = parseScopeList(flags.scope);
  if (paths.length === 0) {
    usage('code-scope check requires at least one --scope path');
  }
  const by = flags.by;
  if (exitOnInvalidScope(paths, file, by)) return;
  const data = loadReservations(file);
  const overlaps = findScopeOverlaps(data.reservations, paths, by);
  if (overlaps.length > 0) {
    const out = { status: 'CONFLICT', file, claim: { by, paths }, overlaps };
    const featureIds = [...new Set(overlaps.map((o) => o.feature))];
    return emitExit(1, JSON.stringify(out, null, 2) + '\n', `conflict: scope overlaps in-flight feature(s): ${featureIds.join(', ')}\n`);
  }
  const out = { status: 'OK', file, claim: { by, paths }, overlaps: [] };
  return emitExit(0, JSON.stringify(out, null, 2) + '\n', '');
}

module.exports = {
  cmdCodeScopeClaim,
  cmdCodeScopeStage,
  cmdCodeScopeRelease,
  cmdCodeScopeList,
  cmdCodeScopeCheck,
  CODE_SCOPE_STAGES,
  // Reused by lib/lane-split.cjs — a lane's `owns:` globs need exactly the same
  // overlap semantics as scope reservations. One owner for this math.
  scopePathsOverlap,
};
