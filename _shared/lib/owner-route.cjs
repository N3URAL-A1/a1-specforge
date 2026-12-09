'use strict';

// ---------------------------------------------------------------------------
// owner-route — which way does an owner question travel (spec 040 FR-004, decisions O-1 and D-1; wave 2).
//
//   probe(env?) -> { route: 'oskar' | 'dialog', reason }
//
// route=oskar only when ALL hold: A1_HOST_ID is exactly `aiserver`, tmux session `=orchestrator` exists, every pane of
// it runs the command `claude`, AND the Oskar pin is bound to that very pane (wave 5, decision 2026-12-09, replaces
// name-only trust): pin.json exists, passes the store's safety checks, and its pane pid is a pane of the session whose
// /proc start time (field 22) equals the pinned one. A forged session named `orchestrator` on another socket, a restarted
// Oskar and a reused pid all fail that comparison. Every other case is route=dialog with one reason name:
//   host_not_aiserver | tmux_missing | no_test_socket | no_session | pane_not_claude | probe_failed | probe_timeout
//   | pin_missing | pin_mismatch
// The host check comes first: on any other host no process is started.
//
// O-1: the ONLY processes started are the two read-only probes, `tmux has-session -t =orchestrator` and
// `tmux list-panes -s -t =orchestrator -F '#{pane_pid} #{pane_current_command}'` (-s: every pane of the whole session), through
// execFileSync with an argument array (no shell), the fixed tmux binary list and the clean environment of owner-proctree
// (`{ PATH: '/usr/bin:/bin' }`: no caller PATH, no TMUX, no TMUX_TMPDIR). Never a command that types into a pane, never any other tmux subcommand (the `=` prefix makes the session name an exact match).
// D-1: `-S <A1_OWNER_TMUX_SOCKET>` is used ONLY when the loaded owner-home module exports TEST_MODE === true (the
// fixture copy); there, a missing socket variable fails closed to dialog and never reaches the default tmux server.
// Outside test mode the variable is ignored. No module state; `env` is read, never written.
// ---------------------------------------------------------------------------

const { execFileSync } = require('child_process');
const OH = require('./xprov-owner-home.cjs');
const store = require('./owner-store.cjs');
const proctree = require('./owner-proctree.cjs');

const HOST_ID = 'aiserver';
const SESSION_TARGET = '=orchestrator';
const PANE_COMMAND = 'claude';
const PROBE_TIMEOUT_MS = 2000;
const PANE_FORMAT = '#{pane_pid} #{pane_current_command}';
const PANE_LINE_RE = /^([1-9][0-9]{0,9}) (.+)$/;

const dialog = (reason) => ({ route: 'dialog', reason });

function socketArgs(env) {
  if (OH.TEST_MODE !== true) return { ok: true, args: [] };
  const sock = env.A1_OWNER_TMUX_SOCKET;
  if (typeof sock !== 'string' || sock === '') return { ok: false };
  return { ok: true, args: ['-S', sock] };
}

/**
 * Runs tmux with an argument array: the fixed binary list and the clean environment of owner-proctree (no caller PATH, no TMUX,
 * no TMUX_TMPDIR). Returns { ok: true, out } or { ok: false, reason }.
 */
function tmux(args, env) {
  const bin = proctree.tmuxBinary(env);
  if (bin === null) return { ok: false, reason: 'tmux_missing' };
  try {
    const out = execFileSync(bin, args, { env: proctree.tmuxEnv(env), stdio: ['ignore', 'pipe', 'ignore'], timeout: PROBE_TIMEOUT_MS, encoding: 'utf8', windowsHide: true });
    return { ok: true, out };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: false, reason: 'tmux_missing' };
    if (e && (e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM')) return { ok: false, reason: 'probe_timeout' };
    if (e && typeof e.status === 'number') return { ok: false, reason: 'no_session' };
    return { ok: false, reason: 'probe_failed' };
  }
}

/** [{ pid, command }] from the list-panes output, or null unless every non-empty line has the `<pid> <command>` shape. */
function parsePanes(outText) {
  const panes = [];
  for (const line of outText.split('\n')) {
    if (line === '') continue;
    const m = line.match(PANE_LINE_RE);
    if (m === null) return null;
    panes.push({ pid: Number(m[1]), command: m[2] });
  }
  return panes;
}

const isPosInt = (v) => Number.isInteger(v) && v > 0;

/** 'ok' | 'pin_missing' | 'pin_mismatch': the pin names a pane of this session whose start time is still the pinned one. */
function pinState(panes) {
  const pin = store.readPin();
  if (!pin.ok) return 'pin_missing';
  const rec = pin.record;
  if (!isPosInt(rec.pane_pid) || !isPosInt(rec.pane_start)) return 'pin_mismatch';
  if (!panes.some((p) => p.pid === rec.pane_pid)) return 'pin_mismatch';
  return proctree.readStartTime(rec.pane_pid) === rec.pane_start ? 'ok' : 'pin_mismatch';
}

function probe(env) {
  const e = env !== null && typeof env === 'object' ? env : process.env;
  if (e.A1_HOST_ID !== HOST_ID) return dialog('host_not_aiserver');
  const sock = socketArgs(e);
  if (!sock.ok) return dialog('no_test_socket');
  const has = tmux([...sock.args, 'has-session', '-t', SESSION_TARGET], e);
  if (!has.ok) return dialog(has.reason);
  const panes = tmux([...sock.args, 'list-panes', '-s', '-t', SESSION_TARGET, '-F', PANE_FORMAT], e);
  if (!panes.ok) return dialog(panes.reason === 'no_session' ? 'probe_failed' : panes.reason);
  const list = parsePanes(panes.out);
  if (list === null || list.length === 0 || !list.every((p) => p.command === PANE_COMMAND)) return dialog('pane_not_claude');
  let state;
  try { state = pinState(list); } catch (_e) { state = 'pin_missing'; }
  if (state !== 'ok') return dialog(state);
  return { route: 'oskar', reason: 'ok' };
}

module.exports = { HOST_ID, SESSION_TARGET, PANE_COMMAND, probe, socketArgs };
