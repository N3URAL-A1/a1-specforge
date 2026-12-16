'use strict';

// Matrix of shell forms for spec 055 (test-fidelity: subshell, group, wrapper, node --test fail closed).
// Each row is one workflow step `run: <run>` checked at the known repo root and under a dynamic working-directory.
// runMatrix(libDir, workDir) calls the project's own testNotInCi from libDir (no git, no network) and returns one
// result per cell. It only creates directories and files below workDir and never deletes anything.
// CLI: node shell-forms.cjs <libDir> <workDir>        prints one `PASS|FAIL <label>` line per cell (exit 1 on a FAIL)
//      node shell-forms.cjs <libDir> <workDir> --json  prints the raw outcomes (used for the old/new diff)
//      --vocab: every unresolved reason is in the closed vocabulary; --jobs: ciJobsFor lists no job for a form the walker does not model

const fs = require('fs');
const path = require('path');

const WD = '${{ runner.temp }}/snap';
const WD_DETAIL = `working-directory "${WD}" is dynamic or outside the repo`;
const SUB = 'test command inside a subshell or group is not modelled';
const NODE_TEST = 'unmodelled test command: node --test';
const NOT_IN_CI ='no workflow-reachable runner glob or ci_globs entry matches this test file';
const A = 'tests/a.test.ts';
const B = 'other/b.test.ts';

const un = (detail) => ({ outcome: 'unresolved_ci_match', detail });
const miss = { outcome: 'test-not-in-ci', detail: NOT_IN_CI };
const hit = { outcome: 'hit' };
const all = (files, want) => Object.fromEntries(files.map((f) => [f, want]));
const W = (w) => un(`test command behind ${w} is not modelled`);
const NODE = un(NODE_TEST);

const UNK = 'command runs after a cd into an unknown directory';
const PY = 'tests/test_a.py';
const unk = (files) => all(files, un(UNK));
const EXTRA_ARG = 'script "test" gets extra arguments (")"...) that are not modelled';
const TEST_SCRIPT = '{"scripts":{"test":"vitest run"}}\n';

// row(id, run, files, known, dynOverride, pkg): `dyn` is every file unresolved with the spec 053 text unless `dynOverride` is given.
// `pkg` is the text of package.json (default `{"name":"x"}`).
function row(id, run, files, known, dynOverride, pkg) {
  return { id, run, files, known, dyn: dynOverride || all(files, un(WD_DETAIL)), pkg };
}

// A package.json script body (`npm test`): both files unresolved with the unknown-directory text, known root and dynamic working-directory.
const scriptRow = (id, body) => row(id, 'npm test', [A, B], unk([A, B]), undefined, `${JSON.stringify({ scripts: { test: body } })}\n`);
const RUN = 'npx vitest run tests/a.test.ts';
// [id, text]: forms after which the old lib (and bash, for the restoring ones) runs the command at the root or in `other`
const CAP_FORMS = [
  ['b1-semi', `true #;(\ncd other\ntrue #;)\n${RUN}`], ['b1-pipe', `true #|(\ncd other\ntrue #|)\n${RUN}`],
  ['b1-and', `true # && (\ncd other\ntrue # && )\n${RUN}`], ['b1-bare', 'true #;(\ncd other\ntrue #;)\nnpx vitest run'],
  ['b1-spaced', `true # (\ncd other\ntrue # )\n${RUN}`], ['b1-hash-semi-open', `# ;(\ncd other\n# ;)\n${RUN}`],
  ['b2-mixed', `echo "'" 'x\n(\n' "'"\ncd other\necho "'" '\n)\n' "'"\n${RUN}`],
  ['b2-escaped', `echo "a\\"b;(\ncd other\necho "a\\"b;)\n${RUN}`], ['b2-dollar-quote', `echo $'a\\'b;(\ncd other\necho $'a\\'b;)\n${RUN}`],
  ['m1-ml', `(\ncd other\n)\n${RUN}`], ['m1-one', `(true; cd other)\n${RUN}`], ['m1-and', `(true; cd other) && ${RUN}`],
  ['m1-group', `{ cd other; }\n${RUN}`], ['m1-nested', `( ( cd other ) )\n${RUN}`], ['m1-closed-twice', `(cd other); (cd other)\n${RUN}`],
  ['m1-prefix-assign', `X=1 (cd other)\n${RUN}`], ['m1-prefix-assign-ml', `X=1 (\ncd other\n)\n${RUN}`], ['m1-sudo', `sudo (cd other)\n${RUN}`],
  ['m1-exec', `exec (cd other)\n${RUN}`], ['m1-arith', `((cd other))\n${RUN}`], ['m1-time', `time (cd other)\n${RUN}`], ['m1-bang', `! (cd other)\n${RUN}`],
  ['m1-then', `if true; then (cd other); fi\n${RUN}`], ['m1-background', `sleep 1 & (cd other)\n${RUN}`], ['m1-background-ml', `sleep 1 &\n(\ncd other\n)\n${RUN}`],
  ['m1-pipe-amp', `true |& (cd other)\n${RUN}`], ['m1-amp-open-ml', `true & (\ncd other\n)\n${RUN}`],
];
// The same bodies with CRLF line ends (package.json only: a workflow block scalar loses the CR).
const CAP_FORMS_CRLF = [
  ['m1-ml-crlf', `(\r\ncd other\r\n)\r\n${RUN}`], ['m1-one-crlf', `(true; cd other)\r\n${RUN}`], ['b1-semi-crlf', `true #;(\r\ncd other\r\ntrue #;)\r\n${RUN}`],
];

const ROWS = [
  row('control', 'npx vitest run', [A], { [A]: hit }),
  row('sub-plain', '(npx vitest run)', [A], { [A]: un(SUB) }),
  row('sub-spaced', '( npx vitest run )', [A], { [A]: un(SUB) }),
  row('group-plain', '{ npx vitest run; }', [A], { [A]: un(SUB) }),
  row('sub-cd-in', '(cd tests && npx vitest run)', [A], { [A]: un(SUB) }),
  row('sub-cd-in-spaced', '( cd tests && npx vitest run )', [A], { [A]: un(SUB) }),
  row('sub-cd-other', '(cd other && npx vitest run)', [A], { [A]: un(SUB) }),
  row('sub-cd-semicolon', '(cd other; npx vitest run)', [A, B], all([A, B], un(SUB))),
  // FR-002 (cap, review round 3): from the first opener on the directory is unknown, a closer restores nothing. Old lib: hit / hit / miss+hit.
  row('sub-cd-guard', '(cd tests) && npx vitest run', [A], unk([A])),
  row('sub-cd-away-guard', '(cd other) && npx vitest run', [A], unk([A])),
  row('group-cd-then', '{ cd other; } && npx vitest run', [A, B], unk([A, B])),
  row('group-cd-in', '{ cd other; npx vitest run; }', [A, B], all([A, B], un(SUB))),
  row('time-sub', 'time (npx vitest run)', [A], { [A]: un(SUB) }),
  row('for-do-sub', 'for d in tests; do (cd $d && npx vitest run); done', [A], { [A]: un(SUB) }),
  row('quoted-close', '( cd other; echo ")"; npx vitest run )', [A], { [A]: un(SUB) }),
  row('make-then-sub', 'make check && (npx vitest run)', [A], { [A]: un('unmodelled test command: make') }),
  // Wave 2 (FR-003): wrappers. Exact `<w>` text; the dynamic column keeps the spec 053 text.
  row('bash-c', 'bash -c "npx vitest run"', [A], { [A]: W('bash -c') }),
  row('sh-c', "sh -c 'npx vitest run'", [A], { [A]: W('sh -c') }),
  row('dash-c', 'dash -c "npx vitest run"', [A], { [A]: W('dash -c') }),
  row('zsh-c', 'zsh -c "npx vitest run"', [A], { [A]: W('zsh -c') }),
  row('bash-lc', 'bash -lc "npx vitest run"', [A], { [A]: W('bash -c') }),
  row('bash-l-c', 'bash -l -c "npx vitest run"', [A], { [A]: W('bash -c') }),
  row('bash-o-c', 'bash -o pipefail -c "npx vitest run"', [A], { [A]: W('bash -c') }),
  row('timeout', 'timeout 60 npx vitest run', [A], { [A]: W('timeout') }),
  row('xargs', 'echo tests | xargs npx vitest run', [A], { [A]: W('xargs') }),
  row('xargs-n1', 'echo tests | xargs -n1 npx vitest run', [A], { [A]: W('xargs') }),
  row('env-array', 'env "${EXTRA[@]}" npx vitest run', [A], { [A]: W('env') }),
  row('env-i', 'env -i npx vitest run', [A], { [A]: W('env') }),
  row('env-C', 'env -C other npx vitest run', [A, B], all([A, B], W('env'))),
  row('env-chdir', 'env --chdir=other npx vitest run', [A, B], all([A, B], W('env'))),
  row('time-p', 'time -p npx vitest run', [A], { [A]: W('time') }),
  row('a1-office-env', 'env "${extra_env[@]}" pnpm exec playwright test "$spec" "${spec_args[@]}"', ['e2e/a.spec.ts'], { 'e2e/a.spec.ts': W('env') }),
  // nested forms: one reason per segment, the outermost wrapper (or the subshell/group) is named
  row('timeout-bash-c', 'timeout 60 bash -c "npx vitest run"', [A], { [A]: W('timeout') }),
  row('env-i-bash-c', 'env -i bash -c "npx vitest run"', [A], { [A]: W('env') }),
  row('sub-group-nested', '( { cd a; npx vitest run; } )', [A], { [A]: un(SUB) }),
  row('sub-timeout', '(timeout 60 npx vitest run)', [A], { [A]: un(SUB) }),
  row('sub-bash-c', '(bash -c "npx vitest run")', [A], { [A]: un(SUB) }),
  row('bash-c-nested-quotes', `bash -c 'bash -c "npx vitest run"'`, [A], { [A]: W('bash -c') }),
  // Wave 2 (FR-004): node --test is an opaque test command
  row('node-test', 'node --test tests/', [A], { [A]: NODE }),
  row('node-test-bare', 'node --test', [A], { [A]: NODE }),
  row('node-test-file', 'node --test tests/a.test.ts', [A], { [A]: NODE }),
  row('node-test-other', 'node --test other/', [A, B], all([A, B], NODE)),
  row('node-script-test', 'node script.js --test', [A], { [A]: NODE }),
  row('node-reporter-test', 'node --test-reporter=spec --test tests/', [A], { [A]: NODE }),
  row('sub-node-test', '(node --test)', [A], { [A]: un(SUB) }),
  row('timeout-node-test', 'timeout 60 node --test', [A], { [A]: W('timeout') }),
  // Wave 3 (FR-005): forms recognized today keep their outcome (known root: no finding) and the spec 053 text under a dynamic directory
  row('time-plain', 'time npx vitest run', [A], { [A]: hit }),
  row('env-assign', 'env X=1 npx vitest run', [A], { [A]: hit }),
  row('assign', 'X=1 npx vitest run', [A], { [A]: hit }),
  row('if-then', 'if npx vitest run; then echo ok; fi', [A], { [A]: hit }),
  row('bang', '! npx vitest run', [A], { [A]: hit }),
  // guards: a wrapper or subshell around no test command adds no reason (the file stays test-not-in-ci, also in the dynamic column)
  row('sub-echo', '(echo hi)', [A], { [A]: miss }, all([A], miss)),
  row('timeout-sleep', 'timeout 5 sleep 1', [A], { [A]: miss }, all([A], miss)),
  row('bash-c-echo', 'bash -c "echo x"', [A], { [A]: miss }, all([A], miss)),
  row('bash-script', 'bash run.sh', [A], { [A]: miss }, all([A], miss)),
  row('node-script', 'node script.js', [A], { [A]: miss }, all([A], miss)),
  row('node-reporter-only', 'node --test-reporter=spec x.js', [A], { [A]: miss }, all([A], miss)),
  // Review round 1, BLOCKER A: a `)` that is no subshell closer (case pattern, cut quote, heredoc line, string over lines) never ends a frame early
  row('ra-case-in-sub', '(cd other; case "$X" in a) ;; esac; npx vitest run)', [A, B], unk([A, B])),
  row('ra-quote-semicolon', '(cd other; echo "x; ) y"; npx vitest run)', [A, B], unk([A, B])),
  row('ra-bash-c-quote', '(cd other; bash -c "echo 1; ) x"; npx vitest run)', [A, B], unk([A, B])),
  row('ra-quote-pipe', '(cd other; echo "a | ) b" && npx vitest run)', [A, B], unk([A, B])),
  row('ra-heredoc', '(\ncd other\ncat <<EOF\n)\nEOF\nnpx vitest run\n)', [A, B], unk([A, B])),
  row('ra-multiline-string', '(\ncd other\necho "a\n)\nb"\nnpx vitest run\n)', [A, B], unk([A, B])),
  row('ra-script-case', 'npm test', [A, B], unk([A, B]), undefined, '{"scripts":{"test":"(cd other; case x in a) ;; esac; vitest run)"}}\n'),
  row('ra-case-in-group', '{ cd other; case "$X" in a) ;; esac; npx vitest run; }', [A, B], unk([A, B])),
  row('ra-case-in-sub-spaced', '( cd other; case "$X" in a) ;; esac; npx vitest run )', [A, B], unk([A, B])),
  row('ra-group-quote-brace', '{ cd other; echo "x; } y"; npx vitest run; }', [A, B], unk([A, B])),
  row('ra-nested-case', '( { cd other; case x in a) ;; esac; npx vitest run; } )', [A, B], unk([A, B])),
  row('ra-backtick', '(cd other; echo `echo ;) x`; npx vitest run)', [A, B], all([A, B], un(SUB))), // the backtick hides the `)`: still inside (text only)
  // Review round 1, BLOCKER B: a command in a segment with an unmatched `)` runs in an unknown directory, the closer is never dropped silently
  row('rb-case-arm', 'case "$RUNNER" in\nvitest)\necho using vitest ;;\nesac', [A], unk([A])),
  row('rb-case-arm-pytest', 'case "$RUNNER" in\npytest)\necho using pytest ;;\nesac', [PY], unk([PY])),
  row('rb-cut-quote', "echo 'a\nvitest)\n'", [A], unk([A])),
  row('rb-bare-arm', 'vitest)', [A], unk([A])),
  row('rb-trailing-space', 'npx vitest run )', [A], unk([A])),
  row('rb-trailing-arg', 'npx vitest run tests/a.test.ts)', [A], unk([A])),
  row('rb-npm-test-extra', 'npm run test )', [A], { [A]: un(EXTRA_ARG) }, undefined, TEST_SCRIPT),
  row('rb-stray-brace', '} npx vitest run', [A], unk([A])),
  row('rb-double-closer', '( cd other; npx vitest run ) )', [A, B], all([A, B], un(SUB))), // the runner is inside the frame (text only); the extra ) restores nothing
  // Review round 1, minor: `--` and later flags before the -c operand are skipped
  row('bash-c-dashdash', 'bash -c -- "npx vitest run"', [A], { [A]: W('bash -c') }),
  row('bash-c-late-flag', 'bash -c -e "npx vitest run"', [A], { [A]: W('bash -c') }),
  // Review round 2 (the paren count rule): a `(` or `)` that is no structural bracket never lets a later command run in a known directory.
  // The two files are the runner argument tests/a.test.ts (run in `other`, no match) and other/b.test.ts.
  ...[
    ['rc-arr', '(\ncd other\narr=( x )\nnpx vitest run tests/a.test.ts\n)'],
    ['rc-procsub', '(\ncd other\ncat <(true)\nnpx vitest run tests/a.test.ts\n)'],
    ['rc-procsub-tail', '(\ncd other\ncat <(true)\nnpx vitest run tests/a.test.ts\n)>log'],
    ['rc-esc-close-tail', '(\ncd other\necho \\)\nnpx vitest run tests/a.test.ts\n)>log'],
    ['rc-find-esc-tail', '(\ncd other\nfind . \\( -name x \\)\nnpx vitest run tests/a.test.ts\n)>log'],
    ['rc-dbl-bracket-tail', '(\ncd other\n[[ a == (b) ]]\nnpx vitest run tests/a.test.ts\n)2>&1'],
    ['rc-extglob-tail', '(\ncd other\nls @(x)\nnpx vitest run tests/a.test.ts\n)>log'],
    ['rc-arr-tail', '(\ncd other\narr=( x )\nnpx vitest run tests/a.test.ts\n)>log'],
    ['rc-bare-after', '(\ncd other\narr=( x )\n)>log\nnpx vitest run'],
    ['rc-group-procsub', '{\ncd other\ncat <(true)\nnpx vitest run tests/a.test.ts\n}'],
    ['rc-sub-then-unmatched', '(cd other); npx vitest run; )'],
    ['rc-top-arr', 'arr=(x y); npx vitest run'],
    ['rc-unclosed-sub', '( cd other; npx vitest run tests/a.test.ts', SUB], // an opener never closed: still the subshell/group reason
    ['rc-unclosed-group', '{ cd other; npx vitest run tests/a.test.ts', SUB],
    ['rc-escaped-dollar', '(echo \\$(x); npx vitest run tests/a.test.ts)', SUB],
  ].map(([id, run, text]) => row(id, run, [A, B], text === undefined ? unk([A, B]) : all([A, B], un(text)))),
  row('rc-script-arr', 'npm test', [A, B], unk([A, B]), undefined, '{"scripts":{"test":"(\\ncd other\\narr=( x )\\nnpx vitest run tests/a.test.ts\\n)>log"}}\n'),
  row('rc-script-procsub', 'npm test', [A, B], unk([A, B]), undefined, '{"scripts":{"test":"(cd other; cat <(true); vitest run tests/a.test.ts)"}}\n'),
  // guards: balanced brackets and substitutions are not distrusted (the plain subshell/group reason stays)
  row('rc-guard-arith', '(echo $(( (1+2) )); npx vitest run)', [A], { [A]: un(SUB) }),
  row('rc-guard-subst', '(echo $(echo a); npx vitest run)', [A], { [A]: un(SUB) }),
  row('rc-guard-nested', '( ( npx vitest run ) )', [A], { [A]: un(SUB) }),
  // Review round 3 (the cap): a comment, a quote or a restore that bash reads differently never lets a command after the first opener run in a
  // known directory. Reinhard's B1 (comment brackets), B2 (mixed quotes), M1 (restore at the closer), m1 (opener after a prefix word), run text and script body.
  ...CAP_FORMS.flatMap(([id, run]) => [row(`cap-${id}`, run, [A, B], unk([A, B])), scriptRow(`cap-script-${id}`, run)]),
  ...CAP_FORMS_CRLF.map(([id, run]) => scriptRow(`cap-script-${id}`, run)),
  row('cap-bg-opener-ml', 'sleep 1 & (\nnpx vitest run tests/a.test.ts\n)', [A, B], all([A, B], un(SUB))), // an opener after a background `&` caps the run (text only)
  row('cap-first-opener-sub', 'X=1 (npx vitest run)', [A], { [A]: un(SUB) }), // FR-001 text stays inside the frame
  row('cap-after-dyn-cd', 'cd "$d"; (cd other); npx vitest run', [A], { [A]: un('cd "$d" is dynamic or outside the repo') }),
];

function workflow(run, wd) {
  const head = 'name: t\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n';
  const step = wd ? `      - working-directory: ${wd}\n        run: |\n` : '      - run: |\n';
  return head + step + run.split('\n').map((l) => `          ${l}`).join('\n') + '\n';
}

function writeCell(dir, run, wd, files, pkg) {
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), workflow(run, wd));
  fs.writeFileSync(path.join(dir, 'package.json'), pkg || '{"name":"x"}\n');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'it("a", () => { expect(1).toBe(1); });\n');
  }
}

function outcomeOf(findings, file) {
  const f = findings.find((x) => x.file === file);
  return f === undefined ? { outcome: 'hit' } : { outcome: f.rule, detail: f.detail };
}

function runCell(lib, workDir, r, kind) {
  const dir = path.join(workDir, `${r.id}-${kind}`);
  writeCell(dir, r.run, kind === 'dyn' ? WD : '', r.files, r.pkg);
  const findings = lib.testNotInCi({ projectRoot: dir, testFiles: r.files });
  return r.files.map((file) => ({ id: r.id, kind, file, got: outcomeOf(findings, file), want: r[kind][file] }));
}

/** @returns {Array<{id, kind, file, got, want}>} one entry per row x (known|dyn) x file */
function runMatrix(libDir, workDir) {
  const lib = require(path.join(libDir, 'fidelity-ci.cjs'));
  return ROWS.flatMap((r) => ['known', 'dyn'].flatMap((kind) => runCell(lib, workDir, r, kind)));
}

const sameOutcome = (c) => c.got.outcome === c.want.outcome && (c.want.detail === undefined || c.got.detail === c.want.detail);
const labelOf = (c) => `CI16m0 ${c.id} ${c.kind} ${c.file}`;

// Closed vocabulary of the reasons (FR-005): every new text is fixed, no workflow text leaks into it.
const REASON_SHAPES = [
  new RegExp(`^${[SUB, NODE_TEST, WD_DETAIL, 'script nesting deeper than 6', 'command runs after a cd into an unknown directory'].map(escapeRe).join('$|^')}$`),
  /^test command behind (timeout|xargs|bash -c|sh -c|dash -c|zsh -c|env|time) is not modelled$/,
  /^cd ".*" is dynamic or outside the repo$/, // today's text, carries the cd operand
  /^unmodelled test command: [\w ()-]+$/, // today's text, `make`, `docker` ...
  /^script "[\w:.-]+" gets extra arguments \(.*\.\.\.\) that are not modelled$/, // today's text, kept when a stripped `)` would hide it
];
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const inVocab = (detail) => REASON_SHAPES.some((re) => re.test(detail));

/** FR-006: ciJobsFor lists job `t` for a file only when the known-root outcome is a hit, never in the dynamic column, and never throws. */
function runJobs(libDir, workDir) {
  const lib = require(path.join(libDir, 'fidelity-ci.cjs'));
  return ROWS.flatMap((r) => ['known', 'dyn'].flatMap((kind) => {
    const dir = path.join(workDir, `${r.id}-${kind}`);
    writeCell(dir, r.run, kind === 'dyn' ? WD : '', r.files, r.pkg);
    let jobs;
    try { jobs = lib.ciJobsFor({ projectRoot: dir, testFiles: r.files }); } catch (e) { jobs = { threw: e.message }; }
    return r.files.map((file) => {
      const want = kind === 'known' && r.known[file].outcome === 'hit' ? ['t'] : undefined;
      return { id: r.id, kind, file, ok: JSON.stringify(jobs[file]) === JSON.stringify(want) && jobs.threw === undefined, jobs };
    });
  }));
}

function report(lines) {
  for (const l of lines) process.stdout.write(`${l.ok ? 'PASS' : 'FAIL'} ${l.text}\n`);
  return lines.every((l) => l.ok) ? 0 : 1;
}

function main(argv) {
  const [lib, work] = [path.resolve(argv[2]), path.resolve(argv[3])];
  if (argv[4] === '--jobs') return report(runJobs(lib, work).map((c) => ({ ok: c.ok, text: `CI16y ${c.id} ${c.kind} ${c.file} (ci_jobs ${JSON.stringify(c.jobs)})` })));
  const results = runMatrix(lib, work);
  if (argv[4] === '--json') { process.stdout.write(`${JSON.stringify(results)}\n`); return 0; }
  if (argv[4] === '--vocab') return report(results.filter((c) => c.got.outcome === 'unresolved_ci_match').map((c) => ({ ok: inVocab(c.got.detail), text: `CI16x vocab ${c.id} ${c.kind} ${c.file}` })));
  return report(results.map((c) => ({ ok: sameOutcome(c), text: sameOutcome(c) ? labelOf(c) : `${labelOf(c)} (want ${JSON.stringify(c.want)}, got ${JSON.stringify(c.got)})` })));
}

if (require.main === module) process.exitCode = main(process.argv); // not process.exit(): a pipe holds 64 KB, an exit would cut the lines
const CELLS = ROWS.reduce((n, r) => n + 2 * r.files.length, 0); // rows x files x (known, dyn)
module.exports = { ROWS, CELLS, runMatrix, sameOutcome, labelOf, writeCell, outcomeOf, report, WD, WD_DETAIL, SUB, A, B, CAP_FORMS, CAP_FORMS_CRLF };
