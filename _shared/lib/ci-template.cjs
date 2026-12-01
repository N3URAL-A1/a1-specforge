'use strict';
// ci-template — `a1-tools ci template [--default-branch <name>] [--write <path>]` (spec 032-ci-cost-guard,
// FR-001). Renders _shared/templates/ci/ci.yml.template: the one placeholder {{DEFAULT_BRANCH}} is
// replaced by a validated branch name. Without --write the render goes to stdout (exit 0). With --write
// the file is created only when absent (flag `wx`, nothing else is ever overwritten): an existing target
// exits 1 and stays byte-identical. A bad branch name or flag exits 2.
// Exports: cmdCiTemplate(rest), renderTemplate(branch), validateBranch(value).

const fs = require('fs');
const path = require('path');
const { emitExit } = require('./emit-exit.cjs');
const { UsageError, parseCiFlags, runCi } = require('./ci-cli.cjs');

const TEMPLATE_PATH = path.join(__dirname, '..', 'templates', 'ci', 'ci.yml.template');
const PLACEHOLDER = '{{DEFAULT_BRANCH}}';
const DEFAULT_BRANCH = 'main';
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,100}$/;
const SAFE_BARE_SCALAR = /^[A-Za-z][A-Za-z0-9._/-]*$/;
const YAML_KEYWORDS = /^(true|false|null|yes|no|on|off|y|n)$/i;

function validateBranch(value) {
  if (typeof value !== 'string' || !BRANCH_PATTERN.test(value) || value.includes('..')) {
    throw new UsageError('--default-branch must match ^[A-Za-z0-9._/-]{1,100}$ and must not contain ..');
  }
  return value;
}

/** A branch name as a YAML scalar: bare when that reads back as the same string, else single-quoted. */
function yamlScalar(branch) {
  return SAFE_BARE_SCALAR.test(branch) && !YAML_KEYWORDS.test(branch) ? branch : `'${branch}'`;
}

function renderTemplate(branch) {
  const text = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  return text.split(PLACEHOLDER).join(yamlScalar(validateBranch(branch)));
}

function writeNew(target, content) {
  const abs = path.resolve(target);
  const dir = path.dirname(abs);
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(abs, content, { flag: 'wx' });
  } catch (e) {
    if (e && e.code === 'EEXIST') return { exists: true, abs };
    if (e && ['ENOTDIR', 'ENOENT', 'EACCES', 'EISDIR', 'EPERM'].includes(e.code)) {
      throw new UsageError(`--write target cannot be created (${e.code})`);
    }
    throw e;
  }
  return { exists: false, abs };
}

function cmdCiTemplate(rest) {
  return runCi('template', () => {
    const { values } = parseCiFlags(rest, { value: ['--default-branch', '--write'], bool: [] });
    const content = renderTemplate(values['--default-branch'] === undefined ? DEFAULT_BRANCH : values['--default-branch']);
    const target = values['--write'];
    if (target === undefined) return emitExit(0, content, '');
    const res = writeNew(target, content);
    if (res.exists) return emitExit(1, '', `ci template: ${res.abs} already exists; nothing written\n`);
    return emitExit(0, `wrote ${res.abs}\n`, '');
  });
}

module.exports = { cmdCiTemplate, renderTemplate, validateBranch };
