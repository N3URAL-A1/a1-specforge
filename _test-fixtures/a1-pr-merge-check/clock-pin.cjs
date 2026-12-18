'use strict';
// Test-side clock pin for the `pr merge-check` fixtures (spec 062 PR-5 round 2, SEC-R5-1: no time bomb).
//
// Loaded with NODE_OPTIONS=--require=<this file> by a fixture, never by production code. It does not touch Date: when
// _shared/lib/pr-merge-verlauf.cjs is loaded it wraps `verlaufReasons` so a call without `now` gets the library seam `now` =
// one day before the earlier of VERLAUF_REQUIRED_FROM and VERLAUF_EXEMPT_UNTIL (inside the exemption window of both the real
// constants and a clone with the constant moved to the past). So the default stub PR of a fixture (created 2026-01-01) stays an
// exempt PR whatever the host clock says, and no production switch exists (T11): production reads no environment for the clock.
// A call that passes its own `now` is left alone.

const Module = require('module');

const DAY_MS = 24 * 3600 * 1000;
const TARGET = /[\\/]_shared[\\/]lib[\\/]pr-merge-verlauf\.cjs$/;
const wrapped = new WeakSet();
const realLoad = Module._load;

function pinnedNow(lib) {
  return Math.min(Date.parse(lib.VERLAUF_REQUIRED_FROM), Date.parse(lib.VERLAUF_EXEMPT_UNTIL)) - DAY_MS;
}

Module._load = function load(request, parent, isMain) {
  const exported = realLoad.call(this, request, parent, isMain);
  if (!String(request).includes('pr-merge-verlauf')) return exported;
  let file = '';
  try { file = Module._resolveFilename(request, parent, isMain); } catch (_e) { return exported; }
  if (!TARGET.test(file) || wrapped.has(exported) || typeof exported.verlaufReasons !== 'function') return exported;
  const real = exported.verlaufReasons;
  exported.verlaufReasons = (p) => real({ ...p, now: p && p.now !== undefined ? p.now : pinnedNow(exported) });
  wrapped.add(exported);
  return exported;
};
