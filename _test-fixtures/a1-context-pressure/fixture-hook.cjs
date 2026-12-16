'use strict';
// Fixture entry: a hook built on the real runtime with a handler picked by argv[2]. Test file only; never
// shipped or registered as a hook. Every handler is a stand-in for a way a real gate handler can misbehave.
//
//   node fixture-hook.cjs <mode>
//
// The modes are listed in HANDLERS below. `ctl:<hex>` returns a message with one control character in it.

const { runHook } = require('../../_shared/lib/hook-runtime.cjs');

const SPIN_MS = 1500;
const LONG_LEN = 301;
const EDGE_LEN = 300;

function spin(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* busy wait on purpose: sync code the watchdog cannot preempt */ }
}

const HANDLERS = {
  echo: () => ({ systemMessage: 'called' }),
  'block-keys': () => ({ systemMessage: 'x', decision: 'block', hookSpecificOutput: {} }),
  'only-block': () => ({ decision: 'block', continue: false, stopReason: 'no', reason: 'no', suppressOutput: true }),
  long: () => ({ systemMessage: 'a'.repeat(LONG_LEN) }),
  edge: () => ({ systemMessage: 'a'.repeat(EDGE_LEN) }),
  multiline: () => ({ systemMessage: 'line one\nline two' }),
  nonstring: () => ({ systemMessage: 5 }),
  silent: () => ({}),
  throw: () => { throw new Error('boom'); },
  reject: () => Promise.reject(new Error('boom')),
  spin1500: () => { spin(SPIN_MS); return { systemMessage: 'late' }; },
  never: () => new Promise(() => {}),
  'float-reject': () => { Promise.reject(new Error('floating')); return { systemMessage: 'after-float' }; },
};

function pickHandler(mode) {
  if (typeof mode === 'string' && mode.startsWith('ctl:')) {
    const ch = String.fromCharCode(parseInt(mode.slice(4), 16));
    return () => ({ systemMessage: 'a' + ch + 'b' });
  }
  return HANDLERS[mode] || HANDLERS.echo;
}

runHook({ id: 'fixture', handle: pickHandler(process.argv[2]) });
