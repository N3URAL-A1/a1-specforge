'use strict';
// Wave 4 checks for the gate entry hooks/context-pressure-hook.cjs (spec 056: FR-009, FR-014..FR-017, SC-002, SC-003,
// SC-005). Every case starts the REAL hook as a child process on generated transcripts (synthetic records only), with
// HOME and A1_HOOK_LOG_DIR in a scratch dir. The spy preload (fs-spy.cjs) proves which files are written or looked at,
// which modules load and that no network function is used. No case touches the real home.
//
//   node gate-checks.cjs        (run by run-tests.sh)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { runProc, readLog, scene, t, summary, assert } = require('./proc-lib.cjs');
const { writeTranscript, rec } = require('./gen-transcript.cjs');
const RT = require('../../_shared/lib/hook-runtime.cjs');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'hooks', 'context-pressure-hook.cjs');
const SPY = path.join(__dirname, 'fs-spy.cjs');
const LIB_FILES = ['_shared/lib/hook-runtime.cjs', '_shared/lib/context-pressure.cjs', 'hooks/context-pressure-hook.cjs'];
const MIB = 1024 * 1024;
const BIG_BYTES = 100 * MIB;
const BIG_TAIL_BYTES = 512 * 1024;
const WINDOW_1M = 1000000;
const CANARY = 'A1-CANARY-' + crypto.randomBytes(8).toString('hex');
const BLOCKING = ['decision', 'continue', 'stopReason', 'hookSpecificOutput', 'permissionDecision', 'additionalContext'];
// With a 1M window the warn bucket spans 400k..599999 tokens: high starts at min(80 %, 600k) = 600k (FR-013). The spec
// example US-056-1-S1 (640k, warn) contradicts that rule; the cases below follow FR-013 and document the 640k line as high.
const WARN_TOKENS = 500000;
const WARN_LINE = '{"systemMessage":"a1 context-pressure: warn, 50% of 1M (500k tokens). Finish the current a1 phase, then run /clear; the next phase reads STATUS/PLAN."}\n';
const HIGH_640 = '{"systemMessage":"a1 context-pressure: high, 64% of 1M (640k tokens). Run /clear (or /compact) before the next a1 phase; the next phase reads STATUS/PLAN."}\n';
const HIGH_650 = '{"systemMessage":"a1 context-pressure: high, 65% of 1M (650k tokens). Run /clear (or /compact) before the next a1 phase; the next phase reads STATUS/PLAN."}\n';
const HIGH_700 = '{"systemMessage":"a1 context-pressure: high, 70% of 1M (700k tokens). Run /clear (or /compact) before the next a1 phase; the next phase reads STATUS/PLAN."}\n';
const WARN_150_200K = '{"systemMessage":"a1 context-pressure: warn, 75% of 200k (150k tokens). Finish the current a1 phase, then run /clear; the next phase reads STATUS/PLAN."}\n';

function usageParts(tokens, id) {
  return { rec: rec.assistant({ id: id || 'm-' + tokens, input: 10, cacheCreate: 20, cacheRead: tokens - 30 }) };
}

// A transcript with one main-chain record of `tokens` (null: no file at all). Returns the path.
function mkTranscript(dir, name, tokens, extraParts) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (tokens === null) return file;
  writeTranscript(file, [{ rec: rec.user('hello') }, usageParts(tokens)].concat(extraParts || []));
  return file;
}

function payloadText(o) {
  const p = { session_id: 's1', hook_event_name: o.event || 'Stop', transcript_path: o.transcript, cwd: o.cwd || '/', stop_hook_active: false };
  if (o.window !== undefined) p.context_window = { context_window_size: o.window };
  return JSON.stringify(Object.assign(p, o.extra || {}));
}

function spyEnv(sc, modes) {
  return { A1_CP_SPY: modes || 'record', A1_CP_SPY_OUT: path.join(sc.root, 'spy.jsonl') };
}

function readSpy(sc) {
  try {
    return fs.readFileSync(path.join(sc.root, 'spy.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch (_) { return []; }
}

// hook(sc, stdin, { spy, env, proc }) -> the child result; the real entry, the scene's HOME and log dir.
function hook(sc, stdin, o) {
  const opt = o || {};
  const env = Object.assign({}, sc.env, opt.spy ? spyEnv(sc, opt.spy === true ? 'record' : opt.spy) : {}, opt.env);
  return runProc(Object.assign({ entry: HOOK, stdin, env, preload: opt.spy ? SPY : undefined }, opt.proc));
}

function failOpen(r) {
  assert.strictEqual(r.signal, null, 'killed by ' + r.signal + ' after ' + r.ms + ' ms');
  assert.strictEqual(r.code, 0, 'exit code ' + r.code + ' stderr ' + r.stderr.slice(0, 200));
  assert.strictEqual(r.stderr, '', 'stderr: ' + r.stderr.slice(0, 200));
  if (r.stdout === '') return null;
  assert.ok(r.stdout.endsWith('\n') && r.stdout.indexOf('\n') === r.stdout.length - 1, 'not one line: ' + r.stdout.slice(0, 120));
  const obj = JSON.parse(r.stdout);
  assert.deepStrictEqual(Object.keys(obj), ['systemMessage']);
  for (const key of BLOCKING) assert.ok(!r.stdout.includes(key), 'stdout holds ' + key);
  return obj.systemMessage;
}

function oneLog(sc, outcome) {
  const lines = readLog(sc.logDir);
  assert.strictEqual(lines.length, 1, 'log lines ' + lines.length);
  assert.deepStrictEqual(Object.keys(lines[0]), RT.LOG_KEYS.slice());
  if (outcome) assert.strictEqual(lines[0].outcome, outcome);
  return lines[0];
}

function walk(dir, rel, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    const st = fs.lstatSync(p);
    const key = path.join(rel, name);
    if (st.isDirectory()) { out.push([key, 'dir']); walk(p, key, out); continue; }
    const sha = st.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'link';
    out.push([key, st.size, st.mtimeMs, sha]);
  }
  return out;
}

function snapshot(dir) { return JSON.stringify(walk(dir, '', [])); }

function mkCwd(sc) {
  const cwd = path.join(sc.root, 'cwd');
  fs.mkdirSync(path.join(cwd, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'alpha');
  fs.writeFileSync(path.join(cwd, 'sub', 'b.txt'), 'beta');
  return cwd;
}

// A guard case proves nothing unless the hook ran: one log line of the gate, exit 0.
function mustHaveRun(sc, r, key) {
  failOpen(r);
  const lines = readLog(sc.logDir);
  assert.strictEqual(lines.length, 1, key + ': the hook did not run (log lines ' + lines.length + ')');
  assert.strictEqual(lines[0].hook, 'context-pressure', key);
}

function writeOpensOutside(events, logDir) {
  return events.filter((e) => e.write === true && !(e.path === logDir || e.path.startsWith(logDir + path.sep)));
}

// ---------------------------------------------------------------- the bucket matrix (FR-015, FR-016, FR-009 spy)
const MATRIX = [
  { key: 'ok', tokens: 150000, window: WINDOW_1M, stdout: '', outcome: 'silent', bucket: 'ok', win: WINDOW_1M, src: 'payload' },
  { key: 'warn', tokens: WARN_TOKENS, window: WINDOW_1M, stdout: WARN_LINE, outcome: 'advised', bucket: 'warn', win: WINDOW_1M, src: 'payload' },
  { key: 's1-640k', tokens: 640000, window: WINDOW_1M, stdout: HIGH_640, outcome: 'advised', bucket: 'high', win: WINDOW_1M, src: 'payload' },
  { key: 'high', tokens: 650000, window: WINDOW_1M, stdout: HIGH_650, outcome: 'advised', bucket: 'high', win: WINDOW_1M, src: 'payload' },
  { key: 'unknown', tokens: null, window: WINDOW_1M, stdout: '', outcome: 'silent', bucket: 'unknown', win: null, src: null },
  { key: 'inferred', tokens: 150000, window: undefined, stdout: WARN_150_200K, outcome: 'advised', bucket: 'warn', win: 200000, src: 'inferred' },
];

async function runMatrix() {
  const out = [];
  for (const m of MATRIX) {
    const sc = scene('gt-' + m.key);
    const cwd = mkCwd(sc);
    const file = mkTranscript(path.join(sc.root, 'proj'), 's1.jsonl', m.tokens);
    const before = { tr: m.tokens === null ? null : snapshot(path.join(sc.root, 'proj')), cwd: snapshot(cwd) };
    const r = await hook(sc, payloadText({ transcript: file, cwd, window: m.window }), { spy: true });
    const after = { tr: m.tokens === null ? null : snapshot(path.join(sc.root, 'proj')), cwd: snapshot(cwd) };
    out.push({ m, sc, r, before, after, spy: readSpy(sc), cwd, file });
  }
  return out;
}

function checkMatrix(runs) {
  for (const x of runs) {
    t('GT-S-' + x.m.key.toUpperCase() + ' ' + x.m.key + ': exact stdout, exit 0, log ' + x.m.outcome + '/' + x.m.bucket, () => {
      const msg = failOpen(x.r);
      assert.strictEqual(x.r.stdout, x.m.stdout);
      assert.strictEqual(msg === null, x.m.stdout === '');
      const line = oneLog(x.sc, x.m.outcome);
      assert.deepStrictEqual([line.hook, line.event, line.bucket, line.tokens, line.window, line.window_source, line.error_class],
        ['context-pressure', 'Stop', x.m.bucket, x.m.tokens, x.m.win, x.m.src, null]);
    });
  }
  t('GT-TRANSCRIPT-UNCHANGED the transcript keeps its sha256 and mtime, the cwd tree keeps its snapshot', () => {
    for (const x of runs) {
      mustHaveRun(x.sc, x.r, x.m.key);
      assert.strictEqual(x.after.tr, x.before.tr, x.m.key + ' transcript');
      assert.strictEqual(x.after.cwd, x.before.cwd, x.m.key + ' cwd');
    }
  });
  t('GT-SPY-WRITES write-opens only below A1_HOOK_LOG_DIR (no file in the cwd, the transcript dir or the home)', () => {
    for (const x of runs) {
      mustHaveRun(x.sc, x.r, x.m.key);
      assert.ok(x.spy.some((e) => e.op === 'open' && e.write === true && e.path.startsWith(x.sc.logDir)), x.m.key + ': the spy saw no log write');
      assert.deepStrictEqual(writeOpensOutside(x.spy, x.sc.logDir), [], x.m.key);
    }
  });
  t('GT-NO-CONTEXT stdout is empty or exactly one systemMessage line: no additionalContext, no hookSpecificOutput, no text', () => {
    for (const x of runs) {
      mustHaveRun(x.sc, x.r, x.m.key);
      for (const word of ['additionalContext', 'hookSpecificOutput']) assert.ok(!x.r.stdout.includes(word));
    }
  });
  t('GT-SPY-NO-NET ok/warn/high/unknown runs: no fetch/WebSocket call, no module load besides fs, path and the two repo modules', () => {
    const allowed = new Set(['fs', 'path', 'os', 'node:fs', 'node:path', 'node:os', HOOK,
      '../_shared/lib/hook-runtime.cjs', '../_shared/lib/context-pressure.cjs']);
    for (const x of runs) {
      mustHaveRun(x.sc, x.r, x.m.key);
      assert.ok(x.spy.some((e) => e.op === 'load' && e.id === '../_shared/lib/context-pressure.cjs'), x.m.key + ': the spy did not see the hook load its lib');
      assert.deepStrictEqual(x.spy.filter((e) => e.op === 'net'), [], x.m.key + ' net');
      const extra = x.spy.filter((e) => e.op === 'load' && !allowed.has(e.id)).map((e) => e.id);
      assert.deepStrictEqual(extra, [], x.m.key + ' modules');
    }
  });
}

// ---------------------------------------------------------------- the same payloads in the other shapes
async function checkEvents() {
  const sc = scene('gt-event');
  const file = mkTranscript(path.join(sc.root, 'proj'), 's1.jsonl', 700000);
  const events = ['PreToolUse', 'UserPromptSubmit', 'SubagentStop', 'SessionEnd'];
  const runs = [];
  for (const event of events) {
    const one = scene('gt-ev-' + event);
    one.spyFile = mkTranscript(path.join(one.root, 'proj'), 's1.jsonl', 700000);
    runs.push({ event, sc: one, r: await hook(one, payloadText({ event, transcript: one.spyFile, window: WINDOW_1M }), { spy: true }) });
  }
  const stop = await hook(sc, payloadText({ transcript: file, window: WINDOW_1M }));
  t('GT-EVENT-SKIP PreToolUse, UserPromptSubmit, SubagentStop, SessionEnd: stdout empty, log skipped_event', () => {
    for (const x of runs) {
      failOpen(x.r);
      assert.strictEqual(x.r.stdout, '', x.event);
      const line = oneLog(x.sc, 'skipped_event');
      assert.deepStrictEqual([line.event, line.bucket, line.tokens], [x.event, null, null]);
    }
  });
  t('GT-SKIP-NO-OPEN a skipped event never opens, stats or reads the transcript path', () => {
    for (const x of runs) {
      mustHaveRun(x.sc, x.r, x.event);
      assert.ok(readSpy(x.sc).some((e) => e.op === 'load' && e.id === '../_shared/lib/context-pressure.cjs'), x.event + ': the spy did not run');
      const touched = readSpy(x.sc).filter((e) => e.path === x.sc.spyFile);
      assert.deepStrictEqual(touched, [], x.event);
    }
  });
  t('GT-EVENT-STOP the same 700k transcript on a Stop payload advises (high)', () => {
    assert.strictEqual(failOpen(stop) !== null, true);
    assert.strictEqual(stop.stdout, HIGH_700);
    oneLog(sc, 'advised');
  });
}

async function checkShapes() {
  const sc = scene('gt-shapes');
  const dir = path.join(sc.root, 'proj');
  const missing = await hook(sc, payloadText({ transcript: path.join(dir, 'none.jsonl'), window: WINDOW_1M }));
  t('GT-MISSING a transcript that does not exist yet: exit 0, empty stdout, log silent/unknown', () => {
    failOpen(missing);
    assert.strictEqual(missing.stdout, '');
    const line = oneLog(sc, 'silent');
    assert.deepStrictEqual([line.bucket, line.tokens, line.window_source], ['unknown', null, null]);
  });
  const sc2 = scene('gt-side');
  const side = mkTranscript(path.join(sc2.root, 'proj'), 's1.jsonl', 150000, [{ rec: rec.assistant({ id: 'sd', sidechain: true, input: 900000 }) }]);
  const r2 = await hook(sc2, payloadText({ transcript: side, window: WINDOW_1M }));
  t('GT-SIDECHAIN-E2E a later sidechain record at 900k does not raise the bucket', () => {
    failOpen(r2);
    assert.strictEqual(r2.stdout, '');
    const line = oneLog(sc2, 'silent');
    assert.deepStrictEqual([line.bucket, line.tokens], ['ok', 150000]);
  });
  const sc3 = scene('gt-active');
  const act = mkTranscript(path.join(sc3.root, 'proj'), 's1.jsonl', WARN_TOKENS);
  const r3 = await hook(sc3, payloadText({ transcript: act, window: WINDOW_1M, extra: { stop_hook_active: true } }));
  t('GT-STOP-ACTIVE stop_hook_active true: the same advisory, no blocking key', () => {
    failOpen(r3);
    assert.strictEqual(r3.stdout, WARN_LINE);
  });
}

async function checkRepeat() {
  const sc = scene('gt-repeat');
  const cwd = mkCwd(sc);
  const file = mkTranscript(path.join(sc.root, 'proj'), 's1.jsonl', WARN_TOKENS);
  const stdin = payloadText({ transcript: file, cwd, window: WINDOW_1M });
  const first = await hook(sc, stdin, { spy: true });
  const second = await hook(sc, stdin, { spy: true });
  t('GT-REPEAT two consecutive Stops at warn print the line twice and the gate keeps no per-session state', () => {
    assert.strictEqual(failOpen(first) !== null && failOpen(second) !== null, true);
    assert.strictEqual(first.stdout, WARN_LINE);
    assert.strictEqual(second.stdout, WARN_LINE);
    assert.strictEqual(readLog(sc.logDir).length, 2);
    assert.deepStrictEqual(writeOpensOutside(readSpy(sc), sc.logDir), []);
    assert.deepStrictEqual(fs.readdirSync(sc.logDir), ['hook-log.jsonl']);
    assert.deepStrictEqual(fs.readdirSync(sc.home), []);
    assert.deepStrictEqual(fs.readdirSync(cwd).sort(), ['a.txt', 'sub']);
  });
}

// ---------------------------------------------------------------- static scans (FR-009, SC-005)
const BUILTINS = new Set(['fs', 'path', 'os', 'node:fs', 'node:path', 'node:os']);
const FORBIDDEN_TOKENS = ['fetch(', 'WebSocket', 'import(', 'process.binding', 'process.dlopen', 'createRequire', 'eval(',
  'new Function', 'child_process', 'mainModule', 'module.require'];

// Full-line comments are skipped (the lib headers show a require example); a require after code on a line is scanned.
function requireArgs(rawSrc) {
  const src = rawSrc.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  const found = { literal: [], other: 0 };
  const re = /\brequire\b(\s*\()?/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const rest = src.slice(m.index + m[0].length);
    const lit = m[1] ? /^\s*(['"])([^'"\n]+)\1\s*\)/.exec(rest) : null;
    if (lit) found.literal.push(lit[2]); else found.other += 1;
  }
  return found;
}

t('GT-REQUIRE-SCAN every require argument is a string literal: fs, path, os (also node: forms) or one of the three repo files', () => {
  const abs = LIB_FILES.map((f) => path.join(ROOT, f));
  for (const f of LIB_FILES) {
    const file = path.join(ROOT, f);
    const found = requireArgs(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(found.other, 0, f + ': require used other than require(<string literal>)');
    for (const lit of found.literal) {
      const ok = BUILTINS.has(lit) || (lit.startsWith('.') && abs.includes(path.resolve(path.dirname(file), lit)));
      assert.ok(ok, f + ' requires ' + lit);
    }
  }
  assert.ok(requireArgs(fs.readFileSync(HOOK, 'utf8')).literal.length >= 2, 'the entry requires the two libs');
});

// A literal text scan only: it misses a token built at run time. The fs spy of the matrix and attack runs (what the
// process really opens or writes) is the second layer that catches what this scan cannot.
t('GT-TOKEN-SCAN none of fetch(, WebSocket, import(, process.binding, process.dlopen, createRequire, eval(, new Function, child_process occurs', () => {
  for (const f of LIB_FILES) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const hits = FORBIDDEN_TOKENS.filter((tok) => src.includes(tok));
    assert.deepStrictEqual(hits, [], f);
  }
});

t('GT-ENTRY-THIN the entry is a thin wiring file (at most 40 lines) and names the id context-pressure', () => {
  const lines = fs.readFileSync(HOOK, 'utf8').split('\n').length;
  assert.ok(lines <= 40, 'lines ' + lines);
  assert.ok(fs.readFileSync(HOOK, 'utf8').includes("id: 'context-pressure'"));
});

// A clone without (or with broken) _shared/lib/: the requires of the entry must not throw. The copy sits in a scratch
// tree that has no _shared folder, so the real entry code runs and the first require fails.
t('GT-LIB-MISSING the entry copied without _shared/lib ends with exit 0, empty stderr and empty stdout', async () => {
  const sc = scene('nolib');
  const hooksDir = path.join(sc.root, 'clone', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const copy = path.join(hooksDir, 'context-pressure-hook.cjs');
  fs.copyFileSync(HOOK, copy);
  assert.ok(!fs.existsSync(path.join(sc.root, 'clone', '_shared')), 'the scratch clone has a _shared folder');
  const file = mkTranscript(path.join(sc.root, 'proj'), 't.jsonl', WARN_TOKENS);
  const r = await runProc({ entry: copy, stdin: payloadText({ transcript: file, window: WINDOW_1M }), env: sc.env });
  assert.strictEqual(failOpen(r), null);
  assert.strictEqual(r.stdout, '');
  assert.deepStrictEqual(fs.existsSync(sc.logDir) ? fs.readdirSync(sc.logDir) : [], []);
});

// ---------------------------------------------------------------- registry (FR-017)
t('GT-REGISTRY-ROW exactly one context-pressure row with the fixed cells', () => {
  const text = fs.readFileSync(path.join(ROOT, '_shared', 'gates-registry.md'), 'utf8');
  const rows = text.split('\n').filter((l) => l.startsWith('| `context-pressure` |'));
  assert.strictEqual(rows.length, 1, 'rows ' + rows.length);
  const c = rows[0].split('|').map((s) => s.trim());
  assert.strictEqual(c[2], 'runtime hook (Stop, opt-in)');
  assert.deepStrictEqual([c[3], c[4], c[6]], ['deterministic', 'cheap', 'warning']);
  assert.ok(c[5].includes('`hooks/context-pressure-hook.cjs`') && c[5].includes('`_shared/lib/context-pressure.cjs`'), c[5]);
  assert.strictEqual(c[c.length - 2], 'none');
  assert.ok(c[7].includes('hooks/hooks.json') && c[7].includes('Enforcement point: the hook itself'), 'notes');
});

t('GT-GATES-LINT a1-tools gates lint exits 0 with findings []', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, '_shared', 'a1-tools.cjs'), 'gates', 'lint'],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  const result = JSON.parse(out);
  assert.deepStrictEqual(result.findings, []);
  const table = fs.readFileSync(path.join(ROOT, '_shared', 'gates-registry.md'), 'utf8').split('\n').filter((l) => l.startsWith('| `'));
  assert.ok(table.some((l) => l.startsWith('| `context-pressure` |')), 'the lint ran without the context-pressure row');
  assert.strictEqual(result.rows, table.length, 'lint rows ' + result.rows + ' vs table rows ' + table.length);
});

// ---------------------------------------------------------------- canary (SC-002)
const PREFILL_GAP_LINES = 2;
const HOOK_ID = 'context-pressure';
const LOG_NAMES = ['hook-log.jsonl.1', 'hook-log.jsonl'];

// The hook lines of the log and of the .1 file, oldest first (the prefill lines carry another hook id).
function hookLines(logDir) {
  return LOG_NAMES.map((n) => readLog(logDir, n).filter((l) => l.hook === HOOK_ID));
}

function countIn(hay, needle) { return hay.split(needle).length - 1; }

function prefillLog(logDir) {
  fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(logDir, 0o700);
  const base = { v: 1, ts: '2026-01-01T00:00:00.000Z', hook: '', event: 'Stop', outcome: 'silent', bucket: null, tokens: null, window: null, window_source: null, duration_ms: 1, error_class: null };
  const lineLen = 256;
  const pad = lineLen - JSON.stringify(Object.assign({}, base, { hook: '' })).length - 1;
  const line = JSON.stringify(Object.assign({}, base, { hook: 'p'.repeat(pad) })) + '\n';
  assert.strictEqual(line.length, lineLen);
  const file = path.join(logDir, 'hook-log.jsonl');
  // 1 MiB minus two lines: the early canary runs append to this file, a later run finds it full and rotates it into
  // .1, so the early hook lines (with whatever they logged) end up in .1 and the .1 scan can really fail.
  fs.writeFileSync(file, line.repeat(MIB / lineLen - PREFILL_GAP_LINES), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function canaryTranscript(sc, tokens, tag) {
  const dir = path.join(sc.root, 'proj-' + CANARY);
  const extra = [{ rec: rec.user(CANARY + ' prompt') }, { rec: rec.assistant({ id: 'c1', text: CANARY, input: 5 }) },
    { rec: rec.toolUse({ command: CANARY }) }, { rec: rec.toolResult(CANARY) }];
  return mkTranscript(dir, CANARY + '-' + tag + '.jsonl', tokens, tokens === null ? [] : extra.concat([usageParts(tokens, 'c-last')]));
}

async function runCanary() {
  const sc = scene('can');
  const cwd = path.join(sc.root, 'cwd-' + CANARY);
  fs.mkdirSync(cwd);
  prefillLog(sc.logDir);
  const runs = [];
  const buckets = [['ok', 150000], ['warn', WARN_TOKENS], ['high', 650000], ['unknown', null]];
  for (const [name, tokens] of buckets) {
    const file = canaryTranscript(sc, tokens, name);
    const extra = { prompt: CANARY, last_assistant_message: CANARY };
    runs.push({ name, file, r: await hook(sc, payloadText({ transcript: file, cwd, window: WINDOW_1M, extra }), {}) });
  }
  const file = canaryTranscript(sc, WARN_TOKENS, 'event');
  const odd = await hook(sc, payloadText({ event: 'Stop' + CANARY, transcript: file, cwd, window: WINDOW_1M }), {});
  runs.push({ name: 'event-variant', file, r: odd });
  return { sc, cwd, runs };
}

function leaks(world, needle) {
  const logs = ['hook-log.jsonl', 'hook-log.jsonl.1'].map((n) => fs.readFileSync(path.join(world.sc.logDir, n), 'utf8'));
  const outs = world.runs.map((x) => x.r.stdout + x.r.stderr);
  return { log: logs.reduce((s, x) => s + countIn(x, needle), 0), streams: outs.reduce((s, x) => s + countIn(x, needle), 0) };
}

async function checkCanary() {
  const world = await runCanary();
  const lines = () => hookLines(world.sc.logDir).flat();
  t('CAN-RUNS the five runs exit 0 with empty stderr; early hook lines were rotated into .1, later ones are in the log', () => {
    for (const x of world.runs) failOpen(x.r);
    const [old, cur] = hookLines(world.sc.logDir);
    assert.ok(old.length >= 1, 'the .1 file holds no ' + HOOK_ID + ' line');
    assert.ok(cur.length >= 1, 'the log holds no ' + HOOK_ID + ' line');
    assert.strictEqual(lines().length, 5);
    assert.deepStrictEqual(lines().map((l) => l.bucket), ['ok', 'warn', 'high', 'unknown', null]);
  });
  t('CAN-CANARY the canary string occurs 0 times in the log, the .1 file, stdout and stderr', () => {
    const old = fs.readFileSync(path.join(world.sc.logDir, 'hook-log.jsonl.1'), 'utf8');
    assert.ok(old.includes('"hook":"' + HOOK_ID + '"'), 'the .1 file holds no ' + HOOK_ID + ' line');
    assert.strictEqual(countIn(old, CANARY), 0, 'canary in .1');
    assert.deepStrictEqual(leaks(world, CANARY), { log: 0, streams: 0 });
  });
  t('CAN-PATH no transcript path occurs in the log, stdout or stderr', () => {
    for (const x of world.runs) assert.deepStrictEqual(leaks(world, x.file), { log: 0, streams: 0 }, x.name);
  });
  t('CAN-CWD the cwd occurs 0 times in the log, stdout or stderr', () => {
    assert.deepStrictEqual(leaks(world, world.cwd), { log: 0, streams: 0 });
  });
  t('CAN-KEYS every log line has exactly the 11 log keys and the event variant is logged as other', () => {
    for (const l of lines()) assert.deepStrictEqual(Object.keys(l), RT.LOG_KEYS.slice());
    const last = lines()[4];
    assert.deepStrictEqual([last.event, last.outcome], ['other', 'skipped_event']);
  });
}

// ---------------------------------------------------------------- time (SC-003)
function bigTranscript(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'big.jsonl');
  const last = { rec: rec.assistant({ id: 'big-last', input: 10, cacheCreate: 20, cacheRead: WARN_TOKENS - 30 }) };
  const len = Buffer.byteLength(JSON.stringify(last.rec) + '\n');
  const first = { rec: rec.user('hello') };
  const w = writeTranscript(file, [first, { padTo: BIG_BYTES - BIG_TAIL_BYTES - len }, last, { padTo: BIG_BYTES }]);
  assert.strictEqual(w.bytes, BIG_BYTES);
  return { file, genMs: w.ms };
}

async function checkTime() {
  const sc = scene('time');
  const big = bigTranscript(path.join(sc.root, 'proj'));
  const runs = [];
  for (let i = 0; i < 5; i += 1) runs.push(await hook(sc, payloadText({ transcript: big.file, window: WINDOW_1M }), {}));
  t('TIME-100MB 5 runs on a 100 MB transcript (last record 512 KB before the end): each below 1000 ms, outcome advised, duration_ms below 1000', () => {
    const lines = readLog(sc.logDir);
    assert.strictEqual(lines.length, 5);
    runs.forEach((r, i) => {
      assert.strictEqual(failOpen(r) !== null, true, 'run ' + i);
      assert.strictEqual(r.stdout, WARN_LINE);
      assert.ok(r.ms < 1000, 'run ' + i + ' took ' + r.ms + ' ms');
      assert.strictEqual(lines[i].outcome, 'advised');
      assert.ok(lines[i].duration_ms < 1000, 'duration_ms ' + lines[i].duration_ms);
    });
    console.log('INFO  TIME-100MB generation ' + big.genMs + ' ms; wall ms ' + runs.map((r) => r.ms).join(',') + '; logged duration_ms ' + lines.map((l) => l.duration_ms).join(','));
  });
  const sc2 = scene('time-open');
  const open = await hook(sc2, '', { proc: { keepStdinOpen: true, killAfterMs: 4000 } });
  t('TIME-OPEN stdin never closed: exit 0 with empty stdout within 1500 ms, log timeout', () => {
    failOpen(open);
    assert.strictEqual(open.stdout, '');
    assert.ok(open.ms <= 1500, 'took ' + open.ms + ' ms');
    oneLog(sc2, 'timeout');
  });
}

(async () => {
  checkMatrix(await runMatrix());
  await checkEvents();
  await checkShapes();
  await checkRepeat();
  await checkCanary();
  await checkTime();
  summary();
})();
