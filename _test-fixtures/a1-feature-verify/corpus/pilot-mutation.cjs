'use strict';
// pilot-mutation.cjs <libroot> <tools.cjs> <map.json> <tree> <workdir> [workers]
// Invariant of the pilot map (PR #158 review rounds 1 and 2): every `.cjs` file an entry's `paths` match must make that entry fail
// when it is replaced by `throw new Error("broken")`. For each (entry, module) pair the module is broken in one of N private copies of
// the tree and the REAL `verify feature <id> --no-cache` runs; exit 1 = the entry failed, exit 2 = the runner itself crashed on the
// broken module (one of the ~17 shared modules the runner loads: counted as detected, not as a false green); exit 0 = survivor.
// `load_only` modules (covered by the CLI's load step only) are counted apart from `paths` modules.
// Prints one JSON object: { pairs, path_pairs, load_only_pairs, load_only_failed, entry_failed, runner_crashed, survivors: ["id:file", ...] }.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const [libroot, tools, mapFile, tree, workdir, workersArg] = process.argv.slice(2);
const { mkWork, rmTree } = require(require('path').join(__dirname, '../../lib', 'safe-tmp.cjs'));
const { pathMatches } = require(path.join(libroot, '_shared/lib/verify-feature-map.cjs'));
const WORKERS = Number(workersArg) || 6;
const BROKEN = '"use strict";\nthrow new Error("broken");\n';

const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const files = cp.execFileSync('git', ['-C', tree, 'ls-files'], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.cjs')).sort();
const inPaths = (e, f) => e.paths.some((g) => pathMatches(g, f));
const inLoadOnly = (e, f) => (e.load_only || []).some((g) => pathMatches(g, f));
const pairs = map.features.flatMap((e) => files.filter((f) => inPaths(e, f) || inLoadOnly(e, f)).map((f) => ({ id: e.id, file: f, load_only: !inPaths(e, f) })));
const trees = Array.from({ length: WORKERS }, (_v, i) => {
  const dir = mkWork(`w${i}`);
  fs.cpSync(tree, dir, { recursive: true });
  return dir;
});
const env = { ...process.env };
for (const k of ['A1_VAULT_ROOT', 'A1_VAULT_WRITER_HOST', 'A1_HOST_ID']) delete env[k];

function runOne(dir, pair) {
  return new Promise((resolve) => {
    const abs = path.join(dir, pair.file);
    const original = fs.readFileSync(abs);
    fs.writeFileSync(abs, BROKEN);
    const child = cp.spawn('node', [tools, 'verify', 'feature', pair.id, '--no-cache'], { cwd: dir, env, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
    child.on('close', (code) => { clearTimeout(timer); fs.writeFileSync(abs, original); resolve({ ...pair, code }); });
  });
}

async function main() {
  const queue = [...pairs];
  const results = [];
  await Promise.all(trees.map(async (dir) => {
    for (let p = queue.shift(); p !== undefined; p = queue.shift()) results.push(await runOne(dir, p));
  }));
  const survivors = results.filter((r) => r.code !== 1 && r.code !== 2).map((r) => `${r.id}:${r.file}(rc=${r.code})`).sort();
  const noFile = map.features.filter((e) => !pairs.some((p) => p.id === e.id)).map((e) => `${e.id}:(no .cjs matches its paths)`);
  process.stdout.write(JSON.stringify({
    pairs: results.length, path_pairs: results.filter((r) => !r.load_only).length, load_only_pairs: results.filter((r) => r.load_only).length,
    load_only_failed: results.filter((r) => r.load_only && r.code === 1).length, entry_failed: results.filter((r) => r.code === 1).length, runner_crashed: results.filter((r) => r.code === 2).length,
    survivors: [...survivors, ...noFile],
  }));
}
main();
