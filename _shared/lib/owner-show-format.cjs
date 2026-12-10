'use strict';

// ---------------------------------------------------------------------------
// owner-show-format — pure formatter of `owner show` (spec 042 FR-005..FR-007). Wave 0 skeleton: the intended export exists and answers
// `not_implemented`; wave 1 builds it (`key=value` lines and `--json`, escaping, short binding). It will never read the filesystem.
//
//   format(view, opts) -> { ok: true, text } | { ok: false, reason }
// ---------------------------------------------------------------------------

const NOT_IMPLEMENTED = 'not_implemented';

function format(_view, _opts) {
  return Object.freeze({ ok: false, reason: NOT_IMPLEMENTED });
}

module.exports = { format };
