'use strict';
// Fixture entry: a hook built on the real runtime with a handler picked by argv[2]. Test file only; never
// shipped or registered as a hook. Every handler is a stand-in for a way a real gate handler can misbehave.
//
//   node fixture-hook.cjs <mode> [argv-canary]
//
// The modes are listed in HANDLERS below. Parameterised modes:
//   ctl:<hex>        a message with one control character in it
//   err:<CODE>       throws an Error with that `code`
//   measure:<json>   a silent result whose `measure` is the parsed JSON
//   advise:<json>    the message `called` plus that `measure`
// Error messages carry A1_CANARY (env) and argv[3], so a leak of an error message into any output is visible.

const { runHook } = require('../../_shared/lib/hook-runtime.cjs');

const SPIN_MS = 1500;
const LONG_LEN = 301;
const EDGE_LEN = 300;

function spin(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* busy wait on purpose: sync code the watchdog cannot preempt */ }
}

function secretText() {
  return 'secret ' + (process.env.A1_CANARY || '') + ' ' + (process.argv[3] || '');
}

// Thrown values whose own property access throws the value again: a classifier that reads them unguarded fails.
function selfThrowingError() {
  const e = new Error('SECRETMSG /home/rob/private ' + secretText());
  Object.defineProperty(e, 'code', { get() { throw e; } });
  return e;
}

function selfThrowingPlain() {
  const o = {};
  Object.defineProperty(o, 'code', { get() { throw o; } });
  return o;
}

function selfThrowingProxy() {
  const p = new Proxy({}, { getPrototypeOf() { throw p; }, get() { throw p; } });
  return p;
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
  skip: () => ({ skipped: true }),
  throw: () => { throw new Error('boom ' + secretText()); },
  syntaxerr: () => { throw new SyntaxError(secretText()); },
  rangeerr: () => { throw new RangeError(secretText()); },
  rejectstr: () => Promise.reject(secretText()),
  rejectnull: () => Promise.reject(null),
  selfthrow: () => { throw selfThrowingError(); },
  'selfthrow-plain': () => { throw selfThrowingPlain(); },
  'selfthrow-proxy': () => { throw selfThrowingProxy(); },
  'selfthrow-reject': () => Promise.reject(selfThrowingError()),
  throwstr: () => { throw secretText(); },
  reject: () => Promise.reject(new Error('boom')),
  spin1500: () => { spin(SPIN_MS); return { systemMessage: 'late' }; },
  never: () => new Promise(() => {}),
  'float-reject': () => { Promise.reject(new Error('floating')); return { systemMessage: 'after-float' }; },
};

function pickHandler(mode) {
  if (typeof mode !== 'string') return HANDLERS.echo;
  if (mode.startsWith('ctl:')) {
    const ch = mode.slice(4).split(',').map((h) => String.fromCharCode(parseInt(h, 16))).join('');
    return () => ({ systemMessage: 'a' + ch + 'b' });
  }
  if (mode.startsWith('err:')) {
    const code = mode.slice(4);
    return () => { throw Object.assign(new Error(secretText()), { code }); };
  }
  if (mode.startsWith('measure:')) {
    const measure = JSON.parse(mode.slice('measure:'.length));
    return () => ({ measure });
  }
  if (mode.startsWith('advise:')) {
    const measure = JSON.parse(mode.slice('advise:'.length));
    return () => ({ systemMessage: 'called', measure });
  }
  return HANDLERS[mode] || HANDLERS.echo;
}

runHook({ id: 'fixture', handle: pickHandler(process.argv[2]) });
