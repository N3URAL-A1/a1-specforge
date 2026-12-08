#!/usr/bin/env bash
# fixture-run.sh <tools.cjs> <workdir> [keys]  ->  normalized `verify run` JSON on stdout (exit code of verify run kept as last line "rc=N" on stderr).
# Builds a deterministic repo (fixed author/committer dates, so head_sha is stable), writes corpus/verify.json
# (with the two spec-033 keys when the third argument is `keys`) and runs `verify run` on it.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
TOOLS="$1"; WORKDIR="$2"; MODE="${3:-plain}"
unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
# Lock state must not depend on an outer `verify run` that runs this suite: drop its re-entrancy token and use a private lock dir,
# so the nested run always takes the lock itself (golden `lock: "held"`).
unset A1_VERIFY_LOCK_TOKEN A1_VERIFY_LOCK_WAIT_MS A1_VERIFY_LOCK_DIR
mkdir -p "$WORKDIR/vlock-fx"; export A1_VERIFY_LOCK_DIR="$WORKDIR/vlock-fx"
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
P="$WORKDIR/proj-$MODE-$$"; mkdir -p "$P/bin" "$P/.a1"   # unique per call (no deletion needed)
git -C "$P" init -q -b main
printf '#!/usr/bin/env bash\nexit 0\n' > "$P/bin/ok"; chmod +x "$P/bin/ok"
printf '# demo\n' > "$P/README.md"
if [[ "$MODE" == keys ]]; then
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); j.feature_map=".a1/verify/feature-map.json"; j.feature_verify="block"; process.stdout.write(JSON.stringify(j)+"\n")' "$HERE/corpus/verify.json" > "$P/.a1/verify.json"
else
  cp "$HERE/corpus/verify.json" "$P/.a1/verify.json"
fi
git -C "$P" add -A
git -C "$P" -c commit.gpgsign=false -c user.name=t -c user.email=t@t commit -q -m base
OUT="$(cd "$P" && node "$TOOLS" verify run --project "$P" --phase fx 2>/dev/null)"; RC=$?
printf 'rc=%s\n' "$RC" >&2
printf '%s' "$OUT" | node "$HERE/normalize-run.cjs"
