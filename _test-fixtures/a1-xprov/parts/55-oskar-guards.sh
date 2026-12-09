#!/usr/bin/env bash
# Part 55 — spec 041 (feature 051) wave 2: the guard modules of the Oskar route, shard d. Sourced by run-tests.sh.
# The target binding (xprov-oskar-binding.cjs, FR-008) and the Vodafone check (xprov-vodafone.cjs, FR-006) are tested alone, through
# fake/oskar/guard-checks.cjs on the tree copy of make_oskar_tree, against a fixture repo (own-org origin, permit, PLAN.md, one ADR) and the
# fixture hubs of fake/oskar/hubs. The consent question class (2C) is tested in the a1-owner suite (cases/consent-answer.sh).
# Expectations are literals written from the FR text. Mutant arms run ONE production change on a tree copy (a missed anchor is a FAIL).
#   G1  every check of guard-checks.cjs passes on the tree copy (binding: keys, plan/design shape, hash, frozen, diff per key, 12-char prefix,
#       real buildFor; Vodafone: once, twice, conflict, other cluster, body only, no frontmatter, missing, unreadable, worktree)   [FR-006, FR-008]
#   G3  the vault root pin outside test mode (root-checks.cjs; plain tree copy without TEST_MODE): A1_VAULT_ROOT cannot move the record or the hub
#   G2  mutant arms: prefix-only compare, whole-file scan (body counts), missing hub accepted, conflict ignored, worktree folder name used,
#       YAML-indicator cluster values accepted, a hub without a cluster key accepted, null forms, continuation line, nested key, quoted key (detected / refused), tags ignored
#       — each turns its named check red

mk_workdir TMP55 "a1x55"
[[ -n "$TMP55" && -d "$TMP55" ]] || { echo "FAIL  part 55: mk_workdir failed" >&2; fail=$((fail + 1)); return 0 2>/dev/null || exit 1; }
SAVED_HOME_55="$HOME"
export HOME="$TMP55/home"; mkdir -p "$HOME"
ORG55=https://github.com/N3URAL-A1/fixture.git
GC55="$XP_OSKAR_DIR/guard-checks.cjs"

make_oskar_tree; T55="$TREE"
make_phase p55; REPO55="$(cd "$PHASE_REPO" && pwd -P)"
mkdir -p "$REPO55/docs/adr"; printf '# ADR\n\nBody of the decision.\n' > "$REPO55/docs/adr/d55.md"
git -C "$REPO55" add -A && git -C "$REPO55" commit -qm "fixture: adr"
git -C "$REPO55" remote add origin "$ORG55"
write_permit "$REPO55" fixture record/2026-09-24-fixture.md
STATUS55_BEFORE="$(git -C "$REPO55" status --porcelain)"

run_guard55() { # <tree> — sets G55_OUT, G55_RC
  G55_OUT="$(A1_FX_ROOT="$A1_FX_ROOT" A1_XP_HUBS="$XP_OSKAR_DIR/hubs" node "$GC55" "$1" "$REPO55" p55 docs/adr/d55.md 2>&1)"; G55_RC=$?
}

# --- G1 ---
run_guard55 "$T55"
G55_PASS="$(printf '%s\n' "$G55_OUT" | grep -c '^PASS  ')"; G55_FAIL="$(printf '%s\n' "$G55_OUT" | grep -c '^FAIL  ')"
assert_rc "G1 the guard checks exit 0 on the tree copy" 0 "$G55_RC" "$(printf '%s\n' "$G55_OUT" | grep '^FAIL' | head -n 3)"
[[ "$G55_PASS" -ge 40 && "$G55_FAIL" -eq 0 ]] && ok "G1 $G55_PASS guard checks passed, 0 failed (at least 40 ran)" || bad "G1 guard checks: $G55_PASS passed, $G55_FAIL failed (want >= 40 and 0)"
while IFS= read -r l55; do [[ "$l55" == FAIL* ]] && bad "G1 ${l55#FAIL  }"; done <<< "$G55_OUT"
assert_eq "G1 the fixture repo is as before after the checks (PLAN.md, document and origin restored)" "$(git -C "$REPO55" status --porcelain)" "$STATUS55_BEFORE"
assert_eq "G1 the fixture origin is restored" "$(git -C "$REPO55" config --get remote.origin.url)" "$ORG55"
assert_eq "G1 the fixture repo has no worktree left behind" "$(git -C "$REPO55" worktree list | wc -l | tr -d ' ')" "1"

# --- G3: the vault root pin (review round 1, SEC-1): outside test mode A1_VAULT_ROOT cannot move the delegation record or the hub ---
RC55="$XP_OSKAR_DIR/root-checks.cjs"
FOREIGN55="$TMP55/foreign-vault"; mkdir -p "$FOREIGN55/record" "$FOREIGN55/project"
cp "$XP_OSKAR_DIR/record/2026-12-09-oskar-entscheidet-codex-pruefung.md" "$FOREIGN55/record/"
NAME55="$(basename "$(dirname "$(cd "$REPO55" && git rev-parse --path-format=absolute --git-common-dir)")")"
cp "$XP_OSKAR_DIR/hubs/other.md" "$FOREIGN55/project/$NAME55.md"
mkdir -p "$HOME/N3URAL-Vault/project"; cp "$XP_OSKAR_DIR/hubs/vf.md" "$HOME/N3URAL-Vault/project/$NAME55.md"
run_root55() { # <plain tree> <oskar tree> — sets R55_OUT, R55_RC
  R55_OUT="$(A1_VAULT_ROOT="$FOREIGN55" A1_FX_ROOT="$A1_FX_ROOT" node "$RC55" "$1" "$2" "$REPO55" "$FOREIGN55" "$XP_OSKAR_DIR/record/2026-12-09-oskar-entscheidet-codex-pruefung.md" 2>&1)"; R55_RC=$?
}
make_tree; P55="$TREE"
run_root55 "$P55" "$T55"
assert_rc "G3 the vault root checks exit 0 (plain tree and test-mode tree)" 0 "$R55_RC" "$(printf '%s\n' "$R55_OUT" | grep '^FAIL' | head -n 3)"
[[ "$(printf '%s\n' "$R55_OUT" | grep -c '^PASS  ')" -ge 6 ]] && ok "G3 six vault root checks passed" || bad "G3 fewer than six vault root checks passed"
while IFS= read -r l55; do [[ "$l55" == FAIL* ]] && bad "G3 ${l55#FAIL  }"; done <<< "$R55_OUT"
mutroot55() { # <arm-name> <tree-relative-file> <anchor> <replacement> <check that must go red>
  make_tree; xp_mutant_arm "$1" "$TREE/$2" "$3" "$4" || return 0; local mt="$TREE"
  run_root55 "$mt" "$T55"
  case "$R55_OUT" in *"FAIL  $5"*) ok "G3 mutant $1: the check '$5' goes red" ;; *) bad "G3 mutant $1: the check '$5' did not go red (rc $R55_RC)" ;; esac
}
mutroot55 "the consent root follows A1_VAULT_ROOT outside test mode" _shared/lib/owner-answer.cjs 'if (isTestMode()) return vaultRoot();' 'if (true) return vaultRoot();' \
  "root: without test mode the consent vault root is the real <owner home>/N3URAL-Vault, whatever A1_VAULT_ROOT says"
mutroot55 "the consent root falls back to A1_VAULT_ROOT when the real vault is missing" _shared/lib/owner-answer.cjs 'catch (_e) { return null; }
}

/** A record: source names' 'catch (_e) { return vaultRoot(); }
}

/** A record: source names' \
  "root: without test mode a vault that is missing under the owner home is null (the foreign root is not a fallback)"
mutroot55 "sameVaultRoot compares a prefix" _shared/lib/owner-consent-class.cjs 'binding.vault_root === root;' 'typeof binding.vault_root === "string" && root.startsWith(binding.vault_root);' \
  "root: the answer pins the binding root: sameVaultRoot is exact (a prefix, a different root and a missing key are false)"

# --- G2: mutant arms ---
mut55() { # <arm-name> <tree-relative-file> <anchor> <replacement> <name of the check that must go red>
  make_oskar_tree
  xp_mutant_arm "$1" "$TREE/$2" "$3" "$4" || return 0
  run_guard55 "$TREE"
  case "$G55_OUT" in *"FAIL  $5"*) ok "G2 mutant $1: the check '$5' goes red" ;; *) bad "G2 mutant $1: the check '$5' did not go red (rc $G55_RC)" ;; esac
  [[ "$G55_RC" -ne 0 ]] && ok "G2 mutant $1: the guard checks exit non-zero" || bad "G2 mutant $1: the guard checks still exit 0"
}
mut55 "binding compares only the 12-character prefix" _shared/lib/xprov-oskar-binding.cjs 'a[k] !== b[k]' 'String(a[k]).slice(0, 12) !== String(b[k]).slice(0, 12)' \
  "binding: two targets that share the 12-character hash prefix but differ in the full sha are reported different"
mut55 "vodafone scans the whole hub, body included" _shared/lib/xprov-vodafone.cjs 'const block = frontmatterOf(hub.text);' 'const block = hub.text.split(/\r?\n/);' \
  "vodafone: a hub naming cluster: vodafone only in its body is accepted (frontmatter only)"
mut55 "vodafone accepts a missing hub" _shared/lib/xprov-vodafone.cjs "return { detail: e && e.code === 'ENOENT' ? 'hub_missing' : 'hub_unreadable' };" "return e && e.code === 'ENOENT' ? { text: '---\ncluster: tooling\n---\n' } : { detail: 'hub_unreadable' };" \
  "vodafone: a missing hub is vodafone_repo / hub_missing"
mut55 "vodafone ignores conflicting values" _shared/lib/xprov-vodafone.cjs "if (new Set(values).size > 1) return refusal('hub_conflict');" "" \
  "vodafone: a hub with conflicting cluster values is vodafone_repo / hub_conflict"
mut55 "vodafone uses the worktree folder name" _shared/lib/xprov-vodafone.cjs 'const name = path.basename(path.dirname(key));' 'const name = path.basename(root);' \
  "vodafone: a linked worktree looks up the hub of the MAIN checkout directory (decision D-10), not its own folder name"
mut55 "vodafone accepts a cluster value that starts with a YAML indicator" _shared/lib/xprov-vodafone.cjs "INDICATOR_RE.test(v) || " "" \
  "vodafone: a cluster key with a flow list ([) is hub_unreadable"
mut55 "vodafone accepts a hub without a cluster key" _shared/lib/xprov-vodafone.cjs "if (values.length === 0) return refusal('hub_no_cluster');" "" \
  "vodafone: a hub without a cluster key (frontmatter only) is vodafone_repo / hub_no_cluster (fail closed, same class)"
mut55 "vodafone accepts a null-form cluster value" _shared/lib/xprov-vodafone.cjs "if (NULL_VALUES.has(plain)) out.odd = true;" "if (false) out.odd = true;" \
  "vodafone: a cluster value equal to a missing key (~) is hub_unreadable"
mut55 "vodafone ignores an indented continuation line" _shared/lib/xprov-vodafone.cjs " || (next !== undefined && CONTINUATION_RE.test(next))" "" \
  "vodafone: an indented continuation line right after a cluster line is hub_unreadable"
mut55 "vodafone reads an indented cluster key" _shared/lib/xprov-vodafone.cjs 'const CLUSTER_RE = /^(?:-[ \t]+)?cluster' 'const CLUSTER_RE = /^[ \t-]*cluster' \
  "vodafone: a nested cluster key (meta: / cluster: tooling) is no key: hub_no_cluster"
mut55 "vodafone does not detect a quoted key" _shared/lib/xprov-vodafone.cjs "const q = QUOTED_CLUSTER_RE.exec(line);" "const q = null;" \
  "vodafone: a double-quoted key \"cluster\": vodafone is vodafone_repo / hub_cluster"
mut55 "vodafone accepts a quoted key with another value" _shared/lib/xprov-vodafone.cjs "if (keys.quoted) return" "if (false) return" \
  "vodafone: a quoted key with another value is hub_unreadable (not accepted)"
mut55 "vodafone ignores the tags of the frontmatter" _shared/lib/xprov-vodafone.cjs "return tagsNameVodafone(block) ? refusal('hub_tags') : null;" "return null;" \
  "vodafone: tags with vodafone as a scalar is vodafone_repo / hub_tags"
export HOME="$SAVED_HOME_55"
