#!/usr/bin/env bash
# Fixture suite: a1-xprov — cross-provider review gate (spec 009).
#
# HARNESS ONLY (Wave 1, frozen afterwards): helpers, the temp copy of _shared/
# with the fake runner swapped in, the fake PATH, the summary line. Every case
# lives in parts/NN-<group>.sh — one file per wave, sourced below in NN order —
# so parallel waves never write the same test file.
#
# Isolation of the runner path WITHOUT an override flag: production resolves
# the runner relative to its own module (_shared/vendor/claudex-loop/runner.py).
# make_tree() copies the whole _shared/ tree into mktemp -d, replaces the
# vendored runner.py with fake/fake-runner.py and regenerates the copy's
# SHA256SUMS. No environment variable can redirect production code to another
# runner — the only way to run a fake is to own the tree.
#
# Frozen expectations are written HERE as literals, never imported from the
# module under test (testing.md class 4): the runner sha256, version, upstream
# commit and CLI version were measured on 2026-09-24 before any adapter code
# existed.

set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# A symlinked _shared lets every copy-and-tamper step write into the live tree (part 01 R22 copies it by hand;
# review 2026-10-07). Refuse before any part runs.
if [[ -L "$REPO_ROOT/_shared" || -L "$REPO_ROOT/_shared/vendor" || -L "$REPO_ROOT/_shared/vendor/claudex-loop" ]]; then
  echo "FAIL  harness: $REPO_ROOT/_shared (or its vendor path) is a symlink; the suite must not run against a linked tree" >&2; exit 2
fi
SUITE="$REPO_ROOT/_test-fixtures/a1-xprov"
CASES="$SUITE/cases"
FAKE="$SUITE/fake"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"          # REAL tree — static checks only
XPROV_LIB="$REPO_ROOT/_shared/lib/xprov.cjs"
VENDOR="$REPO_ROOT/_shared/vendor/claudex-loop"
REGISTRY="$REPO_ROOT/_shared/gates-registry.md"
ADR="$REPO_ROOT/docs/adr/2026-09-24-cross-provider-review-gate.md"

# Suite isolation (team lead, 2026-10-03: 88 empty ~/.a1-xprov/artifacts/tmp.*
# dirs and their $TMPDIR fixture repos piled up). Every part runs under a suite
# HOME and a suite TMPDIR inside one guarded root (lib/tmp.sh) that the EXIT trap removes; the
# real ~/.a1-xprov owner stores (top-level files, scan-records/) are listed before
# the parts and compared after — any change is a FAIL.
# Spec 016 FR-009: the real owner store is the one under the passwd home, not under whatever $HOME says.
REAL_PASSWD_HOME="$(node -p "require('os').userInfo().homedir")"
REAL_XPROV_HOME="$REAL_PASSWD_HOME/.a1-xprov"
# Names, and for every file its sha256 and mtime: an ad-hoc write into an existing file (the 2026-10-14 audit-log line) must show too.
xprov_listing() {
  [[ -d "$REAL_XPROV_HOME" ]] || { echo "(absent)"; return 0; }
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto"); const root = process.argv[1]; const out = [];
    // artifacts/ and snapshots/ are runtime areas that real gate runs of other sessions write
    // concurrently (a false FAIL on 2026-10-14); only the owner stores are compared. The suite
    // keeps its own runs out of them through the swapped owner-home module (plan D-2).
    const RUNTIME = new Set(["artifacts", "snapshots"]);
    const walk = (d, depth) => { for (const n of fs.readdirSync(d).sort()) { if (depth === 1 && RUNTIME.has(n)) continue; const p = path.join(d, n); const st = fs.lstatSync(p); const rel = "./" + path.relative(root, p);
      if (st.isFile()) out.push(rel + " " + crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") + " " + st.mtimeMs); else { out.push(rel); if (st.isDirectory() && depth < 2) walk(p, depth + 1); } } };
    walk(root, 1); process.stdout.write(out.join("\n") + "\n");
  ' "$REAL_XPROV_HOME"
}
XPROV_BEFORE="$(xprov_listing)"
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2   # the guard: its EXIT trap removes the private root and everything below it
a1_fx_ensure_passwd_home   # inside the outer hull the passwd home is missing (tmpfs over /home); no-op elsewhere (spec 044 family D)
mk_workdir SUITE_ROOT a1-xprov-suite
export TMPDIR="$A1_FX_ROOT"   # parts that assert "under the suite temp dir" see every mk_workdir result below it
# node snippets delete through safe-tmp.cjs (rmTree) as children of this suite: opt in once, the guard checks the parent chain
FXLIB_CJS="$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/safe-tmp.cjs"; export FXLIB_CJS
a1_fx_child_env
SUITE_ROOT_REAL="$(cd "$SUITE_ROOT" && pwd -P)" || exit 2   # macOS: /var is a symlink to /private/var and the helper root is a realpath
[[ "$SUITE_ROOT_REAL" == "$A1_FX_ROOT"/* ]] || { echo "FAIL  harness: the suite root $SUITE_ROOT_REAL is not inside the temp helper root $A1_FX_ROOT" >&2; exit 2; }
# Root cause of the 2026-11 leak (a planted commit landed in the repo under test): an empty path in `git -C "$X"` acts on the cwd. Run every part from
# inside the suite temp root, so a relative or empty path can never reach the repo; parts that need the repo use $REPO_ROOT explicitly.
cd "$SUITE_ROOT" || exit 2
# No git call from inside the suite may walk up out of the temp root into a real repository: the ceiling is the parent of the REAL suite root, and the
# root itself must not be inside any repository (verified, not assumed).
export GIT_CEILING_DIRECTORIES="$(dirname "$SUITE_ROOT_REAL")"
if git -C "$SUITE_ROOT" rev-parse --git-dir >/dev/null 2>&1; then echo "FAIL  harness: $SUITE_ROOT is inside a git repository despite GIT_CEILING_DIRECTORIES; refusing to run" >&2; exit 2; fi
export HOME="$SUITE_ROOT/home"; mkdir -p "$HOME/.codex"
# spec 027 FR-032: the PLAN-REVIEW-LOG.md is opt-in; the suite's log asserts run with it; part 40 proves default-off
export A1_KEEP_REVIEW_LOGS=1
printf '{"fixture":true}\n' > "$HOME/.codex/auth.json"; chmod 600 "$HOME/.codex/auth.json"

EXPECTED_RUNNER_SHA256="962dfdfe5d67b75eb73ec7c38b9186e6e6e0ca96a68d4ec82595305d8f737c8c"
EXPECTED_RUNNER_VERSION="2.1.0"
EXPECTED_UPSTREAM_COMMIT="8cf5e2c1771c5151d90c12642391d0ba8fa71b0e"
EXPECTED_CLI_VERSION="codex-cli 0.155.1"
GATE_PLAN="plan-review-xprov"
# Spec 025 Wave 6 (FR-016): the model pin is a frozen literal. The isolated config carries NO model_reasoning_effort key (owner decision 2026-11-11: the
# Codex CLI default effort applies), so there is no effort variable. Every compliant-config literal below and in the parts is built from PIN_MODEL.
PIN_MODEL="gpt-6-astra"
# The compliant config measured in ~/.codex-a1-review/config.toml (2026-09-24):
# comment header, the two runtime keys, and — added the same day after Wave 4
# measured that Codex auto-installs remote plugins unless `features.plugins`
# and `features.remote_plugin` are off (`codex features disable <f>` writes
# exactly this table) — the [features] switch. Wave 7 (2026-10-02, after the
# live smoke) pins six more features, measured the same way: `codex features
# disable` writes apps … skill_mcp_dependency_install in this order and omits
# the default-off `memories`, which a1 pins explicitly — plus Samuel's
# `cli_auth_credentials_store = "file"` (credentials stay in the auth.json
# symlink, never in a keyring). make_home() writes exactly this.
COMPLIANT_CONFIG='# a1-specforge — dedicated Codex home for cross-provider REVIEW runs only.
# Created 2026-09-24 (analysis finding F-049, spec 009-cross-provider-review-gate).
# Invariants: read-only sandbox, on-request approvals, NO MCP servers, NO plugins.
# The claudex-loop runner overrides approval_policy per call; the sandbox and the
# absence of MCP servers are what this file guarantees.
sandbox_mode = "read-only"
approval_policy = "on-request"
cli_auth_credentials_store = "file"
model = "'"$PIN_MODEL"'"

[features]
plugins = false
remote_plugin = false
apps = false
browser_use = false
computer_use = false
hooks = false
skill_mcp_dependency_install = false
memories = false'

pass=0; fail=0; results=()
ok()  { results+=("PASS  $1"); pass=$((pass + 1)); }
bad() { results+=("FAIL  $1"); fail=$((fail + 1)); }

# git_in <dir> <git args...> — `git -C <dir>` that refuses an empty, relative or non-repository <dir>. A bare `git -C ""` acts on the cwd; the
# 2026-11 leak (a planted commit in the repo under test) came from an empty RB_SNAP. Failure is a FAIL line and a non-zero status.
git_in() {
  local d="${1:-}"; shift
  if [[ -z "$d" || "$d" != /* || ! ( -e "$d/.git" || ( -f "$d/HEAD" && -d "$d/objects" ) ) ]]; then bad "git_in: refused to run git in '${d:-<empty>}' (empty, relative or not a repository)"; return 1; fi
  git -C "$d" "$@"
}

# rb_nogl_path [workdir] (moved here from part 20 so any part can use it) — prints a PATH without any gitleaks (see rule 7), or nothing when that cannot be reached. The shadow dirs go under
# [workdir] (default the suite $TMPDIR); an unusable one prints nothing — an empty $shadow would make the ln below write into the filesystem root.
rb_nogl_path() {
  local out="" d f name shadow np base="${1:-${TMPDIR:-}}"
  [[ -n "$base" && -d "$base" ]] || return 0
  local IFS=':'
  for d in $PATH; do
    [[ -z "$d" ]] && continue
    if [[ -e "$d/gitleaks" ]]; then
      mk_workdir shadow shadow
      [[ -n "$shadow" && -d "$shadow" ]] || return 0
      for f in "$d"/* "$d"/.[!.]*; do
        [[ -e "$f" || -L "$f" ]] || continue
        name="$(basename "$f")"
        [[ "$name" == gitleaks ]] && continue
        ln -s "$f" "$shadow/$name"
      done
      d="$shadow"
    fi
    out="${out:+$out:}$d"
  done
  np="$out"
  if ( hash -r; PATH="$np"; ! command -v gitleaks >/dev/null 2>&1 ); then printf '%s' "$np"; fi
}

# assert_rc <name> <expected> <actual> [detail]
assert_rc() {
  local name="$1" expected="$2" actual="$3" detail="${4:-}"
  if [[ "$actual" -eq "$expected" ]]; then ok "$name (exit $actual)"
  else bad "$name: expected exit $expected, got $actual${detail:+ — $detail}"; fi
}

# json_get <json-text> <node-expression over j> — evaluates the expression with
# `j` bound to the parsed JSON and prints the result (strings verbatim, else
# JSON). The JSON travels through a TEMP FILE, never as an argv element: a
# > 64 KiB stdout blew Linux ARG_MAX ("Argument list too long") in CI.
# Unparseable JSON prints UNPARSEABLE (never a silent pass).
mk_workdir JSON_TMP json_tmp
json_get() {
  local file="$JSON_TMP/json.$$.$RANDOM"
  printf '%s' "$1" > "$file"
  JSON_FILE="$file" node -e "
    let j; try { j = JSON.parse(require('fs').readFileSync(process.env.JSON_FILE, 'utf8')); } catch (e) { process.stdout.write('UNPARSEABLE'); process.exit(0); }
    const v = ($2); process.stdout.write(v === undefined ? 'undefined' : typeof v === 'string' ? v : JSON.stringify(v));
  " 2>&1
  rm -f "$file"
}

# assert_json <name> <json-text> <node-expression over j> <expected-string>
assert_json() {
  local name="$1" json="$2" expr="$3" want="$4" got
  got="$(json_get "$json" "$expr")"
  if [[ "$got" == "$want" ]]; then ok "$name"
  else bad "$name (want=$want got=$got)"; fi
}

# mode_of <path> — permission bits as octal (e.g. 700). GNU stat has no -f %Lp and
# BSD stat has no -c %a; python3 is on every machine that runs the fake runner.
mode_of() {
  python3 -c "import os, sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777)[2:])" "$1"
}

# assert_eq <name> <got> <want>
assert_eq() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" == "$want" ]]; then ok "$name"
  else bad "$name (want=$want got=$got)"; fi
}

# sha256_of <file> — macOS ships shasum (perl), ubuntu ships both.
sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

# sums_check <dir> — `shasum -c SHA256SUMS` inside <dir>; exit status is the verdict.
sums_check() {
  if command -v shasum >/dev/null 2>&1; then (cd "$1" && shasum -a 256 -c SHA256SUMS >/dev/null 2>&1)
  else (cd "$1" && sha256sum -c SHA256SUMS >/dev/null 2>&1); fi
}

# make_tree — sets TREE (temp dir holding a copy of _shared/), TREE_TOOLS,
# TREE_VENDOR; swaps the fake runner in, regenerates the copy's SHA256SUMS,
# prepends fake/bin to PATH (once) and exports FAKE_RUNNER_CASES_DIR.
FAKE_PATH_PREPENDED=0
make_tree() {
  # Review 2026-10-07: a symlinked _shared made `cp -R` + the runner swap write INTO the live tree
  # (it polluted vendor/claudex-loop/runner.py once). Refuse before anything is written.
  if [[ -L "$REPO_ROOT/_shared" || -L "$REPO_ROOT/_shared/vendor" || -L "$REPO_ROOT/_shared/vendor/claudex-loop" ]]; then
    echo "FAIL  harness: $REPO_ROOT/_shared (or its vendor path) is a symlink; the suite must not run against a linked tree" >&2; exit 2
  fi
  mk_workdir TREE tree
  cp -R "$REPO_ROOT/_shared" "$TREE/_shared"
  TREE_TOOLS="$TREE/_shared/a1-tools.cjs"
  TREE_VENDOR="$TREE/_shared/vendor/claudex-loop"
  local tree_real vendor_real; tree_real="$(cd "$TREE" && pwd -P)"; vendor_real="$(cd "$TREE_VENDOR" && pwd -P)"
  if [[ "$vendor_real" != "$tree_real"/* ]]; then
    echo "FAIL  harness: the copied vendor dir $vendor_real is not under $tree_real; refusing to swap the runner" >&2; a1_fx_rm_tree "$TREE"; exit 2
  fi
  cp "$FAKE/fake-runner.py" "$TREE_VENDOR/runner.py"
  # Spec 016 plan D-2: the owner-home resolver is swapped in the tree COPY (no env override exists in production).
  cp "$FAKE/xprov-owner-home.cjs" "$TREE/_shared/lib/xprov-owner-home.cjs"
  ( cd "$TREE_VENDOR" && if command -v shasum >/dev/null 2>&1; then shasum -a 256 runner.py > SHA256SUMS; else sha256sum runner.py > SHA256SUMS; fi )
  # FR-015: the copy's RUNNER_SHA256 follows the fake runner (verified with node -p on the copy).
  local fake_sha; fake_sha="$(sha256_of "$TREE_VENDOR/runner.py")"
  sed -i.bak -E "s/^(const RUNNER_SHA256 = ')[0-9a-f]{64}(';)/\1${fake_sha}\2/" "$TREE/_shared/lib/xprov.cjs" && rm -f "$TREE/_shared/lib/xprov.cjs.bak"
  if [[ "$(node -p "require(process.argv[1]).RUNNER_SHA256" "$TREE/_shared/lib/xprov.cjs")" != "$fake_sha" ]]; then
    echo "FAIL  harness: could not patch RUNNER_SHA256 in the tree copy" >&2; exit 2
  fi
  # The fake CLIs are COPIED into a temp bin and made executable there — the
  # suite never chmods a file in the real tree (Samuel, Wave 1 review). The
  # fake runner needs no exec bit: production and H1 invoke it as
  # `python3 <path>`.
  if [[ $FAKE_PATH_PREPENDED -eq 0 ]]; then
    mk_workdir FAKE_BIN fake_bin
    cp "$FAKE/bin/"* "$FAKE_BIN/"
    chmod +x "$FAKE_BIN"/*
    export PATH="$FAKE_BIN:$PATH"
    FAKE_PATH_PREPENDED=1
  fi
  export FAKE_RUNNER_CASES_DIR="$CASES"
  # Spec 016 plan D-3: the retry delays (30 s, 120 s) are constants of xprov-recover.cjs; the COPY gets [1, 2] ms so the suite never sleeps.
  # Rewritten with node (no `sed -i`: BSD and GNU differ); a copy that still holds the real delays would sleep 150 s per retry: refuse.
  node -e '
    const fs = require("fs"); const f = process.argv[1]; if (!fs.existsSync(f)) process.exit(0);
    const s = fs.readFileSync(f, "utf8"); const from = "const RETRY_DELAYS_MS = Object.freeze([30000, 120000]);";
    if (s.split(from).length !== 2) { console.error("RETRY_DELAYS_MS line not found exactly once"); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, "const RETRY_DELAYS_MS = Object.freeze([1, 2]);"));
  ' "$TREE/_shared/lib/xprov-recover.cjs" || { echo "FAIL  harness: could not rewrite RETRY_DELAYS_MS in the tree copy" >&2; exit 2; }
  # Spec 025 W6 SEC-1: review gates refuse --timeout below GATE_MIN_TIMEOUT_SECONDS (60); the fixtures call the gate with --timeout 7 against the fake runner,
  # so the COPY gets 1. Part 35 puts the real constant back in its own copy to prove the refusal. A copy that keeps 60 would refuse every fixture call: refuse here.
  node -e '
    const fs = require("fs"); const f = process.argv[1]; const s = fs.readFileSync(f, "utf8"); const from = "const GATE_MIN_TIMEOUT_SECONDS = 60;";
    if (s.split(from).length !== 2) { console.error("GATE_MIN_TIMEOUT_SECONDS line not found exactly once"); process.exit(3); }
    fs.writeFileSync(f, s.replace(from, "const GATE_MIN_TIMEOUT_SECONDS = 1;"));
  ' "$TREE/_shared/lib/xprov.cjs" || { echo "FAIL  harness: could not rewrite GATE_MIN_TIMEOUT_SECONDS in the tree copy" >&2; exit 2; }
}

# make_phase <name> [plan-file] — builds a temp git checkout with one commit
# holding .a1/phases/<name>/PLAN.md (default: cases/approved.PLAN.md) and
# src/add.js (the probe layout). Sets PHASE_REPO, PHASE_DIR, PHASE_PLAN,
# PHASE_HEAD.
make_phase() {
  local name="$1" plan="${2:-$CASES/approved.PLAN.md}"
  mk_workdir PHASE_REPO phase_repo
  PHASE_DIR="$PHASE_REPO/.a1/phases/$name"
  PHASE_PLAN="$PHASE_DIR/PLAN.md"
  mkdir -p "$PHASE_DIR" "$PHASE_REPO/src"
  cp "$plan" "$PHASE_PLAN"
  printf 'export function add(a, b) { return a + b; }\n' > "$PHASE_REPO/src/add.js"
  ( cd "$PHASE_REPO" \
    && git init -q \
    && git config user.name fixture && git config user.email fixture@example.invalid \
    && git config commit.gpgsign false \
    && git add -A && git commit -qm "fixture: phase $name" )
  PHASE_HEAD="$(cd "$PHASE_REPO" && git rev-parse HEAD)"
}

# fake_runner_env — production `xprov run` hands the runner an ALLOWLISTED
# environment (Samuel W5 MAJOR 2), so FAKE_RUNNER_* knobs cannot travel as env
# vars through `run`. This writes every FAKE_RUNNER_* variable of the CURRENT
# environment into <TREE_VENDOR>/fake-runner.env.json, which the fake reads
# next to itself. Usage: `FAKE_RUNNER_CASE=revise fake_runner_env` right before
# the `xprov run`/`xprov gate` call. Direct `python3 fake-runner.py` calls
# still read the environment when no file exists.
fake_runner_env() {
  node -e "
    const o = {}; for (const [k, v] of Object.entries(process.env)) if (k.startsWith('FAKE_RUNNER_')) o[k] = v;
    require('fs').writeFileSync(process.argv[1], JSON.stringify(o, null, 1) + '\n');
  " "$TREE_VENDOR/fake-runner.env.json"
}

# make_home — builds a 0700 dedicated Codex home with the compliant
# config.toml (0600). Sets XHOME. Callers set A1_XPROV_CODEX_HOME=$XHOME.
make_home() {
  mk_workdir XHOME xhome
  chmod 700 "$XHOME"
  printf '%s\n' "$COMPLIANT_CONFIG" > "$XHOME/config.toml"
  chmod 600 "$XHOME/config.toml"
}

# write_permit_file_only <repo> [by] [record] [default-branch] [decided_on] — writes
# <repo>/.a1/xprov.json in the documented format (spec 009 FR-021), exactly what
# the owner command writes into the file. Alone it is the FORGED permit of spec 014
# FR-002: the file says `allowed`, the owner's store holds nothing, the state is
# `permit_mismatch`. Fixtures run non-interactively and cannot call the owner
# command (spec 012 FR-014). The format comes from the spec, not from the module
# under test (testing.md class 4).
write_permit_file_only() {
  node -e '
    const fs = require("fs"); const path = require("path");
    const [repo, by, record, branch, on] = process.argv.slice(1);
    const rec = { external_review: "allowed", decided_by: by, decided_on: on || new Date().toISOString().slice(0, 10), record };
    if (branch) rec.default_branch = branch;
    fs.mkdirSync(path.join(repo, ".a1"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".a1", "xprov.json"), JSON.stringify(rec, null, 2) + "\n");
  ' "$1" "${2:-fixture}" "${3:-record/2026-09-24-fixture.md}" "${4:-}" "${5:-}"
}

# write_permit_store <repo> [by] [record] [default-branch] [decided_on] — merges ONE entry
# into the suite store $HOME/.a1-xprov/permits.json (spec 014 FR-001): version 1,
# `permits` keyed by the realpath of the absolute git-common-dir (on macOS
# /private/var/...), entry keys decided_by, decided_on, record, ts, optional
# default_branch. Existing entries of other repositories are kept. Dir 0700 and
# file 0600 as the owner command leaves them; an existing dir keeps its mode.
# A directory that is no git repository gets no entry (it has no key).
write_permit_store() {
  node -e '
    const fs = require("fs"); const path = require("path"); const { execFileSync } = require("child_process");
    const [repo, by, record, branch, on] = process.argv.slice(1);
    let key;
    try { key = fs.realpathSync(path.resolve(repo, execFileSync("git", ["-C", repo, "rev-parse", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim())); } catch (_e) { process.exit(0); }
    const dir = path.join(process.env.HOME, ".a1-xprov"); const file = path.join(dir, "permits.json");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    let permits = {};
    try { permits = JSON.parse(fs.readFileSync(file, "utf8")).permits || {}; } catch (_e) { permits = {}; }
    const entry = { decided_by: by, decided_on: on || new Date().toISOString().slice(0, 10), record, ts: "2026-10-08T00:00:00.000Z" };
    if (branch) entry.default_branch = branch;
    fs.writeFileSync(file, JSON.stringify({ version: 1, permits: { ...permits, [key]: entry } }, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  ' "$1" "${2:-fixture}" "${3:-record/2026-09-24-fixture.md}" "${4:-}" "${5:-}"
}

# write_permit <repo> [by] [record] [default-branch] — a PERMITTED repository as the owner
# command leaves it since spec 014 FR-002: the file AND the matching store entry (same
# arguments, same day). Every gate/run case that needs `allowed` uses this one.
write_permit() {
  local on="${5:-$(date -u +%Y-%m-%d)}"   # one date for file and store (a midnight between the two writes cannot split them)
  write_permit_file_only "$1" "${2:-fixture}" "${3:-record/2026-09-24-fixture.md}" "${4:-}" "$on"
  write_permit_store_bound "$1" "${2:-fixture}" "${3:-record/2026-09-24-fixture.md}" "${4:-}" "$on"
}

# write_permit_store_bound <repo> [by] [record] [default-branch] [decided_on] — like write_permit_store, but the entry
# is fully bound as the owner command leaves it since spec 016: `repo` (the key), `origin` (raw local remote.origin.url,
# null when none) and `audit` (sha256 of a consent-audit line this helper appends, chained on the last line). Spec 016
# re-review MAJOR-1: an entry without that binding counts as NO permit, so every case that needs `allowed` uses this.
# Computed here with node:crypto from the documented line format, never by the code under test.
write_permit_store_bound() {
  node -e '
    const fs = require("fs"); const path = require("path"); const crypto = require("crypto"); const { execFileSync } = require("child_process");
    const [repo, by, record, branch, on] = process.argv.slice(1);
    const git = (a) => { try { return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (_e) { return null; } };
    const gd = git(["rev-parse", "--git-common-dir"]); if (gd === null) process.exit(0);
    const key = fs.realpathSync(path.resolve(repo, gd.trim()));
    const urls = [...new Set((git(["config", "--local", "--get-all", "remote.origin.url"]) || "").split("\n").filter(Boolean))];
    const dir = path.join(process.env.HOME, ".a1-xprov"); const file = path.join(dir, "permits.json"); const log = path.join(dir, "consent-audit.jsonl");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
    let prev = null; try { const ls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean); if (ls.length) prev = sha(ls[ls.length - 1]); } catch (_e) { prev = null; }
    const ts = on ? on + "T00:00:00.000Z" : new Date().toISOString();
    const text = JSON.stringify({ ts, repo: key, action: "permit", tool_use_id: null, session_id: null, permission_mode: null, prev });
    fs.appendFileSync(log, text + "\n", { mode: 0o600 });
    let permits = {};
    try { permits = JSON.parse(fs.readFileSync(file, "utf8")).permits || {}; } catch (_e) { permits = {}; }
    const entry = { decided_by: by, decided_on: on || new Date().toISOString().slice(0, 10), record, ts, repo: key, origin: urls.length === 0 ? null : (urls.length === 1 ? urls[0] : urls), audit: sha(text) };
    if (branch) entry.default_branch = branch;
    fs.writeFileSync(file, JSON.stringify({ version: 1, permits: { ...permits, [key]: entry } }, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  ' "$1" "${2:-fixture}" "${3:-record/2026-09-24-fixture.md}" "${4:-}" "${5:-}"
}

# rebind_permit <repo> — re-writes the owner's bound entry for <repo> from its .a1/xprov.json after the fixture changed the
# repository's origin (a permit is void when the origin changes, spec 016 FR-006; these fixtures change it on purpose).
rebind_permit() {
  local f="$1/.a1/xprov.json" args
  args="$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write([r.decided_by, r.record, r.default_branch || "", r.decided_on].join("\n"));' "$f")" || return 0
  local by rec br on; { IFS= read -r by; IFS= read -r rec; IFS= read -r br; IFS= read -r on; } <<< "$args"
  write_permit_store_bound "$1" "$by" "$rec" "$br" "$on"
}

# permit_lib <tree-tools-dir-root> <js> — runs <js> with `P` bound to the TREE
# copy's xprov-permit module (the library functions; the CLI guard is not part
# of them). Prints the JSON of the expression's value.
permit_lib() {
  node -e '
    const P = require(process.argv[1] + "/_shared/lib/xprov-permit.cjs");
    const out = (function () { return eval(process.argv[2]); })();
    process.stdout.write(JSON.stringify(out));
  ' "$1" "$2"
}

# xp_grant_request <repo> <phase> [<doc>] — a REAL claimed request for the gate of the phase (plan) or the architecture document (spec 038 FR-008):
# opens the request question and records the owner yes through fake/consent-sim.cjs (the real PostToolUse shape), then runs `xprov consent request`
# of the current TREE copy from <repo>. A failure is a FAIL line and a non-zero return. Harmless before the gate asks for a request.
xp_grant_request() {
  local why; why="$(xp_grant_try "$@")" || { bad "xp_grant_request: $why"; return 1; }
  return 0
}

# xp_store_holds_permit <repo> — the owner store (permits.json) holds an entry for the repository's key.
xp_store_holds_permit() {
  node -e '
    const fs = require("fs"), path = require("path");
    const C = require(path.join(process.argv[1], "_shared", "lib", "xprov-common.cjs")); const key = C.commonDirOf(process.argv[2]);
    let p = {}; try { p = JSON.parse(fs.readFileSync(path.join(process.env.HOME, ".a1-xprov", "permits.json"), "utf8")).permits || {}; } catch (_e) { p = {}; }
    process.exit(key !== null && p[key] ? 0 : 1);
  ' "$TREE" "$1"
}

# xp_vouch_customer <repo> — a repository whose origin is a CUSTOMER origin (a local bare path, another org) gets the owner's stored Einstufung with an
# a1-ludwig-legal record and its audit line, exactly the shape the owner store holds (spec 038 FR-010: Codex can run there only with that record).
# An own-org origin needs nothing; an existing entry for the same origin is kept. Written here from the documented format.
xp_vouch_customer() {
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto");
    const [tree, repo] = process.argv.slice(1); const lib = (n) => require(path.join(tree, "_shared", "lib", n));
    const RI = lib("xprov-repo-identity.cjs"), C = lib("xprov-common.cjs");
    const origin = RI.readOrigin(repo); const key = C.commonDirOf(repo);
    if (key === null || RI.classifyOrigin(origin) !== RI.CLASS.CUSTOMER) process.exit(0);
    const dir = path.join(process.env.HOME, ".a1-xprov"); const log = path.join(dir, "consent-audit.jsonl"); const file = path.join(dir, "consent.json");
    const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
    let store = { version: 1, consents: {}, classifications: {} }; try { store = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_e) { /* none yet */ }
    if (store.classifications[key] && JSON.stringify(store.classifications[key].origin) === JSON.stringify(origin)) process.exit(0);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    let prev = null; try { const ls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean); if (ls.length) prev = sha(ls[ls.length - 1]); } catch (_e) { prev = null; }
    const text = JSON.stringify({ ts: "2026-12-01T00:00:00.000Z", repo: key, action: "consent-classify", tool_use_id: null, session_id: null, permission_mode: null, prev });
    fs.appendFileSync(log, text + "\n", { mode: 0o600 });
    const cls = { who: "owner-chat", when: "2026-12-01T00:00:00.000Z", header: "h", origin, question_hash: "q", answer_label: "a", audit: sha(text), ludwig_record: "record/2026-12-01-ludwig-fixture.md" };
    fs.writeFileSync(file, JSON.stringify({ ...store, classifications: { ...store.classifications, [key]: cls } }) + "\n", { mode: 0o600 });
  ' "$TREE" "$1"
}

# xp_grant_try <repo> <phase> [<doc>] — the same grant without a FAIL line: prints the reason and returns 1 when no request could be claimed
# (no permit, denied, customer repo ...). Parts that migrated to the request path call it right before a gate call: where Codex can run, the
# owner has asked; where it cannot, the gate refuses exactly as before (spec 038 W4).
XP_REQ_FILE="${TMPDIR:-/tmp}/xp-last-request.$$"
xp_grant_try() {
  local repo="$1" phase="$2" doc="${3:-}" extra="" tu="toolu_grant_$RANDOM$RANDOM" out
  [[ -n "$doc" ]] && extra=",\"doc\":\"$doc\""
  # A fixture repo has no origin and would count as a customer repo (no Ludwig record): a permitted one gets the own-org origin, the permit is re-bound.
  # Only where the OWNER STORE holds the permit: a file-only (forged) permit stays exactly as the case built it.
  if xp_store_holds_permit "$repo"; then
    if ! git -C "$repo" config --local --get remote.origin.url >/dev/null 2>&1; then
      git -C "$repo" remote add origin https://github.com/N3URAL-A1/fixture.git && rebind_permit "$repo"
    fi
    xp_vouch_customer "$repo"
  fi
  local base="\"tree\":\"$TREE\",\"root\":\"$repo\",\"kind\":\"request\",\"phase\":\"$phase\"$extra"
  out="$(node "$FAKE/consent-sim.cjs" "{\"cmd\":\"ask\",$base,\"tool_use\":\"$tu\",\"session\":\"sess_grant\"}" 2>&1)" \
    && node "$FAKE/consent-sim.cjs" "{\"cmd\":\"answer\",$base,\"mode\":\"yes\",\"tool_use\":\"$tu\",\"session\":\"sess_grant\",\"template\":\"$CASES/consent/post-tool-use.answers.template.json\"}" >/dev/null 2>&1 \
    || { echo "the simulated yes was not recorded for $phase: ${out:0:300}"; return 1; }
  out="$(cd "$repo" && node "$TREE_TOOLS" xprov consent request --phase "$phase" ${doc:+--doc "$doc"} 2>&1)" \
    || { echo "xprov consent request failed for $phase: ${out:0:200}"; return 1; }
  printf '%s' "$out" | grep -o '"audit": *"[0-9a-f]\{64\}"' | tail -1 | grep -o '[0-9a-f]\{64\}' > "$XP_REQ_FILE" 2>/dev/null
  return 0
}

# xp_request <repo> <phase> [<doc>] — prints the audit line sha256 of a claimed request for the target (spec 038: `xprov run` requires --request; the sha is
# the one `xprov consent request` answered, a still valid earlier claim or a new one). Where no request can be claimed (no permit, denied ...) it prints 64
# zeros: the run then stops at the first check that does not hold, exactly as the case expects.
xp_request() { rm -f "$XP_REQ_FILE"; xp_grant_try "$@" >/dev/null; cat "$XP_REQ_FILE" 2>/dev/null | grep -E '^[0-9a-f]{64}$' || printf '%064d' 0; }

# xp_grant_args <repo> <phase> [gate flags…] — xp_grant_try for the target the gate flags name: `--doc <path>` = that architecture document, else the plan.
xp_grant_args() {
  local repo="$1" phase="$2" doc="" prev="" a; shift 2
  for a in "$@"; do [[ "$prev" == --doc ]] && doc="$a"; prev="$a"; done
  xp_grant_try "$repo" "$phase" ${doc:+"$doc"} >/dev/null
}

# ---------- parts, in NN order ----------
shopt -s nullglob
parts=("$SUITE"/parts/*.sh)
shopt -u nullglob
if [[ ${#parts[@]} -eq 0 ]]; then
  echo "FAIL  harness: no parts/*.sh found under $SUITE" >&2
  fail=1
fi
# Shards: the parts run from four runner files, so the suite runner (bin/run-suites.sh) can run them side by side.
#   run-tests.sh     shard a = every part in none of XP_SHARD_B, XP_SHARD_C and XP_SHARD_D (a new part lands here by default)
#   run-tests-b.sh   shard b = the parts listed in XP_SHARD_B
#   run-tests-c.sh   shard c = the parts listed in XP_SHARD_C
#   run-tests-d.sh   shard d = the parts listed in XP_SHARD_D (spec 041 Oskar consent route; its own tree copy with a TEST_MODE owner-home)
#   bash run-tests.sh --shard all   every part in one shell, as before the split
# The shard comes from the argument only, never from the environment: an exported variable would make both
# runner files run the same shard and leave the other one unrun without a red line.
# Measured 2026-11-12 (each part run alone against the full run): parts 10 and 18 need the helpers of part 08, part 21
# needs make_fake_global_home of part 04; every other part gives the same result alone. Keep those in one shard.
# 2026-12-09 (fix 050): parts 29, 32 and 53 moved between shards; checked statically for cross-part helpers (none) and run green in their new shards.
XP_SHARD_B="02 03 08 09 10 16 18 23 27 34 35 36 37 53"
XP_SHARD_C="04 05 12 14 15 19 21 24 25 26 29 32 33"
# Spec 041 (feature 051): parts 54-58 are the Oskar consent route. They live in their own shard so that shards a, b and c keep
# their measured 334-353 s; a part of this feature never moves into a, b or c.
XP_SHARD_D="54 55 56 57 58"
XP_SHARD=a
if [[ $# -gt 0 ]]; then
  if [[ $# -eq 2 && "$1" == "--shard" ]]; then XP_SHARD="$2"; else echo "FAIL  harness: usage: run-tests.sh [--shard a|b|c|d|all]" >&2; exit 2; fi
fi
case "$XP_SHARD" in a|b|c|d|all) ;; *) echo "FAIL  harness: --shard must be a, b, c, d or all (got '$XP_SHARD')" >&2; exit 2 ;; esac
# The four runner files together are the suite: run-tests.sh (shard a), run-tests-b.sh, run-tests-c.sh and run-tests-d.sh (by their exact call lines).
xp_runners="$(cd "$SUITE" && ls run*.sh | tr '\n' ' ')"
[[ "$xp_runners" == "run-tests-b.sh run-tests-c.sh run-tests-d.sh run-tests.sh " ]] || bad "harness: runner files are [$xp_runners], want exactly run-tests-b.sh, run-tests-c.sh, run-tests-d.sh and run-tests.sh"
[[ "$(grep -cxF 'bash "$(dirname "$0")/run-tests.sh" --shard b; exit $?' "$SUITE/run-tests-b.sh")" -eq 1 && "$(grep -cvE '^(#|$)' "$SUITE/run-tests-b.sh")" -eq 2 && "$(grep -c '/tmp.sh" || exit 2' "$SUITE/run-tests-b.sh")" -eq 1 ]] \
  || bad "harness: run-tests-b.sh must consist of the guard line (sourcing lib/tmp.sh) and the one call line 'bash \"\$(dirname \"\$0\")/run-tests.sh\" --shard b; exit \$?'"
[[ "$(grep -cxF 'bash "$(dirname "$0")/run-tests.sh" --shard c; exit $?' "$SUITE/run-tests-c.sh")" -eq 1 && "$(grep -cvE '^(#|$)' "$SUITE/run-tests-c.sh")" -eq 2 && "$(grep -c '/tmp.sh" || exit 2' "$SUITE/run-tests-c.sh")" -eq 1 ]] \
  || bad "harness: run-tests-c.sh must consist of the guard line (sourcing lib/tmp.sh) and the one call line 'bash \"\$(dirname \"\$0\")/run-tests.sh\" --shard c; exit \$?'"
[[ "$(grep -cxF 'bash "$(dirname "$0")/run-tests.sh" --shard d; exit $?' "$SUITE/run-tests-d.sh")" -eq 1 && "$(grep -cvE '^(#|$)' "$SUITE/run-tests-d.sh")" -eq 2 && "$(grep -c '/tmp.sh" || exit 2' "$SUITE/run-tests-d.sh")" -eq 1 ]] \
  || bad "harness: run-tests-d.sh must consist of the guard line (sourcing lib/tmp.sh) and the one call line 'bash \"\$(dirname \"\$0\")/run-tests.sh\" --shard d; exit \$?'"
xp_in_shard() {
  [[ "$XP_SHARD" == all ]] && return 0
  if [[ " $XP_SHARD_B " == *" $1 "* ]]; then [[ "$XP_SHARD" == b ]]
  elif [[ " $XP_SHARD_C " == *" $1 "* ]]; then [[ "$XP_SHARD" == c ]]
  elif [[ " $XP_SHARD_D " == *" $1 "* ]]; then [[ "$XP_SHARD" == d ]]
  else [[ "$XP_SHARD" == a ]]; fi
}
# Every NN of XP_SHARD_B, XP_SHARD_C and XP_SHARD_D names exactly one part file (a typo would move nothing and leave a shard short without a red line).
for xp_nn in $XP_SHARD_B $XP_SHARD_C $XP_SHARD_D; do
  xp_hits=0; for p in "${parts[@]}"; do [[ "$(basename "$p" | cut -c1-2)" == "$xp_nn" ]] && xp_hits=$((xp_hits + 1)); done
  [[ "$xp_hits" -eq 1 ]] || bad "harness: XP_SHARD_B/XP_SHARD_C/XP_SHARD_D list $xp_nn, which matches $xp_hits part files (want 1)"
done
for xp_nn in $XP_SHARD_B; do
  [[ " $XP_SHARD_C " != *" $xp_nn "* ]] || bad "harness: $xp_nn is in XP_SHARD_B and XP_SHARD_C"
done
for xp_nn in $XP_SHARD_D; do
  [[ " $XP_SHARD_B $XP_SHARD_C " != *" $xp_nn "* ]] || bad "harness: $xp_nn is in XP_SHARD_D and in XP_SHARD_B or XP_SHARD_C"
done
# Spec 041: the Oskar-route helpers (make_oskar_tree, the owner guard, the mutant-arm helper). Loaded for shard d and all.
if [[ "$XP_SHARD" == d || "$XP_SHARD" == all ]]; then
  # shellcheck source=fake/oskar/oskar-lib.sh
  . "$FAKE/oskar/oskar-lib.sh" || { echo "FAIL  harness: fake/oskar/oskar-lib.sh is missing or broken" >&2; exit 2; }
  xp_oskar_start_guard || exit 2
fi
echo "shard: $XP_SHARD"
timed_parts=(); : > "$SUITE_ROOT/part-times.txt"
for p in "${parts[@]}"; do
  xp_in_shard "$(basename "$p" | cut -c1-2)" || continue
  # Dev aid: A1_XPROV_ONLY="20 34 36" runs only the parts with those NN prefixes (never set in CI; the full run is the gate).
  if [[ -n "${A1_XPROV_ONLY:-}" && " $A1_XPROV_ONLY " != *" $(basename "$p" | cut -c1-2) "* ]]; then continue; fi
  # Harness gap A.3 (plan 012): a syntax error in a part used to drop the whole
  # part silently while the suite still printed "N passed, 0 failed".
  if ! bash -n "$p" 2>"$SUITE_ROOT/syntax.err"; then bad "harness: $(basename "$p") has a bash syntax error: $(head -n 1 "$SUITE_ROOT/syntax.err")"; continue; fi
  # Spec 026 FR-018: elapsed seconds per part. Same shell, same order — only SECONDS deltas around the source.
  # Parts are sourced into this shell and some reuse `p`: capture the name before sourcing, under names no part uses.
  xp_name="$(basename "$p")"; xp_t0=$SECONDS
  # shellcheck disable=SC1090
  source "$p"
  xp_dt=$((SECONDS - xp_t0))
  echo "time  $xp_name ${xp_dt}s"
  printf '%s %s %s\n' "time" "$xp_name" "$xp_dt" >> "$SUITE_ROOT/part-times.txt"
  timed_parts+=("$xp_name")
done
# Self-check (assert-neutral when green): the parts that ran are exactly parts/*.sh in NN order, none skipped, none reordered.
if [[ -z "${A1_XPROV_ONLY:-}" && "$fail" == 0 ]]; then
  expected_parts=(); for p in "${parts[@]}"; do xp_in_shard "$(basename "$p" | cut -c1-2)" && expected_parts+=("$(basename "$p")"); done
  [[ "${#expected_parts[@]}" -gt 0 ]] || bad "harness: shard $XP_SHARD selects no part"
  [[ "${timed_parts[*]}" == "${expected_parts[*]}" ]] || bad "harness: the timed parts (${#timed_parts[@]}) differ from parts/*.sh (${#expected_parts[@]}) or from their NN order"
fi
echo "---- part times, slowest first ----"
sort -k3,3nr "$SUITE_ROOT/part-times.txt" 2>/dev/null | awk '{printf "time  %-34s %ss\n", $2, $3}'

# The live tree's vendored runner must still be the audited one (a part that wrote into the real tree would show here).
live_runner_sha="$(shasum -a 256 "$VENDOR/runner.py" 2>/dev/null | cut -d' ' -f1)"
[[ -n "$live_runner_sha" ]] || live_runner_sha="$(sha256sum "$VENDOR/runner.py" 2>/dev/null | cut -d' ' -f1)"
[[ "$live_runner_sha" == "$EXPECTED_RUNNER_SHA256" ]] && ok "harness: the live tree's runner.py is still the audited file" || bad "harness: the live tree's runner.py changed during the suite (sha256 ${live_runner_sha:-unreadable})"

if [[ "$(xprov_listing)" == "$XPROV_BEFORE" ]]; then ok "harness: the real ~/.a1-xprov is unchanged by the suite"
else bad "harness: the suite changed the real ~/.a1-xprov: $(diff <(printf '%s\n' "$XPROV_BEFORE") <(xprov_listing) | head -5 | tr '\n' ' ')"; fi

printf '%s\n' "${results[@]}"
echo "----"
if [[ -n "${A1_XPROV_ONLY:-}" ]]; then
  echo "PARTIAL RUN (A1_XPROV_ONLY=$A1_XPROV_ONLY): not a gate result, the full suite is"
  if [[ -n "${CI:-}" ]]; then echo "FAIL  harness: A1_XPROV_ONLY is set in CI"; fail=$((fail + 1)); fi
fi
echo "a1-xprov: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
