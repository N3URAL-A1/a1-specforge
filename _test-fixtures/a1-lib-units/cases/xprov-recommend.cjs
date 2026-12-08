'use strict';

// xprov-recommend.cjs — `signalsOf` and `recommend` input checks (spec 038 Wave 1, FR-012).
// Expectations are literals, never values taken from the module.

const path = require('path');
const { check, eq, done } = require('../lib.cjs');

const R = require(path.join(process.argv[2], 'xprov-recommend.cjs'));

check('R1 signalsOf and recommend are exported', typeof R.signalsOf === 'function' && typeof R.recommend === 'function', typeof R.signalsOf);
if (typeof R.signalsOf !== 'function') { done(); process.exit(1); }

const waves = (n) => Array.from({ length: n }, (_, i) => `## Wave ${i + 1} — w\n`).join('\n');

eq('R2 empty plan: no signal', [...R.signalsOf('# PLAN\n', undefined, undefined)], []);
eq('R3 a named ADR sets architecture_doc', [...R.signalsOf('`docs/adr/a.md`', undefined, undefined)], ['architecture_doc']);
eq('R4 a named architecture doc sets architecture_doc', [...R.signalsOf('`docs/architecture/x/y.md`', undefined, undefined)], ['architecture_doc']);
eq('R5 --doc not named in PLAN.md: unset', [...R.signalsOf('`docs/adr/a.md`', 'docs/adr/b.md', undefined)], []);
eq('R6 --doc named in PLAN.md: set', [...R.signalsOf('`./docs/adr/a.md`', 'docs/adr/a.md', undefined)], ['architecture_doc']);
eq('R7 a named non-design file with --doc: unset', [...R.signalsOf('`docs/notes.md`', 'docs/notes.md', undefined)], []);
eq('R8 spec size L sets size_l', [...R.signalsOf('x', undefined, 'L')], ['size_l']);
eq('R9 spec size M/S/unknown: unset', [...R.signalsOf('x', undefined, 'M'), ...R.signalsOf('x', undefined, 'S')], []);
eq('R10 5 waves: unset', [...R.signalsOf(waves(5), undefined, undefined)], []);
eq('R11 6 waves: waves_ge_6', [...R.signalsOf(waves(6), undefined, undefined)], ['waves_ge_6']);
eq('R12 a named auth file: security_surface', [...R.signalsOf('`src/auth.js`', undefined, undefined)], ['security_surface']);
eq('R13 --doc path joins the security list', [...R.signalsOf('x', 'src/login/form.js', undefined)], ['security_surface']);
eq('R14 signals are sorted and frozen', [[...R.signalsOf(`${waves(6)}\`src/auth.js\``, undefined, 'L')], Object.isFrozen(R.signalsOf('x', undefined, 'L'))], [['security_surface', 'size_l', 'waves_ge_6'], true]);

const throws = (f) => { try { f(); return null; } catch (e) { return e.code; } };
eq('R15 a bad spec size is a typed input error', throws(() => R.recommend({ root: '/nonexistent', phase: 'p', specSize: 'XL' })), 'A1_INPUT');
eq('R16 an absolute --doc is a typed input error', throws(() => R.recommend({ root: '/nonexistent', phase: 'p', doc: '/etc/passwd' })), 'A1_INPUT');
eq('R17 a .. --doc is a typed input error', throws(() => R.recommend({ root: '/nonexistent', phase: 'p', doc: 'docs/../x.md' })), 'A1_INPUT');
eq('R18 a missing PLAN.md is a typed input error', throws(() => R.recommend({ root: '/nonexistent', phase: 'p' })), 'A1_INPUT');
done();
