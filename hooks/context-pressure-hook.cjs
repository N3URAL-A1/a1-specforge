'use strict';
// Context-pressure gate (spec 056): an opt-in, advisory Claude Code Stop hook. NOT registered in hooks/hooks.json;
// activation is the owner's own step (see _shared/hook-runtime.md). Fail-open: exit 0 on every path, one fixed advice
// line to the user (systemMessage) or nothing, never a blocking key, counters only in the log. All logic is in the libs.
// A lib that is missing or broken (a damaged clone) ends the hook silently with exit 0: nothing is written anywhere.
let libs = null;
try {
  libs = { rt: require('../_shared/lib/hook-runtime.cjs'), cp: require('../_shared/lib/context-pressure.cjs') };
} catch (_) {
  libs = null;
}

const STOP_EVENT = 'Stop';
const ADVISE_BUCKETS = ['warn', 'high'];
const UNKNOWN = { bucket: 'unknown', tokens: null, window: null, window_source: null };

function handle(payload) {
  const { latestUsage, resolveWindow, classify, formatMessage } = libs.cp;
  if (payload.hook_event_name !== STOP_EVENT) return { skipped: true };
  const usage = latestUsage(payload.transcript_path);
  if (!usage.found) return { measure: UNKNOWN };
  const { window, source } = resolveWindow(payload, usage.tokens);
  const bucket = classify({ tokens: usage.tokens, window });
  const measure = { bucket, tokens: usage.tokens, window, window_source: source };
  if (!ADVISE_BUCKETS.includes(bucket)) return { measure };
  const systemMessage = formatMessage({ bucket, tokens: usage.tokens, window });
  return systemMessage === null ? { measure } : { systemMessage, measure };
}

if (libs !== null) libs.rt.runHook({ id: 'context-pressure', handle });
