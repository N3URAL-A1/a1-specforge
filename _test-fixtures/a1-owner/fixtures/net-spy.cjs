'use strict';
// Preload (node --require) of the a1-owner no-network case (spec 040 FR-016): records every network attempt and every child
// process start of the process it is loaded into, one JSON line each, in the file named by A1_NET_SPY_LOG. It never blocks
// a child process (the tmux probe must run); network attempts are logged and refused.
const fs = require('fs');
const LOG = process.env.A1_NET_SPY_LOG;
const note = (o) => { if (LOG) { try { fs.appendFileSync(LOG, `${JSON.stringify(o)}\n`); } catch (_e) { /* the log dir is gone */ } } };
const refuse = (kind) => () => { note({ k: 'net', what: kind }); throw new Error(`net blocked by the spy: ${kind}`); };

const net = require('net');
net.Socket.prototype.connect = refuse('net.Socket.connect');
net.Server.prototype.listen = refuse('net.Server.listen');
require('tls').connect = refuse('tls.connect');
const dgram = require('dgram');
for (const m of ['send', 'bind', 'connect']) dgram.Socket.prototype[m] = refuse(`dgram.${m}`);
const dns = require('dns');
for (const m of ['lookup', 'resolve', 'resolve4', 'resolve6', 'reverse']) dns[m] = refuse(`dns.${m}`);
if (typeof globalThis.fetch === 'function') globalThis.fetch = refuse('fetch');
if (typeof globalThis.WebSocket === 'function') globalThis.WebSocket = refuse('WebSocket');

const cp = require('child_process');
let depth = 0;
for (const m of ['execFileSync', 'execFile', 'spawnSync', 'spawn', 'execSync', 'exec', 'fork']) {
  const orig = cp[m];
  cp[m] = function wrapped(...args) {
    if (depth === 0) note({ k: 'spawn', step: process.env.A1_NET_SPY_STEP, via: m, file: String(args[0]), args: Array.isArray(args[1]) ? args[1].map(String) : [], shell: Boolean(args.find((a) => a && typeof a === 'object' && !Array.isArray(a) && a.shell)) });
    depth += 1;
    try { return orig.apply(this, args); } finally { depth -= 1; }
  };
}
