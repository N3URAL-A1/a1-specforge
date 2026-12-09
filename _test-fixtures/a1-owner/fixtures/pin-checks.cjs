'use strict';
// owner pin tests (spec 040 FR-012/FR-014, wave 3): the pin file is written only inside Oskar's process tree.
const { assert, t, done, scene, lib, modeOf, fs, path } = require('./test-lib.cjs');
const O = require('./orch-lib.cjs');

const S = lib('owner-store.cjs');
const NOW = '2026-12-09T10:05:00.000Z';
const first = (r) => r.out.trim().split('\n')[0];
const workOf = (dir) => path.dirname(dir);

t('inside the pane tree: pin writes pin.json (0600) with the id, the time and the lineage', () => {
  const { dir } = scene('pn1');
  const [r] = O.inPane(workOf(dir), [['pin', 'oskar-7f3a9c']], { A1_OWNER_NOW: NOW });
  assert.strictEqual(r.rc, 0, r.out);
  const p = S.readPin();
  assert.ok(p.ok, JSON.stringify(p));
  assert.strictEqual(p.record.version, 1);
  assert.strictEqual(p.record.oskar_id, 'oskar-7f3a9c');
  assert.strictEqual(p.record.pinned, NOW);
  assert.ok(Number.isInteger(p.record.lineage.pane_pid) && Number.isInteger(p.record.lineage.cli_pid));
  assert.strictEqual(modeOf(path.join(dir, 'pin.json')), 0o600);
});

t('the pin binds the pane: pane_pid equals the lineage pane and pane_start is its /proc start time (field 22)', () => {
  const { dir } = scene('pn1b');
  const proc = lib('owner-proctree.cjs');
  const [r] = O.inPane(workOf(dir), [['pin', 'oskar-bound']]);
  assert.strictEqual(r.rc, 0, r.out);
  const rec = S.readPin().record;
  assert.ok(Number.isInteger(rec.pane_pid) && rec.pane_pid > 1, JSON.stringify(rec));
  assert.strictEqual(rec.pane_pid, rec.lineage.pane_pid);
  assert.ok(Number.isInteger(rec.pane_start) && rec.pane_start > 0, JSON.stringify(rec));
  const pane = Number(O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').trim().split('\n')[0]);
  assert.strictEqual(rec.pane_pid, pane);
  assert.strictEqual(rec.pane_start, proc.readStartTime(pane));
});

t('start time parsing: field 22 after the last ")", also for a command name with ")" and spaces', () => {
  const proc = lib('owner-proctree.cjs');
  const tail = (n) => Array.from({ length: n }, (_v, i) => String(100 + i)).join(' ');
  // after ")": field 3 (state) ... field 22 is the 20th value; here the values are S, then 100.. so index 19 is 118 + 1
  const fields = ['S', ...Array.from({ length: 19 }, (_v, i) => String(i + 1))];
  fields[19] = '987654';
  assert.strictEqual(proc.parseStartTime(`42 (we ird) na)me) ${fields.join(' ')} ${tail(3)}`), 987654);
  assert.strictEqual(proc.parseStartTime('42 (x) S 1 2'), null);
  assert.strictEqual(proc.parseStartTime('no paren'), null);
  assert.strictEqual(proc.parseStartTime(`1 (x) ${fields.slice(0, 19).join(' ')} abc`), null);
  assert.strictEqual(proc.parseStartTime(undefined), null);
});

t('a second pin replaces the first (an Oskar restart pins a new id)', () => {
  const { dir } = scene('pn2');
  const res = O.inPane(workOf(dir), [['pin', 'oskar-1'], ['pin', 'oskar-2']]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0]);
  assert.strictEqual(S.readPin().record.oskar_id, 'oskar-2');
});

t('outside the pane tree: exit 5 not_oskar and no pin file', () => {
  const { dir } = scene('pn3');
  const r = O.outside(['pin', 'oskar-forged']);
  assert.strictEqual(r.rc, 5, r.out);
  assert.strictEqual(first(r), 'not_oskar');
  assert.strictEqual(S.readPin().ok, false);
  assert.ok(!fs.existsSync(path.join(dir, 'pin.json')));
  assert.ok(O.auditLines(dir).some((l) => l.event === 'refusal' && l.reason === 'not_oskar'));
});

t('outside the tree an existing pin stays untouched', () => {
  scene('pn4');
  assert.ok(S.writePin({ version: 1, oskar_id: 'oskar-real' }).ok);
  const r = O.outside(['pin', 'oskar-forged']);
  assert.strictEqual(r.rc, 5, r.out);
  assert.strictEqual(S.readPin().record.oskar_id, 'oskar-real');
});

t('refused ids: empty, spaces, control characters, too long, secret-shaped', () => {
  const { dir } = scene('pn5');
  const bads = ['', 'two words', 'a\nb', 'tab\there', 'x'.repeat(129), '-leading', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'];
  const res = O.inPane(workOf(dir), bads.map((b) => ['pin', b]));
  res.forEach((r, i) => { assert.strictEqual(r.rc, 1, `${JSON.stringify(bads[i])}: ${r.rc} ${r.out}`); assert.strictEqual(first(r), 'bad_id'); });
  assert.strictEqual(S.readPin().ok, false);
});

t('usage errors exit 2: no id, two ids, a flag', () => {
  const { dir } = scene('pn6');
  const res = O.inPane(workOf(dir), [['pin'], ['pin', 'a', 'b'], ['pin', '--id', 'a']]);
  res.forEach((r, i) => assert.strictEqual(r.rc, 2, `${i}: ${r.rc} ${r.out}`));
  assert.strictEqual(S.readPin().ok, false);
});

t('a successful pin writes one audit line (event pin, ok); the id itself is not in the log; a refusal is a refusal line', () => {
  const { dir } = scene('pn7');
  const res = O.inPane(workOf(dir), [['pin', 'oskar-secretish-id'], ['pin', 'two words']]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 1]);
  const log = O.auditLines(dir);
  assert.deepStrictEqual(log.map((l) => `${l.event}:${l.reason}`), ['pin:ok', 'refusal:bad_id']);
  assert.strictEqual(log[0].qid, null);
  assert.ok(!fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8').includes('oskar-secretish-id'));
});

process.on('exit', O.cleanup);
done();
