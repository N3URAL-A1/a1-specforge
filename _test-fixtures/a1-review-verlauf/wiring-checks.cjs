'use strict';
// Wave 6 checks WR-*: the skill flow of the Review-Verlauf block and the registration end state (spec 057 FR-022, FR-023, FR-024).
// Skill texts are read as text and counted (never a bare grep); the fenced block of step 5.2b of 05-merge.md is EXECUTED against a
// stub `gh` and the real CLI in a throwaway repo with a real chain (WR-MERGE-BLOCK-RUN).
//
//   node wiring-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, head, commit, writeFindings, ROOT, TOOLS, t, assert, summary } = require('./gate-lib.cjs');

const LIB = path.join(ROOT, '_shared', 'lib');
const verlauf = require(path.join(LIB, 'review-verlauf.cjs'));
const rd = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const DRAFT = rd('skills', 'a1-pr-review', 'workflows', '03-draft.md');
const MERGE = rd('skills', 'a1-pr-review', 'workflows', '05-merge.md');
const EXEC = rd('skills', 'a1-execute', 'workflows', '02-execute.md');
const PR = 7;
const SCOPE = `pr-${PR}`;
const ALLOWED_PLACEHOLDERS = ['repo', 'n', 'base', 'repo_root', 'worktree_path', 'worktree'];
const NO_LOG_ROOT = { A1_GATE_LOG_SKIP_ROOT: ROOT };

const count = (text, needle) => text.split(needle).length - 1;
/** Text from the line that starts with `from` up to (not including) the line that starts with `to`. */
function section(text, from, to) {
  const a = text.indexOf(from);
  const b = a < 0 ? -1 : text.indexOf(to, a + from.length);
  assert(a >= 0 && b > a, `section ${from} .. ${to} not found`);
  return text.slice(a, b);
}
/** The fenced blocks (```lang ... ```) of a text: [{lang, body}]. */
function fences(text) {
  const out = [];
  const re = /```([a-z]*)\n([\s\S]*?)\n```/g;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) out.push({ lang: m[1], body: m[2] });
  return out;
}
const draftStep = () => section(DRAFT, '### 3.2b', '### 3.3');
const mergeStep = () => section(MERGE, '## 5.2b', '## 5.3');

// ---- FR-023: draft step 3.2b -------------------------------------------------------------------------------------
t('WR-DRAFT-STEP 03-draft.md has step 3.2b between 3.2a and 3.3 with one fenced bash call of review verlauf render', () => {
  assert(count(DRAFT, '### 3.2b') === 1, 'heading count');
  assert(DRAFT.indexOf('### 3.2a') < DRAFT.indexOf('### 3.2b') && DRAFT.indexOf('### 3.2b') < DRAFT.indexOf('### 3.3'), 'order');
  const blocks = fences(draftStep()).filter((b) => b.lang === 'bash');
  assert(blocks.length === 1, `bash blocks ${blocks.length}`);
  assert(blocks[0].body.includes('review verlauf render --kind pr --phase pr-<n> --out "<worktree>/.a1-review/verlauf-block.md"'), 'call text');
});
t('WR-DRAFT-VERBATIM the step says the file content is inserted verbatim between Review Findings and CI cost guard, never retyped', () => {
  const s = draftStep();
  assert(s.includes('verbatim') && s.includes('never retyped'), 'verbatim / never retyped');
  assert(s.includes('between `## Review Findings` and `## CI cost guard`'), 'position');
  assert(s.includes('.a1-review/verlauf-block.md'), 'file named');
});
t('WR-DRAFT-LIST the body template of 3.2 places the Review-Verlauf section after Review Findings, and 3.2a says CI cost guard follows it', () => {
  const tpl = section(DRAFT, '### 3.2 Build PR body', '### 3.2a');
  const at = (s) => tpl.indexOf(s);
  assert(at('## Review Findings') >= 0 && at('verlauf-block.md') > at('## Review Findings') && at('verlauf-block.md') < at('## Test Plan'), 'template order');
  assert(section(DRAFT, '### 3.2a', '### 3.2b').includes('after the Review-Verlauf section'), '3.2a position');
});
t('WR-DRAFT-PLACEHOLDERS the new block carries only the placeholders the draft step already uses', () => {
  const bad = (fences(draftStep()).map((b) => b.body).join('\n').match(/<[a-z_]+>/g) || []).filter((x) => !ALLOWED_PLACEHOLDERS.includes(x.slice(1, -1)));
  assert(bad.length === 0, `unknown placeholders ${bad.join(' ')}`);
});

// ---- FR-023: merge step 5.2b -------------------------------------------------------------------------------------
t('WR-MERGE-ORDER 05-merge.md has step 5.2b between 5.2 and 5.3 with exactly one fenced bash block and one gh pr edit', () => {
  assert(count(MERGE, '## 5.2b') === 1, 'heading count');
  assert(MERGE.indexOf('## 5.2 ') < MERGE.indexOf('## 5.2b') && MERGE.indexOf('## 5.2b') < MERGE.indexOf('## 5.3 '), 'order');
  const blocks = fences(mergeStep()).filter((b) => b.lang === 'bash');
  assert(blocks.length === 1, `bash blocks ${blocks.length}`);
  const calls = (w) => count(blocks[0].body, `a1-tools.cjs review verlauf ${w} `);
  assert(count(blocks[0].body, 'gh pr edit') === 1 && calls('splice') === 1 && calls('check') === 2, `calls splice ${calls('splice')} check ${calls('check')}`);
  assert(blocks[0].body.includes('gh pr view <n> --json body -q .body'), 'reads the body with gh pr view');
  assert(MERGE.includes('Three code checks run first'), 'the sentence about three checks stays true');
});
t('WR-MERGE-NO-MC the word merge-check appears nowhere in step 5.2b', () => {
  assert(!mergeStep().includes('merge-check'), 'merge-check found');
});
t('WR-MERGE-PLACEHOLDERS the 5.2b block carries only orchestrator placeholders', () => {
  const body = fences(mergeStep()).map((b) => b.body).join('\n');
  const bad = (body.match(/<[a-z_]+>/g) || []).filter((x) => !ALLOWED_PLACEHOLDERS.includes(x.slice(1, -1)));
  assert(bad.length === 0, `unknown placeholders ${bad.join(' ')}`);
});

// WR-MERGE-BLOCK-RUN: execute the fenced block against a stub gh and the real CLI.
const STUB_GH = [
  '#!/usr/bin/env bash',
  'echo "$*" >> "$STUB_LOG"',
  'case "$1 $2" in',
  '  "pr view") [ -n "${STUB_FAIL_VIEW:-}" ] && exit 1; [ -n "${STUB_FAIL_VIEW_AFTER_EDIT:-}" ] && grep -q EDITED "$STUB_LOG" && exit 1; cat "$STUB_BODY" ;;',
  '  "pr edit") [ -n "${STUB_FAIL_EDIT:-}" ] && exit 1; while [ $# -gt 0 ]; do if [ "$1" = "--body-file" ]; then cp "$2" "$STUB_BODY"; echo EDITED >> "$STUB_LOG"; fi; shift; done ;;',
  '  *) exit 3 ;;',
  'esac',
  '',
].join('\n');

function mergeRun(label, bodyText, env, noChain) {
  const repo = newRepo(label);
  if (!noChain) {
    commit(repo);
    writeFindings(repo, {});
    const r = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
    assert(r.code === 0, `round ${r.out}${r.err}`.slice(0, 200));
  }
  const dir = path.dirname(repo);
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin', 'gh'), STUB_GH, { mode: 0o755 });
  const bodyFile = path.join(dir, 'pr-body.md');
  fs.writeFileSync(bodyFile, bodyText);
  const script = fences(mergeStep()).find((b) => b.lang === 'bash').body.split('<repo>').join(ROOT).split('<worktree_path>').join(repo).split('<n>').join(String(PR));
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(tmp);
  const res = spawnSync('bash', ['-c', script], {
    cwd: repo, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, HOME: path.join(dir, 'home'), TMPDIR: tmp, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, STUB_LOG: path.join(dir, 'gh.log'), STUB_BODY: bodyFile, ...(env || {}) },
  });
  const log = fs.existsSync(path.join(dir, 'gh.log')) ? fs.readFileSync(path.join(dir, 'gh.log'), 'utf8') : '';
  return { repo, res, log, bodyFile, edits: count(log, 'EDITED'), stored: fs.readFileSync(bodyFile, 'utf8'), out: `${res.stdout}${res.stderr}` };
}
const ZERO_BLOCK = verlauf.renderBlock({ rounds: 0, legacy: 0, decisions: [], rows: [] });
const staleBody = () => `intro\n\n${ZERO_BLOCK}\noutro\n`;

t('WR-MERGE-BLOCK-RUN a stale body: check exit 1, splice, one gh pr edit, re-check exit 0, edited body equals the splice output', () => {
  const m = mergeRun('wr-run', staleBody());
  assert(m.res.status === 0, `exit ${m.res.status}: ${m.out}`.slice(0, 400));
  assert(m.edits === 1, `edits ${m.edits}`);
  const spliced = fs.readFileSync(path.join(m.repo, '.a1-review', 'pr-body-verlauf.md'), 'utf8');
  assert(m.stored === spliced && spliced.includes('rounds=1'), 'stored body differs from the splice output');
  assert(/check exit=1/.test(m.out) && /splice exit=0/.test(m.out) && /re-check exit=0/.test(m.out), m.out.slice(0, 400));
  const again = cli(m.repo, ['review', 'verlauf', 'check', '--pr-body-file', m.bodyFile, '--kind', 'pr', '--phase', SCOPE]);
  assert(again.code === 0, `final check ${again.code}`);
});
t('WR-MERGE-CURRENT a body that already carries the rendered block is not edited', () => {
  const probe = mergeRun('wr-cur0', staleBody());
  const m = mergeRun('wr-cur', probe.stored);
  assert(m.res.status === 0 && m.edits === 0 && /check exit=0/.test(m.out), `${m.res.status} edits ${m.edits}: ${m.out}`.slice(0, 300));
});
t('WR-MERGE-REFUSED a body with two blocks is not repaired (splice refuses, no gh pr edit); a failed gh pr view edits nothing', () => {
  const m = mergeRun('wr-two', `${ZERO_BLOCK}\n${ZERO_BLOCK}`);
  assert(m.edits === 0 && /splice exit=1/.test(m.out), `edits ${m.edits}: ${m.out}`.slice(0, 300));
  const v = mergeRun('wr-view', staleBody(), { STUB_FAIL_VIEW: '1' });
  assert(v.edits === 0 && v.stored === staleBody() && /skipped/.test(v.out), `edits ${v.edits}: ${v.out}`.slice(0, 300));
});
t('WR-MERGE-RECHECK-SKIPPED the edit succeeded and only the re-view failed: repaired, re-check skipped, never "not repaired"', () => {
  const m = mergeRun('wr-rv', staleBody(), { STUB_FAIL_VIEW_AFTER_EDIT: '1' });
  assert(m.edits === 1 && /repaired, re-check skipped \(gh pr view failed\)/.test(m.out) && !/not repaired/.test(m.out) && !/re-check exit/.test(m.out), `edits ${m.edits}: ${m.out}`.slice(0, 400));
});
t('WR-MERGE-EDIT-FAILED a failed gh pr edit reads "not repaired" and skips the re-view', () => {
  const m = mergeRun('wr-ef', staleBody(), { STUB_FAIL_EDIT: '1' });
  assert(m.edits === 0 && /not repaired/.test(m.out) && !/re-check/.test(m.out) && count(m.log, 'pr view') === 1, `edits ${m.edits}: ${m.out} ${m.log}`.slice(0, 400));
});
t('WR-MERGE-UNVERIFIED a check with verifiable:false (no gate log) prints the unverified line for the merge report and edits nothing', () => {
  const m = mergeRun('wr-uv', staleBody(), {}, true);
  assert(m.res.status === 0 && m.edits === 0 && /check exit=0 /.test(m.out) && /unverified \(no gate log/.test(m.out), `${m.res.status} edits ${m.edits}: ${m.out}`.slice(0, 400));
  const ok = mergeRun('wr-uv2', staleBody());
  assert(!/unverified/.test(ok.out), 'a verified repair must not print unverified');
});
t('WR-MERGE-UNVERIFIED-NONZERO no gate log and a non-zero block: check exit 1 unverifiable_mismatch carries verifiable:false, so 5.2b reports unverified, runs no splice, edits nothing, never says "not repaired"', () => {
  const nonzero = `intro\n\n${verlauf.renderBlock({ rounds: 1, legacy: 0, decisions: [], rows: [] })}\noutro\n`;
  const m = mergeRun('wr-uv3', nonzero, {}, true);
  assert(m.res.status === 0 && m.edits === 0 && /check exit=1 /.test(m.out) && /unverified \(no gate log/.test(m.out), `${m.res.status} edits ${m.edits}: ${m.out}`.slice(0, 400));
  assert(!/not repaired/.test(m.out) && !/splice exit/.test(m.out) && /"verifiable":false/.test(m.out), m.out.slice(0, 400));
});

// WR-DRAFT-CHECK: the call text of step 3.4 is run against a draft whose TITLE names the block.
const draftCheck = () => section(DRAFT, '### 3.4', '### 3.5');
function draftRun(label, draftText, which) {
  const repo = newRepo(label);
  commit(repo);
  writeFindings(repo, {});
  assert(cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]).code === 0, 'round');
  fs.mkdirSync(path.join(repo, '.a1-review'), { recursive: true });
  const draft = path.join(repo, '.a1-review', 'pr-draft.md');
  fs.writeFileSync(draft, draftText(cli(repo, ['review', 'verlauf', 'render', '--kind', 'pr', '--phase', SCOPE]).out));
  const script = fences(draftCheck()).find((b) => b.lang === 'bash').body.split('<repo>').join(ROOT).split('<worktree>').join(repo).split('<n>').join(String(PR));
  const res = spawnSync('bash', ['-c', which === undefined ? script : which(script, draft)], { cwd: repo, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: path.join(path.dirname(repo), 'home') } });
  return { out: `${res.stdout}${res.stderr}`, status: res.status };
}
const draftOf = (title, extra) => (block) => `TITLE: ${title}\n\n---\n\n## Summary\n\n- x ${extra || ''}\n\n${block}\n## Test Plan\n\n- [ ] CI\n`;
t('WR-DRAFT-CHECK step 3.4 checks only the body part: a draft whose title names the block passes (exit 0), the same call on the whole file would not', () => {
  const title = 'fix(x): repair the Review-Verlauf block';
  const m = draftRun('wr-dc1', draftOf(title));
  assert(/review verlauf check exit=0/.test(m.out) && /"ok":true/.test(m.out), m.out.slice(0, 400));
  const whole = draftRun('wr-dc2', draftOf(title), (_s, draft) => `node ${TOOLS} review verlauf check --kind pr --pr-body-file ${draft} --phase ${SCOPE}; echo "review verlauf check exit=$?"`);
  assert(/exit=1/.test(whole.out) && /ambiguous_markup/.test(whole.out), `the whole file must be ambiguous: ${whole.out}`.slice(0, 300));
});
t('WR-DRAFT-CHECK-BODY a body that names the block a second time gives exit 1 ambiguous_markup; the step names an action for every exit code', () => {
  const m = draftRun('wr-dc3', draftOf('fix(x): y', 'the Review-Verlauf block'));
  assert(/review verlauf check exit=1/.test(m.out) && /ambiguous_markup/.test(m.out), m.out.slice(0, 400));
  const step = draftCheck();
  assert(/Exit 0 with `"verifiable":true`: continue\./.test(step), 'exit 0 verified action');
  assert(/Exit 0 with `"verifiable":false`: no review round in this checkout: merge-check will refuse \(run the draft where the review ran\); STOP\./.test(step), 'exit 0 unverifiable action');
  assert(!/also with `verifiable:false`/.test(step), 'the old continue line');
  assert(/Exit 1 `ambiguous_markup`: .*rename it `Verlauf-Block`/.test(step), 'exit 1 ambiguous_markup action');
  assert(/Any other exit 1, or exit 2: stop the draft/.test(step), 'other exits action');
  assert(count(step, 'a1-tools.cjs review verlauf check') === 1 && !/pr-body-file "<worktree>\/\.a1-review\/pr-draft\.md"/.test(step), 'the whole draft file must not be the body file');
});

// ---- FR-022: execute skill ----------------------------------------------------------------------------------------
t('WR-EXEC-BRIEF the brief template holds a review-fix block after the Project path line that names keys, findings.json, the class sweep, counter-tests and sweep-<round>.json', () => {
  const tpl = fences(EXEC).find((b) => b.body.includes('**Project path:** $WORK_PATH')).body;
  const i = tpl.indexOf('**Project path:** $WORK_PATH');
  const open = tpl.indexOf('<review-fix wave only>');
  const close = tpl.indexOf('</review-fix wave only>');
  assert(i >= 0 && open > i && close > open, 'block position');
  const b = tpl.slice(open, close);
  for (const need of ['`<round>.<ordinal>`', '.a1-review/findings.json', 'class sweep', 'counter-test', '.a1-review/sweep-<round>.json']) assert(b.includes(need), `missing ${need}`);
  assert(EXEC.split('\n').filter((l) => l === '<review-fix wave only>').length === 1, 'marker line count');
});
t('WR-EXEC-DONE after Hand-back claims, a paragraph says a review-fix wave is not complete until review sweep exited 0 (orchestrator, owner side, step count verified)', () => {
  const at = EXEC.indexOf('**Hand-back claims.**');
  const next = EXEC.indexOf('**Audit auto-close', at);
  assert(at > 0 && next > at, 'anchors');
  const p = EXEC.slice(at, next);
  assert(p.includes('review-fix wave') && p.includes('review sweep') && p.includes('exited 0') && p.includes('orchestrator') && p.includes('count'), p.slice(0, 300));
  assert(count(EXEC, 'review sweep') >= 1 && !EXEC.includes('review verlauf'), 'the execute skill names review sweep only');
});
t('WR-EXEC-ADDONLY 02-execute.md changed by additions only (the base text is intact)', () => {
  const base = spawnSync('git', ['-C', ROOT, 'show', '9f3d912:skills/a1-execute/workflows/02-execute.md'], { encoding: 'utf8' });
  if (base.status !== 0) { console.log('SKIP  WR-EXEC-ADDONLY base commit 9f3d912 is not in this checkout'); return; }
  const old = base.stdout.split('\n');
  const now = EXEC.split('\n');
  let j = 0;
  for (const line of now) if (j < old.length && line === old[j]) j += 1;
  assert(j === old.length, `line ${j + 1} of the base text is missing or changed: ${old[j]}`.slice(0, 200));
  assert(now.length - old.length <= 14, `added ${now.length - old.length} lines`);
});

// ---- FR-024: registration -----------------------------------------------------------------------------------------
t('WR-REG-USAGE the unknown-subcommand usage line of review lists round|sweep|verlauf', () => {
  const r = cli(newRepo('wr-use'), ['review', 'bogus']);
  assert(r.code === 2 && r.err.includes('round|sweep|verlauf'), `${r.code} ${r.err}`.slice(0, 200));
});
t('WR-REG-REGISTRY the registry has the review-sweep row and the review-round-limit row names the extras and sweep_required', () => {
  const reg = rd('_shared', 'gates-registry.md');
  const rows = reg.split('\n').filter((l) => l.startsWith('| `review-'));
  const sweep = rows.find((l) => l.startsWith('| `review-sweep`'));
  const round = rows.find((l) => l.startsWith('| `review-round-limit`'));
  assert(sweep && round, 'rows');
  for (const w of ['round_minors', 'rows_sha', 'sweep_required']) assert(round.includes(w), `round row lacks ${w}`);
  for (const w of ['rows_sha', 'sweep_round', 'sweep_findings', 'sweep_instances', 'sweep_tests']) assert(sweep.includes(w), `sweep row lacks ${w}`);
});
t('WR-HELP every subcommand and flag of review is documented in help-lean.cjs', () => {
  const { LEAN_HELP } = require(path.join(LIB, 'help-lean.cjs'));
  const subs = ['review round', 'review sweep --kind', 'review sweep --check', 'review verlauf render', 'review verlauf check', 'review verlauf splice', 'review verlauf parse'];
  const flags = ['--kind', '--blockers', '--majors', '--minors', '--size', '--decision', '--findings', '--round', '--file', '--check', '--out', '--pr-body-file', '--body-file', '--phase'];
  for (const w of [...subs, ...flags]) assert(LEAN_HELP.includes(w), `help lacks ${w}`);
});
t('WR-INTENT-H7 an intent child that calls review sweep (or review verlauf) is refused; review sweep is recorded as excluded, no allowlist entry', () => {
  const C = require(path.join(LIB, 'intent-constants.cjs'));
  const S = require(path.join(LIB, 'intent-sandbox.cjs'));
  const { childGuard } = require(path.join(LIB, 'intent-child.cjs'));
  assert(typeof S.INTENT_CHILD_EXCLUSIONS.execute['review sweep'] === 'string' && S.INTENT_CHILD_EXCLUSIONS.execute['review sweep'].length > 40, 'exclusion reason');
  const entries = Object.values(C.INTENT_CHILD_ALLOWLIST).flat();
  assert(entries.length === 98 && !entries.some((e) => e.startsWith('review')), `allowlist changed: ${entries.length}`);
  for (const sub of ['sweep', 'verlauf']) {
    const g = childGuard('review', sub, ['--check', '--kind', 'pr'], { ok: true, action: 'execute' });
    assert(g.ok === false && g.reason === 'subcommand_not_allowed', `${sub}: ${JSON.stringify(g)}`);
  }
  assert(EXEC.includes('review sweep'), 'the execute skill names the command, so H7a needs the exclusion');
});
const toolJson = (args) => {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, ...NO_LOG_ROOT } });
  return { code: r.status, json: JSON.parse(r.stdout) };
};
t('WR-LINT gates lint exits 0 with findings [] and workflow lint exits 0', () => {
  const g = toolJson(['gates', 'lint']);
  assert(g.code === 0 && g.json.findings.length === 0, `gates lint ${g.code} ${JSON.stringify(g.json.findings).slice(0, 300)}`);
  const w = spawnSync(process.execPath, [TOOLS, 'workflow', 'lint'], { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, ...NO_LOG_ROOT } });
  assert(w.status === 0, `workflow lint ${w.status}`);
});
t('WR-BUDGET the budgets of a1-pr-review and a1-execute equal the measured default paths and workflow budget exits 0', () => {
  const b = toolJson(['workflow', 'budget']);
  assert(b.code === 0 && b.json.findings.length === 0, `workflow budget ${b.code}`);
  const file = JSON.parse(rd('skills', 'reading-budget.json')).budgets;
  for (const name of ['a1-pr-review', 'a1-execute']) {
    const m = b.json.skills.find((s) => s.skill === name);
    assert(m && m.lines === file[name] && m.budget === file[name], `${name}: measured ${m && m.lines} budget ${file[name]}`);
  }
});

process.exitCode = summary().fail === 0 ? 0 : 1;
