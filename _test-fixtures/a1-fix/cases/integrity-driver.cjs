'use strict';

// Fixture-only driver for _shared/lib/fix-integrity.cjs (spec 060): the library calls no CLI flag reaches.
// Prints one JSON object. Expected hashes are never computed here: the cases take them from sha256sum.
//
//   node integrity-driver.cjs <lib-dir> walk  <agents-dir> <skills-dir> [limit]
//   node integrity-driver.cjs <lib-dir> check <agents-dir> <skills-dir> <lock-file>
//   node integrity-driver.cjs <lib-dir> exit  <status>
//   node integrity-driver.cjs <lib-dir> library <agents-dir> <skills-dir> [host-name]   (fix.cjs's export)
//   node integrity-driver.cjs <lib-dir> refresh <deps-json> <cli-args...>            (runRefresh, injected deps)
// deps-json: isTty, context (null | text | "throw"), answer, mutate {file, text}, hostname, scope, probe,
// failAppend, failWrite. A key that is absent leaves the real dependency in place.

const fs = require('fs');
const path = require('path');

const [lib, cmd, ...args] = process.argv.slice(2);
// lazily: the `library` command enters through fix.cjs, the others through the module
const mod = cmd === 'library' ? null : require(path.join(lib, 'fix-integrity.cjs'));
const print = (o) => process.stdout.write(JSON.stringify(o));

const boom = (what) => () => { throw new Error(`injected ${what} failure`); };

function injected(spec, seen) {
  const has = (k) => Object.prototype.hasOwnProperty.call(spec, k);
  return {
    ...(has('isTty') ? { isTty: () => spec.isTty } : {}),
    ...(has('context') ? { contextRefusal: spec.context === 'throw' ? boom('context') : () => spec.context } : {}),
    ...(has('hostname') ? { hostname: () => spec.hostname } : {}),
    ...(has('scope') ? { scope: () => spec.scope } : {}),
    ...(has('probe') ? { probe: spec.probe === 'throw' ? boom('probe') : () => ({ route: spec.probe }) } : {}),
    ...(spec.failAppend ? { appendAudit: boom('append') } : {}),
    ...(spec.failWrite ? { writeLock: boom('write') } : {}),
    ...(has('answer') ? { confirm: answering(spec, seen) } : {}),
  };
}

// the owner's answer; `mutate` changes a file while the question is open. Without `answer` the real
// terminal prompt is used.
function answering(spec, seen) {
  return (listing) => {
    seen.listing = listing;
    seen.asked += 1;
    if (spec.mutate) fs.appendFileSync(spec.mutate.file, spec.mutate.text);
    return spec.answer === 'yes';
  };
}

if (cmd === 'walk') {
  const [agentsDir, skillsDir, limit] = args;
  const scope = mod.walkScope({ agentsDir, skillsDir, ...(limit ? { limit: Number(limit) } : {}) });
  print({ keys: [...scope.files.keys()], files: Object.fromEntries(scope.files), unreadable: scope.unreadable });
} else if (cmd === 'check') {
  const [agentsDir, skillsDir, lockFile] = args;
  const doc = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  const lock = { path: lockFile, schema: doc.schema === 2 ? 2 : 1, generated_at: doc.generated_at, hashes: new Map(Object.entries(doc.hashes)) };
  const result = mod.compare({ scope: mod.walkScope({ agentsDir, skillsDir }), lock, host: 'h1' });
  print({ result, exit: mod.exitCodeFor(result) });
} else if (cmd === 'library') {
  const [agentsDir, skillsDir, hostName] = args;
  const { runIntegrityCheck } = require(path.join(lib, 'fix.cjs'));
  const result = runIntegrityCheck({ agentsDir, skillsDir, ...(hostName ? { deps: { hostname: () => hostName } } : {}) });
  const { exitCodeFor } = require(path.join(lib, 'fix-integrity.cjs'));
  print({ result, alive: true, exitCode: process.exitCode ?? null, exit: exitCodeFor(result) });
} else if (cmd === 'refresh') {
  const [json, ...cliArgs] = args;
  const seen = { listing: null, asked: 0 };
  const { code, result, note } = mod.runRefresh({ args: cliArgs, deps: injected(JSON.parse(json), seen) });
  print({ code, result, note, ...seen });
} else if (cmd === 'exit') {
  print({ exit: mod.exitCodeFor({ status: args[0] }) });
} else {
  process.stderr.write(`unknown driver command: ${cmd}\n`);
  process.exit(64);
}
