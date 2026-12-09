'use strict';

// Fixture stand-in for _shared/lib/xprov-owner-home.cjs in the a1-owner suite (spec 040 D-1).
// run-tests.sh copies this over the module in its tree COPY. It is the ONLY thing that marks "test mode":
// `TEST_MODE === true` exists only here; the production module exports no such key, and no environment
// variable can switch it on. Owner modules honour A1_OWNER_STATE_DIR, A1_OWNER_TMUX_SOCKET and A1_OWNER_NOW
// only when `require('./xprov-owner-home.cjs').TEST_MODE === true`.
// Never installed, never loaded by production code.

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
