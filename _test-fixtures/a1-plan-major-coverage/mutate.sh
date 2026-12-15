#!/usr/bin/env bash
# RED proof driver for run-tests.sh (not a suite: the runner glob is run*.sh).
# Applies ONE production change per run to a fresh `git archive` snapshot (no .git) and prints the
# cases that went red. The snapshot is the git index (git write-tree), so staged work is measured.
# usage: bash _test-fixtures/a1-plan-major-coverage/mutate.sh
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
mk_workdir TMP a1-mc-mut
TREE="$(git -C "$ROOT" write-tree)" || exit 2
LIB=_shared/lib/major-coverage.cjs

# id@@old@@new  (old must occur exactly once in the engine)
MUTATIONS=(
"a@@(replaced below)@@"
"b@@if (section === 'known' || (section === 'wave' && inTask)) idsOnLine@@if (true) idsOnLine"
"c@@/\\[M(\\d+)\\]/g@@/\\[M(\\d+)\\]/gi"
"d@@/\\[M(\\d+)\\]/g@@/\\[M(\\d+)/g"
"e@@if (!/^\\d+\$/.test(fm.majors || '') || Number(fm.majors) !== ids.length) {@@if (false) {"
"f@@/^MAJOR/.test(t.title)@@/^(MAJOR|Prior findings)/.test(t.title)"
"g@@if (ids.length === 0) return fail2(@@if (false) return fail2("
"h@@if (dup.length > 0) return fail2(@@if (false) return fail2("
"i@@if (NOT_APPLICABLE_VERDICTS.includes(verdict)) return@@if (false) return"
"j@@const missing = ids.filter((id) => !covered.has(id));@@const missing = ids.filter((id) => !covered.has(id)).slice(0, 1);"
"k@@(t.level === 2 && /^known issues\\b/i.test(t.title) ? 'known' : '')@@''"
"l@@return text.replace(/^\ufeff/, '').replace(/\\r\\n?/g, '\\n');@@return text;"
"m@@if (verdict !== APPLICABLE_VERDICT) return fail2(@@if (verdict !== APPLICABLE_VERDICT) return { exit: 0, report: { ...base, status: 'not_applicable' } }; if (false) return fail2("
"n@@if (dupKeys.length > 0) return fail2(@@if (false) return fail2("
"o@@const AUDIT_ID_RE = /^\\s*[-*+]\\s+(?:\\*\\*)?\\[M(\\d+)\\]/;@@const AUDIT_ID_RE = /\\[M(\\d+)\\]/;"
"p@@const stripped = opens ? { text: '', inComment } : stripComments(line, inComment);@@const stripped = { text: line, inComment: false };"
"q@@const m = line.match(/^[ \\t]*(\`{3,}|~{3,})/);@@const m = line.match(/^ {0,3}(\`{3,}|~{3,})/);"
"r@@if (section === 'known') section = 'known-sub';@@"
"s@@const h = !opens && !startsInComment && stripped.text.match(@@const h = !opens && line.match("
"t@@for (const id of ids) (seen.has(id) ? dup : seen).add(id);@@ids.filter((id, i) => ids.indexOf(id) !== i).forEach((id) => dup.add(id));"
)

for m in "${MUTATIONS[@]}"; do
  id="${m%%@@*}"; rest="${m#*@@}"; old="${rest%%@@*}"; new="${rest#*@@}"
  [ "$id" = "a" ] && { old=$'    if (t.fenced) continue;\n'; new=''; }  # multi-line anchor
  D="$TMP/$id"; mkdir -p "$D"
  git -C "$ROOT" archive "$TREE" | tar -x -C "$D"
  OLD="$old" NEW="$new" node -e '
    const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");
    const n=s.split(process.env.OLD).length-1;
    if(n!==1){console.error("mutation anchor occurs "+n+" times");process.exit(3)}
    fs.writeFileSync(f,s.replace(process.env.OLD,()=>process.env.NEW));' "$D/$LIB" || { echo "$id: ANCHOR ERROR"; continue; }
  OUT="$(cd "$D" && bash _test-fixtures/a1-plan-major-coverage/run-tests.sh 2>&1)"; rc=$?
  RED="$(printf '%s\n' "$OUT" | grep '^  FAIL' | sed -E 's/^  FAIL — ([A-Za-z0-9]+).*/\1/' | tr '\n' ' ')"
  echo "$id: rc=$rc red: ${RED:-NONE}"
done
# control: unmutated snapshot must be green
D="$TMP/control"; mkdir -p "$D"; git -C "$ROOT" archive "$TREE" | tar -x -C "$D"
( cd "$D" && bash _test-fixtures/a1-plan-major-coverage/run-tests.sh >/dev/null 2>&1 ); echo "control (unmutated): rc=$? (want 0)"
