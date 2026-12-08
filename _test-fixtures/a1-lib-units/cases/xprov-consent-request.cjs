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
  phase: 'p1', gate: 'plan-review-xprov', doc: undefined, planSha: 'a'.repeat(64), docSha: undefined, specSize: undefined,
  recommendation: { recommend: 'ja', signals: ['size_l', 'waves_ge_6'] } } };
const text = R.buildText(ctx);
check('Q12 buildText prints the fixed lines in order, once each', ['\nPfad: /srv/repo', '\nPhase: p1', '\nGate: plan-review-xprov', '\nSpec-Größe: unbekannt'].every((s, i, a) => text.split(s).length === 2 && (i === 0 || text.indexOf(s) > text.indexOf(a[i - 1]))), text);
check('Q13 buildText names the target sha256 and the recommendation with its signals', text.includes('a'.repeat(64)) && text.includes('Empfehlung: ja (Signale: size_l, waves_ge_6)'), text);
check('Q14 buildText ends the ja/nein explanation with the Claude-only sentence', /Ein Nein oder keine Antwort heisst: nur die Claude-Prüfung/.test(text), text);
const noSignal = R.buildText({ ...ctx, request: { ...ctx.request, recommendation: { recommend: 'nein', signals: [] } } });
check('Q15 no signal: "Empfehlung: nein (keine Signale)"', noSignal.includes('Empfehlung: nein (keine Signale)'), noSignal);
eq('Q16 buildText is pure: same context, same bytes', R.buildText(ctx), text);

const throws = (f) => { try { f(); return null; } catch (e) { return e.code; } };
eq('Q17 buildFor without --phase is a typed input error', throws(() => R.buildFor({ root: '/nonexistent', phase: undefined })), 'A1_INPUT');
eq('Q18 buildFor with a bad spec size is a typed input error', throws(() => R.buildFor({ root: '/nonexistent', phase: 'p', specSize: 'XL' })), 'A1_INPUT');
eq('Q19 cwdMatches is false for a path that is no repository', R.cwdMatches('/nonexistent/dir', '/tmp/x/.git'), false);
eq('Q20 cwdMatches is false for a non-string cwd', R.cwdMatches(undefined, '/tmp/x/.git'), false);
done();
