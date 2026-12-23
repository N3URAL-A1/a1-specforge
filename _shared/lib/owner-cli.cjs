'use strict';

// ---------------------------------------------------------------------------
// owner-cli — router for `a1-tools owner <sub>` (spec 040-owner-questions-via-oskar). The facade
// _shared/a1-tools.cjs holds one lazy dispatch branch; this table pre-registers every subcommand so later waves
// add a handler HERE and nothing else. A registered subcommand without a handler exits 2 `not_implemented`
// (fail closed; the branch stays after every wave shipped, for a half-copied module).
//
// Subcommands: ask answer pin verify status list remind withdraw show clear-gate
//
// Exit contract (documented per command; every command sets process.exitCode and returns, so stdout drains):
//   all         2  usage error or `not_implemented`; the reason name goes to stderr, no stdout
//   ask         0  route=oskar (record written) · 3 route=dialog (no record) · 4 dialog_only (refused class, no record)
//               2  usage
//   answer      0  answer recorded · 5 not_oskar (F1 does not hold) · 1 refused (reason on stdout: no_question, withdrawn, expired, already_used, already_answered, bad_qid,
//               bad_source, bad_choice, store_unsafe, and for a consent-request question bad_reason, secret_refused, delegation_missing, delegation_mismatch) · 2 usage
//   verify      0  ONLY on accept (`verified` + `decision=...` on stdout, question consumed); 1 with exactly one reason from the fixed
//               list (no_question, no_answer_record, qid_mismatch, question_tampered, expired, withdrawn,
//               already_used, not_oskar, pin_mismatch, peer_mismatch, transcript_too_large and transcript_malformed [both terminal for that transcript], bad_source, store_unsafe, consent_class (a consent-request question: only the claim takes it), busy [retryable]); 2 usage
//   pin <id>    0 pinned · 5 not_oskar (F1 does not hold; stdout `not_oskar`) · 1 refused (bad_id, store_unsafe, write_failed) · 2 usage
//   pin --check 0 `pinned id=<id> pane_pid=<pid> live` · 5 not_oskar · 1 not_pinned, pin_stale, store_unsafe · 2 usage (--check with an id, --self or an extra argument)   [spec 042]
//   pin --self  0 pinned · 5 not_oskar · 1 self_unavailable, self_invalid, self_mismatch, store_unsafe, write_failed · 2 usage (--self with an id, --check or an extra argument)   [spec 042]
//   show <qid> [--json]   0 fields printed (read-only, writes nothing) · 1 bad_qid, no_question, bad_record, store_unsafe · 2 usage (missing or extra argument, unknown flag)   [spec 042]
//   clear-gate <qid>   0 `cleared=<n>` (write gates of a dead creator removed) · 1 no_stale_gate, bad_qid, not_found, store_unsafe · 2 usage   [backlog 2]
//   status, list, remind, withdraw   0 ok · 1 refused (reason on stdout) · 2 usage
//
// CLI environment names (test mode only, i.e. in a tree whose xprov-owner-home.cjs exports TEST_MODE: true):
//   A1_OWNER_STATE_DIR, A1_OWNER_TMUX_SOCKET, A1_OWNER_NOW. Outside test mode they are ignored. A1_HOST_ID is read
//   by `ask` (route check). Nothing here spawns a process: no child_process in this file.
// ---------------------------------------------------------------------------

const EXIT_USAGE = 2;

const SUBCOMMANDS = Object.freeze(['ask', 'answer', 'pin', 'verify', 'status', 'list', 'remind', 'withdraw', 'show', 'clear-gate']);

// Handlers by subcommand name; a wave replaces an entry by one line. Each is (args) => void and sets process.exitCode.
const HANDLERS = Object.freeze({
  ask: (args) => require('./owner-ask.cjs').run(args),
  answer: (args) => require('./owner-answer.cjs').answer(args),
  pin: (args) => require('./owner-pin.cjs').pin(args),
  status: (args) => require('./owner-lifecycle.cjs').handlers.status(args),
  list: (args) => require('./owner-lifecycle.cjs').handlers.list(args),
  remind: (args) => require('./owner-lifecycle.cjs').handlers.remind(args),
  withdraw: (args) => require('./owner-lifecycle.cjs').handlers.withdraw(args),
  verify: (args) => require('./owner-verify.cjs').run(args),
  show: (args) => require('./owner-show.cjs').run(args),
  'clear-gate': (args) => require('./owner-lifecycle.cjs').handlers['clear-gate'](args),
});

function fail(sub, reason) {
  process.stderr.write(`owner ${sub}: ${reason}\n`);
  process.exitCode = EXIT_USAGE;
}

function run(sub, args) {
  if (!sub || !SUBCOMMANDS.includes(sub)) {
    fail(sub || '<none>', `usage error: unknown subcommand (expected ${SUBCOMMANDS.join(', ')})`);
    return;
  }
  const handler = HANDLERS[sub];
  if (typeof handler !== 'function') {
    fail(sub, 'not_implemented');
    return;
  }
  handler(Array.isArray(args) ? args : []);
}

module.exports = { run, SUBCOMMANDS, HANDLERS };
