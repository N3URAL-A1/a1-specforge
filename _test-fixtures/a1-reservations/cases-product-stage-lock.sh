# shellcheck shell=bash
# Sourced by run-tests.sh (bug 2026-12-23-product-stage-drops-parallel-claim): `product stage` rewrites
# .a1/reservations.json, so it holds the registry lock from the read to the end of the write. Every case drives the
# real CLI. Uses the suite helpers: assert_rc, mk_workdir, pass, fail, TOOLS.
#
# Red-making change per block:
#   parallel claim   no registry lock around the read and write: the claim started in between is not blocked and is
#                    overwritten
#   busy lock        the same (stage ignores a live holder and writes); without the exit release in cmdProductStage
#                    the product lock stays behind
#   exits            without the exit release the registry lock stays behind after a failed write and after the
#                    changelog refusal (success and unreadable registry: controls for the same release)
#   no registry      taking the registry lock without looking for the file first creates .a1/
#   late registry    reading the registry although lstat found no file: it is then rewritten without the lock
# No sleep proves anything here: the stage process goes on only once the claim was refused the lock or has ended.

SL_ID="001-a"
SL_OTHER="002-b"
SL_HOOK_WAIT_MS=20000   # upper bound only; reached = the case fails
SL_POLL_LIMIT=200       # x 0.1 s: wait for the detached claim to end
SL_REG_RENAME_INDEX=4   # writes: ROADMAP.md, index.json, NEXT.md, feature.md, reservations.json
mk_workdir SL stage-lock
mkdir -p "$SL/home" "$SL/vault"

sl_check() { # name, condition-rc, detail
  if [[ "$2" -eq 0 ]]; then echo "PASS  $1"; pass=$((pass + 1));
  else echo "FAIL  $1"; echo "----- output -----"; echo "$3"; echo "------------------"; fail=$((fail + 1)); fi
}
sl_cli() { # project dir, args... (own HOME and vault)
  local dir="$1"; shift
  (cd "$dir" && HOME="$SL/home" A1_VAULT_ROOT="$SL/vault" node "$TOOLS" "$@")
}
sl_locks() { find "$1" -name '*.lock*' | wc -l | tr -d ' '; }
# Product docs and registry, byte for byte.
sl_state() {
  (cd "$1" && find docs .a1/reservations.json -type f ! -name '*.lock*' | LC_ALL=C sort | while IFS= read -r f; do
    printf '%s ' "$f"; cksum < "$f"
  done)
}

# A product with one feature that holds a code_scope claim (built once, copied per case).
SL_TEMPLATE="$SL/template"
mkdir -p "$SL_TEMPLATE"
for sl_args in "product init --project sldemo --title Demo" "product add-milestone --id m1 --title M1" \
  "product add-feature --id $SL_ID --milestone m1 --title A" "product feature-init --id $SL_ID" \
  "code-scope claim --by $SL_ID --scope src/a.js"; do
  # shellcheck disable=SC2086  # word splitting is the point: no argument holds a space
  sl_cli "$SL_TEMPLATE" $sl_args >"$SL/setup.log" 2>&1
  sl_check "stage-lock-setup: ${sl_args%% --*}" $? "$(cat "$SL/setup.log")"
done
sl_scene() { mkdir -p "$1"; cp -R "$SL_TEMPLATE/." "$1/"; }

# --- parallel claim: started by a preload hook right after the stage command has read the registry ---
cat >"$SL/stage-hook.cjs" <<'JS'
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const dir = process.env.SL_SIGNALS;
const read = fs.readFileSync;
let fired = false;
fs.readFileSync = function (file, ...rest) {
  const out = read.call(fs, file, ...rest);
  if (!fired && String(file).endsWith(path.join('.a1', 'reservations.json'))) {
    fired = true;
    const log = fs.openSync(path.join(dir, 'claim.log'), 'w');
    const env = { ...process.env, NODE_OPTIONS: `--require "${process.env.SL_CLAIM_HOOK}"` };
    // Detached and not awaited here: a synchronous child would wait for a lock its parent holds.
    cp.spawn(process.execPath, [process.env.SL_TOOL, 'code-scope', 'claim', '--by', process.env.SL_OTHER, '--scope', 'src/b.js'],
      { env, detached: true, stdio: ['ignore', log, log] }).unref();
    const cell = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + Number(process.env.SL_WAIT_MS);
    const seen = (name) => fs.existsSync(path.join(dir, name));
    while (!seen('blocked') && !seen('done') && Date.now() < deadline) Atomics.wait(cell, 0, 0, 10);
    fs.writeFileSync(path.join(dir, 'resumed'), seen('blocked') ? 'blocked' : seen('done') ? 'done' : 'timeout');
  }
  return out;
};
JS
cat >"$SL/claim-hook.cjs" <<'JS'
'use strict';
// Signals: 'pid', 'blocked' (the registry lock was found held) and 'done' (exit code).
const fs = require('fs');
const path = require('path');
const dir = process.env.SL_SIGNALS;
const put = (name, text) => {
  fs.writeFileSync(path.join(dir, `${name}.tmp`), text);
  fs.renameSync(path.join(dir, `${name}.tmp`), path.join(dir, name));
};
put('pid', String(process.pid));
for (const [fn, at] of [['linkSync', 1], ['openSync', 0]]) {
  const real = fs[fn];
  fs[fn] = function (...args) {
    try {
      return real.apply(fs, args);
    } catch (e) {
      if (e.code === 'EEXIST' && String(args[at]).endsWith('reservations.json.lock')) put('blocked', '');
      throw e;
    }
  };
}
process.on('exit', (code) => put('done', String(code)));
JS

sl_p="$SL/parallel"; sl_scene "$sl_p"
sl_sig="$SL/signals"; mkdir -p "$sl_sig"
OUT="$(cd "$sl_p" && HOME="$SL/home" A1_VAULT_ROOT="$SL/vault" SL_SIGNALS="$sl_sig" SL_TOOL="$TOOLS" SL_OTHER="$SL_OTHER" \
  SL_CLAIM_HOOK="$SL/claim-hook.cjs" SL_WAIT_MS="$SL_HOOK_WAIT_MS" NODE_OPTIONS="--require \"$SL/stage-hook.cjs\"" \
  node "$TOOLS" product stage --by "$SL_ID" --set review 2>&1)"
assert_rc "stage-with-parallel-claim" 0 $? "$OUT"
sl_n=0
while [[ ! -f "$sl_sig/done" && $sl_n -lt $SL_POLL_LIMIT ]]; do sleep 0.1; sl_n=$((sl_n + 1)); done
if [[ ! -f "$sl_sig/done" && -f "$sl_sig/pid" ]]; then kill "$(cat "$sl_sig/pid")" 2>/dev/null; fi
sl_rc="$(cat "$sl_sig/done" 2>/dev/null)"
sl_log="claim exit '$sl_rc', stage resumed on '$(cat "$sl_sig/resumed" 2>/dev/null)'
$(cat "$sl_sig/claim.log" 2>/dev/null)
$(cat "$sl_p/.a1/reservations.json")"
[[ "$(cat "$sl_sig/resumed" 2>/dev/null)" == blocked ]]; sl_check "parallel claim meets the held registry lock" $? "$sl_log"
[[ -n "$sl_rc" ]] && { [[ "$sl_rc" != 0 ]] || grep -q "\"$SL_OTHER\"" "$sl_p/.a1/reservations.json"; }
sl_check "parallel claim is never reported OK and missing" $? "$sl_log"
node -e '
  const [file, id, other] = process.argv.slice(1);
  const all = JSON.parse(require("fs").readFileSync(file, "utf8")).reservations;
  const by = (n) => all.find((r) => r.by === n);
  process.exit(by(id) && by(id).stage === "review" && by(other) ? 0 : 1);
' "$sl_p/.a1/reservations.json" "$SL_ID" "$SL_OTHER"
sl_check "new stage and new claim are both in the registry" $? "$sl_log"
[[ "$(sl_locks "$sl_p")" == 0 ]]; sl_check "no lock left after the parallel run" $? "$(find "$sl_p" -name '*.lock*')"

# --- busy registry lock (held by this live shell): refused, nothing written, product lock released ---
sl_p="$SL/busy"; sl_scene "$sl_p"
printf '{"pid":%s,"createdAt":"%s"}' "$$" "$(node -e 'process.stdout.write(new Date().toISOString())')" >"$sl_p/.a1/reservations.json.lock"
sl_before="$(sl_state "$sl_p")"
OUT="$(sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"
assert_rc "stage-under-busy-registry-lock-refused" 1 $? "$OUT"
grep -q 'could not acquire lock' <<<"$OUT"; sl_check "busy lock refusal names the lock" $? "$OUT"
[[ "$sl_before" == "$(sl_state "$sl_p")" ]]; sl_check "busy lock: product files and registry unchanged" $? "$(sl_state "$sl_p")"
[[ "$(sl_locks "$sl_p/docs")|$(sl_locks "$sl_p/.a1")" == "0|1" ]]
sl_check "busy lock: product lock released, holder's lock kept" $? "$(find "$sl_p" -name '*.lock*')"

# --- every exit leaves no lock ---
sl_exit() { # name, project dir, want rc, expected output text
  assert_rc "stage-$1" "$3" "$SL_RC" "$OUT"
  grep -qF -- "$4" <<<"$OUT" && [[ "$(sl_locks "$2")" == 0 ]]
  sl_check "stage-$1 leaves no lock" $? "$OUT
$(find "$2" -name '*.lock*')"
}

sl_p="$SL/success"; sl_scene "$sl_p"
OUT="$(sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"; SL_RC=$?
sl_exit success "$sl_p" 0 '"status": "OK"'

sl_p="$SL/unreadable"; sl_scene "$sl_p"
printf '{"reservations":[' >"$sl_p/.a1/reservations.json"
OUT="$(sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"; SL_RC=$?
sl_exit unreadable-registry "$sl_p" 2 'cannot use the reservations registry'

sl_p="$SL/failed-write"; sl_scene "$sl_p"
sl_before="$(sl_state "$sl_p")"
OUT="$(A1_TEST_FAIL_RENAME_AT_INDEX="$SL_REG_RENAME_INDEX" sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"; SL_RC=$?
sl_exit failed-write "$sl_p" 1 'all changes rolled back'
[[ "$sl_before" == "$(sl_state "$sl_p")" ]]; sl_check "failed write: registry and product files restored" $? "$OUT"

sl_p="$SL/stray"; sl_scene "$sl_p"
# the stray line goes inside "## Changelog": the section ends at the next "## " heading
node -e 'const fs = require("fs"), f = process.argv[1];
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("\n## Appendix", () => "stray line below the entries\n\n## Appendix"));' "$sl_p/docs/product/ROADMAP.md"
OUT="$(sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"; SL_RC=$?
sl_exit changelog-refusal "$sl_p" 1 'non-entry line'

# --- no registry file: nothing is created ---
sl_p="$SL/noreg"; mkdir -p "$sl_p"; cp -R "$SL_TEMPLATE/docs" "$sl_p/docs"
OUT="$(sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"
assert_rc "stage-without-registry" 0 $? "$OUT"
[[ ! -e "$sl_p/.a1" && "$(sl_locks "$sl_p")" == 0 ]]; sl_check "no registry: no .a1 and no lock file created" $? "$(find "$sl_p")"

# --- a registry that appears right after the check for the file: it is left alone, byte for byte ---
cat >"$SL/late-hook.cjs" <<'JS'
'use strict';
const fs = require('fs');
const path = require('path');
const real = fs.lstatSync;
let fired = false;
fs.lstatSync = function (file, ...rest) {
  try {
    return real.call(fs, file, ...rest);
  } catch (e) {
    if (!fired && e.code === 'ENOENT' && String(file).endsWith(path.join('.a1', 'reservations.json'))) {
      fired = true;
      fs.mkdirSync(path.dirname(String(file)), { recursive: true });
      fs.copyFileSync(process.env.SL_LATE_FILE, String(file));
    }
    throw e;
  }
};
JS
sl_p="$SL/late"; mkdir -p "$sl_p"; cp -R "$SL_TEMPLATE/docs" "$sl_p/docs"
OUT="$(SL_LATE_FILE="$SL_TEMPLATE/.a1/reservations.json" NODE_OPTIONS="--require \"$SL/late-hook.cjs\"" \
  sl_cli "$sl_p" product stage --by "$SL_ID" --set review 2>&1)"
assert_rc "stage-with-late-registry" 0 $? "$OUT"
cmp -s "$SL_TEMPLATE/.a1/reservations.json" "$sl_p/.a1/reservations.json"
sl_check "late registry: the file that appeared is unchanged" $? "$OUT
$(cat "$sl_p/.a1/reservations.json" 2>/dev/null)"
[[ "$(sl_locks "$sl_p")" == 0 ]]; sl_check "late registry: no lock left" $? "$(find "$sl_p" -name '*.lock*')"
