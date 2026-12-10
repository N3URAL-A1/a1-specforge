'use strict';

// ---------------------------------------------------------------------------
// owner-show — `a1-tools owner show <qid> [--json]` (spec 042 FR-005..FR-009). Wave 0 skeleton: the command is routed and exits 2
// `not_implemented`; wave 1 builds the read-only reader (no state dir created, no audit line, no pin read, no tmux).
//
// Exit contract (wave 1): 0 fields printed · 1 one reason on stdout (bad_qid, no_question, bad_record, store_unsafe) · 2 usage.
// ---------------------------------------------------------------------------

const EXIT_USAGE = 2;
const NOT_IMPLEMENTED = 'not_implemented';

function run(_args) {
  process.stderr.write(`owner show: ${NOT_IMPLEMENTED}\n`);
  process.exitCode = EXIT_USAGE;
}

module.exports = { run };
