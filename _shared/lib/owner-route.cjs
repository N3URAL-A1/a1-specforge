'use strict';

// ---------------------------------------------------------------------------
// owner-route — which way does an owner question travel (spec 040 FR-004, decisions O-1 and D-1; wave 2).
//
//   probe(env?) -> { route: 'oskar' | 'dialog', reason }
//
// route=oskar only when ALL hold: A1_HOST_ID is exactly `aiserver`, tmux session `=orchestrator` exists, and every
// pane of it runs the command `claude`. Every other case is route=dialog with one reason name:
//   host_not_aiserver | tmux_missing | no_test_socket | no_session | pane_not_claude | probe_failed | probe_timeout
// The host check comes first: on any other host no process is started.
//
// O-1: the ONLY processes started are the two read-only probes, `tmux has-session -t =orchestrator` and
// `tmux list-panes -t =orchestrator -F #{pane_current_command}`, through execFileSync with an argument array (no
// shell). Never a command that types into a pane, never any other tmux subcommand (the `=` prefix makes the session name an exact match).
// D-1: `-S <A1_OWNER_TMUX_SOCKET>` is used ONLY when the loaded owner-home module exports TEST_MODE === true (the
// fixture copy); there, a missing socket variable fails closed to dialog and never reaches the default tmux server.
// Outside test mode the variable is ignored. No module state; `env` is read, never written.
// ---------------------------------------------------------------------------

const { execFileSync } = require('child_process');
const OH = require('./xprov-owner-home.cjs');

const HOST_ID = 'aiserver';
const SESSION_TARGET = '=orchestrator';
const PANE_COMMAND = 'claude';
const PROBE_TIMEOUT_MS = 2000;
const PANE_FORMAT = '#{pane_current_command}';

const dialog = (reason) => ({ route: 'dialog', reason });

function socketArgs(env) {
  if (OH.TEST_MODE !== true) return { ok: true, args: [] };
  const sock = env.A1_OWNER_TMUX_SOCKET;
  if (typeof sock !== 'string' || sock === '') return { ok: false };
  return { ok: true, args: ['-S', sock] };
}

/** Runs tmux with an argument array. Returns { ok: true, out } or { ok: false, reason }. */
function tmux(args) {
  try {
    const out = execFileSync('tmux', args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: PROBE_TIMEOUT_MS, encoding: 'utf8', windowsHide: true });
    return { ok: true, out };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: false, reason: 'tmux_missing' };
    if (e && (e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM')) return { ok: false, reason: 'probe_timeout' };
    if (e && typeof e.status === 'number') return { ok: false, reason: 'no_session' };
    return { ok: false, reason: 'probe_failed' };
  }
}

function probe(env) {
  const e = env !== null && typeof env === 'object' ? env : process.env;
  if (e.A1_HOST_ID !== HOST_ID) return dialog('host_not_aiserver');
  const sock = socketArgs(e);
  if (!sock.ok) return dialog('no_test_socket');
  const has = tmux([...sock.args, 'has-session', '-t', SESSION_TARGET]);
  if (!has.ok) return dialog(has.reason);
  const panes = tmux([...sock.args, 'list-panes', '-t', SESSION_TARGET, '-F', PANE_FORMAT]);
  if (!panes.ok) return dialog(panes.reason === 'no_session' ? 'probe_failed' : panes.reason);
  const commands = panes.out.split('\n').filter((l) => l !== '');
  if (commands.length === 0 || !commands.every((c) => c === PANE_COMMAND)) return dialog('pane_not_claude');
  return { route: 'oskar', reason: 'ok' };
}

module.exports = { HOST_ID, SESSION_TARGET, PANE_COMMAND, probe };
