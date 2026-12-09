'use strict';

// ---------------------------------------------------------------------------
// xprov-oskar-pin — the constants of the delegation record behind the Oskar consent route (spec 041 FR-010; feature 051, wave 4).
//
// Constants only: no I/O, no function, no environment read. The test tree copy swaps this module for the fixture pin
// (_test-fixtures/a1-xprov/fake/oskar/xprov-oskar-pin.fixture.cjs), so no test ever pins or reads the real vault record.
//
//   DELEGATION_RECORDS         allowlist of the ONE vault-relative path that may be the source `delegation:<path>`
//   DELEGATION_RECORD_SHA256   pin list: the sha256 of the record's bytes must be one of these (the whole file, as `sha256sum` prints it)
//   REQUIRED_FRONTMATTER       the frontmatter keys and values the record must carry
//
// Revocation of the delegation = edit or delete the record: every check then fails closed (delegation_mismatch / delegation_missing).
// Re-pinning is a reviewed code change of this file, never a runtime action. Pinned 2026-12-09 from the record in its final wording
// (owner decision, Oskar relaying Robert, record/2026-12-09-spec-041-plan-freigabe.md): sha256sum of
// record/2026-12-09-oskar-entscheidet-codex-pruefung.md = 5aeb1eefa5ec4e6b03bfd8a6a47fa57eb5dcef2bcda9d10462d29affc3ca3d0a.
// ---------------------------------------------------------------------------

const DELEGATION_RECORDS = Object.freeze(['record/2026-12-09-oskar-entscheidet-codex-pruefung.md']);

const DELEGATION_RECORD_SHA256 = Object.freeze(['5aeb1eefa5ec4e6b03bfd8a6a47fa57eb5dcef2bcda9d10462d29affc3ca3d0a']);

const REQUIRED_FRONTMATTER = Object.freeze({
  type: 'record',
  decided_by: 'robert',
  date: '2026-12-09',
  permalink: 'vault/record/2026-12-09-oskar-entscheidet-codex-pruefung',
});

module.exports = { DELEGATION_RECORDS, DELEGATION_RECORD_SHA256, REQUIRED_FRONTMATTER };
