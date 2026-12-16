#!/usr/bin/env bash
# Helpers of the a1-pr-findings suite. Sourced by run-tests.sh (needs REPO_ROOT, TOOLS, WORK, pass_case, fail_case).
# Every later wave uses these; they are all defined here so parallel waves never edit this file at the same time.
#
#   fx_repo <dir>               fresh git repo (sets FX_DIR); then fx_put/fx_rm/fx_mv/fx_symlink/fx_submodule_entry + fx_commit
#   fx_commit <msg>             commits what the fx_* calls staged, sets FX_SHA (call directly, not in $(...))
#   fx_block <file> <json>      writes a reviewer block file
#   node_lib <module> <js>      runs js with `m` = require(_shared/lib/<module>); prints its output
#   jscase <label> <module> <js-body>   passes when the body (a function body, `m` in scope) returns true
#   pf <args...>                the command under test, through the a1-tools facade (`pr findings`, Wave 6)
#   assert_no_loss <findings.json> <input blocks...>   SC-004: no input BLOCKER is lost or downgraded

# Fixture git calls: no system config, no prompts, no hooks, no signing (as a1-exit2-audit).
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=fx GIT_AUTHOR_EMAIL=fx@example.invalid GIT_COMMITTER_NAME=fx GIT_COMMITTER_EMAIL=fx@example.invalid
export GIT_CEILING_DIRECTORIES="$(dirname "$WORK")"

FX_DIR=""
FX_SHA=""

fx_die() { echo "FAIL  harness (a1-pr-findings lib): $*" >&2; exit 2; }

# fx_git <git args...>: runs git inside FX_DIR; refuses an empty or non-repo FX_DIR.
fx_git() {
  [[ -n "$FX_DIR" && -d "$FX_DIR/.git" ]] || fx_die "fx_git without a repo (FX_DIR='$FX_DIR')"
  ( cd "$FX_DIR" && git -c commit.gpgsign=false -c core.hooksPath=/dev/null -c core.autocrlf=false "$@" )
}

fx_repo() {
  local dir="$1"
  [[ -n "$dir" ]] || fx_die "fx_repo needs a directory"
  mkdir -p "$dir" || fx_die "mkdir $dir"
  ( cd "$dir" && git init -q -b main ) || fx_die "git init in $dir"
  FX_DIR="$dir"
  FX_SHA=""
}

# fx_put <path> <content>: writes the content byte-exact (printf %b is NOT used; pass real bytes), stages it.
fx_put() {
  local rel="$1" content="$2"
  [[ -n "$FX_DIR" ]] || fx_die "fx_put without a repo"
  mkdir -p "$(dirname "$FX_DIR/$rel")"
  printf '%s' "$content" > "$FX_DIR/$rel"
  fx_git add -- "$rel"
}

fx_rm() { fx_git rm -q -- "$1"; }

fx_mv() {
  mkdir -p "$(dirname "$FX_DIR/$2")"
  fx_git mv -- "$1" "$2"
}

fx_symlink() {
  local rel="$1" target="$2"
  mkdir -p "$(dirname "$FX_DIR/$rel")"
  ln -s "$target" "$FX_DIR/$rel"
  fx_git add -- "$rel"
}

# fx_submodule_entry <path> <40-hex>: a gitlink (mode 160000) in the index without a checkout.
fx_submodule_entry() {
  fx_git update-index --add --cacheinfo "160000,$2,$1"
}

fx_commit() {
  fx_git commit -q --allow-empty -m "$1" || fx_die "commit '$1'"
  FX_SHA="$(fx_git rev-parse HEAD)"
}

fx_block() { printf '%s' "$2" > "$1"; }

node_lib() {
  local mod="$1" js="$2"
  node -e 'const m = require(process.argv[1]); '"$js" "$REPO_ROOT/_shared/lib/$mod" 2>&1
}

jscase() {
  local label="$1" mod="$2" body="$3" out
  out="$(node_lib "$mod" 'console.log(String((function () { '"$body"' })()));')"
  if [[ "$out" == "true" ]]; then pass_case "$label"; else fail_case "$label"; echo "$out" | head -n 6 | sed 's/^/        /'; fi
}

pf() {
  # The real facade, run from the tools checkout (its gate-log calls are skipped there: tmp.sh exports A1_GATE_LOG_SKIP_ROOT).
  ( cd "$REPO_ROOT" && node "$TOOLS" pr findings "$@" )
}

# assert_no_loss <findings.json> <input block files...>
# Every BLOCKER of an input block must be present in findings.json as a `blocker` entry or as a BLOCKER contributor in the
# merged_from of a `blocker` entry (key: title, file, line; a multiset, so two equal blockers need two places).
# Returns 0 (ok) or 1 with the lost keys on stderr.
assert_no_loss() {
  local findings="$1"; shift
  node -e '
    const fs = require("fs");
    const key = (e) => JSON.stringify([e.title, e.file === undefined ? null : e.file, e.line === undefined ? null : e.line]);
    const out = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const have = new Map();
    const add = (k) => have.set(k, (have.get(k) || 0) + 1);
    for (const e of (out.blocker || [])) {
      const mf = Array.isArray(e.merged_from) ? e.merged_from : null;
      if (mf) { for (const o of mf) if (String(o.severity).toLowerCase() === "blocker") add(key(o)); }
      else add(key(e));
    }
    const lost = [];
    for (const f of process.argv.slice(2)) {
      const blk = JSON.parse(fs.readFileSync(f, "utf8"));
      for (const e of (blk.blocker || [])) {
        const k = key(e);
        if ((have.get(k) || 0) > 0) have.set(k, have.get(k) - 1); else lost.push(k);
      }
    }
    if (lost.length) { console.error("lost BLOCKERs: " + lost.join(" ")); process.exit(1); }
  ' "$findings" "$@"
}
