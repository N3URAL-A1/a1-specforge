# Sourced by cases-destructive-gate.sh (its last line), spec 058-destructive-test-sandbox-gate, feature 065.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# Header only after Wave 1: Wave 3 owns the body (registry row, 05-merge.md call site and paragraph, a1-verify one-liner: DG-DOC1 to DG-DOC5).

# ---------- DG-DOC1..DG-DOC6 (Wave 3, FR-001 and FR-011): registry row, 05-merge.md call site and paragraph, a1-verify line ----------
# Strings only: the checks read the doc files and never run the subcommand. dd_checks <root> prints one result line per case, "label=value".
# RED-PROOF (Wave 3): see .a1/phases/065-destructive-test-sandbox-gate/evidence/wave-3.md (the cases run against the tree before the doc edits).
DD_ID='destructive-test-sandbox-gate'
DD_ROW_HEAD='| `destructive-test-sandbox-gate` | Review (a1-pr-review merge step) / verify run | deterministic | cheap | `_shared/lib/verify-destructive.cjs` | blocking |'
DD_ROW_TAIL='| `verify destructive-check` @ a1-pr-review |'
dd_yn() { if "$@"; then echo yes; else echo no; fi; }
dd_checks() {
  local root="$1" row n
  row="$(grep -F "| \`$DD_ID\` |" "$root/_shared/gates-registry.md" | head -1)"
  n="$(grep -cF "| \`$DD_ID\` |" "$root/_shared/gates-registry.md")"
  echo "rows=$n"
  echo "head=$(dd_yn grep -qF -- "$DD_ROW_HEAD" <<<"$row")"
  echo "tail=$(dd_yn test "${row: -${#DD_ROW_TAIL}}" = "$DD_ROW_TAIL")"
  local rt=rm; echo "notes=$(for w in rm-rf-var find-delete "${rt}tree" rmsync mktemp-d unscannable destructive_tests_bare 'A1_OUTER_SANDBOX' 'retro' ; do dd_yn grep -qiF -- "$w" <<<"$row"; done | tr '\n' ',')"
  node -e '
    const fs = require("fs"); const [f, sk] = process.argv.slice(1);
    const lines = fs.readFileSync(f, "utf8").split("\n"); const blocks = []; let cur = null;
    for (const l of lines) { if (/^```bash\s*$/.test(l)) cur = []; else if (/^```/.test(l) && cur) { blocks.push(cur); cur = null; } else if (cur) cur.push(l); }
    const hit = blocks.filter((b) => b.some((l) => l.includes("verify destructive-check")));
    const b = hit[0] || [];
    const ci = b.findIndex((l) => l.includes("verify destructive-check")), mi = b.findIndex((l) => l.includes("pr merge-check --pr"));
    const call = b[ci] || "";
    console.log("callblocks=" + hit.length);
    console.log("order=" + (ci >= 0 && mi > ci ? "yes" : "no"));
    console.log("flags=" + [/--phase pr-<n>/, /--base origin\/<base>(?!\S)/, /--pr <n>/].map((r) => (r.test(call) ? "yes" : "no")).join(","));
    console.log("stop=" + (/STOP: .*destructive-check/.test(b.slice(ci + 1, ci + 3).join("\n")) ? "yes" : "no"));
    let fz = false; const prose = lines.filter((l) => { if (/^\s*```/.test(l)) { fz = !fz; return false; } return !fz && l.includes("destructive_tests_bare"); });
    console.log("para=" + (prose.length === 1 && /hull/.test(prose[0]) && /same environment/.test(prose[0]) ? "yes" : "no"));
    const s = fs.readFileSync(sk, "utf8"); const sl = s.split("\n"); let inb = false, fenced = false;
    for (const l of sl) { if (/^\s*```/.test(l)) inb = !inb; else if (inb && l.includes("destructive-check")) fenced = true; }
    console.log("verify_line=" + (s.includes("destructive-test-sandbox-gate") && s.includes("destructive_tests_bare") ? "yes" : "no"));
    console.log("verify_nofence=" + (fenced ? "no" : "yes"));
  ' "$root/skills/a1-pr-review/workflows/05-merge.md" "$root/skills/a1-verify/SKILL.md" 2>&1
}
dd_get() { sed -n "s/^$2=//p" <<<"$1" | head -1; }
dd_case() {
  local out; out="$(dd_checks "$REPO_ROOT")"
  expect "DG-DOC1 the registry row exists once with phase, class, cost, owning file, enforcement" "1|yes" "$(dd_get "$out" rows)|$(dd_get "$out" head)"
  expect "DG-DOC1 the invoke cell is the last cell and equals \`verify destructive-check\` @ a1-pr-review" "yes" "$(dd_get "$out" tail)"
  expect "DG-DOC1 the notes name the five rules, unscannable, the reason, the A1_OUTER_SANDBOX limit and the retro attribution" "yes,yes,yes,yes,yes,yes,yes,yes,yes," "$(dd_get "$out" notes)"
  expect "DG-DOC2 one fenced bash block holds the destructive-check call, before the pr merge-check line" "1|yes" "$(dd_get "$out" callblocks)|$(dd_get "$out" order)"
  expect "DG-DOC2 the call carries --base origin/<base> (the ref the merge-check hands to ciDecision), --pr <n> and --phase pr-<n>, and a STOP line follows it" "yes,yes,yes|yes" "$(dd_get "$out" flags)|$(dd_get "$out" stop)"
  expect "DG-DOC3 one paragraph names destructive_tests_bare, the hull and the same environment as the merge-check" "yes" "$(dd_get "$out" para)"
  expect "DG-DOC4 a1-verify/SKILL.md names the gate and the reason, with no fenced destructive-check call" "yes|yes" "$(dd_get "$out" verify_line)|$(dd_get "$out" verify_nofence)"
  # DG-DOC5 mutants: the same checks against a copy with the row removed, and a copy with the call removed, must go red.
  local m
  mk_workdir m dg-doc5; mkdir -p "$m/_shared" "$m/skills/a1-pr-review/workflows" "$m/skills/a1-verify"
  cp "$REPO_ROOT/skills/a1-verify/SKILL.md" "$m/skills/a1-verify/SKILL.md"
  grep -vF "| \`$DD_ID\` |" "$REPO_ROOT/_shared/gates-registry.md" > "$m/_shared/gates-registry.md"
  cp "$REPO_ROOT/skills/a1-pr-review/workflows/05-merge.md" "$m/skills/a1-pr-review/workflows/05-merge.md"
  out="$(dd_checks "$m")"
  expect "DG-DOC5 mutant row removed: DG-DOC1 goes red (rows 0, head no, tail no)" "0|no|no" "$(dd_get "$out" rows)|$(dd_get "$out" head)|$(dd_get "$out" tail)"
  cp "$REPO_ROOT/_shared/gates-registry.md" "$m/_shared/gates-registry.md"
  grep -vF "verify destructive-check" "$REPO_ROOT/skills/a1-pr-review/workflows/05-merge.md" > "$m/skills/a1-pr-review/workflows/05-merge.md"
  out="$(dd_checks "$m")"
  expect "DG-DOC5 mutant call removed: DG-DOC2 goes red (no block, order no)" "0|no" "$(dd_get "$out" callblocks)|$(dd_get "$out" order)"
  a1_fx_rm_tree "${m:?}"
}
dd_case
