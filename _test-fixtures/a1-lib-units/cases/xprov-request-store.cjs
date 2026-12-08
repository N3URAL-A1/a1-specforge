'use strict';

// xprov-request-store.cjs — the `requested-*` run dirs: name scheme, marker shape, write, read and list (spec 038 Wave 3, FR-008).
// HOME is the suite's temp home; the owner-home module of the tree copy is the fixture resolver. Expectations are literals.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { check, eq, done } = require('../lib.cjs');

const S = require(path.join(process.argv[2], 'xprov-request-store.cjs'));
if (!process.argv[3] || !os.homedir().startsWith(process.argv[3])) { check('S0 HOME is the suite temp home', false, os.homedir()); done(); process.exit(1); }

check('S1 the store exports its functions', ['newDirName', 'write', 'read', 'list', 'validMarker', 'targetOf'].every((n) => typeof S[n] === 'function'), Object.keys(S).join(','));
if (typeof S.write !== 'function') { done(); process.exit(1); }

const hex = (c) => c.repeat(64);
const planMarker = { version: 1, kind: 'owner_requested', question_hash: hex('a'), tool_use_id: 'toolu_1', session_id: 'sess_1', answered_at: '2026-12-08T10:00:00.000Z', claimed_at: '2026-12-08T10:00:05.000Z',
  gate: 'plan-review-xprov', phase: 'p1', plan_sha256: hex('b'), head: 'c'.repeat(40), repo: '/srv/repo/.git', audit: hex('d') };
const designMarker = { ...planMarker, gate: 'design-review-xprov', plan_sha256: undefined, doc: 'docs/adr/a.md', doc_body_sha256: hex('e') };
delete designMarker.plan_sha256;

check('S2 names are requested-<ms>-<12 hex>', /^requested-\d{10,}-[0-9a-f]{12}$/.test(S.newDirName()), S.newDirName());
check('S3 two names differ', S.newDirName() !== S.newDirName());
check('S4 a plan marker is valid', S.validMarker(planMarker) === true);
check('S5 a design marker is valid', S.validMarker(designMarker) === true);
const bad = (name, m) => check(`S6 ${name} is invalid`, S.validMarker(m) === false);
bad('another kind', { ...planMarker, kind: 'owner_declined' });
bad('an unknown gate', { ...planMarker, gate: 'pr-diff-xprov' });
bad('a short audit sha', { ...planMarker, audit: 'abc' });
bad('a plan marker without plan_sha256', { ...planMarker, plan_sha256: undefined });
bad('a plan marker that names a doc', { ...planMarker, doc: 'docs/adr/a.md' });
bad('a design marker without doc_body_sha256', { ...designMarker, doc_body_sha256: undefined });
bad('a missing question hash', { ...planMarker, question_hash: undefined });
bad('an empty repo', { ...planMarker, repo: '' });
bad('a non-object', 'x');
bad('version 2', { ...planMarker, version: 2 });

const root = path.join(os.homedir(), 'work', 'myrepo');
fs.mkdirSync(root, { recursive: true });
eq('S7 list of an absent artifacts dir is empty', [...S.list(root)], []);
const w1 = S.write(root, planMarker);
check('S8 write returns dir and file', w1.file.endsWith(`${path.sep}a1-requested.json`) && path.basename(w1.dir).startsWith('requested-'), JSON.stringify(w1));
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
eq('S9 modes: dir 700, file 600', [mode(w1.dir), mode(w1.file)], ['700', '600']);
eq('S10 read returns the marker', S.read(w1.file, root), planMarker);
eq('S11 targetOf a plan marker', S.targetOf(planMarker), { gate: 'plan-review-xprov', sha: hex('b'), doc: undefined });
eq('S12 targetOf a design marker', S.targetOf(designMarker), { gate: 'design-review-xprov', sha: hex('e'), doc: 'docs/adr/a.md' });
const w2 = S.write(root, designMarker);
eq('S13 list shows both dirs with their markers', S.list(root).map((e) => e.marker && e.marker.gate).sort(), ['design-review-xprov', 'plan-review-xprov']);

// a forged dir: invalid marker content still counts as a request dir (stickiness reads dirs, not markers)
const forged = path.join(path.dirname(w1.dir), 'requested-1-aaaaaaaaaaaa');
fs.mkdirSync(forged, { mode: 0o700 });
fs.writeFileSync(path.join(forged, 'a1-requested.json'), '{"not":"a marker"}\n', { mode: 0o600 });
const l = S.list(root);
eq('S14 a forged dir is listed with marker null', l.filter((e) => e.marker === null).map((e) => path.basename(e.dir)), ['requested-1-aaaaaaaaaaaa']);
fs.mkdirSync(path.join(path.dirname(w1.dir), 'requested-2-bbbbbbbbbbbb'), { mode: 0o700 });
check('S15 an empty requested-* dir is listed too', S.list(root).some((e) => path.basename(e.dir) === 'requested-2-bbbbbbbbbbbb' && e.marker === null));
fs.mkdirSync(path.join(path.dirname(w1.dir), 'declined-1-cccccccccccc'), { mode: 0o700 });
fs.mkdirSync(path.join(path.dirname(w1.dir), 'claudex-1'), { mode: 0o700 });
eq('S16 only requested-* dirs are listed (4 now)', S.list(root).length, 4);

// a symlinked marker file is never read; a marker outside the artifacts dir is never read
const link = path.join(path.dirname(w1.dir), 'requested-3-dddddddddddd');
fs.mkdirSync(link, { mode: 0o700 });
fs.symlinkSync(w1.file, path.join(link, 'a1-requested.json'));
eq('S17 a symlinked marker file reads as null', S.read(path.join(link, 'a1-requested.json'), root), null);
const outside = path.join(os.homedir(), 'outside.json');
fs.writeFileSync(outside, JSON.stringify(planMarker));
eq('S18 a marker file outside the artifacts dir reads as null', S.read(outside, root), null);
eq('S19 read of a missing file is null', S.read(path.join(w1.dir, 'nope.json'), root), null);
let code = null; try { S.write(root, { ...planMarker, audit: 'x' }); } catch (e) { code = e.code; }
eq('S20 write of an invalid marker is a typed error', code, 'A1_INPUT');
check('S21 write never reuses a dir (wx): the second write has another dir', w1.dir !== w2.dir);
check('S22 write result is frozen', Object.isFrozen(w1) && Object.isFrozen(S.list(root)));
done();
