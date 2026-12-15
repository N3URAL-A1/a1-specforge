#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 045-stale-dispositions, Wave 3: FR-010..FR-014, `disposition stale`). Not a suite of its own: the name does not match run*.sh.
# Uses the helpers of run-tests.sh: new_repo, dis, store, js, expect, ok, bad, G, R, OUT, RC, ERR, WORK, TOOLS, LIB, add_mock, MOCK_LINE.
# Every equality assert has a count assert beside it. The expected fingerprints of config changes come from the REAL guard / verify code
# (pr-merge-guards.cjs, verify-base.cjs), never from a copy of their logic.

st() { dis stale "$@"; }
ent() { js "(j.entries.find(e=>e.fingerprint==='$1')||{status:'missing'}).status+'|'+(j.entries.find(e=>e.fingerprint==='$1')||{}).reason"; }
sumry() { js 'const s=j.summary;[s.total,s.retired,s.stale,s.live,s.unevaluated].join(",")'; }
shas() { printf '%s|%s|%s' "$(sha256sum "$R/.a1/dispositions.json" 2>/dev/null | cut -d' ' -f1)" "$(G ls-files -s | sha256sum | cut -d' ' -f1)" "$(G status --porcelain | sha256sum | cut -d' ' -f1)"; }
nlocks() { find "$R" -name '*.lock.d' -not -path '*/.git/*' 2>/dev/null | wc -l | tr -d ' '; }
# add_ed <label text>: a fidelity entry for a line text that no test line has (its finding cannot be produced at HEAD)
add_ed() { dis add --kind fidelity --rule mock-of-subject --file tests/mail-rules.test.ts --text "$1" --reason "fixture: line since edited" --by fx >/dev/null; }
# cfg_fp <rule-reason>: the fingerprint merge-check's real guard computes for the base tag..HEAD change (empty when unchanged)
cfg_fp() { node -e '
  const g = require(process.argv[1] + "/pr-merge-guards.cjs");
  const r = g.configChangeChecks(process.argv[2], process.argv[3], []).reasons.filter((x) => x.reason === process.argv[4]);
  process.stdout.write(r.length === 1 ? r[0].fingerprint : "");' "$LIB" "$R" "$(G rev-parse base)" "$1"; }
# verify_fp: the fingerprint the real vb.configChange computes for a verify.json added after base
verify_fp() { node -e '
  const vb = require(process.argv[1] + "/verify-base.cjs");
  const c = vb.configChange(null, require("fs").readFileSync(process.argv[2], "utf8"));
  process.stdout.write(c === null ? "" : c.fingerprint);' "$LIB" "$R/.a1/verify.json"; }
# probe: drives the real cmdStale with an options object (scan limits are function options, not CLI flags)
cat > "$WORK/stale-probe.cjs" <<'EOFP'
const [lib, project, base, optsJson] = process.argv.slice(2);
require(`${lib}/disposition-stale.cjs`).cmdStale(['--project', project, '--base', base], JSON.parse(optsJson));
EOFP
probe() { OUT="$(node "$WORK/stale-probe.cjs" "$LIB" "$R" "$1" "$2" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }

# ---------- S1: FR-010 / FR-011 JSON shape and fidelity live vs stale ----------
new_repo; add_mock >/dev/null; add_ed "a mock line that was edited since"
FP_LIVE="$(store 'j[0].fingerprint')"; FP_OLD="$(store 'j[1].fingerprint')"
G add -A; G commit -q -m store
st --base base
expect "S1 exit 0" 0 "$RC"
expect "S1 stdout is one JSON line (count)" 1 "$(printf '%s\n' "$OUT" | wc -l | tr -d ' ')"
expect "S1 shape: ok, action, base" "true|stale|base" "$(js 'j.ok+"|"+j.action+"|"+j.base')"
expect "S1 key order ok,action,base,summary,entries (count 1)" 1 "$(js 'Object.keys(j).join()==="ok,action,base,summary,entries"?1:0')"
expect "S1 summary total,retired,stale,live,unevaluated" "2,0,1,1,0" "$(sumry)"
expect "S1 entries count equals the entries of the store (count 2)" 2 "$(js 'j.entries.length')"
expect "S1 entry fields in the order of FR-010: kind, fingerprint, status, reason (count 1 for the exact key list)" "kind,fingerprint,status,reason|1" "$(js 'Object.keys(j.entries[0]).join()')|$(js 'j.entries.every(e=>Object.keys(e).join()==="kind,fingerprint,status,reason")?1:0')"
expect "S1 the finding is still produced at HEAD: live finding_at_head" "live|finding_at_head" "$(ent "$FP_LIVE")"
expect "S1 an edited line produces no finding: stale no_finding_at_head" "stale|no_finding_at_head" "$(ent "$FP_OLD")"
expect "S1 entries keep store order (live first)" "$FP_LIVE" "$(js 'j.entries[0].fingerprint')"
expect "S1 no lock dir (count 0)" 0 "$(nlocks)"

# ---------- S2: FR-010 read-only proof ----------
BEFORE="$(shas)"; st --base base; AFTER="$(shas)"
expect "S2 sha256 of the store, git ls-files -s and git status --porcelain unchanged" "$BEFORE" "$AFTER"
expect "S2 the three hashes are real (count of 3 non-empty fields)" 3 "$(printf '%s' "$AFTER" | tr '|' '\n' | grep -c .)"
mkdir "$R/.a1/dispositions.json.lock.d"; printf '4242:held\n' > "$R/.a1/dispositions.json.lock.d/owner"
st --base base
expect "S2b a HELD store lock does not matter: stale never takes the lock, exit 0" 0 "$RC"
expect "S2b summary still counts the 2 entries (count)" 2 "$(js 'j.summary.total')"
expect "S2b the foreign lock is left alone (owner 4242:held)" "4242:held" "$(tr -d '\n' < "$R/.a1/dispositions.json.lock.d/owner")"
rmdir_lock() { rm -f "$R/.a1/dispositions.json.lock.d/owner"; rmdir "$R/.a1/dispositions.json.lock.d"; }; rmdir_lock

# ---------- S3: retired entries are counted, not listed ----------
dis retire "$FP_OLD" --reason "fixture: gone" --by walter; G commit -q -am retired
st --base base
expect "S3 summary: total 2, retired 1, live 1, nothing else" "2,1,0,1,0" "$(sumry)"
expect "S3 only the non-retired entry is listed (count 1)" 1 "$(js 'j.entries.length')"
expect "S3 stale+live+unevaluated equals the non-retired count" 1 "$(js 'j.summary.stale+j.summary.live+j.summary.unevaluated===j.summary.total-j.summary.retired?1:0')"
expect "S3 the retired entry is not in the list (count 0)" 0 "$(js "j.entries.filter(e=>e.fingerprint==='$FP_OLD').length")"

# ---------- S4: FR-013 class_sweep and skip_increase are always unevaluated ----------
new_repo; add_mock >/dev/null
dis add --kind class_sweep --rule class-sweep --file src/f.ts --text "match" --reason r --by fx >/dev/null
dis add --kind skip_increase --rule skip-increase --file unit --text "1->2" --reason r --by fx >/dev/null
FP_CS="$(store 'j[1].fingerprint')"; FP_SK="$(store 'j[2].fingerprint')"; FP_M="$(store 'j[0].fingerprint')"
G add -A; G commit -q -m store; st --base base
expect "S4 class_sweep: unevaluated needs_bug_files" "unevaluated|needs_bug_files" "$(ent "$FP_CS")"
expect "S4 skip_increase: unevaluated needs_verify_run" "unevaluated|needs_verify_run" "$(ent "$FP_SK")"
expect "S4 both are counted in summary.unevaluated, stale 0 (total,retired,stale,live,unevaluated)" "3,0,0,1,2" "$(sumry)"
st --base HEAD
expect "S4b even where the trees are identical (--base HEAD) they stay unevaluated" "unevaluated|unevaluated" "$(ent "$FP_CS" | cut -d'|' -f1)|$(ent "$FP_SK" | cut -d'|' -f1)"
expect "S4b and no entry of the store is stale because of them (count of stale class_sweep/skip_increase 0)" 0 "$(js 'j.entries.filter(e=>["class_sweep","skip_increase"].includes(e.kind)&&e.status==="stale").length')"

# ---------- S5: FR-012 fidelity-config / probes-config ----------
new_repo; mkdir -p "$R/.a1"; printf '{"test_globs":["tests/**/*.test.ts"]}\n' > "$R/.a1/fidelity.json"
G add -A; G commit -q -m cfg
CFP="$(cfg_fp fidelity_config_changed)"
expect "S5 precondition: the real guard reports a fidelity-config fingerprint (count 1)" 1 "$([[ "$CFP" == fidelity-config:.a1/fidelity.json:* ]] && echo 1 || echo 0)"
dis add --kind config_change --fingerprint "$CFP" --reason "fixture: cfg" --by fx >/dev/null
dis add --kind config_change --rule fidelity-config --file .a1/fidelity.json --text "an older content" --reason "fixture: old cfg" --by fx >/dev/null
dis add --kind config_change --rule probes-config --file .a1/live-probes.yaml --text "never changed" --reason "fixture: probes" --by fx >/dev/null
FP_OLDC="$(store 'j[1].fingerprint')"; FP_PR="$(store 'j[2].fingerprint')"
G add -A; G commit -q -m store; st --base base
expect "S5 exit 0" 0 "$RC"
expect "S5 the computed fingerprint of base..HEAD is live" "live|fingerprint_matches" "$(ent "$CFP")"
expect "S5 an older fingerprint of the same guard is stale (changed guard, other content)" "stale|fingerprint_differs" "$(ent "$FP_OLDC")"
expect "S5 a guard that did not change base..HEAD (probes) is stale no_config_change" "stale|no_config_change" "$(ent "$FP_PR")"
expect "S5 summary (total,retired,stale,live,unevaluated)" "3,0,2,1,0" "$(sumry)"
# an upheld entry clears the merge-check, but stale still sees the fingerprint (FR-014: the fingerprint does not depend on clearing)
dis review "$CFP" --verdict upheld --reason "fixture: ok" --by reviewer >/dev/null; G commit -q -am upheld; st --base base
expect "S5b an UPHELD entry for the changed config is still live (clearing does not change the answer)" "live|fingerprint_matches" "$(ent "$CFP")"
# unresolvable base
st --base nope
expect "S6 --base nope: exit 0 (a report, not a failure)" 0 "$RC"
expect "S6 every config_change entry is unevaluated base_unresolved (count 3)" 3 "$(js 'j.entries.filter(e=>e.kind==="config_change"&&e.status==="unevaluated"&&e.reason==="base_unresolved").length')"
expect "S6 no stale entry at all (count 0)" 0 "$(js 'j.summary.stale')"

# ---------- S7: D1 verify-config ----------
new_repo; mkdir -p "$R/.a1"; printf '{"commands":[{"id":"unit","run":"true"}]}\n' > "$R/.a1/verify.json"; G add -A; G commit -q -m verify-json
VFP="$(verify_fp)"
expect "S7 precondition: the real vb.configChange gives a verify-config fingerprint (count 1)" 1 "$([[ "$VFP" == verify-config:.a1/verify.json:* ]] && echo 1 || echo 0)"
dis add --kind config_change --fingerprint "$VFP" --reason "fixture: live verify cfg" --by fx >/dev/null
dis add --kind config_change --rule verify-config --file .a1/verify.json --text "something only a verify run computes" --reason "fixture: other verify cfg" --by fx >/dev/null
VFP2="$(store 'j[1].fingerprint')"
G add -A; G commit -q -m store; st --base base
expect "S7 verify-config equal to vb.configChange(base,head).fingerprint: live" "live|fingerprint_matches" "$(ent "$VFP")"
expect "S7 another verify-config fingerprint with differing trees: unevaluated needs_verify_run (never stale)" "unevaluated|needs_verify_run" "$(ent "$VFP2")"
expect "S7 summary (total,retired,stale,live,unevaluated)" "2,0,0,1,1" "$(sumry)"
st --base HEAD
expect "S7b identical trees (--base HEAD): the live-at-base fingerprint is stale no_config_change" "stale|no_config_change" "$(ent "$VFP")"
expect "S7b identical trees: the other one is stale as well" "stale|no_config_change" "$(ent "$VFP2")"
expect "S7b summary (total,retired,stale,live,unevaluated)" "2,0,2,0,0" "$(sumry)"
st --base nope
expect "S7c unresolvable base: both verify-config entries unevaluated base_unresolved (count 2)" 2 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="base_unresolved").length')"

# ---------- S8: FR-011 scan limits are unevaluated, never stale ----------
new_repo; add_mock >/dev/null; add_ed "an edited line"; G add -A; G commit -q -m store
FP_A="$(store 'j[0].fingerprint')"; FP_B="$(store 'j[1].fingerprint')"
probe base '{"scan":{"maxFiles":1}}'
expect "S8 file cap forced to 1: exit 0" 0 "$RC"
expect "S8 every fidelity entry is unevaluated scan_limit (count 2)" 2 "$(js 'j.entries.filter(e=>e.kind==="fidelity"&&e.status==="unevaluated"&&e.reason==="scan_limit").length')"
expect "S8 nothing is stale or live (count 0)" 0 "$(js 'j.summary.stale+j.summary.live')"
probe base '{"scan":{"deadlineMs":-1}}'
expect "S8b deadline forced to the past: every fidelity entry unevaluated scan_limit (count 2)" 2 "$(js 'j.entries.filter(e=>e.kind==="fidelity"&&e.status==="unevaluated"&&e.reason==="scan_limit").length')"
expect "S8b nothing is stale (count 0)" 0 "$(js 'j.summary.stale')"
probe base '{}'
expect "S8c the same repo without a forced limit: one live, one stale (count)" "1,1" "$(js 'j.summary.live+","+j.summary.stale')"

# ---------- S9: D3 dirty tree ----------
new_repo; add_mock >/dev/null; add_ed "an edited line"; G add -A; G commit -q -m store
printf '// uncommitted\n' >> "$R/lib/crm/invoices.ts"
st --base base
expect "S9 a tracked file edited without a commit: exit 0" 0 "$RC"
expect "S9 every fidelity entry is unevaluated dirty_tree (count 2)" 2 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="dirty_tree").length')"
expect "S9 nothing is stale (count 0)" 0 "$(js 'j.summary.stale')"
G checkout -q -- lib/crm/invoices.ts; printf 'untracked\n' > "$R/untracked.txt"
st --base base
expect "S9b an UNTRACKED file is no dirty tree: one live, one stale (count)" "1,1" "$(js 'j.summary.live+","+j.summary.stale')"

# ---------- S10: edge cases: missing store, invalid store, no origin/main, usage ----------
new_repo; BEFORE="$(G status --porcelain | sha256sum)"
st --base base
expect "S10 missing store: exit 0" 0 "$RC"
expect "S10 missing store: all zeros and an empty list (count)" "0,0,0,0,0|0" "$(sumry)|$(js 'j.entries.length')"
expect "S10 missing store: .a1 is not created (count 0)" 0 "$([[ -e "$R/.a1" ]] && echo 1 || echo 0)"
expect "S10 missing store: tree unchanged" "$BEFORE" "$(G status --porcelain | sha256sum)"
new_repo; mkdir -p "$R/.a1"; printf '[{' > "$R/.a1/dispositions.json"; BEFORE="$(sha256sum "$R/.a1/dispositions.json")"
st --base base
expect "S10b malformed store: exit 2" 2 "$RC"
expect "S10b no JSON on stdout (count 0)" 0 "$(printf '%s' "$OUT" | wc -c | tr -d ' ')"
expect "S10b file unchanged and no lock dir" "$BEFORE|0" "$(sha256sum "$R/.a1/dispositions.json")|$(nlocks)"
new_repo; add_mock >/dev/null; add_ed "an edited line"; G add -A; G commit -q -m store
st
expect "S10c no origin/main (default --base): exit 0" 0 "$RC"
expect "S10c default base is origin/main" "origin/main" "$(js 'j.base')"
expect "S10c fidelity entries are still evaluated: one live, one stale (count)" "1,1" "$(js 'j.summary.live+","+j.summary.stale')"
dis add --kind config_change --rule fidelity-config --file .a1/fidelity.json --text "x" --reason r --by fx >/dev/null; G add -A; G commit -q -m cfg; st
expect "S10c a config entry without origin/main is unevaluated base_unresolved (count 1)" 1 "$(js 'j.entries.filter(e=>e.kind==="config_change"&&e.status==="unevaluated"&&e.reason==="base_unresolved").length')"
for badargs in "--force" "--skip" "--ignore" "--bogus x" "stray" "--base"; do
  # shellcheck disable=SC2086
  st $badargs
  expect "S10d usage '$badargs': exit 2" 2 "$RC"
  expect "S10d usage '$badargs': nothing on stdout (count 0)" 0 "$(printf '%s' "$OUT" | wc -c | tr -d ' ')"
done

# ---------- S11: FR-014 exported functions return fingerprints whether or not an entry clears them ----------
new_repo; add_mock >/dev/null; FP_MOCK="$(store 'j[0].fingerprint')"; G add -A; G commit -q -m store
tf
expect "S11 precondition: the pending entry clears the finding for test-fidelity (exit 0, dispositioned 1)" "0|1" "$RC|$(js 'j.dispositioned')"
FS="$(node -e '
  const t = require(process.argv[1] + "/test-fidelity.cjs");
  const a = t.fullScan(process.argv[2]);
  const b = t.fullScan(process.argv[2], { maxFiles: 1 });
  console.log(`${a.fingerprints instanceof Set ? [...a.fingerprints].join(",") : "noset"}|${a.limit === undefined ? "nolimit" : a.limit}|${b.limit}|${b.fingerprints === undefined ? "nofp" : "fp"}`);' "$LIB" "$R")"
expect "S11 fullScan returns the fingerprint of a finding that an entry clears, no limit; a capped scan returns {limit:'scan_limit'} without fingerprints" "$FP_MOCK|nolimit|scan_limit|nofp" "$FS"
expect "S11 fullScan lists exactly one fingerprint here (count 1)" 1 "$(printf '%s' "$FS" | cut -d'|' -f1 | tr ',' '\n' | grep -c .)"
new_repo; mkdir -p "$R/.a1"; printf '{"test_globs":["tests/**/*.test.ts"]}\n' > "$R/.a1/fidelity.json"; G add -A; G commit -q -m cfg
CFP="$(cfg_fp fidelity_config_changed)"
dis add --kind config_change --fingerprint "$CFP" --reason r --by fx >/dev/null; dis review "$CFP" --verdict upheld --reason ok --by reviewer >/dev/null; G add -A; G commit -q -m store
CF="$(node -e '
  const g = require(process.argv[1] + "/pr-merge-guards.cjs");
  const m = g.configFingerprints(process.argv[2], process.argv[3]);
  console.log(`${m.get("fidelity-config")}|${m.get("probes-config")}|${m.size}|${g.CONFIG_GUARDS.length}`);' "$LIB" "$R" "$(G rev-parse base)")"
expect "S11b configFingerprints returns the fingerprint although an upheld entry clears it; probes unchanged is null" "$CFP|null|2|2" "$CF"

# ---------- S12: SEC-2 `disposition stale` leaves .git/index alone (git status would refresh it: GIT_OPTIONAL_LOCKS=0) ----------
new_repo; add_mock >/dev/null; add_ed "an edited line"
dis add --kind config_change --rule fidelity-config --file .a1/fidelity.json --text "x" --reason r --by fx >/dev/null
G add -A; G commit -q -m store
touch -d '2001-02-03 04:05:06' "$R/lib/crm/invoices.ts"   # same content, new mtime: a plain `git status` rewrites the index
isha() { sha256sum "$R/.git/index" | cut -d' ' -f1; }
IDX_A="$(isha)"; st --base base; IDX_B="$(isha)"
expect "S12 stale on a tree with a stat-dirty tracked file: exit 0 and .git/index byte-identical (sha256)" "0|$IDX_A" "$RC|$IDX_B"
expect "S12 the dirty check still ran (a stat-only change is no dirty tree): entries evaluated (live+stale count 3)" 3 "$(js 'j.summary.live+j.summary.stale')"
G status --porcelain >/dev/null; IDX_C="$(isha)"
expect "S12 control: a plain git status DOES rewrite the index here (the fixture can see a refresh)" 1 "$([[ "$IDX_C" != "$IDX_A" ]] && echo 1 || echo 0)"

# ---------- S13: SEC-3 an unreadable tree or attribute set is unevaluated scan_failed, never stale ----------
# base2 = a commit with .a1/fidelity.json; the loose object of one of its trees is removed (path built from git rev-parse, inside the sandbox repo).
unreadable_repo() { # unreadable_repo <path-of-the-tree-to-break>: sets FP_X (a fidelity-config fingerprint that differs from any computed one)
  new_repo; mkdir -p "$R/.a1"; printf '{"test_globs":["tests/**/*.test.ts"]}\n' > "$R/.a1/fidelity.json"; G add -A; G commit -q -m cfg-base; G tag base2
  printf '// more\n' >> "$R/lib/crm/invoices.ts"; G commit -q -am head2
  dis add --kind config_change --rule fidelity-config --file .a1/fidelity.json --text "an older content" --reason r --by fx >/dev/null
  dis add --kind config_change --rule probes-config --file .a1/live-probes.yaml --text "never changed" --reason r --by fx >/dev/null
  G add -A; G commit -q -m store
  local t; t="$(G rev-parse "base2:$1")"
  rm -f "$R/.git/objects/${t:0:2}/${t:2}"
}
unreadable_repo .a1
st --base base2
expect "S13 base .a1 tree unreadable: exit 0 (a report)" 0 "$RC"
expect "S13 both config entries are unevaluated scan_failed (count 2)" 2 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="scan_failed").length')"
expect "S13 nothing is stale (count 0)" 0 "$(js 'j.summary.stale')"
unreadable_repo lib
st --base base2
expect "S13b attribute set of the base unreadable (read-tree fails): exit 0" 0 "$RC"
expect "S13b the fidelity-config entry (a file exists on a side) is unevaluated scan_failed (count 1)" 1 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="scan_failed"&&e.fingerprint.startsWith("fidelity-config:")).length')"
expect "S13b the probes-config entry (no such file on either side, no attribute question) stays stale no_config_change (count 1)" 1 "$(js 'j.entries.filter(e=>e.status==="stale"&&e.reason==="no_config_change"&&e.fingerprint.startsWith("probes-config:")).length')"

# ---------- S14: a guarded file that is a symlink in HEAD (or .a1 itself) can never be cleared: unevaluated link_not_clearable ----------
new_repo; mkdir -p "$R/.a1"; printf '{"test_globs":[]}\n' > "$R/fid-target.json"; G add -A; G commit -q -m cfg-base; G tag base3
ln -s ../fid-target.json "$R/.a1/fidelity.json"; G add -A; G commit -q -m linked
FP14="$(cfg_fp fidelity_config_changed)"
dis add --kind config_change --fingerprint "$FP14" --reason "fixture" --by fx >/dev/null; G add -A; G commit -q -m store
st --base base3
expect "S14 a fingerprint entry for a symlinked guarded file: exit 0 (a report)" 0 "$RC"
expect "S14 it is unevaluated link_not_clearable, not live (count 1)" 1 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="link_not_clearable").length')"
expect "S14 nothing is live (count 0)" 0 "$(js 'j.summary.live')"

# S14b `.A1` is a symlink next to a real `.a1` in HEAD: the entry for its fingerprint is unevaluated link_not_clearable too.
new_repo; mkdir -p "$R/.a1"; printf '{"test_globs":[]}\n' > "$R/.a1/fidelity.json"; G add -A; G commit -q -m cfg-base; G tag base4
ln -s .a1 "$R/.A1"; G add -A; G commit -q -m "A1 symlink"
FP14B="$(cfg_fp fidelity_config_changed)"
dis add --kind config_change --fingerprint "$FP14B" --reason "fixture" --by fx >/dev/null; G add -A; G commit -q -m store
st --base base4
expect "S14b .A1 symlink in HEAD: the entry is unevaluated link_not_clearable (count 1)" 1 "$(js 'j.entries.filter(e=>e.status==="unevaluated"&&e.reason==="link_not_clearable").length')"
expect "S14b nothing is live (count 0)" 0 "$(js 'j.summary.live')"
