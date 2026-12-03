'use strict';
// feature-mkmap.cjs <template-map.json> <out.json> <spy-file>  (spec JSON array on stdin)
// Builds a feature map for the run/cache/check cases from the real corpus/valid-map.json: entry 1 ("help-only") is the
// template, each spec overrides id, paths and the argv. A spec { id, paths, script, exit, expect, timeout_ms, proposed,
// noreach, reach } becomes reach ["bash","-c","echo <id> >> $0; <script>", <spy-file>]; `script` defaults to `exit <exit>`.
const fs = require('fs');
const [tpl, out, spy] = process.argv.slice(2);
const template = JSON.parse(fs.readFileSync(tpl, 'utf8')).features[1];
const specs = JSON.parse(fs.readFileSync(0, 'utf8'));
const features = specs.map((s) => {
  const code = s.exit === undefined ? 0 : s.exit;
  const e = { ...template, id: s.id, title: `title ${s.id}`, paths: s.paths };
  delete e.spec;
  e.reach = s.reach || ['bash', '-c', `echo ${s.id} >> $0; ${s.script || `exit ${code}`}`, spy];
  e.expect = s.expect || { exit: s.expectExit === undefined ? code : s.expectExit };
  if (s.timeout_ms) e.timeout_ms = s.timeout_ms;
  if (s.proposed) e.proposed = true;
  if (s.noreach) { delete e.reach; delete e.expect; }
  return e;
});
fs.writeFileSync(out, `${JSON.stringify({ schema_version: 1, features }, null, 2)}\n`);
