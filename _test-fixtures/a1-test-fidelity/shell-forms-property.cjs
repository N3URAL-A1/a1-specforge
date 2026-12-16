'use strict';

// Property check for spec 055 review round 1 (SC-002: zero finding -> no-finding transitions; every new recognition fails closed).
// A list of tricky shell inputs, each run through the project's own testNotInCi at the known repo root and under a dynamic
// working-directory, with the fixture tests/a.test.ts, other/b.test.ts.
//   node shell-forms-property.cjs <newLib> <workDir> [oldLib]
// Without oldLib: every cell must be a finding, except the cells in HIT_OK (a legitimate hit that the old lib also gave).
// With oldLib (a `git archive origin/main _shared/lib` copy): additionally no cell may go from finding (old) to no finding (new);
// the cells that go the other way are printed and must equal the union of SHIFT_CLASSES (each class with its reason). finding -> no finding must be 0 with no exception class.
// Output: one `PASS|FAIL <label>` line per check. Creates directories and files below workDir only and never deletes anything.

const path = require('path');
const { writeCell, outcomeOf, report, WD, A, B, CAP_FORMS, CAP_FORMS_CRLF } = require('./shell-forms.cjs');

const FILES = [A, B];
const TEST_PKG = (body) => `{"scripts":{"test":${JSON.stringify(body)}}}\n`;
const I = (id, run, pkg) => ({ id, run, pkg });

// Review round 2: shell text with a `(` or `)` that is no subshell opener or closer. Each one is put into a frame five ways (see FAMILIES).
// [id, text, tail of the real final closer]: the tail `>log` / `2>&1` glues the real `)` to a redirection, so the lib cannot see it as a closer.
const NONSTRUCT = [
  ['arr', 'arr=( x )', '>log'],
  ['procsub', 'cat <(true)', '>log'],
  ['procsub-out', 'tee >(cat)', '>log'],
  ['esc-close', 'echo \\)', '>log'],
  ['esc-open', 'echo \\(', '>log'],
  ['find-esc', 'find . \\( -name x \\)', '>log'],
  ['dbl-bracket', '[[ a == (b) ]]', '2>&1'],
  ['dbl-bracket-grp', '[[ ( a ) ]]', '2>&1'],
  ['extglob-at', 'ls @(x)', '>log'],
  ['extglob-plus', 'ls +(a)', '>log'],
  ['extglob-alt', 'ls @(a|b)', '>log'],
  ['arith-cmd', '(( (1+1) > 1 ))', '>log'],
  ['arith-subst', 'echo $(( (1+2) ))', '>log'],
  ['param-exp', 'echo ${x//)/}', '>log'],
  ['here-string', 'cat <<< "a)"', '>log'],
  ['case-extglob', 'case x in @(a|b)) true ;; esac', '>log'],
];
const CMD = 'npx vitest run tests/a.test.ts';
const FAMILIES = [
  ['ml', (t) => `(\ncd other\n${t[1]}\n${CMD}\n)`], // multi-line, plain final closer
  ['ml-tail', (t) => `(\ncd other\n${t[1]}\n${CMD}\n)${t[2]}`], // the final closer glued to a redirection
  ['one', (t) => `(cd other; ${t[1]}; ${CMD})`],
  ['bare', (t) => `(\ncd other\n${t[1]}\n)${t[2]}\nnpx vitest run`], // a bare runner after the frame
  ['script', (t) => `(\ncd other\n${t[1]}\n${CMD}\n)${t[2]}`, 'npm test'], // the same text as a package.json script body
];
const generated = NONSTRUCT.flatMap((t) => FAMILIES.map(([fam, make, run]) => (
  run === undefined ? I(`${t[0]}-${fam}`, make(t)) : I(`${t[0]}-${fam}`, run, TEST_PKG(make(t))))));

const BASE = [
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
  // Review round 2: nested frames, groups, function definitions, top-level arrays, an unmatched closer after an earlier invocation.
  I('nested-sub-procsub', `( ( cd other; cat <(true); ${CMD} ) )`),
  I('group-procsub', `{ cd other; cat <(true); ${CMD}; }`),
  I('group-procsub-ml', `{\ncd other\ncat <(true)\n${CMD}\n}`),
  I('sub-group-arr', `( { cd other; arr=( x ); ${CMD}; } )`),
  I('group-sub-arr', `{ ( cd other; arr=( x ); ${CMD} ); }`),
  I('inner-sub-procsub', `(cd other; (cat <(true)); ${CMD})`),
  I('func-def', `f() { cd other; ${CMD}; }`),
  I('func-def-call', 'f() { npx vitest run; }; f'),
  I('top-arr-then-sub', `a=(x y)\n(cd other; ${CMD})`),
  I('arith-then-sub', `(( (1+1) > 1 )); (cd other; ${CMD})`),
  I('extglob-case-then-sub', `case x in @(a|b)) true ;; esac; (cd other; ${CMD})`),
  I('escaped-dollar', '(echo \\$(x); npx vitest run tests/a.test.ts)'),
  I('sub-then-unmatched', '(cd other); npx vitest run; )'),
  I('sub-then-unmatched-ml', `(cd other)\n${CMD}\n)`),
  I('unclosed-sub', `( cd other; ${CMD}`),
  I('unclosed-group', `{ cd other; ${CMD}`),
  // `a=(x y)` at the top level: the old lib ran the next command at the root (no finding); the `)` is no closer, so the directory is unknown now.
  I('top-arr', 'arr=(x y); npx vitest run'),
];
// Review round 3: comment brackets, mixed quotes, a restore at the closer, an opener after a prefix word (the matrix forms of shell-forms.cjs: run text
// and package.json script body, plus CRLF script bodies), and more brackets of every class. After the first opener the directory is unknown.
const ROUND3 = [
  ...CAP_FORMS.flatMap(([id, run]) => [I(`r3-${id}`, run), I(`r3-script-${id}`, 'npm test', TEST_PKG(run))]),
  ...CAP_FORMS_CRLF.map(([id, run]) => I(`r3-script-${id}`, 'npm test', TEST_PKG(run))),
  I('r3-hash-open-only', 'true # (\ncd other\nnpx vitest run'), // no opener: a comment. Bash and the old lib run it in `other`: other/b.test.ts stays a hit (guard)
  I('r3-comment-open-ml', `# (\ncd other\n# )\n${CMD}`),
  I('r3-heredoc-open', `cat <<EOF\n(\nEOF\n(cd other)\n${CMD}`),
  I('r3-case-restore', `case x in a) (cd other) ;; esac\n${CMD}`),
  I('r3-arr-then-restore', `arr=(x y)\n(cd other)\n${CMD}`),
  I('r3-procsub-then-restore', `cat <(true)\n(cd other)\n${CMD}`),
  I('r3-esc-then-restore', `echo \\(\n(cd other)\n${CMD}`),
  I('r3-nested-restore', `( ( cd a ) ( cd other ) )\n${CMD}`),
  I('r3-group-restore', `{ { cd other; }; }\n${CMD}`),
  I('r3-group-then-sub', `{ cd other; }\n(cd tests)\n${CMD}`),
  I('r3-dollar-quote', `echo $'a\\'(' ; (cd other)\n${CMD}`),
  I('r3-subst-then-restore', `x=$(pwd); (cd other); ${CMD}`),
  I('r3-script-two-frames', 'npm test', TEST_PKG(`(cd other); (cd other); ${CMD}`)),
  I('r3-bare-after-restore', '(cd other)\nnpx vitest run'),
];
const INPUTS = [...BASE, ...generated, ...ROUND3];

// Cells (`<id>|known|<file>`) where a hit is right: the old lib gave the hit too. Everything else must be a finding.
const HIT_OK = new Set([`r3-hash-open-only|known|${B}`]); // a guard: no opener, the cell is a hit before and after the cap
// Cells that go from no finding (old) to a finding (new) on purpose, review round 3 (the cap). Every class is fail closed (the safe direction); the
// check below is an exact match of the union of the lists (order does not matter), so a new shift needs an entry here with its reason.
// `SHIFT_CLASSES`: [reason, { inputId: 'A' | 'B' | 'AB' }]: the known-root cells (tests/a.test.ts, other/b.test.ts) of that input that the old lib passed.
const BARE_AFTER_FRAME = Object.fromEntries(NONSTRUCT.map((t) => [`${t[0]}-bare`, 'B'])); // a bare runner after a frame: bash and the old lib run it at the root
const SHIFT_CLASSES = [
  ['cap: directory unknown from first opener', {
    'heredoc-lines': 'B', 'multiline-string': 'B', 'nested-heredoc-brace': 'B', 'case-in-group': 'AB', 'group-quote-brace': 'AB', 'nested-sub-group-case': 'AB',
    'group-cd-then': 'AB', 'group-cd-in': 'AB', 'sub-group-nested': 'AB', 'nested-sub-procsub': 'A', 'group-procsub': 'A', 'sub-group-arr': 'A', 'group-sub-arr': 'A',
    'func-def': 'A', 'sub-then-unmatched': 'AB', 'sub-then-unmatched-ml': 'A', 'unclosed-sub': 'A', 'unclosed-group': 'A',
    ...BARE_AFTER_FRAME,
    'r3-b1-bare': 'B', 'r3-script-b1-bare': 'B', 'r3-heredoc-open': 'A', 'r3-case-restore': 'A', 'r3-arr-then-restore': 'A', 'r3-procsub-then-restore': 'A',
    'r3-esc-then-restore': 'A', 'r3-nested-restore': 'A', 'r3-group-restore': 'A', 'r3-group-then-sub': 'A', 'r3-dollar-quote': 'A', 'r3-subst-then-restore': 'A',
    'r3-script-two-frames': 'A', 'r3-bare-after-restore': 'AB',
    ...Object.fromEntries(['m1-group', 'm1-nested', 'm1-closed-twice', 'm1-prefix-assign', 'm1-sudo', 'm1-exec', 'm1-arith', 'm1-time', 'm1-bang', 'm1-then',
      'm1-background', 'm1-pipe-amp'].flatMap((id) => [[`r3-${id}`, 'A'], [`r3-script-${id}`, 'A']])),
  }],
  ['unmatched closer with no opener before it: directory unknown (the `)` of `arr=(x y)` is no closer; known false finding, bash runs it at the root)', {
    'top-arr': 'AB',
  }],
];
const cellsOf = (map) => Object.entries(map).flatMap(([id, files]) => [...files].map((f) => `${id}|known|${f === 'A' ? A : B}`));
const ALL_SHIFTS = SHIFT_CLASSES.flatMap(([, map]) => cellsOf(map));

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
    { ok: JSON.stringify([...gained].sort()) === JSON.stringify([...ALL_SHIFTS].sort()), text: `CI16p property old/new: no finding -> finding: ${gained.length} (listed ${ALL_SHIFTS.length}) ${gained.join(' ')}` },
    { ok: true, text: `CI16p property shift classes: ${SHIFT_CLASSES.map(([why, m]) => `${why} ${cellsOf(m).length}`).join('; ')}` },
  ];
}

function main(argv) {
  const [newLib, work] = [path.resolve(argv[2]), path.resolve(argv[3])];
  const now = measure(newLib, work);
  const lines = newChecks(now);
  if (argv[4] !== undefined) lines.push(...oldNewChecks(now, measure(path.resolve(argv[4]), work)));
  return report(lines);
}

if (require.main === module) process.exitCode = main(process.argv); // not process.exit(): a pipe holds 64 KB, an exit would cut the lines
module.exports = { INPUTS, HIT_OK, SHIFT_CLASSES, measure };
