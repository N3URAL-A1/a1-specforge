'use strict';

// Static shape of the REAL delegation pin (spec 041 FR-010, review round 1). Usage: node pin-shape-checks.cjs <path of xprov-oskar-pin.cjs>
// The module is constants only; this loads it (no vault read, no network) and compares it with literals written from the spec and the pinned record:
// exactly one allowed path, the four required frontmatter pairs, exactly one 64-hex sha equal to the one measured with `sha256sum` on 2026-12-09, no fixture marker.
// Prints `PASS  name` / `FAIL  name: why`; exit 1 on any FAIL.

const path = require('path');
const assert = require('assert');

const file = process.argv[2];
if (!file || !path.isAbsolute(file)) { console.log('FAIL  harness: give the absolute path of the pin module'); process.exit(2); }
const PIN = require(file);
let failed = 0;
function t(name, fn) { try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n')[0]}`); } }

t('pin shape: exactly one allowed delegation path, equal to the FR-010 literal', () => assert.deepStrictEqual([...PIN.DELEGATION_RECORDS], ['record/2026-12-09-oskar-entscheidet-codex-pruefung.md']));
t('pin shape: the four required frontmatter pairs and no other', () => assert.deepStrictEqual({ ...PIN.REQUIRED_FRONTMATTER }, {
  type: 'record', decided_by: 'robert', date: '2026-12-09', permalink: 'vault/record/2026-12-09-oskar-entscheidet-codex-pruefung',
}));
t('pin shape: exactly one sha256, 64 lower-case hex, equal to the sha256sum of the pinned record', () => {
  assert.strictEqual(PIN.DELEGATION_RECORD_SHA256.length, 1); assert.match(PIN.DELEGATION_RECORD_SHA256[0], /^[0-9a-f]{64}$/);
  assert.strictEqual(PIN.DELEGATION_RECORD_SHA256[0], '5aeb1eefa5ec4e6b03bfd8a6a47fa57eb5dcef2bcda9d10462d29affc3ca3d0a');
});
t('pin shape: no fixture marker and exactly the three constants are exported', () => {
  assert.strictEqual(PIN.FIXTURE_PIN, undefined); assert.deepStrictEqual(Object.keys(PIN).sort(), ['DELEGATION_RECORDS', 'DELEGATION_RECORD_SHA256', 'REQUIRED_FRONTMATTER']);
});
t('pin shape: the constants are frozen', () => { assert.ok(Object.isFrozen(PIN.DELEGATION_RECORDS) && Object.isFrozen(PIN.DELEGATION_RECORD_SHA256) && Object.isFrozen(PIN.REQUIRED_FRONTMATTER)); });
process.exit(failed === 0 ? 0 : 1);
