'use strict';

// Fixture stand-in for _shared/lib/xprov-owner-home.cjs in shard d of the a1-xprov suite (spec 041, feature 051).
// make_oskar_tree (fake/oskar/oskar-lib.sh) copies this file over the module in its tree COPY. It is the xprov fake
// (owner stores under $HOME/.a1-xprov, no tripwire) plus `TEST_MODE: true`, the one marker with which the owner modules
// (owner-route, owner-store, owner-proctree, owner-answer) honour A1_OWNER_TMUX_SOCKET, A1_OWNER_STATE_DIR and
// A1_OWNER_NOW. The plain xprov fake exports no TEST_MODE, so without this file `owner-route.probe` in a tree copy would
// talk to the REAL tmux server. Production exports no TEST_MODE and no environment variable can switch it on.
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
