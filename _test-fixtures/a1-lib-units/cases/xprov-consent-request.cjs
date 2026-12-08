'use strict';

// xprov-consent-request.cjs — `scopeFromText`, `buildText`, `cwdMatches` and the buildFor input checks (spec 038 Wave 2, FR-006, FR-007, FR-028).
// Expectations are literals, never values taken from the module.

const path = require('path');
const { check, eq, done } = require('../lib.cjs');

const R = require(path.join(process.argv[2], 'xprov-consent-request.cjs'));

check('Q1 scopeFromText, buildText, buildFor, cwdMatches are exported', ['scopeFromText', 'buildText', 'buildFor', 'cwdMatches'].every((n) => typeof R[n] === 'function'), Object.keys(R).join(','));
if (typeof R.scopeFromText !== 'function') { done(); process.exit(1); }

const plan = (extra = '') => ['Frage', 'Pfad: /srv/repo', 'Phase: p1', 'Gate: plan-review-xprov', 'Spec-Größe: L', extra].filter(Boolean).join('\n');
const design = 'Pfad: /srv/repo\nPhase: p1\nGate: design-review-xprov\nDokument: docs/adr/a.md\nSpec-Größe: unbekannt';

eq('Q2 a plan question text is read back', R.scopeFromText(plan()), { path: '/srv/repo', phase: 'p1', gate: 'plan-review-xprov', doc: undefined, specSize: 'L' });
eq('Q3 a design question text is read back, unbekannt means no spec size', R.scopeFromText(design), { path: '/srv/repo', phase: 'p1', gate: 'design-review-xprov', doc: 'docs/adr/a.md', specSize: undefined });
eq('Q4 a missing Phase line is null', R.scopeFromText(plan().replace('Phase: p1\n', '')), null);
eq('Q5 a missing Gate line is null', R.scopeFromText(plan().replace('Gate: plan-review-xprov\n', '')), null);
eq('Q6 a missing Spec-Größe line is null', R.scopeFromText(plan().replace('Spec-Größe: L', '')), null);
eq('Q7 a design gate without a Dokument line is null', R.scopeFromText(design.replace('Dokument: docs/adr/a.md\n', '')), null);
eq('Q8 a plan gate WITH a Dokument line is null', R.scopeFromText(plan('Dokument: docs/adr/a.md')), null);
eq('Q9 an unknown gate is null', R.scopeFromText(plan().replace('plan-review-xprov', 'pr-diff-xprov')), null);
eq('Q10 an unknown spec size is null', R.scopeFromText(plan().replace('Spec-Größe: L', 'Spec-Größe: XL')), null);
eq('Q11 a missing Pfad line is null', R.scopeFromText(plan().replace('Pfad: /srv/repo\n', '')), null);

const ctx = { name: 'repo', path: '/srv/repo', origin: 'https://github.com/N3URAL-A1/x.git', classification: 'org', request: {
  phase: 'p1', gate: 'plan-review-xprov', doc: undefined, planSha: 'a'.repeat(64), docSha: undefined, specSize: undefined, planTitle: 'Plan title', planWaves: 3, targetBytes: 812,
  recommendation: { recommend: 'yes', signals: ['size_l', 'waves_ge_6'] } } };
const text = R.buildText(ctx);
check('Q12 buildText prints the fixed lines in order, once each', ['\nPfad: /srv/repo', '\nPhase: p1', '\nGate: plan-review-xprov', '\nSpec-Größe: unbekannt'].every((s, i, a) => text.split(s).length === 2 && (i === 0 || text.indexOf(s) > text.indexOf(a[i - 1]))), text);
check('Q13 buildText names the 12-character target sha256 prefix and the recommendation with its signals', text.includes('(sha256: ' + 'a'.repeat(12) + ')') && !text.includes('a'.repeat(13)) && text.includes('Empfehlung: ja (Signale: size_l, waves_ge_6)'), text);
check('Q14 buildText ends the ja/nein explanation with the Claude-only sentence', /Ein Nein oder keine Antwort heisst: nur die Claude-Prüfung/.test(text), text);
const noSignal = R.buildText({ ...ctx, request: { ...ctx.request, recommendation: { recommend: 'nein', signals: [] } } });
check('Q15 no signal: "Empfehlung: nein (keine Signale)"', noSignal.includes('Empfehlung: nein (keine Signale)'), noSignal);
eq('Q16 buildText is pure: same context, same bytes', R.buildText(ctx), text);

check('Q21 a plan text shows title, wave count and bytes (FR-030)', text.includes('\nTitel: Plan title\n') && text.includes('\nUmfang: 3 Waves, 812 Bytes\n'), text);
const longTitle = R.buildText({ ...ctx, request: { ...ctx.request, planTitle: 'T'.repeat(150) } });
check('Q22 a 150-character title is cut to 119 characters plus an ellipsis', longTitle.includes('\nTitel: ' + 'T'.repeat(119) + '…\n') && !longTitle.includes('T'.repeat(120)), longTitle);
const tabTitle = R.buildText({ ...ctx, request: { ...ctx.request, planTitle: 'A\tB\u202eC' } });
check('Q23 control and format characters of the title are cleaned', tabTitle.includes('\nTitel: A?B?C\n'), tabTitle);
const dtext = R.buildText({ ...ctx, request: { ...ctx.request, gate: 'design-review-xprov', doc: 'docs/adr/a.md', planSha: undefined, docSha: 'b'.repeat(64), targetBytes: 55 } });
check('Q24 a document text shows path, bytes and a 12-character prefix; no title line', dtext.includes('\nDokument: docs/adr/a.md\n') && dtext.includes('(doc_body_sha256: ' + 'b'.repeat(12) + ')') && !dtext.includes('b'.repeat(13)) && dtext.includes('\nUmfang: 55 Bytes\n') && !dtext.includes('\nTitel: '), dtext);
check('Q25 a text with a title that looks like a machine line keeps the machine lines unique', R.scopeFromText(R.buildText({ ...ctx, request: { ...ctx.request, planTitle: 'x\nPhase: evil' } })).phase === 'p1', '');

const throws = (f) => { try { f(); return null; } catch (e) { return e.code; } };
eq('Q17 buildFor without --phase is a typed input error', throws(() => R.buildFor({ root: '/nonexistent', phase: undefined })), 'A1_INPUT');
eq('Q18 buildFor with a bad spec size is a typed input error', throws(() => R.buildFor({ root: '/nonexistent', phase: 'p', specSize: 'XL' })), 'A1_INPUT');
eq('Q19 cwdMatches is false for a path that is no repository', R.cwdMatches('/nonexistent/dir', '/tmp/x/.git'), false);
eq('Q20 cwdMatches is false for a non-string cwd', R.cwdMatches(undefined, '/tmp/x/.git'), false);
done();
