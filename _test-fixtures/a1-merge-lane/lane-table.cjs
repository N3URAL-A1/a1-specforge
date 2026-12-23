'use strict';
// Helper (not a check file) of the a1-merge-lane suite, Wave 3: the 30-diff table LN-* (12 docs, 18 full with the exact reason) and the base state
// it is built on. Rows are data; every diff is made at run time by lane-repo.cjs in a throwaway repo (hostile names with Buffer / fromCharCode).

const { baseRepo, commitState, runLane } = require('./lane-repo.cjs');

const CODE_BODY = 'function code() {\n  return 1;\n}\nmodule.exports = code;\n// a few more lines so that a rename is detected as one\n// line three\n// line four\n';
const DOC_BODY = '# Doc\n\nA paragraph of text that is long enough for rename detection.\nSecond line.\nThird line.\nFourth line.\n';
const GITLINK_SHA = 'e'.repeat(40);
const OVER_CAP = 501;
const AT_CAP = 500;

const BASE_FILES = Object.freeze([
  ['src/code.js', CODE_BODY], ['docs/a.md', DOC_BODY], ['docs/x.md', 'x\n'], ['docs/exec.md', 'e\n'],
  ['docs/product/ROADMAP.md', 'r\n'], ['docs/product/index.json', '{}\n'], ['docs/product/NEXT.md', 'n\n'],
  ['docs/product/CHANGELOG-archive.md', 'c\n'], ['docs/product/features/f1/feature.md', 'f\n'], ['.a1/reservations.json', '{}\n'],
].map(([p, content]) => ({ path: p, content })));

const edit = (p) => ({ path: p, content: `edited ${p}\n` });
const add = (p) => ({ path: p, content: `added ${p}\n` });
const remove = (p) => ({ path: p, remove: true });
const bytes = (...parts) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p))));

/** The 30 rows: { label, lane, reason, changes } with the changes applied to the base state. */
function tableRows() {
  const many = Array.from({ length: OVER_CAP }, (_v, i) => add(`docs/gen/f${i}.md`));
  const cyr = `docs/${String.fromCharCode(0x043e, 0x043a)}.md`;
  return [
    { label: 'LN-ALLOW-ROADMAP', lane: 'docs', reason: 'allowlisted', changes: [edit('docs/product/ROADMAP.md')] },
    { label: 'LN-ALLOW-INDEX', lane: 'docs', reason: 'allowlisted', changes: [edit('docs/product/index.json')] },
    { label: 'LN-ALLOW-NEXT', lane: 'docs', reason: 'allowlisted', changes: [edit('docs/product/NEXT.md')] },
    { label: 'LN-ALLOW-ARCHIVE', lane: 'docs', reason: 'allowlisted', changes: [edit('docs/product/CHANGELOG-archive.md')] },
    { label: 'LN-ALLOW-FEATURE', lane: 'docs', reason: 'allowlisted', changes: [add('docs/product/features/new-1/feature.md')] },
    { label: 'LN-ALLOW-RESERVATIONS', lane: 'docs', reason: 'allowlisted', changes: [edit('.a1/reservations.json')] },
    { label: 'LN-ALLOW-DOCSMD', lane: 'docs', reason: 'allowlisted', changes: [add('docs/guide/deep/new.md')] },
    { label: 'LN-ALLOW-ADR', lane: 'docs', reason: 'allowlisted', changes: [add('docs/adr/0007-decision.md'), add('docs/architecture/overview.md')] },
    { label: 'LN-ALLOW-DELETE', lane: 'docs', reason: 'allowlisted', changes: [remove('docs/a.md')] },
    { label: 'LN-ALLOW-MULTI', lane: 'docs', reason: 'allowlisted', changes: [edit('docs/product/ROADMAP.md'), edit('docs/product/index.json'), edit('docs/product/NEXT.md'), add('docs/product/features/new-2/feature.md')] },
    { label: 'LN-ALLOW-UNICODE', lane: 'docs', reason: 'allowlisted', changes: [add(cyr)] },
    { label: 'LN-ALLOW-SPACE', lane: 'docs', reason: 'allowlisted', changes: [add('docs/with space.md')] },
    // renames are not detected (diff-tree --no-renames): a code file moved into docs/ is a D of the code path and an A of the docs path
    { label: 'LN-STATUS-RENAME', lane: 'full', reason: 'path_outside_allowlist', changes: [remove('src/code.js'), { path: 'docs/moved.md', content: CODE_BODY }] },
    { label: 'LN-ALLOW-RENAME-DOCS', lane: 'docs', reason: 'allowlisted', changes: [remove('docs/a.md'), { path: 'docs/b.md', content: DOC_BODY }] },
    { label: 'LN-SYMLINK', lane: 'full', reason: 'symlink', changes: [{ path: 'docs/link.md', mode: '120000', content: 'src/code.js' }] },
    { label: 'LN-STATUS-TYPECHANGE', lane: 'full', reason: 'type_change', changes: [{ path: 'docs/x.md', mode: '120000', content: 'src/code.js' }] },
    { label: 'LN-MODE-CHANGE', lane: 'full', reason: 'mode_change', changes: [{ path: 'docs/exec.md', mode: '100755', content: 'e\n' }] },
    { label: 'LN-MODE-NEW', lane: 'full', reason: 'mode_change', changes: [{ path: 'docs/new-exec.md', mode: '100755', content: 'e\n' }] },
    { label: 'LN-SUBMODULE', lane: 'full', reason: 'submodule', changes: [{ path: 'docs/sub', mode: '160000', sha: GITLINK_SHA }] },
    { label: 'LN-STARTSWITH', lane: 'full', reason: 'path_outside_allowlist', changes: [add('docs-old/a.md')] },
    { label: 'LN-EXACT-UPPERMD', lane: 'full', reason: 'path_outside_allowlist', changes: [add('docs/x.MD')] },
    { label: 'LN-EXACT-FEATURE', lane: 'full', reason: 'path_outside_allowlist', changes: [add('docs/product/features/f1/other.json')] },
    { label: 'LN-EXACT-LANEDOCS', lane: 'full', reason: 'path_outside_allowlist', changes: [add('.a1/lane-docs.json')] },
    { label: 'LN-OUTSIDE-NEXT-TO-ALLOWED', lane: 'full', reason: 'path_outside_allowlist', changes: [edit('docs/product/ROADMAP.md'), edit('src/code.js')] },
    { label: 'LN-CASE-DOCS', lane: 'full', reason: 'path_invalid', changes: [add('Docs/Product/ROADMAP.md')] },
    { label: 'LN-CASE-UPPER', lane: 'full', reason: 'path_invalid', changes: [add('DOCS/product/ROADMAP.md')] },
    { label: 'LN-INVALID-NEWLINE', lane: 'full', reason: 'path_invalid', changes: [{ path: bytes('docs/a', [0x0a], 'b.md'), content: 'n\n' }] },
    { label: 'LN-INVALID-NONUTF8', lane: 'full', reason: 'path_invalid', changes: [{ path: bytes('docs/', [0xff, 0xfe], '.md'), content: 'n\n' }] },
    { label: 'LN-500', lane: 'full', reason: 'too_many_files', changes: many },
    { label: 'LN-EMPTY', lane: 'full', reason: 'empty_diff', changes: [] },
  ];
}

/** One repo with the base state; `lane(row)` builds the row's head commit and runs `pr lane` (opts as lane-repo.runLane). */
function buildTable(label) {
  const { repo, base } = baseRepo(label, BASE_FILES);
  const lane = (row, opts) => {
    const head = commitState(repo, base, row.changes).commit;
    return { head, ...runLane(repo, head, row.label.toLowerCase(), opts) };
  };
  return { repo, base, lane, rows: tableRows(), at500: Array.from({ length: AT_CAP }, (_v, i) => add(`docs/gen/g${i}.md`)) };
}

module.exports = { BASE_FILES, CODE_BODY, DOC_BODY, buildTable, tableRows, edit, add, remove, bytes };
