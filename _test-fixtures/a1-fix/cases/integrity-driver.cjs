'use strict';

// Fixture-only driver for _shared/lib/fix-integrity.cjs (spec 060): the library calls no CLI flag reaches.
// Prints one JSON object. Expected hashes are never computed here: the cases take them from sha256sum.
//
//   node integrity-driver.cjs <lib-dir> walk  <agents-dir> <skills-dir> [limit]
//   node integrity-driver.cjs <lib-dir> check <agents-dir> <skills-dir> <lock-file>
//   node integrity-driver.cjs <lib-dir> exit  <status>
//   node integrity-driver.cjs <lib-dir> library <agents-dir> <skills-dir> [host-name]   (fix.cjs's export)

const fs = require('fs');
const path = require('path');

const [lib, cmd, ...args] = process.argv.slice(2);
// lazily: the `library` command enters through fix.cjs, the others through the module
const mod = cmd === 'library' ? null : require(path.join(lib, 'fix-integrity.cjs'));
const print = (o) => process.stdout.write(JSON.stringify(o));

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
} else if (cmd === 'exit') {
  print({ exit: mod.exitCodeFor({ status: args[0] }) });
} else {
  process.stderr.write(`unknown driver command: ${cmd}\n`);
  process.exit(64);
}
