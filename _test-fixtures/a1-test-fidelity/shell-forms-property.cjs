'use strict';

// Property check for spec 055 review round 1 (SC-002: zero finding -> no-finding transitions; every new recognition fails closed).
// A list of tricky shell inputs, each run through the project's own testNotInCi at the known repo root and under a dynamic
// working-directory, with the fixture tests/a.test.ts, other/b.test.ts.
//   node shell-forms-property.cjs <newLib> <workDir> [oldLib]
// Without oldLib: every cell must be a finding, except the cells in HIT_OK (a legitimate hit that the old lib also gave).
// With oldLib (a `git archive origin/main _shared/lib` copy): additionally no cell may go from finding (old) to no finding (new);
// the cells that go the other way are printed and must equal FR002_SHIFTS (the group `cd` that persists, spec 055 FR-002).
// Output: one `PASS|FAIL <label>` line per check. Creates directories and files below workDir only and never deletes anything.

const path = require('path');
const { writeCell, outcomeOf, report, WD, A, B } = require('./shell-forms.cjs');

const FILES = [A, B];
const TEST_PKG = (body) => `{"scripts":{"test":${JSON.stringify(body)}}}\n`;
const I = (id, run, pkg) => ({ id, run, pkg });

const INPUTS = [
  I('case-in-sub', '(cd other; case "$X" in a) ;; esac; npx vitest run)'),
  I('quote-semicolon', '(cd other; echo "x; ) y"; npx vitest run)'),
  I('bash-c-quote', '(cd other; bash -c "echo 1; ) x"; npx vitest run)'),
  I('quote-pipe', '(cd other; echo "a | ) b" && npx vitest run)'),
  I('heredoc-lines', '(\ncd other\ncat <<EOF\n)\nEOF\nnpx vitest run\n)'),
  I('multiline-string', '(\ncd other\necho "a\n)\nb"\nnpx vitest run\n)'),
  I('script-case', 'npm test', TEST_PKG('(cd other; case x in a) ;; esac; vitest run)')),
  I('case-in-group', '{ cd other; case "$X" in a) ;; esac; npx vitest run; }'),
  I('case-in-sub-spaced', '( cd other; case "$X" in a) ;; esac; npx vitest run )'),
  I('group-quote-brace', '{ cd other; echo "x; } y"; npx vitest run; }'),
  I('nested-sub-group-case', '( { cd other; case x in a) ;; esac; npx vitest run; } )'),
  I('nested-heredoc-brace', '( {\ncd other\ncat <<EOF\n}\nEOF\nnpx vitest run\n} )'),
  I('case-in-inner-sub', '(cd other; (case x in a) ;; esac); npx vitest run)'),
  I('double-sub-quote', '((cd other; echo "x; ) y"); npx vitest run)'),
  I('single-quote-c', "(cd other; bash -c 'echo ) ; x'; npx vitest run)"),
  I('backtick-form', '(cd other; echo `echo ;) x`; npx vitest run)'),
  I('backtick-whole', '(cd other; echo `echo ) x`; npx vitest run)'),
  I('substitution-cut', '(cd other; echo $(echo ;) x); npx vitest run)'),
  I('case-arm-bare', 'case "$RUNNER" in\nvitest)\necho using vitest ;;\nesac'),
  I('cut-quote-arm', "echo 'a\nvitest)\n'"),
  I('bare-arm', 'vitest)'),
  I('trailing-space-closer', 'npx vitest run )'),
  I('trailing-arg-closer', 'npx vitest run tests/a.test.ts)'),
  I('npm-test-closer', 'npm run test )', TEST_PKG('vitest run')),
  I('stray-brace', '} npx vitest run'),
  I('double-closer', '( cd other; npx vitest run ) )'),
  I('bash-c-dashdash', 'bash -c -- "npx vitest run"'),
  I('bash-c-late-flag', 'bash -c -e "npx vitest run"'),
  I('time-sub-case', 'time ( cd other; case x in a) ;; esac; npx vitest run )'),
  I('if-then-sub-case', 'if true; then (cd other; case x in a) ;; esac; npx vitest run); fi'),
  I('for-do-sub-case', 'for d in other; do (cd $d; case x in a) ;; esac; npx vitest run); done'),
  I('group-then-sub-case', '{ cd other; } && (cd other; case x in a) ;; esac; npx vitest run)'),
  I('and-case-in-sub', '(cd other && case x in a) echo; esac; npx vitest run)'),
  I('heredoc-in-sub-one-line', '(cd other; cat <<EOF\n)\nEOF\nnpx vitest run)'),
  // FR-002: a group `cd` persists. These three are the documented no-finding -> finding shifts (old lib: the command ran at the root).
  I('group-cd-then', '{ cd other; } && npx vitest run'),
  I('group-cd-in', '{ cd other; npx vitest run; }'),
  I('sub-group-nested', '( { cd a; npx vitest run; } )'),
];

// Cells (`<id>|known|<file>`) where a hit is right: the old lib gave the hit too. Everything else must be a finding.
const HIT_OK = new Set([`group-cd-then|known|${B}`]);
// Cells that go from no finding (old) to a finding (new) on purpose, in input order. Two classes, both fail-closed (the safe direction):
//  - FR-002: a group `cd` persists, so the command after it no longer runs at the root (group-cd-then, group-cd-in, sub-group-nested, and the
//    group forms with a case pattern or a cut quote, whose old reading ran the command at the root);
//  - heredoc / multi-line string / `}` heredoc inside `( )`: the old lib saw a lone `cd other` and ran the command in `other`; a `)` there may be
//    heredoc text, so the new lib does not trust it and the run stays unresolved (bash would in fact run it in `other`).
const FR002_SHIFTS = [
  `heredoc-lines|known|${B}`, `multiline-string|known|${B}`,
  `case-in-group|known|${A}`, `case-in-group|known|${B}`, `group-quote-brace|known|${A}`, `group-quote-brace|known|${B}`,
  `nested-sub-group-case|known|${A}`, `nested-sub-group-case|known|${B}`, `nested-heredoc-brace|known|${B}`,
  `group-cd-then|known|${A}`, `group-cd-in|known|${A}`, `group-cd-in|known|${B}`, `sub-group-nested|known|${A}`, `sub-group-nested|known|${B}`,
];

const isHit = (o) => o.outcome === 'hit';

/** @returns {Object<string, {outcome: string, detail?: string}>} the outcome per `<id>|<known|dyn>|<file>` */
function measure(libDir, workDir) {
  const lib = require(path.join(libDir, 'fidelity-ci.cjs'));
  const out = {};
  for (const inp of INPUTS) {
    for (const kind of ['known', 'dyn']) {
      const dir = path.join(workDir, `${inp.id}-${kind}`);
      writeCell(dir, inp.run, kind === 'dyn' ? WD : '', FILES, inp.pkg);
      const findings = lib.testNotInCi({ projectRoot: dir, testFiles: FILES });
      for (const f of FILES) out[`${inp.id}|${kind}|${f}`] = outcomeOf(findings, f);
    }
  }
  return out;
}

function newChecks(now) {
  return Object.entries(now).map(([cell, o]) => {
    const want = HIT_OK.has(cell);
    return { ok: isHit(o) === want, text: `CI16p property ${cell} is ${want ? 'a hit' : 'a finding'} (got ${o.outcome})` };
  });
}

function oldNewChecks(now, then) {
  const cells = Object.keys(now);
  const lost = cells.filter((c) => !isHit(then[c]) && isHit(now[c]));
  const gained = cells.filter((c) => isHit(then[c]) && !isHit(now[c]));
  return [
    { ok: lost.length === 0, text: `CI16p property old/new: ${cells.length} cells, finding -> no finding: ${lost.length} ${lost.join(' ')}` },
    { ok: JSON.stringify(gained) === JSON.stringify(FR002_SHIFTS), text: `CI16p property old/new: no finding -> finding: ${gained.length} ${gained.join(' ')}` },
  ];
}

function main(argv) {
  const [newLib, work] = [path.resolve(argv[2]), path.resolve(argv[3])];
  const now = measure(newLib, work);
  const lines = newChecks(now);
  if (argv[4] !== undefined) lines.push(...oldNewChecks(now, measure(path.resolve(argv[4]), work)));
  return report(lines);
}

if (require.main === module) process.exit(main(process.argv));
module.exports = { INPUTS, HIT_OK, FR002_SHIFTS, measure };
