'use strict';

// Fixture stand-in for _shared/lib/xprov-oskar-pin.cjs (spec 041, plan module map). make_oskar_tree copies it over the
// module in the tree COPY, so the tests pin the FIXTURE delegation record (fake/oskar/record/...) and never the real
// vault record. Same constant names and shapes as the production module: DELEGATION_RECORDS (an allowlist of one
// vault-relative path), DELEGATION_RECORD_SHA256 (the pin list) and REQUIRED_FRONTMATTER. `FIXTURE_PIN: true` exists only
// here. The sha256 below is that of fake/oskar/record/2026-12-09-oskar-entscheidet-codex-pruefung.md as measured with
// `sha256sum` when this file was written; the harness checks it again on every run.
// Never installed, never loaded by production code.

const DELEGATION_RECORDS = Object.freeze(['record/2026-12-09-oskar-entscheidet-codex-pruefung.md']);

const DELEGATION_RECORD_SHA256 = Object.freeze(['5e4583b364821e4bea41f35776992fa555255b885cd9149d80d22e67437705c9']);

const REQUIRED_FRONTMATTER = Object.freeze({
  type: 'record',
  decided_by: 'robert',
  date: '2026-12-09',
  permalink: 'vault/record/2026-12-09-oskar-entscheidet-codex-pruefung',
});

module.exports = { DELEGATION_RECORDS, DELEGATION_RECORD_SHA256, REQUIRED_FRONTMATTER, FIXTURE_PIN: true };
