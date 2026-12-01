'use strict';
// ci-audit-waiver — file-scoped waivers for `ci audit` (spec 036-ci-cost-guard FR-008).
//
//   # ci-audit-waive: CI-004, CI-013 reason: <text of at least 10 characters>
//
// anywhere in a workflow file (a real YAML comment: text inside a quoted value or a block scalar is
// not one). The named findings of that file stay in the output with waived: true and waiver_reason;
// the shell keeps them out of the counts and the exit code. A reason shorter than 10 characters (or
// none) waives nothing and raises CI-010; an id that is not in the rule table raises CI-011.
// CI-010 and CI-011 are produced here, after waiving, so they cannot be waived themselves; CI-000 is
// skipped explicitly.
// Pure: returns new objects, never mutates its input.
//
// Detectors sit one per line in DETECTORS and end in `// ci-rule:<ID>` (see ci-audit-rules.cjs).

const { RULE_BY_ID } = require('./ci-audit-rules.cjs');

const MIN_REASON_CHARS = 10;
const TAG_RE = /^ci-audit-waive:\s*([\s\S]*)$/;
const REASON_RE = /^([\s\S]*?)(?:^|\s)reason:\s*([\s\S]*)$/;
// CI-000 (an unreadable file or a root/job that is not a mapping) means nothing was audited: waiving it would report clean.
const UNWAIVABLE = Object.freeze(['CI-000', 'CI-010', 'CI-011']);

/** [{ line, ids: [...], reason }] in file order, one per waiver comment. */
function parseWaivers(comments) {
  const out = [];
  for (const c of comments || []) {
    const tag = TAG_RE.exec(c.text);
    if (!tag) continue;
    const split = REASON_RE.exec(tag[1]);
    const idPart = split ? split[1] : tag[1];
    out.push({
      line: c.line,
      ids: idPart.split(/[\s,]+/).filter(Boolean),
      reason: split ? split[2].trim() : '',
    });
  }
  return out;
}

const hasReason = (w) => w.reason.length >= MIN_REASON_CHARS;

const finding = (id, line, message) => ({ id, severity: RULE_BY_ID[id].severity, line, message });

function shortReason(waivers) {
  return waivers.filter((w) => !hasReason(w))
    .map((w) => finding('CI-010', w.line, `waiver without a reason of at least ${MIN_REASON_CHARS} characters: it waives nothing`));
}

function unknownIds(waivers) {
  return waivers.flatMap((w) => w.ids.filter((id) => !has(RULE_BY_ID, id))
    .map((id) => finding('CI-011', w.line, `waiver names an unknown rule id (${id.slice(0, 20)})`)));
}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const DETECTORS = [
  shortReason, // ci-rule:CI-010
  unknownIds, // ci-rule:CI-011
];

/** applyWaivers(workflow, findings) -> findings with waived ones marked, plus CI-010 / CI-011. */
function applyWaivers(workflow, findings) {
  const waivers = parseWaivers(workflow.comments);
  const reasonFor = new Map();
  for (const w of waivers.filter(hasReason)) {
    for (const id of w.ids) if (!reasonFor.has(id) && !UNWAIVABLE.includes(id)) reasonFor.set(id, w.reason);
  }
  const marked = findings.map((f) => (reasonFor.has(f.id) ? { ...f, waived: true, waiver_reason: reasonFor.get(f.id) } : { ...f }));
  return marked.concat(DETECTORS.flatMap((d) => d(waivers)));
}

module.exports = { applyWaivers, parseWaivers, MIN_REASON_CHARS };
