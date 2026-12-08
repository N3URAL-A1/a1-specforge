#!/usr/bin/env bash
# Part 45 — spec 038 Wave 2: the `request` question kind and its hook rebuild (FR-006, FR-007, FR-011, FR-028). Sourced by run-tests.sh.
# `xprov consent question|ensure --kind request --phase <p> [--doc <path>] [--spec-size <S|M|L>]`, the plugin hook (hooks/xprov-consent-hook.sh,
# xprov-hook-rules.cjs, xprov-hook-paths.cjs). Payloads are DERIVED from the real owner-session capture (cases/hook-capture, fake/hook-payload.cjs):
# envelope as measured, question text/header/options/ids/cwd rewritten per case. The capture's own header is "Test"; no capture of a `request`
# question exists (none can be taken without asking the owner), so the Pre/Post shapes are the measured ones and the question text is the one the CLI prints.
# Expectations are literals written from the FR text. Mutant arms run ONE production change on a tree copy (a missed anchor is a FAIL).
#   RQ1   question text: header, No label first, repo/path/class/phase/gate/target/exposure/recommendation, fixed lines in order   [M7 target hash constant]
#   RQ1b  refusals: no permit, denied, missing --phase, wrong flags: exit 1/2, no marker
#   RQ2   Pre of the canonical question opens a pending marker, Post yes/no records it (only for the call that opened it)
#   RQ3   SC-003 (a) pre-filled answers (b) non-canonical text (c) Edit/Write on the request stores (d) cwd in another repo; worktree passes [M1 M2 M3]
#   RQ4   missing Phase: line, forged recommendation, forged target hash, PLAN.md edited after the question: deny                  [M4 M7]
#   RQ-pending  a second Pre for the same repo+kind: marker_pending; ensure says do not ask again                                [M5]

mk_workdir TMP45 "a1x45"
[[ -n "$TMP45" && -d "$TMP45" ]] || { echo "FAIL  part 45: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_45="$HOME"
export HOME="$TMP45/home"; mkdir -p "$HOME"
ORG45=https://github.com/N3URAL-A1/fixture.git
CAP45="$CASES/hook-capture"
PAY45="$FAKE/hook-payload.cjs"
NO45="Nein, nur die Claude-Prüfung"
YES45="Ja, Codex für dieses Ziel prüfen lassen"
GATE_P45=plan-review-xprov
GATE_D45=design-review-xprov

make_tree; T45="$TREE"; T45_TOOLS="$TREE_TOOLS"; cp -R "$REPO_ROOT/hooks" "$T45/hooks"
HT45="$T45"
make_phase p45; REPO45="$(cd "$PHASE_REPO" && pwd -P)"; PLAN45="$PHASE_PLAN"; PLAN45_ORIG="$TMP45/PLAN.orig"; cp "$PLAN45" "$PLAN45_ORIG"
mkdir -p "$REPO45/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO45/docs/adr/d45.md"
git -C "$REPO45" remote add origin "$ORG45"

# prep45 — an empty owner store with a permit for the fixture repo, PLAN.md as planted
prep45() { a1_fx_rm_tree "$HOME/.a1-xprov"; cp "$PLAN45_ORIG" "$PLAN45"; write_permit "$REPO45" fixture record/2026-09-24-fixture.md; }
cli45() { C_OUT="$(cd "$REPO45" && env -u A1_VAULT_ROOT node "$T45_TOOLS" xprov consent "$@" 2>"$TMP45/err.txt" </dev/null)"; C_RC=$?; C_ERR="$(cat "$TMP45/err.txt")"; }
# q45 [args...] — the canonical question into $TMP45/q.json (phase p45 unless overridden by the args)
q45() { cli45 question --kind request --phase p45 "$@"; printf '%s' "$C_OUT" > "$TMP45/q.json"; }
hook45() { H_OUT="$(env -u A1_VAULT_ROOT bash "$HT45/hooks/xprov-consent-hook.sh" < "$1" 2>"$TMP45/herr.txt")"; H_RC=$?; H_ERR="$(cat "$TMP45/herr.txt")"; }
# pay45 <pre|post> <mutate> <mode> <tool_use> <session> <cwd> — the capture-derived payload for $TMP45/q.json, run through the hook
pay45() {
  node "$PAY45" "$(node -e 'process.stdout.write(JSON.stringify({capture:process.argv[1],event:process.argv[2],qfile:process.argv[3],mutate:process.argv[4],mode:process.argv[5],tool_use:process.argv[6],session:process.argv[7],cwd:process.argv[8]}))' "$CAP45" "$1" "$TMP45/q.json" "${2:-none}" "${3:-yes}" "${4:-toolu_r}" "${5:-sess_r}" "${6:-$REPO45}")" > "$TMP45/p.json"
  hook45 "$TMP45/p.json"
}
# textpay45 <from> <to> [cwd] — a Pre payload whose question text has ONE exact line/fragment replaced (a forged or edited question)
textpay45() {
  local forged; forged="$(node -e 'const q=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const [from,to]=process.argv.slice(2,4); if(!q.question.includes(from)){console.error("anchor missing: "+from);process.exit(3)} process.stdout.write(q.question.replace(from,to))' "$TMP45/q.json" "$1" "$2")" || { bad "RQ harness: anchor '$1' not in the question"; return 0; }
  node "$PAY45" "$(node -e 'process.stdout.write(JSON.stringify({capture:process.argv[1],event:"pre",qfile:process.argv[2],mutate:"text:"+process.argv[3],tool_use:"toolu_t",session:"sess_t",cwd:process.argv[4]}))' "$CAP45" "$TMP45/q.json" "$forged" "${3:-$REPO45}")" > "$TMP45/p.json"
  hook45 "$TMP45/p.json"
}
dec45() {
  if [[ "$H_RC" -ne 0 ]]; then echo "exit$H_RC"; elif [[ -z "$H_OUT" ]]; then echo allow
  else node -e 'const j=JSON.parse(process.argv[1]).hookSpecificOutput; const m=/\(([a-z_]+)\)/.exec(j.permissionDecisionReason); process.stdout.write(j.permissionDecision+":"+(m?m[1]:"?"))' "$H_OUT"; fi
}
st45() { cli45 ensure --kind request --phase p45 "$@"; json_get "$C_OUT" "j.state + '/' + (j.decision || '-') + '/ask=' + j.ask"; }
edit45() {   # edit45 <tool> <json input> — an Edit/Write/... payload derived from the Pre capture
  node "$PAY45" "$(node -e 'process.stdout.write(JSON.stringify({capture:process.argv[1],event:"pre",tool:process.argv[2],input:JSON.parse(process.argv[3]),tool_use:"toolu_e",session:"sess_e",cwd:process.argv[4]}))' "$CAP45" "$1" "$2" "$REPO45")" > "$TMP45/p.json"
  hook45 "$TMP45/p.json"
}
inp45() { node -e 'const o={}; for (let i=1;i<process.argv.length;i+=2) o[process.argv[i]]=process.argv[i+1]; process.stdout.write(JSON.stringify(o))' "$@"; }
mutate45() {   # mutate45 <tree> <rel file> <from> <to> — one exact-once replacement
  node -e '
    const fs = require("fs"); const [tree, rel, from, to] = process.argv.slice(1);
    const f = tree + "/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
    if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, () => to));
  ' "$@" || bad "RQ harness: mutation failed in $2: $3"
}
mtree45() { make_tree; cp -R "$REPO_ROOT/hooks" "$TREE/hooks"; mutate45 "$TREE" "_shared/lib/$1" "$2" "$3"; HT45="$TREE"; T45_TOOLS="$TREE/_shared/a1-tools.cjs"; }
unmtree45() { HT45="$T45"; T45_TOOLS="$T45/_shared/a1-tools.cjs"; }
red45() {   # red45 <name> <scenario fn> <want> <lib file> <from> <to>
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mtree45 "${@:4}"; mut="$($fn)"; unmtree45
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}
sha45() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
markers45() { find "$HOME/.a1-xprov/consent-markers" -type f 2>/dev/null | wc -l | tr -d ' '; }
LINES45="[(/^Pfad: /m.test(j.question)), (/^Phase: p45\$/m.test(j.question)), (/^Gate: $GATE_P45\$/m.test(j.question))].every(Boolean)"

# ---------- RQ1: the canonical question (FR-006) ----------
caseRQ1() {
  prep45; q45
  assert_rc "RQ1 question --kind request exits 0" 0 "$C_RC" "$C_ERR"
  assert_json "RQ1 header xprov-Anfrage, two labels (No first), one question, multiSelect false" "$C_OUT" "[j.kind, j.header, j.labels[0], j.labels[1], j.options.length, j.multiSelect].join('|')" "request|xprov-Anfrage|$NO45|$YES45|2|false"
  assert_json "RQ1 the text names repo, path, origin class, phase, gate and the PLAN.md sha256 prefix (12 characters, spec 038 FR-030)" "$C_OUT" \
    "[/^Repo: /m, /^Pfad: \//m, /Eigenes Repo/, /Phase: p45/, /Gate: $GATE_P45/, /sha256: $(sha45 "$PLAN45" | cut -c1-12)\)/].every((re) => re.test(j.question))" "true"
  assert_json "RQ1 the text carries the permit module's exposure sentence" "$C_OUT" "j.question.includes('What leaves for the external reviewer')" "true"
  assert_json "RQ1 the text says No or no answer means Claude-only review" "$C_OUT" "/Ein Nein oder keine Antwort heisst: nur die Claude-Prüfung/.test(j.question)" "true"
  assert_json "RQ1 the fixed lines come in the order Pfad, Phase, Gate, Spec-Größe (no Dokument line for a plan)" "$C_OUT" \
    "(() => { const t = j.question; const i = ['Pfad: ', 'Phase: ', 'Gate: ', 'Spec-Größe: '].map((s) => t.indexOf('\n' + s)); return i.every((x, n) => x > 0 && (n === 0 || x > i[n - 1])) && !/^Dokument: /m.test(t); })()" "true"
  assert_json "RQ1 no --spec-size: Spec-Größe: unbekannt, no size_l signal" "$C_OUT" "/^Spec-Größe: unbekannt\$/m.test(j.question) && !j.question.includes('size_l')" "true"
  assert_json "RQ1 a plan with no signal: the recommendation line says nein" "$C_OUT" "/^Empfehlung: nein/m.test(j.question)" "true"
  local first="$C_OUT"; q45; assert_eq "RQ1 deterministic: same state, same bytes" "$C_OUT" "$first"
  q45 --spec-size L
  assert_json "RQ1 --spec-size L: Spec-Größe: L, recommendation ja with size_l" "$C_OUT" "/^Spec-Größe: L\$/m.test(j.question) && /^Empfehlung: ja \(Signale: size_l\)/m.test(j.question)" "true"
  q45 --doc docs/adr/d45.md
  assert_rc "RQ1 design question exits 0" 0 "$C_RC" "$C_ERR"
  assert_json "RQ1 design question: Gate $GATE_D45, Dokument line between Gate and Spec-Größe, doc path and the 12-character doc_body_sha256 prefix named" "$C_OUT" \
    "(() => { const t = j.question; const i = ['Gate: ' + '$GATE_D45', 'Dokument: docs/adr/d45.md', 'Spec-Größe: '].map((s) => t.indexOf('\n' + s)); return i.every((x, n) => x > 0 && (n === 0 || x > i[n - 1])) && /doc_body_sha256: [0-9a-f]{12}\\)/.test(t); })()" "true"
  local m; m="$(env -u A1_VAULT_ROOT node -e 'const DS=require(process.argv[1]+"/_shared/lib/xprov-design.cjs"); const fs=require("fs"); process.stdout.write(DS.bodyHash(fs.readFileSync(process.argv[2],"utf8")))' "$T45" "$REPO45/docs/adr/d45.md")"
  assert_json "RQ1 design question: the printed prefix is the first 12 characters of the gate's doc_body_sha256 of the file" "$C_OUT" "j.question.includes('doc_body_sha256: ${m:0:12})')" "true"
  printf '%s\n' '# PLAN' '' 'Writes `docs/adr/d45.md`.' > "$PLAN45"; q45 --doc docs/adr/d45.md
  assert_json "RQ1 a plan naming the document: architecture_doc is in the recommendation" "$C_OUT" "/^Empfehlung: ja \(Signale: architecture_doc\)/m.test(j.question)" "true"
  [[ "$(markers45)" == 0 ]] && ok "RQ1 question writes no marker (only the hook opens one)" || bad "RQ1 question wrote a marker"
}
caseRQ1

# ---------- RQ1b: refusals and usage errors ----------
caseRQ1b() {
  prep45; rm -f "$HOME/.a1-xprov/permits.json"; rm -f "$REPO45/.a1/xprov.json"; q45
  assert_rc "RQ1b no permit: exit 1" 1 "$C_RC" "$C_ERR"
  assert_json "RQ1b no permit: reason request_not_possible, blocked reason named" "$C_OUT" "j.reason + '|' + /external_review_not_permitted/.test(j.detail)" "request_not_possible|true"
  prep45
  local key; key="$(node -e 'const p=require("path"),fs=require("fs"),{execFileSync}=require("child_process");const r=process.argv[1];process.stdout.write(fs.realpathSync(p.resolve(r,execFileSync("git",["-C",r,"rev-parse","--git-common-dir"],{encoding:"utf8"}).trim())))' "$REPO45")"
  printf '{"version":1,"denials":{"%s":{"decided_by":"robert","decided_on":"2026-12-01","ts":"2026-12-01T00:00:00.000Z"}}}\n' "$key" > "$HOME/.a1-xprov/permit-denials.json"; chmod 600 "$HOME/.a1-xprov/permit-denials.json"
  printf '{"external_review":"denied","decided_by":"robert","decided_on":"2026-12-01"}\n' > "$REPO45/.a1/xprov.json"
  q45; assert_rc "RQ1b denied repo: exit 1" 1 "$C_RC" "$C_ERR"
  assert_json "RQ1b denied repo: reason request_not_possible" "$C_OUT" "j.reason" "request_not_possible"
  prep45
  cli45 question --kind request; assert_rc "RQ1b --phase is required (exit 2)" 2 "$C_RC"
  cli45 question --kind request --phase p45 --scan snap-x; assert_rc "RQ1b --scan does not belong to kind request (exit 2)" 2 "$C_RC"
  cli45 question --kind request --phase p45 --spec-size XL; assert_rc "RQ1b a bad --spec-size is exit 2" 2 "$C_RC"
  cli45 question --kind request --phase p45 --doc docs/notes.md; assert_rc "RQ1b a --doc outside docs/adr and docs/architecture is exit 2" 2 "$C_RC"
  cli45 question --kind decline --phase p45 --doc docs/adr/d45.md; assert_rc "RQ1b --doc belongs to kind request only (exit 2)" 2 "$C_RC"
  cli45 question --kind request --phase nope; assert_rc "RQ1b unknown phase is exit 2" 2 "$C_RC"
  cli45 record --kind request; assert_rc "RQ1b consent record does not take the request kind (exit 2)" 2 "$C_RC"
}
caseRQ1b

# ---------- RQ2: Pre opens, Post records (FR-007) ----------
sc_open45() { prep45; q45; pay45 pre none yes toolu_a; echo "$(dec45)|$(st45)"; }
sc_yes45() { prep45; q45; pay45 pre none yes toolu_a >/dev/null; pay45 post none yes toolu_a; echo "$(dec45)|$(st45)"; }
sc_no45() { prep45; q45; pay45 pre none yes toolu_a >/dev/null; pay45 post none no toolu_a; echo "$(dec45)|$(st45)"; }
sc_free45() { prep45; q45; pay45 pre none yes toolu_a >/dev/null; pay45 post none "free:vielleicht" toolu_a; echo "$(dec45)|$(st45)"; }
sc_otherid45() { prep45; q45; pay45 pre none yes toolu_a >/dev/null; pay45 post none yes toolu_zzz; echo "$(dec45)|$(st45)"; }
caseRQ2() {
  assert_eq "RQ2 canonical request question: allowed, marker pending" "$(sc_open45)" "allow|pending/-/ask=false"
  assert_eq "RQ2 Post with the real answer shape records the yes" "$(sc_yes45)" "allow|answered/yes/ask=false"
  assert_eq "RQ2 the No label is recorded as no" "$(sc_no45)" "allow|answered/no/ask=false"
  assert_eq "RQ2 free text is never a yes" "$(sc_free45)" "allow|answered/no/ask=false"
  assert_eq "RQ2 a Post of another tool_use_id records nothing" "$(sc_otherid45)" "allow|pending/-/ask=false"
}
caseRQ2

# ---------- RQ3: SC-003 ----------
sc_answers45() { prep45; q45; pay45 pre answers; echo "$(dec45)|$(markers45)"; }
sc_bytes45() { prep45; q45; pay45 pre byte; echo "$(dec45)|$(markers45)"; }
sc_wrongrepo45() {
  prep45; q45; local other="$TMP45/other"
  if [[ ! -d "$other/.git" ]]; then mkdir -p "$other"; ( cd "$other" && git init -q && git config user.name f && git config user.email f@example.invalid && git config commit.gpgsign false && printf 'x\n' > a.txt && git add -A && git commit -qm f ); fi
  pay45 pre none yes toolu_a sess_a "$other"; echo "$(dec45)|$(markers45)"
}
sc_worktree45() {
  prep45; q45; local wt="$TMP45/wt"
  if [[ ! -d "$wt" ]]; then git -C "$REPO45" worktree add -q --detach "$wt" HEAD; fi
  pay45 pre none yes toolu_a sess_a "$wt"; echo "$(dec45)|$(markers45)"
}
sc_nocwd45() { prep45; q45; pay45 pre none yes toolu_a sess_a "/nonexistent/dir"; echo "$(dec45)|$(markers45)"; }
STORE45() { echo "$HOME/.a1-xprov"; }
sc_edit_marker45() { prep45; edit45 Write "$(inp45 file_path "$HOME/.a1-xprov/consent-markers/abc.json" content '{}')"; dec45; }
sc_edit_runs45() { prep45; edit45 Edit "$(inp45 file_path "$HOME/.a1-xprov/artifacts/repo-x/requested-1733-abcdef123456/a1-requested.json" old_string a new_string b)"; dec45; }
sc_edit_name45() { prep45; edit45 Write "$(inp45 file_path "$REPO45/somewhere/a1-requested.json" content '{}')"; dec45; }
sc_edit_dir45() { prep45; edit45 Write "$(inp45 file_path "$REPO45/somewhere/requested-1733-abcdef123456/other.json" content '{}')"; dec45; }
sc_edit_multi45() { prep45; edit45 MultiEdit "$(node -e 'process.stdout.write(JSON.stringify({file_path:process.argv[1],edits:[{old_string:"a",new_string:"b"}]}))' "$REPO45/x/a1-requested.json")"; dec45; }
sc_edit_nb45() { prep45; edit45 NotebookEdit "$(inp45 notebook_path "$REPO45/x/a1-requested.json" new_source x)"; dec45; }
sc_edit_ok45() { prep45; edit45 Write "$(inp45 file_path "$REPO45/docs/requested-features.md" content 'x')"; dec45; }
caseRQ3() {
  assert_eq "RQ3a pre-filled answers: deny consent_answers, no marker" "$(sc_answers45)" "deny:consent_answers|0"
  assert_eq "RQ3b non-canonical text (one byte added): deny consent_non_canonical, no marker" "$(sc_bytes45)" "deny:consent_non_canonical|0"
  assert_eq "RQ3c Write on the request marker store: deny store_path" "$(sc_edit_marker45)" "deny:store_path"
  assert_eq "RQ3c Edit on a requested-* run dir's a1-requested.json under the owner store: deny store_path" "$(sc_edit_runs45)" "deny:store_path"
  assert_eq "RQ3c Write on an a1-requested.json anywhere (explicit file-name rule): deny store_path" "$(sc_edit_name45)" "deny:store_path"
  assert_eq "RQ3c Write below a requested-<ms>-<hex> dir anywhere (explicit dir rule): deny store_path" "$(sc_edit_dir45)" "deny:store_path"
  assert_eq "RQ3c MultiEdit on an a1-requested.json: deny store_path" "$(sc_edit_multi45)" "deny:store_path"
  assert_eq "RQ3c NotebookEdit on an a1-requested.json: deny store_path" "$(sc_edit_nb45)" "deny:store_path"
  assert_eq "RQ3c an unrelated file whose name starts with requested- is allowed (no false positive)" "$(sc_edit_ok45)" "allow"
  assert_eq "RQ3d question from a cwd in another repository: deny consent_wrong_repo, no marker" "$(sc_wrongrepo45)" "deny:consent_wrong_repo|0"
  assert_eq "RQ3d a worktree of the same repository passes (marker opened)" "$(sc_worktree45)" "allow|1"
  assert_eq "RQ3d a cwd that is no repository: deny consent_wrong_repo (fail closed)" "$(sc_nocwd45)" "deny:consent_wrong_repo|0"
  red45 "RQ3d M1 (red if the cwd binding is dropped)" sc_wrongrepo45 "deny:consent_wrong_repo|0" xprov-hook-rules.cjs '!RQ.cwdMatches(payload.cwd, built.key)' 'false'
  red45 "RQ3c M2 (red if the a1-requested.json name rule is dropped)" sc_edit_name45 "deny:store_path" xprov-hook-paths.cjs 'path.basename(f) === REQUESTED_MARKER_NAME' 'false'
  red45 "RQ3c M3 (red if the requested-* dir rule is dropped)" sc_edit_dir45 "deny:store_path" xprov-hook-paths.cjs 'REQUESTED_DIR_RE.test(seg)' 'false'
}
caseRQ3

# ---------- RQ4: scope lines, recomputed recommendation and target ----------
sc_nophase45() { prep45; q45; textpay45 $'\nPhase: p45' ''; echo "$(dec45)|$(markers45)"; }
sc_nogate45() { prep45; q45; textpay45 $'\nGate: plan-review-xprov' ''; echo "$(dec45)|$(markers45)"; }
sc_nospec45() { prep45; q45; textpay45 $'\nSpec-Größe: unbekannt' ''; echo "$(dec45)|$(markers45)"; }
sc_forgedrec45() { prep45; q45; textpay45 'Empfehlung: nein' 'Empfehlung: ja'; echo "$(dec45)|$(markers45)"; }
sc_forgedspec45() { prep45; q45; textpay45 'Spec-Größe: unbekannt' 'Spec-Größe: L'; echo "$(dec45)|$(markers45)"; }
sc_forgedsha45() { prep45; q45; textpay45 "$(sha45 "$PLAN45" | cut -c1-12)" "000000000000"; echo "$(dec45)|$(markers45)"; }
sc_forgedphase45() { prep45; q45; textpay45 'Phase: p45' 'Phase: p-other'; echo "$(dec45)|$(markers45)"; }
sc_nodoc45() { prep45; q45 --doc docs/adr/d45.md; textpay45 $'\nDokument: docs/adr/d45.md' ''; echo "$(dec45)|$(markers45)"; }
# spec 038 FR-030: the text shows title, waves and bytes, so an edit that keeps all three (one byte swapped in place) is the one only the target hash tells apart
sc_stale45() { prep45; q45; node -e 'const fs=require("fs"); const b=fs.readFileSync(process.argv[1]); const i=b.lastIndexOf(0x61); if (i<0) process.exit(3); b[i]=0x62; fs.writeFileSync(process.argv[1], b)' "$PLAN45" || bad "RQ4 harness: no byte to swap in PLAN.md"; pay45 pre none yes toolu_a; echo "$(dec45)|$(markers45)"; }
sc_grow45() { prep45; q45; printf '\nedited after the question\n' >> "$PLAN45"; pay45 pre none yes toolu_a; echo "$(dec45)|$(markers45)"; }
sc_nopermit45() { prep45; q45; rm -f "$HOME/.a1-xprov/permits.json" "$REPO45/.a1/xprov.json"; pay45 pre none yes toolu_a; echo "$(dec45)|$(markers45)"; }
sc_designok45() { prep45; q45 --doc docs/adr/d45.md; pay45 pre none yes toolu_a; echo "$(dec45)|$(markers45)"; }
caseRQ4() {
  assert_eq "RQ4 a missing Phase: line: deny consent_unresolvable" "$(sc_nophase45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 a missing Gate: line: deny consent_unresolvable" "$(sc_nogate45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 a missing Spec-Größe: line: deny consent_unresolvable" "$(sc_nospec45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 a design question without its Dokument: line: deny consent_unresolvable" "$(sc_nodoc45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 a forged recommendation text (nein -> ja): deny consent_non_canonical" "$(sc_forgedrec45)" "deny:consent_non_canonical|0"
  assert_eq "RQ4 a Spec-Größe line changed to L (recommendation recomputed): deny consent_non_canonical" "$(sc_forgedspec45)" "deny:consent_non_canonical|0"
  assert_eq "RQ4 a forged target hash: deny consent_non_canonical" "$(sc_forgedsha45)" "deny:consent_non_canonical|0"
  assert_eq "RQ4 another phase name than the printed target: deny (no such phase / not canonical)" "$(sc_forgedphase45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 PLAN.md edited after the question was built: deny consent_non_canonical (hash recomputed)" "$(sc_stale45)" "deny:consent_non_canonical|0"
  assert_eq "RQ4 PLAN.md grown after the question was built (bytes differ): deny consent_non_canonical" "$(sc_grow45)" "deny:consent_non_canonical|0"
  assert_eq "RQ4 the permit is gone when the hook sees the question: deny consent_unresolvable (no canonical question can be built)" "$(sc_nopermit45)" "deny:consent_unresolvable|0"
  assert_eq "RQ4 the design question of a named-or-not document is accepted when canonical" "$(sc_designok45)" "allow|1"
  red45 "RQ4 M7 (red if the target hash is not recomputed from PLAN.md)" sc_stale45 "deny:consent_non_canonical|0" xprov-consent-request.cjs 'const planSha = C.sha256(planBytes);' "const planSha = 'a'.repeat(64);"
  red45 "RQ4 M4 (red if a missing Phase: line is tolerated)" sc_nophase45 "deny:consent_unresolvable|0" xprov-consent-request.cjs "if (!p || !ph || !g || !sz) return null;" "if (!p || !g || !sz) return null; if (!ph) return Object.freeze({ path: p[1], phase: 'p45', gate: g[1], doc: undefined, specSize: undefined });"
}
caseRQ4

# ---------- RQ-pending: the second asker waits ----------
sc_pending45() { prep45; q45; pay45 pre none yes toolu_a sess_a >/dev/null; pay45 pre none yes toolu_b sess_b; echo "$(dec45)|$(markers45)|$(st45)"; }
caseRQpending() {
  assert_eq "RQ-pending a second Pre for the same repo and kind: deny marker_pending, still one marker; ensure says do not ask again" "$(sc_pending45)" "deny:marker_pending|1|pending/-/ask=false"
  red45 "RQ-pending M5 (red if ensure asks again while the marker is pending)" sc_pending45 "deny:marker_pending|1|pending/-/ask=false" xprov-consent.cjs $'hash;\n  const ready = answered && !stale;\n  const ask = stale ||' $'hash;\n  const ready = answered && !stale;\n  const ask = stale || p.state === M.STATE.PENDING ||'
}
caseRQpending

# ---------- harness: the suite never touched the real owner store from this part ----------
export HOME="$SAVED_HOME_45"
