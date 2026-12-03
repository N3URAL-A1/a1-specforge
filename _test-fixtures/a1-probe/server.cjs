'use strict';

// Loopback test server of the a1-probe suite (spec 020). Binds 127.0.0.1 only, ephemeral ports.
// Prints ONE line on stdout once ready: {"http":<port>,"tcp":<port>}. The suite starts it with
// `node server.cjs & SRV_PID=$!` and kills only that PID.
//
// Routes (every request except /__count is counted per path):
//   /ok          200 {"ok":true} + header x-probe: yes
//   /boom        500 {"error":"internal"}            (shape of the 2026-09-26 a1-office postmortem)
//   /flaky       503, 503, then 200 (per server run)
//   /redirect    302 Location: http://other.invalid/ (never followed)
//   /deny        403
//   /anon        200 normally, 401 with --fixed      (shape of the 2026-10-15 a1-office postmortem)
//   /hang        never answers
//   /stall-once* the FIRST request per exact path is held without an answer (a dead connect on the client side),
//                every later one gets 200 {"ok":true}; both are counted (fault injection for the nhr retry proof)
//   /slow        trickles one byte per 200 ms        (slow-loris)
//   /big         5 MiB body
//   /echo-secret 200, echoes the request Authorization header in the body
//   /marker      500, body BODYMARK-7f3a91 and header x-marker (leak proof: must never reach an output)
//   /__hold?ms=N stall window: every request (also /__count) arriving in the next N ms is held until the window ends;
//                a client that gave up meanwhile is never counted (what a lost connect looks like). Not counted itself.
//   /__hold?ms=N&drop=1  drop window (own variable, ST8): every request except /__count and /__hold arriving in the next N ms
//                is never answered and never counted, also after the window ends (a lost connect that is never retransmitted).
//   /__count     {"total":N,"routes":{path:n}}       (not counted itself)
// The TCP listener accepts and ends every connection; its connections are counted as "tcp".

const http = require('http');
const net = require('net');

const FIXED = process.argv.includes('--fixed');
const counts = Object.create(null);
const stalled = new Set();
let holdUntil = 0;
let dropUntil = 0;
let flaky = 0;
const bump = (k) => { counts[k] = (counts[k] || 0) + 1; };

const gone = (res) => res.writableEnded || res.destroyed || !res.socket || res.socket.destroyed;

function route(req, res) {
  const p = (req.url || '/').split('?')[0];
  if (p === '/__hold') {
    const ms = Number((/[?&]ms=(\d+)/.exec(req.url) || [])[1] || 0);
    if (/[?&]drop=1(&|$)/.test(req.url)) dropUntil = Math.max(dropUntil, Date.now() + ms);
    else holdUntil = Math.max(holdUntil, Date.now() + ms);
    res.writeHead(200); res.end('held');
    return;
  }
  if (p !== '/__count' && dropUntil - Date.now() > 0) return; // drop window: never answered, never counted
  const wait = holdUntil - Date.now();
  if (wait > 0) { setTimeout(() => { if (!gone(res)) route(req, res); }, wait); return; }
  if (p === '/__count') {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ total, routes: counts }));
    return;
  }
  bump(p);
  const send = (code, body, headers) => { res.writeHead(code, { 'content-type': 'application/json', ...(headers || {}) }); res.end(body); };
  if (p === '/ok') send(200, '{"ok":true}', { 'x-probe': 'yes' });
  else if (p === '/boom') send(500, '{"error":"internal"}');
  else if (p === '/flaky') { flaky += 1; if (flaky <= 2) send(503, '{"error":"starting"}'); else send(200, '{"ok":true}'); }
  else if (p === '/redirect') send(302, '', { location: 'http://other.invalid/' });
  else if (p === '/deny') send(403, '{"error":"forbidden"}');
  else if (p === '/anon') { if (FIXED) send(401, '{"error":"unauthorized"}'); else send(200, '{"rows":[]}'); }
  else if (p === '/hang') { /* never answers */ }
  else if (p.startsWith('/stall-once')) { if (stalled.has(p)) send(200, '{"ok":true}'); else stalled.add(p); }
  else if (p === '/slow') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    const t = setInterval(() => { if (res.writableEnded || res.destroyed) { clearInterval(t); return; } res.write('x'); }, 200);
    res.on('close', () => clearInterval(t));
  } else if (p === '/big') {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(Buffer.alloc(5 * 1024 * 1024, 0x61));
  } else if (p === '/echo-secret') send(200, JSON.stringify({ echo: req.headers.authorization || '' }));
  else if (p === '/marker') send(500, '{"leak":"BODYMARK-7f3a91"}', { 'x-marker': 'HDRMARK-7f3a91' });
  else send(404, '{"error":"not_found"}');
}

const httpServer = http.createServer(route);
const tcpServer = net.createServer((s) => { bump('tcp'); s.on('error', () => {}); s.end(); });

httpServer.listen(0, '127.0.0.1', () => {
  tcpServer.listen(0, '127.0.0.1', () => {
    process.stdout.write(`${JSON.stringify({ http: httpServer.address().port, tcp: tcpServer.address().port })}\n`);
  });
});
