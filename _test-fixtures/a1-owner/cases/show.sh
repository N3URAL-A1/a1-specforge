#!/usr/bin/env bash
# a1-owner case: `owner show` (spec 042 FR-005..FR-009, wave 1). Runs fixtures/show-checks.cjs against the tree copy (no orchestrator: show
# must work outside the tree), then the mutant arms: one production change on a tree copy each, the named check must go red, a missed
# anchor is a FAIL. Works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
_show_harness=0
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then _show_harness=1; fi
owner_case_run show show-checks.cjs

if [[ $_show_harness -eq 1 ]]; then
  # _show_mutant <name> <tree-relative-file> <anchor> <replacement> <check that must go red>
  _show_mutant() {
    local name="$1" rel="$2" anchor="$3" repl="$4" want="$5" mt out rc
    mk_workdir mt show-mut
    cp -R "$REPO_ROOT/_shared" "$mt/_shared" && cp "$SUITE_DIR/lib/owner-home-fake.cjs" "$mt/_shared/lib/xprov-owner-home.cjs" || { bad "show mutant $name: tree copy failed"; return 0; }
    out="$(node -e '
      const fs = require("fs"); const [file, anchor, repl] = process.argv.slice(1);
      const s = fs.readFileSync(file, "utf8"); const n = anchor === "" ? 0 : s.split(anchor).length - 1;
      if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1)"); process.exit(3); }
      fs.writeFileSync(file, s.replace(anchor, () => repl));
    ' "$mt/$rel" "$anchor" "$repl" 2>&1)" || { bad "show mutant $name: the anchor was not applied ($out)"; return 0; }
    out="$(SHOW_ONLY="$want" A1_TREE="$mt" A1_REPO_ROOT="$REPO_ROOT" A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/show-checks.cjs" 2>&1)"; rc=$?
    case "$out" in *"FAIL  $want"*) ok "show mutant $name: the check '$want' goes red" ;; *) bad "show mutant $name: the check '$want' did not go red (rc $rc)" ;; esac
    [[ $rc -ne 0 ]] && ok "show mutant $name: the checks exit non-zero" || bad "show mutant $name: the checks still exit 0"
  }
  C=_shared/lib/owner-show.cjs
  H=_shared/lib/owner-show-format.cjs
  _show_mutant "no escaping of control characters" $H 'const escapeText = (s) => s.replace(TEXT_ESCAPE_RE, escapeChar);' 'const escapeText = (s) => s;' 'hostile corpus newline: default form has one line per field, only known keys, no raw control, lossless'
  _show_mutant "json form keeps raw format characters" $H '.replace(JSON_RAW_RE, (c) =>' '.replace(/(?!)/g, (c) =>' 'hostile corpus control: --json is one object and one newline, no raw control, lossless'
  _show_mutant "ensureStateDir call re-added" $C 'function readView(qid, now) {' 'function readView(qid, now) {
  store.ensureStateDir();' 'state dir absent: no_question and the dir is still absent'
  _show_mutant "an audit line is appended" $C 'const out = format(read.view, { json: parsed.json });' "require('./owner-audit.cjs').append({ event: 'refusal', qid: parsed.qid, reason: 'show', source: 'show' });
  const out = format(read.view, { json: parsed.json });" 'no tmux, no pin read, no child process, no write, no audit line, no reminder marker'
  _show_mutant "the pin is read" $C 'const q = store.readQuestion(qid);' 'store.readPin();
  const q = store.readQuestion(qid);' 'no tmux, no pin read, no child process, no write, no audit line, no reminder marker'
  _show_mutant "tmux is started" $C 'const q = store.readQuestion(qid);' "require('child_process').spawnSync('tmux', ['-V']);
  const q = store.readQuestion(qid);" 'no tmux, no pin read, no child process, no write, no audit line, no reminder marker'
  _show_mutant "vault_root printed" $H 'question_hash: hashOf(b.question_hash),' 'question_hash: hashOf(b.question_hash), vault_root: clip(b.vault_root),' 'consent: no vault_root, origin_sha256, binding repo, document text or absolute path; hashes 12; doc basename'
  _show_mutant "full hash printed" $H 'const shortHash = (v) => String(v).slice(0, HASH_CHARS);' 'const shortHash = (v) => String(v).slice(0, 64);' 'consent: no vault_root, origin_sha256, binding repo, document text or absolute path; hashes 12; doc basename'
  _show_mutant "doc printed with its path" $H 'doc: b.doc === null || b.doc === undefined ? NONE : clip(baseName(b.doc)),' 'doc: b.doc === null || b.doc === undefined ? NONE : clip(b.doc),' 'consent: no vault_root, origin_sha256, binding repo, document text or absolute path; hashes 12; doc basename'
  _show_mutant "repo printed with its path" $H 'repo: clip(baseName(r.repo)),' 'repo: clip(r.repo),' 'repo is the final path component in both classes'
  _show_mutant "state taken from the stored expires" $C 'const derived = lifecycle.describe(q.record, answer.ok, false, now);' 'const derived = lifecycle.describe({ ...q.record, created: new Date(Date.parse(q.record.expires) - 86400000).toISOString() }, answer.ok, false, now);' 'expires as stored: a past expires does not close an open question'
  _show_mutant "qid regex loosened" $C "if (!store.QID_RE.test(parsed.qid)) return refuse('bad_qid');" "if (!/^[0-9a-fA-F-]{0,64}\$/.test(parsed.qid)) return refuse('bad_qid');" 'bad_qid wins over a bad clock and over a state dir outside the sandbox'
  _show_mutant "answer data included" $C 'return { view: { record: q.record, state: derived.state } };' 'return { view: { record: { ...q.record, session_id: answer.ok ? `${answer.record.choice}|${answer.record.source}` : q.record.session_id }, state: derived.state } };' 'answered: no answer data in either form'
  _show_mutant "store reason passed through" $C "out: \`\${KNOWN_REASONS.includes(reason) ? reason : 'store_unsafe'}\\n\`" 'out: `${reason}\n`' 'outside-sandbox state dir maps to store_unsafe (one reason from the fixed list)'
  _show_mutant "an extra argument is accepted" $C "if (positional.length !== 1) return usageFail(positional.length === 0 ? 'missing <qid>' : 'extra argument');" "if (positional.length < 1) return usageFail('missing <qid>');" 'usage errors exit 2: nothing on stdout, the reason on stderr, nothing touched'
  _show_mutant "missing hash printed as undefined" $H 'question_hash: hashOf(b.question_hash),' 'question_hash: clip(shortHash(b.question_hash)),' 'consent: a binding without question_hash or target_sha256 prints none (never the word undefined), in both forms'
  _show_mutant "options numbered from zero" $H 'option.${i + 1}=' 'option.${i}=' 'default form: literal snapshot, open decision'
fi
