'use strict';
// Harness: drives the REAL exported loader against a project dir and prints one JSON line.
// usage: node load-map.cjs <repo root> <project> [--cfg <json>]   (cfg default: .a1/verify.json via readProjectConfig)
const path = require('path');
const lib = require(path.join(process.argv[2], '_shared/lib/verify-feature-map.cjs'));
const { VerifyError } = require(path.join(process.argv[2], '_shared/lib/verify-base.cjs'));
const project = process.argv[3];
const i = process.argv.indexOf('--cfg');
try {
  const cfg = i > 0 ? JSON.parse(process.argv[i + 1]) : lib.readProjectConfig(project);
  const r = lib.loadFeatureMap(project, cfg);
  process.stdout.write(JSON.stringify(r === null ? { ok: true, loaded: false } : { ok: true, loaded: true, path: r.path, hash: r.hash, map: r.map, frozen: Object.isFrozen(r.map) && Object.isFrozen(r.map.features) && r.map.features.every((f) => Object.isFrozen(f)) }));
} catch (e) {
  process.stdout.write(JSON.stringify({ ok: false, verify_error: e instanceof VerifyError, reason: e.reason || null, message: e.message }));
}
