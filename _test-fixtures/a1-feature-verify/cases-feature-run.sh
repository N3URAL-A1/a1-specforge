# shellcheck shell=bash
# Cases F-*: `verify feature` selection, isolated execution, exit codes (spec 033 FR-004). Sourced by run-tests.sh.
. "$HERE/cases-feature-0lib.sh"
ST='j.features.map(f=>f.id+":"+f.status).join(",")'

# F-all / F-id: selection by --all and by id; spy marker counts show what really ran
frepo fa
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
vf --all
check "F-all exit 0, both entries pass, selection all" "$RC+'|'+j.ok+'|'+j.selection+'|'+j.scope+'|'+$ST" "0|true|all|all|alpha:pass,beta:pass"
[[ "$(spy_ids)" == "alpha,beta," && "$(spy_n)" == 2 ]] && ok "F-all spy: both entries ran exactly once" || bad "F-all spy $(spy_ids)"
rm -f "$SPY"; vf beta
check "F-id runs the named entry only" "$RC+'|'+j.selection+'|'+$ST" "0|id|beta:pass"
[[ "$(spy_ids)" == "beta," ]] && ok "F-id spy: only beta ran" || bad "F-id spy $(spy_ids)"
rm -f "$SPY"; vf nope
check "F-id unknown id is exit 2 (usage)" "$RC+'|'+j.error" "2|usage"
[[ ! -e "$SPY" ]] && ok "F-id unknown id ran nothing" || bad "F-id unknown id ran entries"

# usage errors: exit 2, nothing runs
for args in "" "--all --affected" "alpha --all" "alpha beta" "--base main --all" "--bogus" "-x"; do
  rm -f "$SPY"; vf $args
  [[ "$RC" == 2 && ! -e "$SPY" ]] && ok "F-usage [$args] exit 2, nothing ran" || bad "F-usage [$args] rc=$RC"
done
vf --all --project "$WORK/does-not-exist"
check "F-usage missing --project dir is exit 2" "$RC+'|'+j.error" "2|usage"

# F-fail: a failing entry is retried once (two spy lines) and fails the run; exit expectations are honored both ways
frepo ff
fmap <<'JSON'
[{"id":"red","paths":["src/a.txt"],"exit":1,"expectExit":0},{"id":"expected-red","paths":["src/a.txt"],"exit":3},
 {"id":"outmatch","paths":["src/a.txt"],"script":"printf 'hello 42'","expect":{"exit":0,"stdout":"hello [0-9]+"}},
 {"id":"outmiss","paths":["src/a.txt"],"script":"printf 'bye'","expect":{"exit":0,"stdout":"hello"}}]
JSON
vf --all
check "F-fail exit 1; wrong exit code fails, matching nonzero expectation passes, stdout pattern both ways" "$RC+'|'+j.ok+'|'+$ST" "1|false|red:fail,expected-red:pass,outmatch:pass,outmiss:fail"
check "F-fail reasons: command_failed vs stdout_mismatch" "j.features.filter(f=>f.reason).map(f=>f.id+'='+f.reason).join(',')" "red=command_failed,outmiss=stdout_mismatch"
[[ "$(grep -c '^red$' "$SPY")" == 2 && "$(grep -c '^expected-red$' "$SPY")" == 1 ]] && ok "F-fail the red entry ran twice (single retry), the passing one once" || bad "F-fail spy $(spy_ids)"
frepo fs2
fmap <<'JSON'
[{"id":"ghost","paths":["src/a.txt"],"reach":["/nonexistent/definitely-not-here","--x"],"expect":{"exit":0}}]
JSON
vf --all
check "F-spawn an executable that cannot start is a failed entry (exit 1), not a crash" "$RC+'|'+$ST+'|'+j.features[0].reason" "1|ghost:fail|spawn_failed"

# F-timeout: sleeps past timeout_ms -> timeout, exit 1, the whole process group is gone, no retry
frepo ft
fmap <<'JSON'
[{"id":"slow","paths":["src/a.txt"],"timeout_ms":1000,"script":"sleep 60 & echo $! >> $0.pids; echo $$ >> $0.pids; wait"}]
JSON
T0=$(date +%s); vf --all; T1=$(date +%s)
check "F-timeout reports timeout, exit 1, not retried" "$RC+'|'+$ST+'|'+j.features[0].retried" "1|slow:timeout|false"
[[ "$((T1 - T0))" -lt 30 ]] && ok "F-timeout returned long before the entry's own sleep (killed)" || bad "F-timeout took $((T1 - T0))s"
ALIVE=0; for pid in $(cat "$SPY.pids" 2>/dev/null); do kill -0 "$pid" 2>/dev/null && ALIVE=$((ALIVE + 1)); done
[[ -s "$SPY.pids" && "$ALIVE" == 0 && "$(spy_n)" == 1 ]] && ok "F-timeout bash and its sleep child are dead after the run, one attempt only" || bad "F-timeout alive=$ALIVE spy=$(spy_n)"

# F-flaky: red then green settles flaky (exit 0, reported); the retry rule is what makes it green
frepo fk
fmap <<'JSON'
[{"id":"wobbly","paths":["src/a.txt"],"script":"f=$TMPDIR/flaky; if [ -e $f ]; then exit 0; else touch $f; exit 1; fi"}]
JSON
vf --all
check "F-flaky red-then-green is flaky, retried, exit 0" "$RC+'|'+$ST+'|'+j.features[0].retried" "0|wobbly:flaky|true"
[[ "$(spy_n)" == 2 ]] && ok "F-flaky entry ran twice" || bad "F-flaky spy $(spy_n)"
vf --all --no-cache
check "F-flaky the isolated temp dir is fresh per run (the marker of the last run is gone, flaky again)" "$RC+'|'+$ST" "0|wobbly:flaky"

# F-affected / F-overlap
frepo fo
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"alpha-twin","paths":["src/*.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
fbranch
vf --affected
check "F-affected selects by changed path (base = merge-base with main); beta untouched" "$RC+'|'+j.selection+'|'+j.scope+'|'+(j.base_sha||'').length+'|'+$ST" "0|affected|affected|40|alpha:pass,alpha-twin:pass"
[[ "$(spy_ids)" == "alpha,alpha-twin," ]] && ok "F-overlap one changed file matching two entries runs both (two markers), beta did not run" || bad "F-overlap spy $(spy_ids)"
rm -f "$SPY"; printf 'b2\n' >> "$P/src/b.txt"; vf --affected --no-cache
check "F-affected an uncommitted change selects its entries too" "$ST" "alpha:pass,alpha-twin:pass,beta:pass"
git -C "$P" checkout -q -- src/b.txt
vf --affected --base main --no-cache
check "F-affected --base main resolves like the default" "$RC+'|'+j.selection+'|'+$ST" "0|affected|alpha:pass,alpha-twin:pass"

# F-nobase / F-badbase
frepo fn
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"beta","paths":["src/b.txt"]}]
JSON
g "$P" branch -q -m trunk
vf --affected
check "F-nobase no main/origin/main/master: every entry runs, selection all" "$RC+'|'+j.selection+'|'+(j.base_sha===null)+'|'+$ST" "0|all|true|alpha:pass,beta:pass"
rm -f "$SPY"; vf --affected --base nope
check "F-badbase --base nope is exit 2 base_unresolved" "$RC+'|'+j.error" "2|base_unresolved"
[[ ! -e "$SPY" ]] && ok "F-badbase ran nothing" || bad "F-badbase ran entries"
vf --affected --base '--evil'
check "F-badbase an option-looking --base is exit 2" "$RC" "2"

# F-unrunnable: proposed / reach-less entries are never run and never pass
frepo fu
fmap <<'JSON'
[{"id":"good","paths":["src/b.txt"]},{"id":"draft","paths":["src/a.txt"],"proposed":true,"noreach":true},
 {"id":"bare","paths":["src/b.txt"],"noreach":true},{"id":"proposed-with-reach","paths":["src/b.txt"],"proposed":true}]
JSON
fbranch
vf --all
check "F-unrunnable under --all: exit 1, the three are listed unrunnable, none pass" "$RC+'|'+$ST" "1|good:pass,draft:unrunnable,bare:unrunnable,proposed-with-reach:unrunnable"
[[ "$(spy_ids)" == "good," ]] && ok "F-unrunnable only the runnable entry ran (a proposed entry with reach never runs)" || bad "F-unrunnable spy $(spy_ids)"
rm -f "$SPY"; vf --affected
check "F-unrunnable under --affected: listed, exit 0 (only 'draft' matches the change, good is not affected)" "$RC+'|'+$ST" "0|draft:unrunnable"
printf 'b2\n' >> "$P/src/b.txt"; g "$P" commit -q -am 'change b'
vf --affected --no-cache
check "F-unrunnable under --affected with a runnable one also affected: listed, exit 0" "$RC+'|'+$ST" "0|good:pass,draft:unrunnable,bare:unrunnable,proposed-with-reach:unrunnable"
vf good
check "F-unrunnable by id: a runnable entry named alone is unaffected by the others" "$RC+'|'+$ST" "0|good:pass"
vf draft
check "F-unrunnable by id: naming an unrunnable entry is exit 1" "$RC+'|'+$ST" "1|draft:unrunnable"

# F-meta: argv is never a shell string
frepo fm
printf '[{"id":"meta","paths":["src/a.txt"],"reach":["bash","-c","printf %%s \\"$1\\"; echo meta >> $0","%s","$(touch pwned); ls | wc"],"expect":{"exit":0,"stdout":"^\\\\$\\\\(touch pwned\\\\); ls \\\\| wc$"}}]\n' "$SPY" | sed 's/%%/%/' > "$WORK/meta-spec.json"
fmap < "$WORK/meta-spec.json"
vf --all --no-cache
check "F-meta shell metacharacters in argv arrive literally (stdout pattern matches the literal text)" "$RC+'|'+$ST" "0|meta:pass"
[[ ! -e "$P/pwned" && ! -e "$WORK/pwned" ]] && ok "F-meta no pwned file was created" || bad "F-meta pwned exists"
# direct form of the brief: reach ["printf","%s","$(touch pwned); ls | wc"] prints the literal string and creates nothing
frepo fm2
printf '[{"id":"lit","paths":["src/a.txt"],"reach":["printf","%%s","$(touch pwned); ls | wc"],"expect":{"exit":0,"stdout":"^\\\\$\\\\(touch pwned\\\\); ls \\\\| wc$"}}]\n' | sed 's/%%/%/' > "$WORK/meta2-spec.json"
fmap < "$WORK/meta2-spec.json"
vf --all --no-cache
check "F-meta printf argv from the brief prints the literal string" "$RC+'|'+$ST" "0|lit:pass"
[[ ! -e "$P/pwned" ]] && ok "F-meta (printf form) no pwned file" || bad "F-meta printf pwned exists"

# F-iso: an entry that writes into $A1_VAULT_ROOT and its TMPDIR; a sentinel vault set in the parent stays empty
frepo fi
SENT="$WORK/sentinel-vault"; a1_fx_rm_tree "$SENT"; mkdir -p "$SENT"
fmap <<'JSON'
[{"id":"leaky","paths":["src/a.txt"],"script":"echo \"[$A1_VAULT_ROOT]\" > $0.vaultenv; echo $TMPDIR > $0.tmpdir; echo x > \"$A1_VAULT_ROOT/leak\"; echo y > $TMPDIR/inside; echo z > $TMPDIR/sub.txt; exit 0"}]
JSON
BEFORE="$(git -C "$P" status --porcelain)"
A1_VAULT_ROOT="$SENT" vf --all --no-cache
check "F-iso the entry ran and passed" "$RC+'|'+$ST" "0|leaky:pass"
[[ -z "$(ls -A "$SENT")" ]] && ok "F-iso the sentinel A1_VAULT_ROOT of the parent stays empty" || bad "F-iso sentinel got: $(ls -A "$SENT")"
[[ "$(cat "$SPY.vaultenv")" == "[]" ]] && ok "F-iso the entry saw A1_VAULT_ROOT unset" || bad "F-iso vaultenv: $(cat "$SPY.vaultenv")"
ITMP="$(cat "$SPY.tmpdir")"
[[ -n "$ITMP" && "$ITMP" != "${TMPDIR:-/tmp}" && ! -e "$ITMP" ]] && ok "F-iso the per-run temp dir ($(basename "$ITMP")) is gone after the run" || bad "F-iso temp dir '$ITMP' still exists or equals the parent TMPDIR"
[[ "$(git -C "$P" status --porcelain)" == "$BEFORE" ]] && ok "F-iso git status --porcelain of the repo is unchanged" || bad "F-iso repo changed: $(git -C "$P" status --porcelain)"
[[ ! -e /leak ]] && ok "F-iso nothing was written to the unset-variable fallback /leak" || bad "F-iso /leak exists"
rm -f "$SPY"; vf --all --no-cache
[[ "$(cat "$SPY.tmpdir")" != "$ITMP" ]] && ok "F-iso two runs get two different temp dirs" || bad "F-iso temp dir reused"

# F-bad: a bad map or config runs zero entries through `verify feature` (Wave 1 follow-up), exit 2
frepo fbad
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
node -e 'const fs=require("fs"); const f=process.argv[1]; const m=JSON.parse(fs.readFileSync(f,"utf8")); m.features[0].kind="web"; fs.writeFileSync(f, JSON.stringify(m));' "$P/.a1/verify/feature-map.json"
vf --all
check "F-bad kind web is exit 2 unsupported_kind" "$RC+'|'+j.error" "2|unsupported_kind"
[[ ! -e "$SPY" ]] && ok "F-bad unsupported kind ran zero entries" || bad "F-bad spy exists"
printf '{"schema_version":1,"features":' > "$P/.a1/verify/feature-map.json"; vf --all
check "F-bad truncated map JSON is exit 2 bad_map" "$RC+'|'+j.error" "2|bad_map"
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]},{"id":"alpha","paths":["src/b.txt"]}]
JSON
vf --all
check "F-bad duplicate id is exit 2 bad_map" "$RC+'|'+j.error" "2|bad_map"
fmap <<'JSON'
[{"id":"alpha","paths":["src/a.txt"]}]
JSON
fcfg '{"feature_verify":"maybe"}'; vf --all
check "F-bad feature_verify 'maybe' is exit 2 bad_config" "$RC+'|'+j.error" "2|bad_config"
fcfg '{"feature_map":"../x.json"}'; vf --all
check "F-bad feature_map with .. is exit 2 bad_config" "$RC+'|'+j.error" "2|bad_config"
[[ ! -e "$SPY" ]] && ok "F-bad bad maps and configs ran zero entries (spy marker absent)" || bad "F-bad spy exists: $(spy_ids)"
fcfg '{"feature_verify":"block"}'; vf --all
check "F-bad control: the same repo with a valid config runs the entry" "$RC+'|'+$ST" "0|alpha:pass"
frepo fnomap; vf --all
check "F-bad no map file is exit 2 no_map" "$RC+'|'+j.error" "2|no_map"
