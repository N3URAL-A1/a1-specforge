#!/usr/bin/env bash
# Part 07 — Wave 7, status coherence (spec 010 FR-027..FR-031, SC-007/SC-008).
# Sourced by run-tests.sh (never run on its own).
#   Section K — `product validate --spec-status` (_shared/lib/spec-coherence.cjs
#               through ONE call site in product.cjs), agent A.
#   Section B — `spec update-status` body header rewrite + roadmap hint
#               (_shared/lib/spec.cjs), agent B.
# (CL1/CL2 — checklist check #11 — live in _test-fixtures/a1-checklist/.)
#
# Every repo and vault here is a mktemp -d directory with A1_VAULT_ROOT, HOME
# and A1_CODE_ROOTS redirected — NEVER the real vault, NEVER the real
# ~/claude-projects. Every expected status, count and command string is a
# literal typed from the spec, never read from the module under test. Every
# case names the single production change that turns it red.
#
# Real shape: the spec file mirrors project/a1-specforge/spec/005-vault-first-
# artifacts.md as measured 2026-09-26 (frontmatter `status: done`, body header
# `> Spec ID: … · Project: … · Status: \`draft\``), the roadmap mirrors the
# schema-v1 feature block of docs/product/ROADMAP.md (005 `planned`,
# `stage: null`). K0 additionally runs against a COPY of this repo's own
# ROADMAP.md.

mk_workdir C_WORK c_work
mkdir -p "$C_WORK/home" "$C_WORK/noroots"

# c_roadmap <file> <feature-id> <status> <spec_path|null> — schema-v1 roadmap
# with one milestone and one feature (stage null unless status is done).
c_roadmap() {
  local file="$1" id="$2" st="$3" sp="$4" stage="null" fin="null" start="null"
  if [[ "$st" == "done" ]]; then stage="done"; fin="2026-09-13"; start="2026-09-13"; fi
  mkdir -p "$(dirname "$file")"
  cat > "$file" <<EOF
---
schema_version: 1
type: roadmap
project: demo
title: "demo — Roadmap"
status: active
updated: 2026-09-25
source: "w7 fixture"
milestones:
  - id: continuous
    title: "Continuous"
    status: in-progress
    target: null
features:
  - id: $id
    milestone: continuous
    title: "Vault-first artifacts"
    status: $st
    stage: $stage
    depends_on: []
    started: $start
    finished: $fin
    spec_path: $sp
    plan_path: null
next: null
---

# demo — Roadmap

## Changelog

- **2026-09-13** — feature '$id' added — w7 fixture
EOF
}

# c_spec <file> <feature-id> <status> — real-shape spec (005 layout).
c_spec() {
  local file="$1" id="$2" st="$3"
  mkdir -p "$(dirname "$file")"
  cat > "$file" <<EOF
---
id: $id
project: demo
feature_slug: vault-first-artifacts
title: "Vault-first artifacts — a1 writes its product docs, specs, and phase state"
status: $st
created: 2026-09-03
size: M
---

# Vault-first artifacts

> Spec ID: \`$id\` · Project: \`demo\` · Status: \`$st\`
>
> **Kurzfassung (DE):** a1 schreibt heute alles nur ins Code-Repo.

## Status history

Earlier drafts said Status: \`$st\` here as well — a second occurrence that
must never be rewritten.
EOF
}

# c_case <name> <spec-status|none> <roadmap-status> <spec_path-mode: path|null>
# Builds $C_WORK/<name>/{repo,vault}; spec file only when status != none.
c_case() {
  local name="$1" sst="$2" rst="$3" mode="$4" sp="null"
  local base="$C_WORK/$name"
  mkdir -p "$base/repo" "$base/vault/project/demo/spec"
  [[ "$mode" == "path" ]] && sp="project/demo/spec/005-demo.md"
  c_roadmap "$base/repo/docs/product/ROADMAP.md" 005-demo "$rst" "$sp"
  [[ "$sst" != "none" ]] && c_spec "$base/vault/project/demo/spec/005-demo.md" 005-demo "$sst"
  return 0
}

# c_validate <name> [extra args…] — runs `product validate --spec-status`
# from the case repo; sets C_OUT, C_RC; stderr in $C_WORK/stderr.
c_validate() {
  local name="$1"; shift
  local base="$C_WORK/$name"
  C_OUT="$(cd "$base/repo" && A1_VAULT_ROOT="$base/vault" HOME="$C_WORK/home" A1_CODE_ROOTS="$C_WORK/noroots" \
    node "$TOOLS" product validate "$@" 2>"$C_WORK/stderr")"
  C_RC=$?
}

# ---------- K1 terminal mismatch (SC-007 first half, US-010-3) ----------
# Red-making change: treating every disagreement as a warning (violation
# branch removed) → exit 0 and violations empty.
caseK1() {
  c_case k1 done planned path
  c_validate k1 --spec-status
  assert_rc "K1 spec done + roadmap planned → exit 1" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "K1 exactly one violation" "$C_OUT" "j.spec_status.violations.length" "1"
  assert_json "K1 violation names roadmap status planned" "$C_OUT" \
    "/\`planned\`/.test(j.spec_status.violations[0].message)" "true"
  assert_json "K1 violation names spec status done" "$C_OUT" \
    "/spec status \`done\`/.test(j.spec_status.violations[0].message)" "true"
  assert_json "K1 reconcile = product stage --by 005-demo --set done" "$C_OUT" \
    "j.spec_status.violations[0].reconcile" "product stage --by 005-demo --set done"
  assert_json "K1 message carries the reconcile command" "$C_OUT" \
    "j.spec_status.violations[0].message.includes('product stage --by 005-demo --set done')" "true"
}

# ---------- K2 clarified / planned: no warning ----------
# Red-making change: mapping `clarified` to `in-flight` in
# SPEC_TO_ROADMAP_STATUS (→ 1 warning). Also resolves by GLOB (spec_path
# null): dropping the glob fallback turns "unlinked = 0" red.
caseK2() {
  c_case k2 clarified planned null
  c_validate k2 --spec-status
  assert_rc "K2 spec clarified + roadmap planned → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "K2 violations 0, warnings 0, unlinked 0 (glob resolved)" "$C_OUT" \
    "[j.spec_status.violations.length, j.spec_status.warnings.length, j.spec_status.unlinked.length].join(',')" "0,0,0"
}

# ---------- K3 implementing / planned: one warning ----------
# Red-making change: dropping non-terminal warnings (warnings.push removed).
caseK3() {
  c_case k3 implementing planned path
  c_validate k3 --spec-status
  assert_rc "K3 spec implementing + roadmap planned → exit 0" 0 "$C_RC"
  assert_json "K3 exactly one warning, no violation" "$C_OUT" \
    "[j.spec_status.warnings.length, j.spec_status.violations.length].join(',')" "1,0"
  assert_json "K3 warning names in-flight vs planned" "$C_OUT" \
    "/in-flight/.test(j.spec_status.warnings[0].message) && /planned/.test(j.spec_status.warnings[0].message)" "true"
}

# ---------- K4 unlinked ----------
# Red-making change: turning an unresolvable spec into a violation.
caseK4() {
  c_case k4 none planned null
  c_validate k4 --spec-status
  assert_rc "K4 feature without spec → exit 0" 0 "$C_RC"
  assert_json "K4 unlinked = 1 naming 005-demo, violations 0" "$C_OUT" \
    "[j.spec_status.unlinked.length, j.spec_status.unlinked[0].feature, j.spec_status.violations.length].join(',')" "1,005-demo,0"
}

# ---------- K5 both terminal, different ----------
# Red-making change: only checking "exactly one side terminal" (XOR instead
# of OR) → cancelled vs done passes.
caseK5() {
  c_case k5 cancelled done path
  c_validate k5 --spec-status
  assert_rc "K5 spec cancelled + roadmap done → exit 1" 1 "$C_RC"
  assert_json "K5 reconcile moves the spec to the roadmap's terminal status" "$C_OUT" \
    "j.spec_status.violations[0].reconcile" "spec update-status project/demo/spec/005-demo.md done"
}

# ---------- K6 reconciled (closes the SC-007 loop) ----------
# Runs EXACTLY the command K1 printed (a1-tools prefix added). Red if K1's
# command text is wrong (product stage then fails or sets another stage).
caseK6() {
  local cmd
  cmd="$(json_get "$C_K1_OUT" "j.spec_status.violations[0].reconcile")"
  # shellcheck disable=SC2086
  (cd "$C_WORK/k1/repo" && A1_VAULT_ROOT="$C_WORK/k1/vault" HOME="$C_WORK/home" A1_CODE_ROOTS="$C_WORK/noroots" \
    node "$TOOLS" $cmd >/dev/null 2>"$C_WORK/stderr.k6")
  assert_rc "K6 the printed reconcile command runs" 0 $? "$(head -c 300 "$C_WORK/stderr.k6")"
  c_validate k1 --spec-status
  assert_rc "K6 after reconcile → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "K6 after reconcile: no violation, no warning" "$C_OUT" \
    "[j.spec_status.violations.length, j.spec_status.warnings.length].join(',')" "0,0"
}

# ---------- K7 spec_path escaping the vault ----------
# Red-making change: resolving spec_path without the containment check (the
# outside `done` spec is then read and K7 exits 1).
caseK7() {
  c_case k7 none planned null
  c_spec "$C_WORK/k7/outside/005-demo.md" 005-demo done
  local rm="$C_WORK/k7/repo/docs/product/ROADMAP.md"
  sed 's#^    spec_path: null#    spec_path: ../outside/005-demo.md#' "$rm" > "$rm.new" && mv "$rm.new" "$rm"
  c_validate k7 --spec-status
  assert_rc "K7 spec_path outside the vault → exit 0 (never read)" 0 "$C_RC"
  assert_json "K7 reported unlinked with reason outside" "$C_OUT" \
    "[j.spec_status.unlinked.length, /outside/.test(j.spec_status.unlinked[0].reason)].join(',')" "1,true"
}

# ---------- K8 unknown spec status (Wave 6 lint outliers) ----------
# Red-making change: indexing SPEC_TO_ROADMAP_STATUS without the unknown
# guard (undefined !== planned → treated as drift or crash).
caseK8() {
  c_case k8 ux-draft planned path
  c_validate k8 --spec-status
  assert_rc "K8 spec status ux-draft → exit 0, never a crash" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "K8 one warning of kind unknown_spec_status" "$C_OUT" \
    "[j.spec_status.warnings.length, j.spec_status.warnings[0].kind].join(',')" "1,unknown_spec_status"
}

# ---------- K9 without the flag: unchanged behaviour ----------
# Red-making change: running the coherence check unconditionally (the K1
# mismatch would then exit 1 and add a spec_status key).
caseK9() {
  c_case k9 done planned path
  c_validate k9
  assert_rc "K9 validate WITHOUT --spec-status on a mismatch → exit 0" 0 "$C_RC"
  assert_json "K9 output keys unchanged (valid,errors,warnings,file)" "$C_OUT" "Object.keys(j).join(',')" "valid,errors,warnings,file"
}

# ---------- K0 real shape: a copy of this repo's own ROADMAP.md ----------
# The live 005 mismatch (spec `done`, roadmap `planned`) must be detected
# before it is reconciled (SC-007, "recorded"). Only the 005 spec is placed
# in the temp vault; every other feature is unlinked. Red-making change: as
# K1. Once the real roadmap is reconciled (Wave 9), the copy no longer says
# `planned` and the case says so instead of asserting on a moved target.
caseK0() {
  local base="$C_WORK/k0"
  mkdir -p "$base/repo/docs/product" "$base/vault/project/a1-specforge/spec"
  cp "$REPO_ROOT/docs/product/ROADMAP.md" "$base/repo/docs/product/ROADMAP.md"
  c_spec "$base/vault/project/a1-specforge/spec/005-vault-first-artifacts.md" 005-vault-first-artifacts done
  if ! awk '/^  - id: 005-vault-first-artifacts$/{f=1;next} f&&/^  - id: /{f=0} f&&/^    status: planned$/{hit=1} END{exit !hit}' \
       "$base/repo/docs/product/ROADMAP.md"; then
    ok "K0 real roadmap no longer lists 005 as planned (reconciled) — real-shape detection not applicable"
    return
  fi
  C_OUT="$(cd "$base/repo" && A1_VAULT_ROOT="$base/vault" HOME="$C_WORK/home" A1_CODE_ROOTS="$C_WORK/noroots" \
    node "$TOOLS" product validate --spec-status 2>"$C_WORK/stderr")"
  C_RC=$?
  assert_rc "K0 real roadmap copy + 005 spec done → exit 1" 1 "$C_RC"
  assert_json "K0 the 005 violation names product stage --by 005-vault-first-artifacts --set done" "$C_OUT" \
    "j.spec_status.violations.map(v => v.feature + '|' + v.reconcile).join(' ')" \
    "005-vault-first-artifacts|product stage --by 005-vault-first-artifacts --set done"
}

# ---------- K10 vault-less run writes nothing (FR-028 "never writes") ----------
# In a git repo WITHOUT A1_VAULT_ROOT the section resolves the repo-local tier
# read-only. Red-making change: specStatusSection calling vaultRoot() instead
# of peekVaultRoot() → `.a1/learnings/` appears and stderr announces it.
caseK10() {
  local base="$C_WORK/k10"
  c_case k10 done planned path
  git -C "$base/repo" init -q
  C_OUT="$(cd "$base/repo" && env -u A1_VAULT_ROOT HOME="$C_WORK/home" A1_CODE_ROOTS="$C_WORK/noroots" \
    node "$TOOLS" product validate --spec-status --phase fx-coherence 2>"$C_WORK/stderr")"
  C_RC=$?
  assert_eq "K10 vault-less --spec-status creates no .a1/learnings/" \
    "$([[ -e "$base/repo/.a1/learnings" ]] && echo created || echo absent)" "absent"
  assert_eq "K10 vault-less --spec-status prints nothing on stderr" "$(wc -c < "$C_WORK/stderr" | tr -d ' ')" "0"
  assert_json "K10 section still present, vault_root is the repo-local path" "$C_OUT" \
    "/[.]a1[/]learnings$/.test(j.spec_status.vault_root)" "true"
}

caseK1
C_K1_OUT="$C_OUT"
caseK2; caseK3; caseK4; caseK5; caseK6; caseK7; caseK8; caseK9; caseK0; caseK10

# ====================== Section B — spec update-status ======================

# b_body <file> — everything after the closing frontmatter fence.
b_body() { awk 'n>=2{print} /^---$/{n++}' "$1"; }

# b_update <vault> <spec-rel> <status> [code-roots] — runs from a neutral cwd
# (no roadmap there); sets B_OUT, B_RC, stderr in $C_WORK/b.stderr.
b_update() {
  local vault="$1" rel="$2" st="$3" roots="${4:-$C_WORK/noroots}"
  B_OUT="$(cd "$C_WORK/home" && A1_VAULT_ROOT="$vault" HOME="$C_WORK/home" A1_CODE_ROOTS="$roots" \
    node "$TOOLS" spec update-status "$rel" "$st" 2>"$C_WORK/b.stderr")"
  B_RC=$?
}

# ---------- B1 header rewrite (FR-030, SC-008) ----------
# Expected body built by awk (first occurrence only), never by the module.
# Red-making change: replacing every occurrence (the second `Status: \`draft\``
# in "Status history" changes too) — or none.
caseB1() {
  local v="$C_WORK/b1" f="$C_WORK/b1/project/demo/spec/005-demo.md"
  c_spec "$f" 005-demo draft
  b_body "$f" | awk '!d && sub(/Status: `draft`/, "Status: `clarified`") {d=1} 1' > "$C_WORK/b1.expected"
  b_update "$v" project/demo/spec/005-demo.md clarified
  assert_rc "B1 update-status clarified exits 0" 0 "$B_RC" "$(head -c 300 "$C_WORK/b.stderr")"
  b_body "$f" > "$C_WORK/b1.got"
  if cmp -s "$C_WORK/b1.got" "$C_WORK/b1.expected"; then ok "B1 body = original with the FIRST Status: \`draft\` → \`clarified\`"
  else bad "B1 body differs from the awk-built expectation: $(diff "$C_WORK/b1.expected" "$C_WORK/b1.got" | head -5 | tr '\n' ' ')"; fi
  assert_eq "B1 header line reads Status: \`clarified\`" \
    "$(grep -c '^> Spec ID: `005-demo` · Project: `demo` · Status: `clarified`$' "$f")" "1"
  assert_eq "B1 second occurrence untouched" "$(grep -c '^Earlier drafts said Status: `draft` here' "$f")" "1"
}

# ---------- B2 no header line / stale header ----------
# Red-making change: inserting a header when missing, or matching any status
# instead of the OLD one (B2b: header says `draft`, frontmatter says `done`
# — the real 005 shape — so no line matches `done` and the body stays).
caseB2() {
  local v="$C_WORK/b2" f="$C_WORK/b2/project/demo/spec/005-demo.md"
  mkdir -p "$(dirname "$f")"
  printf -- '---\nid: 005-demo\nproject: demo\nstatus: draft\n---\n\n# Title\n\nNo blockquote here.\n\n> Quote later: Status: `draft`\n' > "$f"
  b_body "$f" > "$C_WORK/b2.before"
  b_update "$v" project/demo/spec/005-demo.md clarified
  b_body "$f" > "$C_WORK/b2.after"
  assert_rc "B2 exits 0" 0 "$B_RC"
  if cmp -s "$C_WORK/b2.before" "$C_WORK/b2.after"; then ok "B2 no blockquote under the H1 → body byte-identical"
  else bad "B2 body changed although the H1 has no blockquote directly under it"; fi

  local g="$C_WORK/b2/project/demo/spec/006-stale.md"
  c_spec "$g" 006-stale draft
  sed 's/^status: draft$/status: done/' "$g" > "$g.new" && mv "$g.new" "$g"
  b_body "$g" > "$C_WORK/b2b.before"
  b_update "$v" project/demo/spec/006-stale.md cancelled
  b_body "$g" > "$C_WORK/b2b.after"
  if cmp -s "$C_WORK/b2b.before" "$C_WORK/b2b.after"; then ok "B2b stale header (draft ≠ old done) → body byte-identical"
  else bad "B2b stale header was rewritten although it does not match the old status"; fi

  # B2c — blockquote under the H1 without any Status line, no Status anywhere.
  # Red-making change: appending/inserting a header line when none matched.
  local h="$C_WORK/b2/project/demo/spec/007-noheader.md"
  printf -- '---\nid: 007-noheader\nproject: demo\nstatus: draft\n---\n\n# Title\n\n> Spec ID: `007-noheader` · Project: `demo`\n\nBody.\n' > "$h"
  b_body "$h" > "$C_WORK/b2c.before"
  b_update "$v" project/demo/spec/007-noheader.md clarified
  b_body "$h" > "$C_WORK/b2c.after"
  if cmp -s "$C_WORK/b2c.before" "$C_WORK/b2c.after"; then ok "B2c blockquote without a Status line → body byte-identical"
  else bad "B2c a Status line was inserted into a body that had none"; fi
}

# b_hint_case <name> <roadmap-status> <new-spec-status> — code root with one
# checkout whose roadmap has project demo; spec starts at implementing.
b_hint_case() {
  local name="$1" rst="$2" nst="$3"
  local base="$C_WORK/$name"
  c_roadmap "$base/code/demo-repo/docs/product/ROADMAP.md" 005-demo "$rst" project/demo/spec/005-demo.md
  c_spec "$base/vault/project/demo/spec/005-demo.md" 005-demo implementing
  cp "$base/code/demo-repo/docs/product/ROADMAP.md" "$base/roadmap.before"
  b_update "$base/vault" project/demo/spec/005-demo.md "$nst" "$base/code"
}

# ---------- B3 hint present, roadmap untouched (FR-031) ----------
# Red-making change: running `product stage` from update-status (the roadmap
# then changes and index.json/NEXT.md appear) — or dropping the hint.
caseB3() {
  b_hint_case b3 planned done
  assert_rc "B3 update-status done exits 0" 0 "$B_RC" "$(head -c 300 "$C_WORK/b.stderr")"
  assert_eq "B3 stderr names product stage --by 005-demo --set done" \
    "$(grep -c 'product stage --by 005-demo --set done' "$C_WORK/b.stderr")" "1"
  if cmp -s "$C_WORK/b3/code/demo-repo/docs/product/ROADMAP.md" "$C_WORK/b3/roadmap.before" \
     && [[ ! -e "$C_WORK/b3/code/demo-repo/docs/product/index.json" ]]; then ok "B3 roadmap byte-identical, nothing derived written"
  else bad "B3 update-status touched the roadmap"; fi
}

# ---------- B4 hint absent when the roadmap already agrees ----------
# Red-making change: printing the hint unconditionally.
caseB4() {
  b_hint_case b4 done done
  assert_rc "B4 exits 0" 0 "$B_RC"
  assert_eq "B4 roadmap already done → no product stage hint" "$(grep -c 'product stage' "$C_WORK/b.stderr")" "0"
}

# ---------- B5 no hint for a non-terminal status ----------
# Red-making change: hinting for every status (FR-031 names done|cancelled).
caseB5() {
  b_hint_case b5 planned awaiting-consistency-fix
  assert_rc "B5 exits 0" 0 "$B_RC"
  assert_eq "B5 non-terminal update → no hint" "$(grep -c 'product stage' "$C_WORK/b.stderr")" "0"
}

caseB1; caseB2; caseB3; caseB4; caseB5

# ============ Section D — three-drift regression (spec 017 FR-035) ============
# Copies of the REAL docs/product/ROADMAP.md plus the real frontmatter of specs
# 005, 010, 014 (spec-drift/, status line set to the 2026-10-14 drifted value:
# 005 done vs roadmap cancelled, 014 implementing vs roadmap done, 010
# implementing vs roadmap planned — the roadmap copy sets 010 to planned). The
# temp vault holds ONE spec per case, so every other feature is unlinked.
# Expected counts are literals from the spec text, never read from the module.

# d_case <name> <spec-id> — repo = real roadmap copy (010 forced to planned).
d_case() {
  local name="$1" id="$2" base="$C_WORK/$1"
  mkdir -p "$base/repo/docs/product" "$base/vault/project/a1-specforge/spec"
  awk '/^  - id: 010-vault-cockpit-contract$/{f=1} f&&/^    status: in-flight$/{print "    status: planned"; f=0; next} {print}' \
    "$REPO_ROOT/docs/product/ROADMAP.md" > "$base/repo/docs/product/ROADMAP.md"
  cp "$SUITE/spec-drift/$id.md" "$base/vault/project/a1-specforge/spec/$id.md"
}

# Red-making change: removing the terminal-disagreement branch in spec-coherence.cjs.
caseD1() {
  d_case d1 005-vault-first-artifacts
  c_validate d1 --spec-status
  assert_rc "D1 005 drift alone (spec done, roadmap cancelled) → exit 1" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "D1 exactly one violation, it names 005" "$C_OUT" \
    "[j.spec_status.violations.length, j.spec_status.violations[0].feature].join(',')" "1,005-vault-first-artifacts"
}
caseD2() {
  d_case d2 014-xprov-egress-hardening
  c_validate d2 --spec-status
  assert_rc "D2 014 drift alone (spec implementing, roadmap done) → exit 1" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "D2 exactly one violation, it names 014" "$C_OUT" \
    "[j.spec_status.violations.length, j.spec_status.violations[0].feature].join(',')" "1,014-xprov-egress-hardening"
}
# Red-making change: promoting non-terminal drift to a violation (exit 1) or dropping it.
caseD3() {
  d_case d3 010-vault-cockpit-contract
  c_validate d3 --spec-status
  assert_rc "D3 010 drift alone (spec implementing, roadmap planned) → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "D3 one status_drift warning for 010, no violation" "$C_OUT" \
    "[j.spec_status.warnings.length, j.spec_status.warnings[0].kind, j.spec_status.warnings[0].feature, j.spec_status.violations.length].join(',')" \
    "1,status_drift,010-vault-cockpit-contract,0"
}
# Mutation proof: reconciling 005 (spec cancelled, as the real file is) turns D1 green.
caseD4() {
  sed 's/^status: done$/status: cancelled/' "$SUITE/spec-drift/005-vault-first-artifacts.md" \
    > "$C_WORK/d1/vault/project/a1-specforge/spec/005-vault-first-artifacts.md"
  c_validate d1 --spec-status
  assert_rc "D4 005 reconciled (spec cancelled) → exit 0" 0 "$C_RC"
  assert_json "D4 no violation left" "$C_OUT" "j.spec_status.violations.length" "0"
}

# ============ Section CI — product validate --spec-status --ci (FR-033) ============
# Measured red (2026-10-21, git-archive snapshot, one production line reverted each):
#   M1 featureFileSpecPath ignored            → CI2 x2 red
#   M2 every status gated                     → CI4b x2, CI8 count red
#   M3 missing roadmap exits 1 again          → CI6 x2 red
#   M4 exit ignores coherence violations      → K1, K5, D1, D2, CI1, CI4, CI7, CI8b red
#   M5 terminal-disagreement branch removed   → D1, D2 (+ K1, K5, K6) red
#   M6 status_drift promoted to violation     → D3 x2 (+ K3) red
#   M7 hasPath() accepts any string           → CI7 x4 red
# No vault anywhere: every call runs with env -u A1_VAULT_ROOT.
# d_ci <name> — runs --spec-status --ci from $C_WORK/<name>/repo; sets C_OUT, C_RC.
d_ci() {
  local name="$1"
  C_OUT="$(cd "$C_WORK/$name/repo" && env -u A1_VAULT_ROOT HOME="$C_WORK/home" A1_CODE_ROOTS="$C_WORK/noroots" \
    node "$TOOLS" product validate --spec-status --ci 2>"$C_WORK/stderr")"
  C_RC=$?
}

# Red-making change: --ci not parsed (unknown flag → exit 2) or violations not counted into the exit.
caseCI1() {
  c_case ci1 none done null
  d_ci ci1
  assert_rc "CI1 done feature without spec_path → exit 1" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "CI1 one violation naming 005-demo, checked 1" "$C_OUT" \
    "[j.ci.violations.length, j.ci.violations[0].feature, j.ci.checked, j.ci.result].join(',')" "1,005-demo,1,violations"
}
# Red-making change: ignoring features/<id>/feature.md (only the ROADMAP entry is read).
caseCI2() {
  c_case ci2 none done null
  mkdir -p "$C_WORK/ci2/repo/docs/product/features/005-demo"
  printf -- '---\nid: 005-demo\nspec_path: project/demo/spec/005-demo.md\nschema_version: 1\n---\n\nx\n' \
    > "$C_WORK/ci2/repo/docs/product/features/005-demo/feature.md"
  d_ci ci2
  assert_rc "CI2 spec_path only in features/<id>/feature.md → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "CI2 checked 1, violations 0" "$C_OUT" "[j.ci.checked, j.ci.violations.length].join(',')" "1,0"
}
# Mutation proof: re-adding the path in the ROADMAP entry turns CI1 green.
caseCI3() {
  c_case ci3 none done path
  d_ci ci3
  assert_rc "CI3 spec_path present in ROADMAP.md → exit 0 (CI1 mutation)" 0 "$C_RC"
  assert_json "CI3 result ok, vault never consulted (no spec_status key)" "$C_OUT" \
    "[j.ci.result, j.spec_status === undefined].join(',')" "ok,true"
}
# Red-making change: gating every status instead of done|in-flight.
caseCI4() {
  c_case ci4 none in-flight null
  d_ci ci4
  assert_rc "CI4 in-flight without spec_path → exit 1" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  c_case ci5 none planned null
  d_ci ci5
  assert_rc "CI4b planned without spec_path → exit 0 (not gated)" 0 "$C_RC"
  assert_json "CI4b checked 0" "$C_OUT" "j.ci.checked" "0"
}
# Red-making change: treating a missing roadmap as an error (the old exit 1).
caseCI6() {
  mkdir -p "$C_WORK/ci6/repo"
  d_ci ci6
  assert_rc "CI6 no roadmap → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  assert_json "CI6 result not_applicable" "$C_OUT" "j.ci.result" "not_applicable"
  assert_eq "CI6 nothing written" "$(find "$C_WORK/ci6/repo" -mindepth 1 | wc -l | tr -d ' ')" "0"
}
# Hostile input: a blank or the string "null" is no path; a broken feature.md does not crash.
# Red-making change: hasPath() accepting any string.
caseCI7() {
  local v
  for v in '"   "' '"null"'; do
    c_case ci7 none done null
    sed "s#^    spec_path: null#    spec_path: $v#" "$C_WORK/ci7/repo/docs/product/ROADMAP.md" > "$C_WORK/ci7.new" \
      && mv "$C_WORK/ci7.new" "$C_WORK/ci7/repo/docs/product/ROADMAP.md"
    mkdir -p "$C_WORK/ci7/repo/docs/product/features/005-demo"
    printf -- '---\nspec_path: [unclosed\n' > "$C_WORK/ci7/repo/docs/product/features/005-demo/feature.md"
    d_ci ci7
    assert_rc "CI7 spec_path $v + broken feature.md → exit 1, no crash" 1 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
    assert_json "CI7 $v: one violation" "$C_OUT" "j.ci.violations.length" "1"
    a1_fx_rm_tree "$C_WORK/ci7"
  done
}
# The committed docs/product of THIS repo: green (SC-008 CI side), then 001 stripped → red.
caseCI8() {
  local base="$C_WORK/ci8"
  mkdir -p "$base/repo/docs"
  cp -R "$REPO_ROOT/docs/product" "$base/repo/docs/product"
  d_ci ci8
  assert_rc "CI8 committed roadmap + feature files → exit 0" 0 "$C_RC" "$(head -c 300 "$C_WORK/stderr")"
  local want
  want="$(awk '/^features:/{f=1} f&&/^    status: (done|in-flight)$/{n++} END{print n+0}' "$REPO_ROOT/docs/product/ROADMAP.md")"
  assert_json "CI8 checked = done|in-flight count of the committed roadmap" "$C_OUT" "j.ci.checked" "$want"
  assert_json "CI8 more than 10 gated features (count guard)" "$C_OUT" "j.ci.checked > 10" "true"
  sed '/^  - id: 001-roadmap-gate-parallel-features$/,/^  - id: 002-/{/^    spec_path:/d;}' "$base/repo/docs/product/ROADMAP.md" > "$base/r.new" \
    && mv "$base/r.new" "$base/repo/docs/product/ROADMAP.md"
  rm -f "$base/repo/docs/product/features/001-roadmap-gate-parallel-features/feature.md"
  d_ci ci8
  assert_rc "CI8b 001 stripped of spec_path → exit 1" 1 "$C_RC"
  assert_json "CI8b violation names 001" "$C_OUT" "j.ci.violations.map(v => v.feature).join(',')" "001-roadmap-gate-parallel-features"
}

caseD1; caseD2; caseD3; caseD4
caseCI1; caseCI2; caseCI3; caseCI4; caseCI6; caseCI7; caseCI8

a1_fx_rm_tree "$C_WORK"
