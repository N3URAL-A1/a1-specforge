'use strict';

// rf-driver.cjs: calls the REAL exported functions of path-trust.cjs and bug-report-file.cjs and prints the answer as one JSON line.
// Used by cases-report-file.sh (BF, PT cases); no logic of its own.
//   node rf-driver.cjs <shared dir> chain <from> <target> <host path> [uid]
//   node rf-driver.cjs <shared dir> read <file>

const path = require('path');

const [shared, command, ...args] = process.argv.slice(2);
const trust = require(path.join(shared, 'lib', 'path-trust.cjs'));
const files = require(path.join(shared, 'lib', 'bug-report-file.cjs'));

if (command === 'chain') {
  const [from, target, hostPath, uid] = args;
  const opts = { from, getent: trust.makeGetent(hostPath) };
  if (uid !== undefined) opts.uid = Number(uid);
  console.log(JSON.stringify(trust.checkChain(target, opts)));
} else if (command === 'read') {
  const r = files.readReport(args[0], {});
  console.log(JSON.stringify({ ok: r.ok, reason: r.reason || null }));
} else {
  console.error('rf-driver: unknown command');
  process.exitCode = 2;
}
