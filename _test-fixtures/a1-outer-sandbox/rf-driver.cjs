'use strict';

// rf-driver.cjs: calls the REAL exported functions of path-trust.cjs, bug-report-file.cjs and outer-bug-report.cjs and prints the answer as one
// JSON line. Used by cases-report-file.sh (BF, PT cases); no logic of its own beyond the named faults below.
//   node rf-driver.cjs <shared dir> chain <from> <target> <host path> [uid]
//   node rf-driver.cjs <shared dir> read <file> <host path> [fault]       readReport with the judge of the helper (judgeStat of the caller)
//   node rf-driver.cjs <shared dir> judge <stat uid> <stat mode, octal> <caller uid>   judgeStat with a literal stat result, no file
//   node rf-driver.cjs <shared dir> fault-main <fault> <helper args...>   the main() of outer-bug-report.cjs with a fault; exit code as the helper
//
// A fault replaces ONE function of the fs module AFTER every module is loaded, so only the call under test fails:
//   read-eio, fstat-eio, close-eio   the call throws an error with the code EIO (close-eio: after the real close)
//   swap-writable                    the first open of a .md file makes the file writable by everyone just before it is opened (a swap between the
//                                    check of the chain and the open)

const fs = require('fs');
const path = require('path');

const [shared, command, ...args] = process.argv.slice(2);
const trust = require(path.join(shared, 'lib', 'path-trust.cjs'));
const files = require(path.join(shared, 'lib', 'bug-report-file.cjs'));

function eio() {
  const e = new Error('simulated input/output error');
  e.code = 'EIO';
  return e;
}

function applyFault(name) {
  const real = { closeSync: fs.closeSync, openSync: fs.openSync };
  if (name === 'read-eio') fs.readSync = () => { throw eio(); };
  else if (name === 'fstat-eio') fs.fstatSync = () => { throw eio(); };
  else if (name === 'close-eio') fs.closeSync = (fd) => { real.closeSync(fd); throw eio(); };
  else if (name === 'swap-writable') {
    fs.openSync = (file, ...rest) => {
      if (String(file).endsWith('.md')) fs.chmodSync(file, 0o666);
      return real.openSync(file, ...rest);
    };
  } else if (name !== undefined && name !== '') throw new Error(`rf-driver: unknown fault ${name}`);
}

function judgeOf(hostPath) {
  const identity = trust.callerIdentity(trust.makeGetent(hostPath), process.getuid());
  return (st) => trust.judgeStat(st, identity);
}

if (command === 'chain') {
  const [from, target, hostPath, uid] = args;
  const opts = { from, getent: trust.makeGetent(hostPath) };
  if (uid !== undefined) opts.uid = Number(uid);
  console.log(JSON.stringify(trust.checkChain(target, opts)));
} else if (command === 'read') {
  const [file, hostPath, fault] = args;
  applyFault(fault);
  const r = files.readReport(file, { judge: judgeOf(hostPath) });
  console.log(JSON.stringify({ ok: r.ok, reason: r.reason || null, detail: r.detail || null }));
} else if (command === 'judge') {
  const [uid, mode, callerUid] = args;
  const identity = { uid: Number(callerUid), gid: Number(callerUid), privateGroup: false };
  console.log(JSON.stringify({ why: trust.judgeStat({ uid: Number(uid), gid: 0, mode: parseInt(mode, 8) }, identity) }));
} else if (command === 'fault-main') {
  const [fault, ...helperArgs] = args;
  const helper = require(path.join(shared, 'bin', 'outer-bug-report.cjs'));
  applyFault(fault);
  process.exitCode = helper.main(helperArgs);
} else {
  console.error('rf-driver: unknown command');
  process.exitCode = 2;
}
