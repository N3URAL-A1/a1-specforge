'use strict';

// `review sweep` - the class sweep of a fix round (gate `review-sweep`, spec 057 FR-009..FR-011).
//
//   review sweep --kind pr --round <n> --file sweep-<n>.json --phase <scope>   validates and records the sweep
//   review sweep --check --kind pr --phase <scope>                              exit-code test, writes nothing, logs nothing
//
// The fixer lists, for every BLOCKER and MAJOR row of the last round, the whole class (sibling forms, a probe loop), counts the
// instances, names a counter-test per form and re-checks the fix diff. The file <git root>/.a1-review/sweep-<n>.json is
// untrusted text: it is read with the reader of review-intake.cjs (links, size, regular file), copied field by field into new
// objects (own properties only, so `__proto__` and `constructor` are inert), and every failure prints a reason from a fixed
// enum plus the offending keys only - never a class, a label, a probe or any other text of the file.
//
// File shape: { "entries": [ { key, class, fixed, instances, forms[], counter_tests, probe } ... ], "fix_diff_rechecked": true }.
// An entry with `fixed: false` carries key, class and fixed only. Record order: validate, appendRows (rows file, pin-checked),
// then setRecordExtra (the pin on the gate line, appended by the facade at exit). The whole call runs under the gate-log lock
// taken by readChain(scope, true). Exit 0 recorded or check clean, 1 check says a sweep is owed, 2 usage / refusal / untrusted.

const gateLog = require('./gate-log.cjs');
const { emitExit } = require('./emit-exit.cjs');
const rowsLib = require('./review-rows.cjs');
const intake = require('./review-intake.cjs');
const roundLib = require('./review-round.cjs');

const SWEEP_GATE = 'review-sweep';
const MAX_BYTES = 64 * 1024;
const INSTANCES_MAX = 1000;
const FORMS_MAX = 20;
const LABEL_MAX = 60;
const PROBE_MAX = 200;
const ROUND_RE = /^[1-9][0-9]{0,5}$/;
const LABEL_RE = /^[A-Za-z0-9 ._:/=+-]+$/;
const PROBE_RE = /^[\x20-\x7e]+$/;
const NAME_RE = /^[A-Za-z0-9_.]{1,12}$/;
const TOP_FIELDS = Object.freeze(['entries', 'fix_diff_rechecked']);
const FIXED_FIELDS = Object.freeze(['key', 'class', 'fixed', 'instances', 'forms', 'counter_tests', 'probe']);
const UNFIXED_FIELDS = Object.freeze(['key', 'class', 'fixed']);
const USAGE = 'a1-tools review sweep --kind pr --round <n> --file sweep-<n>.json --phase <scope> | review sweep --check --kind pr --phase <scope>';
const NEXT_RECORDED = 'the next review round is accepted; run review sweep --check before the re-review spawn';

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
const fail = (reason, keys) => ({ ok: false, reason, keys: keys || [] });
/** A field or key name that may be printed: short and made of identifier characters; anything else is `(invalid)`. */
const safeName = (s) => (typeof s === 'string' && NAME_RE.test(s) ? s : '(invalid)');

/** A NEW object with the allowed fields the source owns (nothing inherited, nothing else copied). */
function ownCopy(raw, fields) {
  const out = {};
  for (const f of fields) if (hasOwn(raw, f)) out[f] = raw[f];
  return out;
}

const validForms = (forms) => Array.isArray(forms) && forms.length >= 1 && forms.length <= FORMS_MAX
  && forms.every((l) => typeof l === 'string' && l.length >= 1 && l.length <= LABEL_MAX && LABEL_RE.test(l));
const validProbe = (p) => typeof p === 'string' && p.length >= 1 && p.length <= PROBE_MAX && PROBE_RE.test(p);

// Per-entry rules in the order they are reported; each returns true for an offending entry. `cls` = the class of the finding row.
const ENTRY_RULES = Object.freeze([
  ['class_mismatch', (e, cls) => e.class !== cls],
  ['fixed_invalid', (e) => typeof e.fixed !== 'boolean'],
  ['instances_invalid', (e) => e.fixed && !(isInt(e.instances) && e.instances >= 1 && e.instances <= INSTANCES_MAX)],
  ['forms_invalid', (e) => e.fixed && !validForms(e.forms)],
  ['instances_below_forms', (e) => e.fixed && e.instances < e.forms.length],
  ['counter_tests_invalid', (e) => e.fixed && !(isInt(e.counter_tests) && e.counter_tests >= 0)],
  ['counter_tests_below_forms', (e) => e.fixed && e.counter_tests < e.forms.length],
  ['probe_invalid', (e) => e.fixed && !validProbe(e.probe)],
]);

/** Names of the fields of `raw` that are not allowed (printable names only). */
const unknownFields = (raw, allowed) => Object.keys(raw).filter((k) => !allowed.includes(k)).map(safeName);

/** Top level and entry shape: fails with `sweep_untrusted` or `unknown_field`, else the copied entries. */
function copyEntries(doc) {
  if (!isObject(doc) || !hasOwn(doc, 'entries') || !Array.isArray(doc.entries)) return fail('sweep_untrusted');
  const bad = unknownFields(doc, TOP_FIELDS);
  const entries = [];
  for (const raw of doc.entries) {
    if (!isObject(raw)) return fail('sweep_untrusted');
    bad.push(...unknownFields(raw, hasOwn(raw, 'fixed') && raw.fixed === false ? UNFIXED_FIELDS : FIXED_FIELDS));
    entries.push(ownCopy(raw, FIXED_FIELDS));
  }
  return bad.length > 0 ? fail('unknown_field', bad) : { ok: true, entries };
}

/** Coverage of the owed keys: exactly once each. @returns the failure or null */
function coverageProblem(entries, byKey) {
  const seen = new Set();
  const dup = [];
  const unknown = [];
  for (const e of entries) {
    const k = typeof e.key === 'string' ? e.key : null;
    if (k === null || !(k in byKey)) unknown.push(safeName(k));
    else if (seen.has(k)) dup.push(k);
    else seen.add(k);
  }
  if (dup.length > 0) return fail('duplicate_key', dup);
  if (unknown.length > 0) return fail('unknown_key', unknown);
  const missing = Object.keys(byKey).filter((k) => !seen.has(k));
  return missing.length > 0 ? fail('missing_key', missing) : null;
}

/**
 * Pure: the rules of FR-009 over a parsed sweep file.
 * @param {*} doc JSON.parse of the file @param {{key: string, class: string}[]} owed the BLOCKER/MAJOR rows of the round
 * @returns {{ok: true, entries: object[]} | {ok: false, reason: string, keys: string[]}} entries in the order of `owed`
 */
function validateSweep(doc, owed) {
  const copied = copyEntries(doc);
  if (!copied.ok) return copied;
  const byKey = Object.create(null); // no prototype: `__proto__` and `constructor` are plain unknown keys
  for (const o of owed) byKey[o.key] = o.class;
  const cover = coverageProblem(copied.entries, byKey);
  if (cover) return cover;
  for (const [reason, offends] of ENTRY_RULES) {
    const keys = copied.entries.filter((e) => offends(e, byKey[e.key])).map((e) => e.key);
    if (keys.length > 0) return fail(reason, keys);
  }
  const anyFixed = copied.entries.some((e) => e.fixed);
  const flag = hasOwn(doc, 'fix_diff_rechecked') ? doc.fix_diff_rechecked : undefined;
  if ((anyFixed && flag !== true) || (flag !== undefined && typeof flag !== 'boolean')) return fail('fix_diff_not_rechecked');
  const byEntry = new Map(copied.entries.map((e) => [e.key, e]));
  return { ok: true, entries: owed.map((o) => byEntry.get(o.key)) };
}

/** The `sweep` rows (contract shape of review-rows.cjs) of a validated sweep. */
function buildSweepRows(round, entries) {
  return entries.map((e) => ({
    v: 1, t: 'sweep', round, key: e.key, fixed: e.fixed,
    instances: e.fixed ? e.instances : 0, forms: e.fixed ? e.forms.length : 0, tests: e.fixed ? e.counter_tests : 0,
  }));
}

/** The parsed sweep file; every read or parse problem is `sweep_untrusted` (the JSON error text is never echoed). */
function readSweepFile(root, name) {
  const untrusted = (why) => new intake.IntakeError('sweep_untrusted', `the sweep file is not trusted (${why})`);
  const text = intake.readReviewText(root, name, MAX_BYTES, untrusted);
  let doc;
  try { doc = JSON.parse(text); } catch (_e) { throw untrusted('not JSON'); }
  if (intake.duplicateKey(text)) throw intake.duplicateKeyError();
  return doc;
}

function parseFlags(rest) {
  const out = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--check') {
      if ('check' in out) throw new roundLib.UsageError('duplicate_flag', '--check given twice');
      out.check = true;
      continue;
    }
    if (!['--kind', '--round', '--file'].includes(a)) throw new roundLib.UsageError('unknown_flag', `unknown argument ${JSON.stringify(String(a).slice(0, 60))}`);
    if (i + 1 >= rest.length) throw new roundLib.UsageError('missing_value', `${a} needs a value`);
    const key = a.slice(2);
    if (key in out) throw new roundLib.UsageError('duplicate_flag', `${a} given twice`);
    out[key] = rest[++i];
  }
  return out;
}

/** Flags and scope of both call shapes. `--check` is not logged by the facade, so its `--phase` is still in argv. */
function parseCall(rest) {
  const stripped = gateLog.stripPhase(rest);
  const flags = parseFlags(stripped.argv);
  const scope = gateLog.currentScope() || stripped.scope;
  if (flags.kind !== 'pr' && flags.kind !== 'plan') throw new roundLib.UsageError('kind_invalid', '--kind must be pr (plan is accepted only to be refused as sweep_not_owed)');
  if (flags.check) {
    if ('file' in flags || 'round' in flags) throw new roundLib.UsageError('mixed_call', '--check takes no --round and no --file');
    if (flags.kind !== 'pr') throw new roundLib.UsageError('kind_invalid', '--check is for --kind pr');
  } else {
    if (!ROUND_RE.test(flags.round || '')) throw new roundLib.UsageError('round_invalid', '--round must be a positive integer');
    if (flags.file === undefined) throw new roundLib.UsageError('file_required', '--file sweep-<round>.json is required');
  }
  if (!scope) throw new roundLib.UsageError('phase_required', '--phase <scope> is required: the sweep lives in that scope\'s gate log');
  return { flags, scope };
}

/** The state of the sweep duty as the printed result. */
function stateOf(o) {
  if (o.owed) return 'sweep_required';
  return o.complete ? 'sweep_complete' : 'no_sweep_owed';
}

/** `review sweep --check`: reads the trusted chain and the pinned rows, writes nothing. */
function runCheck(scope) {
  const { root, records } = roundLib.readChain(scope);
  const o = roundLib.owedFromChain(root, scope, records);
  const res = { ok: !o.owed, gate: SWEEP_GATE, kind: 'pr', state: stateOf(o), round: o.round, keys: o.keys, scope };
  return emitExit(o.owed ? 1 : 0, `${JSON.stringify(res)}\n`, o.owed ? `review sweep --check: sweep_required (round ${o.round} owes ${o.keys.join(', ')})\n` : '');
}

/** The rows of the last round that the sweep must cover, or throws `sweep_not_owed` / `sweep_already_recorded`. */
function owedEntries(o, rows, round) {
  if (round !== o.round || o.keys.length === 0) throw new roundLib.UsageError('sweep_not_owed', `round ${round} owes no sweep (only the last round with a BLOCKER or MAJOR does)`);
  if (o.complete) throw new roundLib.UsageError('sweep_already_recorded', `the sweep of round ${round} is already recorded`);
  if (!o.owed) throw new roundLib.UsageError('sweep_not_owed', `round ${round} owes no sweep (an owner decision followed it)`);
  return rows.filter((r) => r.t === 'finding' && r.round === round && o.keys.includes(r.key)).map((r) => ({ key: r.key, class: r.class }));
}

/** `review sweep --kind pr --round <n> --file <name>`: validate, append the rows, hand the pin to the gate line. */
function runRecord(flags, scope) {
  const round = Number(flags.round);
  if (flags.kind !== 'pr') throw new roundLib.UsageError('sweep_not_owed', 'the class sweep exists for kind pr only');
  if (flags.file !== `sweep-${round}.json`) throw new roundLib.UsageError('file_name_invalid', `--file must be sweep-${round}.json`);
  const { root, records } = roundLib.readChain(scope, true); // takes the gate-log lock before the chain is read
  const pinned = rowsLib.assertPinned(root, scope, records);
  const rows = rowsLib.parseRows(pinned.text);
  const owed = owedEntries(roundLib.owedSweep(records, rows), rows, round);
  const verdict = validateSweep(readSweepFile(root, flags.file), owed);
  if (!verdict.ok) throw new roundLib.UsageError(verdict.reason, `the sweep rule ${verdict.reason} failed`, { keys: verdict.keys });
  const sweepRows = buildSweepRows(round, verdict.entries);
  const rowsSha = rowsLib.appendRows(root, scope, records, sweepRows);
  const instances = sweepRows.reduce((n, r) => n + r.instances, 0);
  const tests = sweepRows.reduce((n, r) => n + r.tests, 0);
  gateLog.setRecordExtra({ round_kind: 'pr', rows_sha: rowsSha, sweep_round: round, sweep_findings: sweepRows.length, sweep_instances: instances, sweep_tests: tests });
  const res = { ok: true, gate: SWEEP_GATE, kind: 'pr', state: 'swept', round, findings: sweepRows.length, instances, tests, scope, next: NEXT_RECORDED };
  return emitExit(0, `${JSON.stringify(res)}\n`, '');
}

/** @param {string[]} rest */
function cmdReviewSweep(rest) {
  try {
    const { flags, scope } = parseCall(rest);
    return flags.check ? runCheck(scope) : runRecord(flags, scope);
  } catch (e) {
    return roundLib.reportUsage(e, USAGE, 'review sweep');
  }
}

module.exports = { cmdReviewSweep, validateSweep, buildSweepRows, SWEEP_GATE };
