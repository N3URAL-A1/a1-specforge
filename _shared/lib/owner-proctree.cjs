'use strict';

// ---------------------------------------------------------------------------
// owner-proctree — the F1 lineage check of spec 040 (FR-006): is the current process a descendant of the pane
// process of tmux session `=orchestrator` (Oskar)?
//
//   inOrchestratorTree() -> { ok: true, pane_pid, matched_pid } | { ok: false, reason: 'not_oskar' }
//   chainUp(start, panePids, readParent) -> frozen pid array from start up to the pane process, or null   (spec 042, owner pin --self)
//   listPanePids() -> pane pids of the session, or null   (used by owner-route; `owner pin --check` compares with the caller's own pane via inOrchestratorTree instead)
//
// Reads `tmux list-panes -t =orchestrator -F '#{pane_pid}'` (execFileSync, argument array, no shell, no stdin) and walks
// /proc/<pid>/stat ppid upward from process.pid. FAIL CLOSED: a tmux error or timeout, a missing session, an empty or
// non-integer answer, a /proc read error, a loop, the depth limit or reaching pid 1 all mean "not in tree".
//
// Hardening of the tmux call (same uid can set the environment of a session):
//   - tmux is an absolute path from a fixed list, never found through the caller's PATH;
//   - the child environment holds a fixed PATH only: no TMUX and no TMUX_TMPDIR, so a session cannot point the probe
//     at a tmux server of its own;
//   - the private socket `-S <A1_OWNER_TMUX_SOCKET>` and the binary override A1_OWNER_TMUX_BIN (an absolute path; the
//     fixtures use it for a logging shim) are used ONLY when the loaded owner-home module exports TEST_MODE === true
//     (decision D-1); outside test mode both variables are ignored.
// The probe lists the panes of the WHOLE session (`list-panes -s`), not only of its current window. owner-route.cjs reuses
// tmuxBinary() and tmuxEnv() for its own two read-only probes.
// Residual (documented, same-uid): a session that starts a tmux server on the default socket while no real
// `orchestrator` session exists could name its own session so. Not closable without a daemon or a kernel boundary.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const OH = require('./xprov-owner-home.cjs');

const SESSION_TARGET = '=orchestrator';
const TMUX_CANDIDATES = Object.freeze(['/usr/bin/tmux', '/usr/local/bin/tmux', '/opt/homebrew/bin/tmux', '/bin/tmux']);
const CHILD_PATH = '/usr/bin:/bin';
const TMUX_TIMEOUT_MS = 3000;
const MAX_OUTPUT_BYTES = 65536;
const MAX_DEPTH = 64;
const PID_RE = /^[1-9][0-9]{0,9}$/;
const MAX_PID = 4194304 * 4;
const NOT_OSKAR = Object.freeze({ ok: false, reason: 'not_oskar' });

const isTestMode = () => OH.TEST_MODE === true;

/** The tmux argument array. The private socket only in test mode. */
function tmuxArgs(env) {
  const sock = env && typeof env.A1_OWNER_TMUX_SOCKET === 'string' ? env.A1_OWNER_TMUX_SOCKET : '';
  const base = ['list-panes', '-s', '-t', SESSION_TARGET, '-F', '#{pane_pid}'];
  return isTestMode() && sock !== '' ? ['-S', sock, ...base] : base;
}

/** The fixed child environment (no TMUX, no TMUX_TMPDIR, no caller PATH). */
function tmuxEnv(_callerEnv) {
  return { PATH: CHILD_PATH };
}

/** The tmux binary: the fixed list; in test mode an absolute A1_OWNER_TMUX_BIN replaces it (fixture shim). Null when none exists. */
function tmuxBinary(env) {
  const override = env && typeof env.A1_OWNER_TMUX_BIN === 'string' ? env.A1_OWNER_TMUX_BIN : '';
  if (isTestMode() && override !== '') return path.isAbsolute(override) ? override : null;
  return TMUX_CANDIDATES.find((p) => { try { return fs.statSync(p).isFile(); } catch (_e) { return false; } }) || null;
}

/** Pane pids from the tmux output, or null unless every non-empty line is a positive integer other than 1. */
function parsePanePids(out) {
  if (typeof out !== 'string') return null;
  const lines = out.split('\n').filter((l) => l !== '');
  if (lines.length === 0) return null;
  const pids = [];
  for (const l of lines) {
    if (!PID_RE.test(l)) return null;
    const n = Number(l);
    if (n <= 1 || n > MAX_PID) return null;
    pids.push(n);
  }
  return pids;
}

/** The ppid field of a /proc/<pid>/stat line (the command name may hold ")" and spaces: parse after the LAST ")"). */
function parsePpid(line) {
  if (typeof line !== 'string') return null;
  const close = line.lastIndexOf(')');
  if (close < 0) return null;
  const fields = line.slice(close + 1).trim().split(/\s+/);
  const ppid = fields[1];
  if (typeof ppid !== 'string' || !PID_RE.test(ppid)) return null;
  const n = Number(ppid);
  return n >= 1 && n <= MAX_PID ? n : null;
}

/**
 * The start time (field 22 of /proc/<pid>/stat, clock ticks since boot) from a stat line, or null. Fields are counted after
 * the LAST ")" (the command name may hold ")" and spaces): the first field after it is field 3 (state), so field 22 is index 19.
 */
const START_FIELD_INDEX = 19;
function parseStartTime(line) {
  if (typeof line !== 'string') return null;
  const close = line.lastIndexOf(')');
  if (close < 0) return null;
  const v = line.slice(close + 1).trim().split(/\s+/)[START_FIELD_INDEX];
  if (typeof v !== 'string' || !/^[0-9]{1,18}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Start time of `pid` from /proc, or null on any read or parse problem (a vanished process, a reused pid has another one). */
function readStartTime(pid) {
  if (!Number.isInteger(pid) || pid < 1) return null;
  try { return parseStartTime(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch (_e) { return null; }
}

/** ppid of `pid` from /proc, or null on any read or parse problem. */
function readPpid(pid) {
  if (!Number.isInteger(pid) || pid < 1) return null;
  try { return parsePpid(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch (_e) { return null; }
}

/** Walks upward from `start`; ok when a visited pid (the start included) is one of `panePids`. Pid 1 never matches. */
function walkUp(start, panePids, readParent) {
  if (!Number.isInteger(start) || start < 1 || !Array.isArray(panePids) || panePids.length === 0) return NOT_OSKAR;
  const seen = new Set();
  let cur = start;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (cur <= 1 || seen.has(cur)) return NOT_OSKAR;
    if (panePids.includes(cur)) return { ok: true, matched_pid: cur };
    seen.add(cur);
    const parent = readParent(cur);
    if (!Number.isInteger(parent)) return NOT_OSKAR;
    cur = parent;
  }
  return NOT_OSKAR;
}

/**
 * The pids from `start` upward up to and including the first one that is in `panePids` (the pane process), or null when the lineage does not
 * reach a pane (a loop, pid 1, the depth limit, an unreadable parent). `walkUp` stays as it is; this one keeps the chain (owner pin --self).
 */
function chainUp(start, panePids, readParent) {
  if (!Number.isInteger(start) || start < 1 || !Array.isArray(panePids) || panePids.length === 0) return null;
  const chain = [];
  let cur = start;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (cur <= 1 || chain.includes(cur)) return null;
    chain.push(cur);
    if (panePids.includes(cur)) return Object.freeze(chain);
    const parent = readParent(cur);
    if (!Number.isInteger(parent)) return null;
    cur = parent;
  }
  return null;
}

function listPanePids() {
  const bin = tmuxBinary(process.env);
  if (bin === null) return null;
  try {
    const out = execFileSync(bin, tmuxArgs(process.env), {
      env: tmuxEnv(process.env), encoding: 'utf8', timeout: TMUX_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    });
    return parsePanePids(out);
  } catch (_e) { return null; }
}

function inOrchestratorTree() {
  const panes = listPanePids();
  if (panes === null) return NOT_OSKAR;
  const hit = walkUp(process.pid, panes, readPpid);
  if (!hit.ok) return NOT_OSKAR;
  return { ok: true, pane_pid: hit.matched_pid, matched_pid: hit.matched_pid };
}

module.exports = { inOrchestratorTree, tmuxArgs, tmuxEnv, tmuxBinary, parsePanePids, parsePpid, readPpid, parseStartTime, readStartTime, walkUp, chainUp, listPanePids };
