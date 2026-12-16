'use strict';
// Preload spy for the gate checks (spec 056, Wave 4). Test file only; never shipped.
//
//   node --require fs-spy.cjs <entry>
//
// Environment (the parent test sets them; the hook under test never reads them):
//   A1_CP_SPY       comma list of modes: record, enospc, swap-fifo, float-reject
//   A1_CP_SPY_OUT   file that receives one JSON line per recorded event (written with the raw fs functions)
//   A1_CP_SWAP_FROM / A1_CP_SWAP_TO   swap-fifo: after fs.lstatSync(TO) returns, the file at FROM is renamed over TO
//
// Events written: { op: 'open'|'mkdir'|'rename'|'writeFile'|'appendFile'|'createWriteStream', path, write }
//   { op: 'touch', name, path }       a stat/read/exists call on a path (to prove a path is never looked at)
//   { op: 'load', id }                a module load (Module._load request)
//   { op: 'net', name }               a call of the global fetch or WebSocket
// Modes: record = wrap and record everything; enospc = every write to a descriptor other than 1 and 2 throws ENOSPC;
//   swap-fifo = the lstat-then-open race of the transcript read; float-reject = a rejected promise nobody handles.

const fs = require('fs');
const Module = require('module');

const modes = String(process.env.A1_CP_SPY || '').split(',').map((m) => m.trim());
const out = process.env.A1_CP_SPY_OUT;
const raw = { open: fs.openSync, write: fs.writeSync, close: fs.closeSync, rename: fs.renameSync };
const C = fs.constants;
const FLOAT_DELAY_MS = 100;

function note(event) {
  if (!out) return;
  try {
    const fd = raw.open.call(fs, out, 'a');
    raw.write.call(fs, fd, JSON.stringify(event) + '\n');
    raw.close.call(fs, fd);
  } catch (_) { /* the spy never disturbs the run */ }
}

function isWriteFlag(flags) {
  if (typeof flags === 'number') return (flags & (C.O_WRONLY | C.O_RDWR | C.O_CREAT | C.O_APPEND)) !== 0;
  return /[wa+]/.test(String(flags));
}

function wrap(name, pick, describe) {
  const original = fs[name];
  if (typeof original !== 'function') return;
  fs[name] = function spied(...args) {
    const event = describe(args);
    if (event) note(Object.assign({ path: String(pick(args)) }, event));
    return original.apply(fs, args);
  };
}

function installRecorders() {
  wrap('openSync', (a) => a[0], (a) => ({ op: 'open', write: isWriteFlag(a[1]) }));
  wrap('open', (a) => a[0], (a) => ({ op: 'open', write: isWriteFlag(a[1]) }));
  wrap('mkdirSync', (a) => a[0], () => ({ op: 'mkdir', write: true }));
  wrap('renameSync', (a) => a[1], () => ({ op: 'rename', write: true }));
  wrap('writeFileSync', (a) => a[0], () => ({ op: 'writeFile', write: true }));
  wrap('appendFileSync', (a) => a[0], () => ({ op: 'appendFile', write: true }));
  wrap('createWriteStream', (a) => a[0], () => ({ op: 'createWriteStream', write: true }));
  for (const name of ['lstatSync', 'statSync', 'readFileSync', 'existsSync', 'accessSync', 'readdirSync', 'realpathSync', 'createReadStream']) {
    wrap(name, (a) => a[0], () => ({ op: 'touch', name }));
  }
}

function installModuleRecorder() {
  const load = Module._load;
  Module._load = function spiedLoad(request, ...rest) {
    note({ op: 'load', id: String(request) });
    return load.call(Module, request, ...rest);
  };
}

function installNetRecorders() {
  for (const name of ['fetch', 'WebSocket']) {
    globalThis[name] = function recorded() {
      note({ op: 'net', name });
      throw new Error('network is not available in this test');
    };
  }
}

function installEnospc() {
  const write = fs.writeSync;
  fs.writeSync = function noSpace(fd, ...rest) {
    if (fd !== 1 && fd !== 2) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return write.call(fs, fd, ...rest);
  };
}

// After the hook has seen a regular file at TO (lstat), the FIFO prepared at FROM replaces it.
function installSwap() {
  const to = process.env.A1_CP_SWAP_TO;
  const from = process.env.A1_CP_SWAP_FROM;
  const lstat = fs.lstatSync;
  let swapped = false;
  fs.lstatSync = function swapAfterLstat(p, ...rest) {
    const result = lstat.call(fs, p, ...rest);
    if (!swapped && String(p) === to) {
      swapped = true;
      raw.rename.call(fs, from, to);
      note({ op: 'swap', path: to });
    }
    return result;
  };
}

function installFloatReject() {
  const timer = setTimeout(() => { Promise.reject(new Error('floating rejection from the preload')); }, FLOAT_DELAY_MS);
  timer.unref();
}

if (modes.includes('record')) {
  installRecorders();
  installModuleRecorder();
  installNetRecorders();
}
if (modes.includes('enospc')) installEnospc();
if (modes.includes('swap-fifo')) installSwap();
if (modes.includes('float-reject')) installFloatReject();
