'use strict';

// ---------------------------------------------------------------------------
// owner-pin-self — `owner pin --self` resolver (spec 042 FR-013..FR-015). Wave 0 skeleton: the intended export exists and answers
// `not_implemented`; wave 2 builds it (process-tree id, session file checks, env cross-check).
//
//   resolveSelf(opts) -> { ok: true, id } | { ok: false, reason }    reasons (wave 2): self_unavailable, self_invalid, self_mismatch
// ---------------------------------------------------------------------------

const NOT_IMPLEMENTED = 'not_implemented';

function resolveSelf(_opts) {
  return Object.freeze({ ok: false, reason: NOT_IMPLEMENTED });
}

module.exports = { resolveSelf };
