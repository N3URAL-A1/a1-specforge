'use strict';
// Normalizes one `verify run` JSON object from stdin: timing numbers to 0 (any `*_ms` key and everything under
// `duration_ms`), the report-copy path to its basename, the host block (node version, arch) to a marker.
// Nothing else is touched, so any other difference between two outputs stays visible.
const TIMING = /(^|_)ms$/;
function walk(v, key, inTiming) {
  if (key === 'host' && v !== null && typeof v === 'object') return 'host';
  if (Array.isArray(v)) return v.map((x) => walk(x, key, inTiming));
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, inTiming || k === 'duration_ms')]));
  if (typeof v === 'number' && (inTiming || TIMING.test(key || ''))) return 0;
  if (key === 'path' && typeof v === 'string') return v.split('/').pop();
  return v;
}
let s = '';
process.stdin.on('data', (c) => { s += c; });
process.stdin.on('end', () => process.stdout.write(`${JSON.stringify(walk(JSON.parse(s)), null, 1)}\n`));
