'use strict';

// Measurement C for spec 055 (roadmap 060): the (rule, file, fingerprint) multiset of testNotInCi per repo snapshot.
// usage: node measure-c.cjs <libDir> <snapDir>   (snapDir/<repo>/ = git archive of origin/main; read-only, nothing is written)
// Prints `REPO <repo> tests=<n> findings=<n>` and one `F <repo> <rule> <file> <fingerprint>` line per finding (sorted).
// It uses the project's own testNotInCi, isTestFile and fingerprintOf from <libDir>, so old lib and new lib are measured the same way.

const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['.git', 'node_modules']);

function walk(root, rel, out) {
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const r = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, r, out);
    else if (e.isFile()) out.push(r);
  }
  return out;
}

function testGlobsOf(root) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, '.a1', 'fidelity.json'), 'utf8'));
    return Array.isArray(j.test_globs) ? j.test_globs : [];
  } catch (e) { return []; }
}

function measure(lib, root) {
  const { isTestFile } = require(path.join(lib, 'fidelity-resolve.cjs'));
  const { fingerprintOf } = require(path.join(lib, 'disposition-store.cjs'));
  const { testNotInCi } = require(path.join(lib, 'fidelity-ci.cjs'));
  const globs = testGlobsOf(root);
  const tests = walk(root, '', []).filter((f) => isTestFile(f, globs)).sort();
  const findings = testNotInCi({ projectRoot: root, testFiles: tests });
  const lines = findings.map((f) => `${f.rule} ${f.file} ${fingerprintOf(f.rule, f.file, f.text)}`).sort();
  return { tests: tests.length, lines };
}

function main(argv) {
  const lib = path.resolve(argv[2]);
  const snap = path.resolve(argv[3]);
  for (const repo of fs.readdirSync(snap).sort()) {
    const r = measure(lib, path.join(snap, repo));
    process.stdout.write(`REPO ${repo} tests=${r.tests} findings=${r.lines.length}\n`);
    for (const l of r.lines) process.stdout.write(`F ${repo} ${l}\n`);
  }
}

main(process.argv);
