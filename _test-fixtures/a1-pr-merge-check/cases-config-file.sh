# Sourced by run-tests.sh: .a1/verify.json is read as a regular file only (verify-config-file.cjs).
# Uses the suite helpers: new_pr, mc, js, expect, g, WORK. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy):
#   product change undone, or the mode check of entryId() removed -> CFM1-CFM4, CFM6
#   CFM5 is a control. CFM6 stays green when only the merge-base read of ciDecision() is undone: flakyBaseReasons() reads
#   the same commit through the same reader and refuses it as well.
CFM_CFG='{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'
cfm_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
cfm_link() { ln -sfn "$2" "$P/$1"; }
cfm_swap() { printf '%s\n' "$1" > "$P/.a1/$CFM_CFG"; cfm_link .a1/verify.json "$CFM_CFG"; cfm_commit swap; }
cfm_refused() { expect "$1" "2|false|bad_config" "$RC|$(js 'j.ok===true')|$(js 'j.error')"; }

new_pr cfm1 0 0; cfm_swap '{"commands":[{"id":"unit","argv":["true"]}]}'; mc
cfm_refused "CFM1 head: read as a regular file only"
new_pr cfm2 0 0; cfm_swap '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}],"flaky_base":["x"]}'; mc
cfm_refused "CFM2 head, flaky_base: read as a regular file only"

cfm_nobase() { a1_fx_rm_tree "$1/.a1"; mkdir "$1/.a1"; printf '{"scripts":{"test":"node -e 0"}}\n' > "$1/package.json"; }
BASE_HOOK=cfm_nobase new_pr cfm3 0 0; mkdir -p "$P/.a1"; printf '{"commands":[{"id":"later","argv":["true"]}]}\n' > "$P/.a1/null"; cfm_link .a1/verify.json null; cfm_commit link; mc
cfm_refused "CFM3 head, none on the base: read as a regular file only"

new_pr cfm4 0 0; printf '{"ci_evidence":{"workflow":"ci","checks":["test"]},"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; cfm_commit evidence
CFM_HEAD="$(g "$P" rev-parse --abbrev-ref HEAD)"; g "$P" checkout -q main
printf '%s\n' "$CFM_CFG" > "$P/.a1/$CFM_CFG"; cfm_link .a1/verify.json "$CFM_CFG"; cfm_commit tip; g "$P" checkout -q "$CFM_HEAD"; mc
cfm_refused "CFM4 base tip, ci_evidence: read as a regular file only"

cfm_merge_base_link() { printf '%s\n' "$CFM_CFG" > "$1/.a1/$CFM_CFG"; ln -sfn "$CFM_CFG" "$1/.a1/verify.json"; }
BASE_HOOK=cfm_merge_base_link new_pr cfm6 0 0; CFM_HEAD="$(g "$P" rev-parse --abbrev-ref HEAD)"
a1_fx_rm_tree "$P/.a1/verify.json"; printf '{"ci_evidence":{"workflow":"ci","checks":["test"]},"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n' > "$P/.a1/verify.json"; cfm_commit evidence
g "$P" checkout -q main; a1_fx_rm_tree "$P/.a1/verify.json"; printf '%s\n' "$CFM_CFG" > "$P/.a1/verify.json"; cfm_commit repaired; g "$P" checkout -q "$CFM_HEAD"; mc
cfm_refused "CFM6 merge-base, ci_evidence: read as a regular file only"

cfm_exec() { chmod +x "$1/.a1/verify.json"; }
BASE_HOOK=cfm_exec new_pr cfm5 0 0; mc
expect "CFM5 mode 100755 is a regular file: exit 0, ok" "0|true" "$RC|$(js 'j.ok')"
