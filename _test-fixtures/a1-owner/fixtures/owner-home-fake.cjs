'use strict';

// Fixture stand-in for _shared/lib/xprov-owner-home.cjs, used ONLY by the a1-owner suite (spec 040 decision D-1).
// case-lib.sh copies this file over the module in a tree COPY. It is the one switch for test mode:
//   - ownerHome() returns $HOME (the suite's fake home below the sandbox root) instead of the passwd home;
//   - TEST_MODE is true, which lets owner-store honour A1_OWNER_STATE_DIR (and later waves the tmux socket / clock).
// The production module exports no TEST_MODE, and no environment variable can add it: test mode is a property of
// the loaded module file, not of the process environment. Never installed, never loaded by production code.

function ownerHome() {
  return process.env.HOME;
}

function homeMismatch() {
  return null;
}

function assertWritable() {
  // the fixture resolver has no tripwire
}

module.exports = { ownerHome, homeMismatch, assertWritable, TEST_MODE: true };
