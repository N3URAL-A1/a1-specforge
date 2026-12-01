'use strict';
// ci-audit — `a1-tools ci audit`: reads <root>/.github/workflows/*.yml|*.yaml (non-recursive), parses
// them with ci-yaml.cjs and reports findings (spec 036-ci-cost-guard FR-005..FR-010). Node built-ins
// only: no process is spawned and no network API is touched. Same tree in, same bytes out.
//
// HOOKS (Waves 2 and 3 add the modules; each is loaded lazily and only when the file exists. A module
// that exists but throws, lacks its export or returns a malformed finding makes the audit exit 2):
//
//   ci-audit-rules.cjs   exports evaluate(workflow) -> finding[]
//   ci-audit-waiver.cjs  exports applyWaivers(workflow, findings) -> finding[]
//
//   workflow (frozen, only for files that parsed):
//     { path: '.github/workflows/ci.yml',   // repo-relative, forward slashes
//       parsed: true,
//       value,      // plain data from ci-yaml.parse (null-prototype maps; `on` is the string key "on")
//       node,       // line-numbered tree; use require('./ci-yaml.cjs').lineOf(node, ['jobs', id, 'if'])
//       comments,   // [{ line, text }] (text after `#`, trimmed): where `# ci-audit-waive: ...` lives
//       text }      // the raw file text (CI-012 looks for A1_CI_PLACEHOLDER in it)
//   A workflow whose root is not a mapping (empty file, a list, a scalar) still reaches the hooks; the
//   rules decide what that means. Files that did not parse (CI-000) never reach the hooks.
//
//   finding returned by evaluate(): { id: 'CI-004', severity: 'error'|'warn'|'info',
//     job?: '<job id>', line: <positive integer or null>, message: '<text>' }.
//   The shell sets `file` itself (any `file` the hook sends is overwritten) and sorts the output by
//   file, line, id, job, message, so a hook may return findings in any order.
//   applyWaivers() returns the findings for that file: the input list with `waived: true` and
//   `waiver_reason` added to waived ones, plus any new CI-010 / CI-011 findings. It must not mutate
//   its input. Waived findings never count toward `counts.error|warn|info` or the exit code.
//
// Report (what --json prints, exactly these keys in this order):
//   { status: 'clean'|'findings'|'no_workflows', repo_root, files: [{ path, parsed }],
//     findings: [{ id, severity, file, job?, line, message, waived?, waiver_reason? }],
//     counts: { error, warn, info, waived } }
//   status: no_workflows when no workflow file exists (one CI-009 info finding), findings when any
//   unwaived finding exists (any severity), clean otherwise.

const fs = require('fs');
const path = require('path');
const ciYaml = require('./ci-yaml.cjs');
const { UsageError, parseCiFlags, resolveRepoRoot, runCi } = require('./ci-cli.cjs');
const { emitExit } = require('./emit-exit.cjs');

const MAX_FILE_BYTES = 1048576; // 1 MiB: the last size that is read
const WORKFLOW_DIR = '.github/workflows';
const FILE_RE = /\.ya?ml$/;
const SEVERITIES = Object.freeze(['error', 'warn', 'info']);
const FAIL_ON = Object.freeze(['error', 'warn']);
const PHASE_RE = /^[A-Za-z0-9][A-Za-z0-9._@/-]{0,199}$/;
const AUDIT_FLAGS = Object.freeze({ value: ['--repo-root', '--fail-on', '--phase'], bool: ['--json'], positional: false });
const ESC_RE = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]', 'g');
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const lstatOrNull = (p) => { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } };
const isInside = (root, p) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

function finding(id, severity, file, line, message) {
  return { id, severity, file, line, message };
}
const ci000 = (file, line, message) => finding('CI-000', 'error', file, line, message);

function optionalModule(name) {
  try {
    return require(name);
  } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes(name.replace('./', ''))) return null;
    throw e;
  }
}

/** Workflow directory problems and names. { none } | { problem: finding } | { names: [...] }. */
function discover(root) {
  const gh = lstatOrNull(path.join(root, '.github'));
  if (!gh) return { none: true };
  if (gh.isSymbolicLink()) return { problem: ci000('.github', null, 'a symlink is not followed; .github was not read') };
  if (!gh.isDirectory()) return { none: true };
  const wf = lstatOrNull(path.join(root, WORKFLOW_DIR));
  if (!wf) return { none: true };
  if (wf.isSymbolicLink()) return { problem: ci000(WORKFLOW_DIR, null, 'a symlink is not followed; the workflows directory was not read') };
  if (!wf.isDirectory()) return { problem: ci000(WORKFLOW_DIR, null, 'the workflows path is not a directory') };
  let names;
  try { names = fs.readdirSync(path.join(root, WORKFLOW_DIR)); } catch { return { problem: ci000(WORKFLOW_DIR, null, 'the workflows directory is unreadable') }; }
  return { names: names.filter((n) => FILE_RE.test(n)).sort() };
}

/** Resolves the path to read for one entry: { read } or { problem } (symlinks must stay inside the repo). */
function resolveEntry(root, rel) {
  const abs = path.join(root, rel);
  const st = lstatOrNull(abs);
  if (!st) return { problem: ci000(rel, null, 'file vanished while reading') };
  let target = abs;
  let real = st;
  if (st.isSymbolicLink()) {
    try { target = fs.realpathSync(abs); real = fs.statSync(target); } catch { return { problem: ci000(rel, null, 'broken symlink; not read') }; }
    if (!isInside(root, target)) return { problem: ci000(rel, null, 'symlink leaves the repository; not read') };
  }
  if (!real.isFile()) return { problem: ci000(rel, null, 'not a regular file; not read') };
  if (real.size > MAX_FILE_BYTES) return { problem: ci000(rel, null, 'larger than 1 MiB; not read') };
  return { read: target };
}

/** Reads and parses one workflow. { file: {path, parsed}, workflow?, findings: [] }. */
function readWorkflow(root, rel) {
  const res = resolveEntry(root, rel);
  const fail = (f) => ({ file: { path: rel, parsed: false }, findings: [f] });
  if (res.problem) return fail(res.problem);
  let buf;
  try { buf = fs.readFileSync(res.read); } catch { return fail(ci000(rel, null, 'unreadable file')); }
  if (buf.length > MAX_FILE_BYTES) return fail(ci000(rel, null, 'larger than 1 MiB; not read'));
  let text;
  try { text = UTF8.decode(buf); } catch { return fail(ci000(rel, null, 'not valid UTF-8')); }
  const r = ciYaml.parse(text);
  if (!r.ok) return fail(ci000(rel, r.line, `unsupported or invalid YAML: ${r.reason}`));
  const workflow = Object.freeze({ path: rel, parsed: true, value: r.value, node: r.node, comments: r.comments, text });
  return { file: { path: rel, parsed: true }, workflow, findings: [] };
}

function checkFinding(f, hook) {
  const ok = f && typeof f === 'object' && typeof f.id === 'string' && f.id !== ''
    && SEVERITIES.includes(f.severity) && typeof f.message === 'string'
    && (f.line === null || f.line === undefined || (Number.isInteger(f.line) && f.line > 0))
    && (f.job === undefined || typeof f.job === 'string');
  if (!ok) throw new Error(`${hook} returned a malformed finding`);
}

/** Fixed key order so output bytes never depend on how a hook built its objects. */
function normalize(f, file) {
  const out = { id: f.id, severity: f.severity, file, ...(f.job !== undefined ? { job: f.job } : {}), line: f.line === undefined ? null : f.line, message: f.message };
  if (f.waived === true) { out.waived = true; out.waiver_reason = typeof f.waiver_reason === 'string' ? f.waiver_reason : ''; }
  return out;
}

function hooksFor(workflow, rules, waiver) {
  let list = [];
  if (rules) {
    if (typeof rules.evaluate !== 'function') throw new Error('ci-audit-rules.cjs does not export evaluate()');
    const got = rules.evaluate(workflow);
    if (!Array.isArray(got)) throw new Error('ci-audit-rules.cjs evaluate() must return an array');
    got.forEach((f) => checkFinding(f, 'ci-audit-rules.cjs'));
    list = got.map((f) => normalize(f, workflow.path));
  }
  if (waiver) {
    if (typeof waiver.applyWaivers !== 'function') throw new Error('ci-audit-waiver.cjs does not export applyWaivers()');
    const got = waiver.applyWaivers(workflow, list);
    if (!Array.isArray(got)) throw new Error('ci-audit-waiver.cjs applyWaivers() must return an array');
    got.forEach((f) => checkFinding(f, 'ci-audit-waiver.cjs'));
    list = got.map((f) => normalize(f, workflow.path));
  }
  return list;
}

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function compareFindings(a, b) {
  return cmpStr(a.file || '', b.file || '') || ((a.line || 0) - (b.line || 0)) || cmpStr(a.id, b.id)
    || cmpStr(a.job === undefined ? '' : `\u0001${a.job}`, b.job === undefined ? '' : `\u0001${b.job}`) || cmpStr(a.message, b.message);
}

function countFindings(findings) {
  const counts = { error: 0, warn: 0, info: 0, waived: 0 };
  for (const f of findings) {
    if (f.waived === true) counts.waived++;
    else counts[f.severity]++;
  }
  return counts;
}

/** auditRepo(root, opts) -> report. `root` must be an existing directory (resolveRepoRoot). Pure of side effects. */
function auditRepo(root) {
  const realRoot = fs.realpathSync(root);
  const disc = discover(realRoot);
  const rules = optionalModule('./ci-audit-rules.cjs');
  const waiver = optionalModule('./ci-audit-waiver.cjs');
  const files = [];
  let findings = [];
  if (disc.problem) {
    files.push({ path: disc.problem.file, parsed: false });
    findings.push(disc.problem);
  }
  for (const name of disc.names || []) {
    const r = readWorkflow(realRoot, `${WORKFLOW_DIR}/${name}`);
    files.push(r.file);
    findings = findings.concat(r.findings, r.workflow ? hooksFor(r.workflow, rules, waiver) : []);
  }
  const none = files.length === 0;
  if (none) findings.push(finding('CI-009', 'info', null, null, 'no workflow files found under .github/workflows'));
  findings.sort(compareFindings);
  const counts = countFindings(findings);
  const status = none ? 'no_workflows' : findings.some((f) => f.waived !== true) ? 'findings' : 'clean';
  return { status, repo_root: realRoot, files, findings, counts };
}

/** 1 when an unwaived finding is at or above failOn ('error' default, or 'warn'), else 0. */
function exitCodeFor(report, failOn) {
  const level = failOn === 'warn' ? ['error', 'warn'] : ['error'];
  return report.findings.some((f) => f.waived !== true && level.includes(f.severity)) ? 1 : 0;
}

const renderJson = (report) => `${JSON.stringify(report, null, 2)}\n`;
const safe = (s) => String(s).replace(ESC_RE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function renderText(report) {
  const lines = [`ci audit: ${safe(report.repo_root)}`, `status: ${report.status}`,
    `files: ${report.files.length} (${report.files.filter((f) => f.parsed).length} parsed)`];
  for (const f of report.findings) {
    const where = f.file === null ? '' : ` ${safe(f.file)}${f.line === null ? '' : `:${f.line}`}`;
    const job = f.job === undefined ? '' : ` [job ${safe(f.job)}]`;
    const waived = f.waived === true ? ` (waived: ${safe(f.waiver_reason)})` : '';
    lines.push(`${f.severity.toUpperCase().padEnd(5)} ${f.id}${where}${job} ${safe(f.message)}${waived}`);
  }
  const c = report.counts;
  lines.push(`counts: error=${c.error} warn=${c.warn} info=${c.info} waived=${c.waived}`);
  return `${lines.join('\n')}\n`;
}

function cmdCiAudit(rest) {
  return runCi('audit', () => {
    const { values, bools } = parseCiFlags(rest, AUDIT_FLAGS);
    const failOn = values['--fail-on'] === undefined ? 'error' : values['--fail-on'];
    if (!FAIL_ON.includes(failOn)) throw new UsageError('--fail-on must be error or warn');
    if (values['--phase'] !== undefined && !PHASE_RE.test(values['--phase'])) throw new UsageError('--phase value is not a plain scope name');
    const root = resolveRepoRoot(values['--repo-root'], process.cwd());
    const report = auditRepo(root);
    return emitExit(exitCodeFor(report, failOn), bools['--json'] ? renderJson(report) : renderText(report), '');
  });
}

module.exports = { cmdCiAudit, auditRepo, exitCodeFor, renderText, renderJson, MAX_FILE_BYTES };
