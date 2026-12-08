#!/usr/bin/env bash
# Part 52 — spec 038 Wave 9: the Should hardenings of the request path (FR-030, FR-031, FR-032). Sourced by run-tests.sh.
# Hook payloads are DERIVED from the real owner-session capture (cases/hook-capture, fake/hook-payload.cjs), runner calls are counted by the fake
# runner (FAKE_RUNNER_COUNT_FILE); the real Codex is never reached. Expectations are literals written from the FR text. Mutant arms run production
# changes on a tree copy (a missed anchor is a FAIL); every scenario prints one comparable line.
#   SH1  FR-030 readable question: PLAN.md title (cut to 120), wave count, bytes; document path and bytes; hashes only as 12-character prefixes,
#        the marker binds the full hash; a title edit after the question is non-canonical at the hook (rebuild uses the same builder)   [M1 M2]
#   SH2  FR-031 Edit/Write/MultiEdit/NotebookEdit on .a1/phases/*/xreview/** are denied; the host dispositions file stays writable; Bash is tier 0   [M3]
#   SH3  FR-032 24 h expiry: 25 h old claim = request_expired with 0 runner calls, 23 h = one spawn; a retry of a request that already spawned is
#        not expired; a malformed claimed_at is expired (fail closed)                                                                [M4 M5]
#   SH-ttl-late  the 10-minute consent marker TTL: an answer given after it is no answer (no yes is claimable)                              [M6]

mk_workdir TMP52 "a1x52"
[[ -n "$TMP52" && -d "$TMP52" ]] || { echo "FAIL  part 52: mktemp failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_52="$HOME"
export HOME="$TMP52/home"; mkdir -p "$HOME/.codex"; printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"
COUNT52="$TMP52/count.txt"
ORG52=https://github.com/N3URAL-A1/fixture.git
CAP52="$CASES/hook-capture"
PAY52="$FAKE/hook-payload.cjs"
NO52="Nein, nur die Claude-Prüfung"
YES52="Ja, Codex für dieses Ziel prüfen lassen"
OK52='{"FAKE_RUNNER_CASE":"approved"}'

# mktree52 — make_tree + the plugin hooks; inside a mutant arm the production changes of MUT52_JSON ([[lib file, from, to], …], each needle exactly once)
mktree52() {
  make_tree; cp -R "$REPO_ROOT/hooks" "$TREE/hooks"
  [[ -z "${MUT52_JSON:-}" ]] && return 0
  node -e '
    const fs = require("fs"); const tree = process.argv[1];
    for (const [rel, from, to] of JSON.parse(process.argv[2])) {
      const f = tree + "/_shared/lib/" + rel; const s = fs.readFileSync(f, "utf8"); const n = s.split(from).length - 1;
      if (n !== 1) { console.error("mutation needle count " + n + " in " + rel + ": " + from.slice(0, 70)); process.exit(3); }
      fs.writeFileSync(f, s.replace(from, () => to));
    }
  ' "$TREE" "$MUT52_JSON" || bad "SH harness: mutation failed: $MUT52_JSON"
}
red52() {   # red52 <name> <scenario fn> <want> <json [[lib file, from, to], …]> — the scenario on the real tree gives <want>; with the production change it does not
  local name="$1" fn="$2" want="$3" got mut
  got="$($fn)"
  [[ "$got" == "$want" ]] || { bad "$name: real tree gave '$got', wanted '$want'"; return 0; }
  mut="$(MUT52_JSON="$4" $fn)"
  [[ "$mut" != "$want" ]] && ok "$name RED [mutant]: with the production change the outcome flips ('$want' -> '$mut')" || bad "$name RED [mutant]: the guard is dead, the mutant still gives '$mut'"
}
# prep52 [plan file] — fresh tree, phase repo p52 (own-org origin, permit, one ADR file), compliant home, empty owner store. Sets TREE*, PHASE_*, REPO52.
prep52() {
  a1_fx_rm_tree "$HOME/.a1-xprov"; rm -f "$COUNT52"
  mktree52; make_phase p52 ${1:+"$1"}
  mkdir -p "$PHASE_REPO/docs/adr"; printf '# ADR\n\nBody of the decision with a Ü.\n' > "$PHASE_REPO/docs/adr/d52.md"
  ( cd "$PHASE_REPO" && git add -A && git commit -qm "fixture: adr" && git remote add origin "$ORG52" )
  write_permit "$PHASE_REPO" fixture record/2026-09-24-fixture.md
  make_home; ln -sf "$HOME/.codex/auth.json" "$XHOME/auth.json"; export A1_XPROV_CODEX_HOME="$XHOME"
  REPO52="$(cd "$PHASE_REPO" && pwd -P)"
}
cli52() { C_OUT="$(cd "$REPO52" && env -u A1_VAULT_ROOT node "$TREE_TOOLS" xprov consent "$@" 2>"$TMP52/err.txt" </dev/null)"; C_RC=$?; C_ERR="$(cat "$TMP52/err.txt")"; }
q52() { cli52 question --kind request --phase p52 "$@"; printf '%s' "$C_OUT" > "$TMP52/q.json"; }
hook52() { H_OUT="$(env -u A1_VAULT_ROOT bash "$TREE/hooks/xprov-consent-hook.sh" < "$1" 2>"$TMP52/herr.txt")"; H_RC=$?; H_ERR="$(cat "$TMP52/herr.txt")"; }
pay52() {   # pay52 <pre|post> <mode> <tool_use> <session> — the capture-derived payload for $TMP52/q.json, run through the hook
  node "$PAY52" "$(node -e 'process.stdout.write(JSON.stringify({capture:process.argv[1],event:process.argv[2],qfile:process.argv[3],mutate:"none",mode:process.argv[4],tool_use:process.argv[5],session:process.argv[6],cwd:process.argv[7]}))' "$CAP52" "$1" "$TMP52/q.json" "${2:-yes}" "${3:-toolu_s}" "${4:-sess_s}" "$REPO52")" > "$TMP52/p.json"
  hook52 "$TMP52/p.json"
}
dec52() {
  if [[ "$H_RC" -ne 0 ]]; then echo "exit$H_RC"; elif [[ -z "$H_OUT" ]]; then echo allow
  else node -e 'const j=JSON.parse(process.argv[1]).hookSpecificOutput; const m=/\(([a-z_]+)\)/.exec(j.permissionDecisionReason); process.stdout.write(j.permissionDecision+":"+(m?m[1]:"?"))' "$H_OUT"; fi
}
edit52() {   # edit52 <tool> <json input> [cwd] — an Edit/Write/... payload derived from the Pre capture
  node "$PAY52" "$(node -e 'process.stdout.write(JSON.stringify({capture:process.argv[1],event:"pre",tool:process.argv[2],input:JSON.parse(process.argv[3]),tool_use:"toolu_e",session:"sess_e",cwd:process.argv[4]}))' "$CAP52" "$1" "$2" "${3:-$REPO52}")" > "$TMP52/p.json"
  hook52 "$TMP52/p.json"
}
inp52() { node -e 'const o={}; for (let i=1;i<process.argv.length;i+=2) o[process.argv[i]]=process.argv[i+1]; process.stdout.write(JSON.stringify(o))' "$@"; }
sha52() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
markerfile52() { find "$HOME/.a1-xprov/artifacts" -name a1-requested.json 2>/dev/null | sort | tail -n 1; }

# ---------- SH1: the readable question (FR-030) ----------
# plan52 <title> — a three-wave PLAN.md with a multi-byte character, so that bytes and characters differ
plan52() { printf '# %s\n\n## Wave 1 — one\n\nÜ body\n\n## Wave 2 — two\n\n## Wave 3 — three\n' "$1" > "$TMP52/plan.src"; }
sc_title52() {   # the Titel line of a 150-character title
  plan52 "$(printf 'A%.0s' $(seq 1 150))"; prep52 "$TMP52/plan.src"; q52
  json_get "$C_OUT" "(j.question.split('\n').find((l) => l.startsWith('Titel: ')) || 'none')" | tr -d '\n'
}
sc_umfang52() { plan52 "Short title"; prep52 "$TMP52/plan.src"; q52; json_get "$C_OUT" "j.question.split('\n').filter((l) => l.startsWith('Titel: ') || l.startsWith('Umfang: ')).join('|')" | tr -d '\n'; }
sc_prefix52() {   # 12-character prefix of the plan hash visible, no 64-character run in the text
  plan52 "Short title"; prep52 "$TMP52/plan.src"; q52; local full; full="$(sha52 "$REPO52/.a1/phases/p52/PLAN.md")"
  json_get "$C_OUT" "[j.question.includes('sha256: ${full:0:12})'), j.question.includes('${full:0:13}'), /[0-9a-f]{64}/.test(j.question)].join('/')" | tr -d '\n'
}
sc_design52() {
  plan52 "Short title"; prep52 "$TMP52/plan.src"; q52 --doc docs/adr/d52.md
  local full; full="$(sha52 "$REPO52/docs/adr/d52.md")"
  json_get "$C_OUT" "[/^Dokument: docs\/adr\/d52.md\$/m.test(j.question), /^Umfang: [0-9]+ Bytes\$/m.test(j.question), /doc_body_sha256: [0-9a-f]{12}\)/.test(j.question), /[0-9a-f]{64}/.test(j.question)].join('/')" | tr -d '\n'
}
sc_marker52() {   # the claim stores the FULL plan hash although the text shows 12 characters
  plan52 "Short title"; prep52 "$TMP52/plan.src"; xp_grant_request "$REPO52" p52 || return 0
  json_get "$(cat "$(markerfile52)")" "j.plan_sha256 === '$(sha52 "$REPO52/.a1/phases/p52/PLAN.md")' && j.plan_sha256.length === 64" | tr -d '\n'
}
sc_rebuild52() {   # the canonical question is allowed by the hook; the same question after a title edit is non-canonical
  plan52 "Short title"; prep52 "$TMP52/plan.src"; q52; cp "$TMP52/q.json" "$TMP52/q.orig"
  pay52 pre yes toolu_a; local first; first="$(dec52)"
  a1_fx_rm_tree "$HOME/.a1-xprov/consent-markers"
  plan52 "Short titlf"; cp "$TMP52/plan.src" "$REPO52/.a1/phases/p52/PLAN.md"; cp "$TMP52/q.orig" "$TMP52/q.json"
  pay52 pre yes toolu_b; echo "$first|$(dec52)"
}
caseSH1() {
  assert_eq "SH1 a 150-character title is cut to 120 characters (119 plus the ellipsis)" "$(sc_title52)" "Titel: $(printf 'A%.0s' $(seq 1 119))…"
  local bytes; plan52 "Short title"; bytes="$(wc -c < "$TMP52/plan.src" | tr -d ' ')"
  assert_eq "SH1 the question shows the title, the wave count and the byte size (bytes, not characters)" "$(sc_umfang52)" "Titel: Short title|Umfang: 3 Waves, $bytes Bytes"
  assert_eq "SH1 the plan hash shows as a 12-character prefix only (no 13th character, no 64-character run)" "$(sc_prefix52)" "true/false/false"
  assert_eq "SH1 a document question shows path, byte size and a 12-character prefix of doc_body_sha256" "$(sc_design52)" "true/true/true/false"
  assert_eq "SH1 the claim binds the full 64-character plan hash in the marker" "$(sc_marker52)" "true"
  assert_eq "SH1 the hook rebuild with the new text: the canonical question is allowed, a title edit after the question is non-canonical" "$(sc_rebuild52)" "allow|deny:consent_non_canonical"
  red52 "SH1 M1 (red if the title is not cut)" sc_title52 "Titel: $(printf 'A%.0s' $(seq 1 119))…" '[["xprov-consent-request.cjs","C.clip(Q.clean(r.planTitle), TITLE_MAX_CHARS)","Q.clean(r.planTitle)"]]'
  red52 "SH1 M2 (red if the full hash is printed)" sc_prefix52 "true/false/false" '[["xprov-consent-request.cjs","const shortHash = (h) => String(h).slice(0, HASH_PREFIX_CHARS);","const shortHash = (h) => String(h);"]]'
}
caseSH1

# ---------- SH2: Edit/Write on xreview/** (FR-031) ----------
XR52() { echo "$REPO52/.a1/phases/p52/xreview"; }
# one preparation, many decisions: the XR cases do not need a fresh tree each (the hook is stateless for tool calls)
decide52() { local tool="$1" file="$2" in; case "$tool" in
    MultiEdit) in="$(node -e 'process.stdout.write(JSON.stringify({file_path:process.argv[1],edits:[{old_string:"a",new_string:"b"}]}))' "$file")" ;;
    NotebookEdit) in="$(inp52 notebook_path "$file" new_source x)" ;;
    Write) in="$(inp52 file_path "$file" content '[]')" ;;
    *) in="$(inp52 file_path "$file" old_string a new_string b)" ;; esac
  edit52 "$tool" "$in"; dec52; }
sc_xr_write52() { prep52; decide52 Write "$(XR52)/index.json"; }
caseSH2() {
  prep52
  assert_eq "SH2 Write on xreview/index.json: deny store_path" "$(decide52 Write "$(XR52)/index.json")" "deny:store_path"
  assert_eq "SH2 Edit on xreview/index.json: deny store_path" "$(decide52 Edit "$(XR52)/index.json")" "deny:store_path"
  assert_eq "SH2 MultiEdit on xreview/index.json: deny store_path" "$(decide52 MultiEdit "$(XR52)/index.json")" "deny:store_path"
  assert_eq "SH2 NotebookEdit on a file below xreview/: deny store_path" "$(decide52 NotebookEdit "$(XR52)/x.ipynb")" "deny:store_path"
  assert_eq "SH2 Write on a file in a subdirectory of xreview/: deny store_path" "$(decide52 Write "$(XR52)/runs/a/findings.json")" "deny:store_path"
  assert_eq "SH2 the worktree form (any checkout path, a phase of another name): deny store_path" "$(decide52 Write "/srv/a1-worktrees/feat-x/.a1/phases/p-other/xreview/index.json")" "deny:store_path"
  assert_eq "SH2 a path that walks into xreview/ through .. : deny store_path" "$(decide52 Write "$REPO52/.a1/phases/p52/other/../xreview/index.json")" "deny:store_path"
  assert_eq "SH2 upper-case XREVIEW (case-insensitive file systems): deny store_path" "$(decide52 Write "$REPO52/.a1/phases/p52/XREVIEW/index.json")" "deny:store_path"
  mkdir -p "$REPO52/.a1/phases/p52/xreview"; : > "$REPO52/.a1/phases/p52/xreview/index.json"; ln -sfn "$REPO52/.a1/phases/p52/xreview/index.json" "$REPO52/.a1/phases/p52/xreview/link.dispositions.md"
  assert_eq "SH2 a symlink named like a dispositions file that points to xreview/index.json: deny store_path" "$(decide52 Write "$REPO52/.a1/phases/p52/xreview/link.dispositions.md")" "deny:store_path"
  assert_eq "SH2 the host dispositions file of 04b stays writable (host-authored, written with the Write tool)" "$(decide52 Write "$(XR52)/plan-review-xprov-plan-r1.dispositions.md")" "allow"
  assert_eq "SH2 a file merely named dispositions.md is not that file: deny store_path" "$(decide52 Write "$(XR52)/dispositions.md")" "deny:store_path"
  assert_eq "SH2 a dispositions file in a subdirectory of xreview/: deny store_path" "$(decide52 Write "$(XR52)/sub/a.dispositions.md")" "deny:store_path"
  assert_eq "SH2 Write on PLAN.md of the phase is still allowed" "$(decide52 Write "$REPO52/.a1/phases/p52/PLAN.md")" "allow"
  assert_eq "SH2 a sibling directory named xreview-notes is allowed" "$(decide52 Write "$REPO52/.a1/phases/p52/xreview-notes/a.md")" "allow"
  assert_eq "SH2 a directory xreview outside .a1/phases/<phase>/ is allowed" "$(decide52 Write "$REPO52/docs/xreview/a.md")" "allow"
  assert_eq "SH2 .a1/phases/xreview/<file> (a phase named xreview) is allowed" "$(decide52 Write "$REPO52/.a1/phases/xreview/a.md")" "allow"
  red52 "SH2 M3 (red if the xreview rule is dropped)" sc_xr_write52 "deny:store_path" '[["xprov-hook-paths.cjs","if (xreviewGuarded(f)) return { guarded: true, why: XREVIEW_WHY, hint: XREVIEW_HINT };","if (false) return { guarded: true, why: XREVIEW_WHY, hint: XREVIEW_HINT };"]]'
}
caseSH2

# ---------- SH3: a claimed request expires after 24 h (FR-032) ----------
gate52() {
  FAKE_RUNNER_CASE=approved FAKE_RUNNER_BIND_PLAN=1 FAKE_RUNNER_COUNT_FILE="$COUNT52" FAKE_RUNNER_SEQUENCE="${SEQ52:-[$OK52]}" fake_runner_env
  G_OUT="$(cd "$REPO52" && node "$TREE_TOOLS" xprov gate --phase p52 --gate "$GATE_PLAN" --timeout 7 2>"$TMP52/gerr.txt" </dev/null)"; G_RC=$?
  G_ERR="$(cat "$TMP52/gerr.txt")"
}
calls52() { if [[ -f "$COUNT52" ]]; then wc -l < "$COUNT52" | tr -d ' '; else echo 0; fi; }
egress52() { if [[ -f "$HOME/.a1-xprov/egress-audit.jsonl" ]]; then wc -l < "$HOME/.a1-xprov/egress-audit.jsonl" | tr -d ' '; else echo 0; fi; }
age52() {   # age52 <hours | raw string> — sets claimed_at of the claimed request that many hours into the past (a raw non-number is written as it is)
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const m = JSON.parse(fs.readFileSync(f, "utf8")); const h = Number(process.argv[2]);
    m.claimed_at = Number.isFinite(h) ? new Date(Date.now() - h * 3600 * 1000).toISOString() : process.argv[2];
    fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$(markerfile52)" "$1"
}
sum52() { echo "$(json_get "$G_OUT" "j.reason || j.verdict")/$(calls52)/rc$G_RC"; }
sc_age52() { prep52; xp_grant_request "$REPO52" p52 || return 0; age52 "$1"; SEQ52="[$OK52]"; gate52; sum52; }
sc_age25_52() { sc_age52 25; }
sc_age23_52() { sc_age52 23; }
sc_agebad52() { sc_age52 "not-a-date"; }
sc_retry52() {   # one recorded outage, then the claim is 25 h old: the retry of a request that already spawned is not expired
  prep52; xp_grant_request "$REPO52" p52 || return 0
  SEQ52='[{"FAKE_RUNNER_CODEX_STDOUT":"usage-limit"}]'; gate52; local first; first="$(json_get "$G_OUT" "j.reason")/$(calls52)"
  age52 25; rm -f "$COUNT52"; SEQ52="[$OK52]"; gate52
  echo "$first/$(json_get "$G_OUT" "j.verdict")/$(calls52)/$(egress52)"
}
caseSH3() {
  assert_eq "SH3 a claim 25 h old: request_expired (exit 1), 0 runner calls" "$(sc_age25_52)" "request_expired/0/rc1"
  assert_eq "SH3 the expired request wrote no egress line" "$(sc_age25_52 >/dev/null; egress52)" "0"
  assert_eq "SH3 a claim 23 h old still releases its one spawn" "$(sc_age23_52)" "pass/1/rc0"
  assert_eq "SH3 a malformed claimed_at is expired (fail closed), 0 runner calls" "$(sc_agebad52)" "request_expired/0/rc1"
  assert_eq "SH3 a retry after a recorded outage is not expired, whatever the age of the claim (expiry is for the first spawn only)" "$(sc_retry52)" "codex_unavailable/1/pass/1/2"
  red52 "SH3 M4 (red if the 24 h rule is dropped)" sc_age25_52 "request_expired/0/rc1" '[["xprov-request-gate.cjs","if (mine.length === 0 && !claimLive(m, nowMs(o)))","if (false)"]]'
  red52 "SH3 M5 (red if the lifetime is longer than 24 h)" sc_age25_52 "request_expired/0/rc1" '[["xprov-request-gate.cjs","const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;","const REQUEST_TTL_MS = 99 * 60 * 60 * 1000;"]]'
  red52 "SH3 M5b (red if the rule also hits a request that already spawned)" sc_retry52 "codex_unavailable/1/pass/1/2" '[["xprov-request-gate.cjs","if (mine.length === 0 && !claimLive(m, nowMs(o)))","if (!claimLive(m, nowMs(o)))"]]'
}
caseSH3

# ---------- SH-ttl-late: the 10-minute marker TTL (spec edge case) ----------
sc_late52() {   # the owner answers yes after the 10-minute TTL: no yes is claimable
  prep52; q52; pay52 pre yes toolu_l sess_l
  node -e '
    const fs = require("fs"), path = require("path"); const d = path.join(process.env.HOME, ".a1-xprov", "consent-markers");
    for (const n of fs.readdirSync(d)) { const f = path.join(d, n); const m = JSON.parse(fs.readFileSync(f, "utf8")); m.created = new Date(Date.now() - 11 * 60 * 1000).toISOString(); fs.writeFileSync(f, JSON.stringify(m)); }
  '
  pay52 post yes toolu_l sess_l
  cli52 request --phase p52; echo "$(json_get "$C_OUT" "j.reason")/rc$C_RC"
}
sc_ontime52() { prep52; q52; pay52 pre yes toolu_l sess_l; pay52 post yes toolu_l sess_l; cli52 request --phase p52; echo "$(json_get "$C_OUT" "j.state || j.reason")/rc$C_RC"; }
caseSHttl() {
  assert_eq "SH-ttl-late an answer on time is claimable" "$(sc_ontime52)" "requested/rc0"
  assert_eq "SH-ttl-late a yes after the 10-minute TTL is treated as no answer: request_not_confirmed (exit 1)" "$(sc_late52)" "request_not_confirmed/rc1"
  red52 "SH-ttl-late M6 (red if a late answer is recorded as yes)" sc_late52 "request_not_confirmed/rc1" '[["xprov-consent-marker.cjs","const TTL_MS = 10 * 60 * 1000;","const TTL_MS = 10 * 60 * 1000 * 1000;"]]'
}
caseSHttl

# ---------- harness: the suite never touched the real owner store from this part ----------
export HOME="$SAVED_HOME_52"
