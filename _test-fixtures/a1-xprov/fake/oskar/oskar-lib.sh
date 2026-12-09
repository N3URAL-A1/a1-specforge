#!/usr/bin/env bash
# Spec 041 (feature 051) — helpers of a1-xprov shard d. Sourced by run-tests.sh for `--shard d` and `--shard all`; never executed.
#
#   xp_oskar_start_guard           harness start: state dir below the suite root, the owner guard (exit 2 + named reason otherwise)
#   make_oskar_tree                like make_tree, but the tree copy is in TEST MODE: owner-home with `TEST_MODE: true`, the
#                                  fixture pin module, the owner guard re-checked, owner-route proven to use the private socket
#   xp_oskar_guard_probe           the owner guard in a child shell with an explicit environment (used by the part-54 self-test)
#   xp_mutate_file <file> <anchor> <replacement>   one-anchor edit of a file below the suite root; rc 3 when the anchor is not found exactly once
#   xp_mutant_arm <name> <file> <anchor> <replacement>   xp_mutate_file plus a FAIL line when it refuses (a missed anchor is a FAIL)
#   xp_oskar_transcript <template> <qid> <from> <out>      renders fake/oskar/transcripts/<template> into <out>
#
# Nothing here deletes a path. Test mode is a property of the tree copy (swapped modules), never of the environment.
# Reuses a1-owner/lib/guard.sh by sourcing it (no copy).

XP_OSKAR_DIR="$FAKE/oskar"
XP_OWNER_GUARD="$REPO_ROOT/_test-fixtures/a1-owner/lib/guard.sh"
XP_OSKAR_STATE_NAME=owner-state

xp_oskar_start_guard() {
  [[ -f "$XP_OWNER_GUARD" ]] || { echo "FAIL  harness: $XP_OWNER_GUARD is missing" >&2; return 2; }
  # shellcheck source=/dev/null
  . "$XP_OWNER_GUARD" || return 2
  export A1_OWNER_STATE_DIR="$SUITE_ROOT/$XP_OSKAR_STATE_NAME"
  # An inherited socket outside the suite root is refused by the guard; the private socket is set later by the orchestrator fake.
  owner_guard_check --require-state
}

# xp_oskar_guard_probe <VAR=value ...> — runs owner_guard_check --require-state in a child with an explicit environment. Prints its stderr.
xp_oskar_guard_probe() {
  env "$@" bash -c '. "$0"; owner_guard_check --require-state' "$XP_OWNER_GUARD" 2>&1
}

# xp_oskar_tree_problem <tree> — prints the first reason the tree copy is not a safe test-mode tree, or nothing.
xp_oskar_tree_problem() {
  A1_FX_ROOT="$A1_FX_ROOT" node -e '
    const path = require("path"); const tree = process.argv[1]; const root = process.env.A1_FX_ROOT || "";
    const lib = (n) => path.join(tree, "_shared", "lib", n);
    const OH = require(lib("xprov-owner-home.cjs"));
    if (OH.TEST_MODE !== true) { console.log("tree_not_in_test_mode"); process.exit(0); }
    const pin = require(lib("xprov-oskar-pin.cjs"));
    if (pin.FIXTURE_PIN !== true) { console.log("pin_not_fixture"); process.exit(0); }
    const R = require(lib("owner-route.cjs"));
    const want = path.join(root, "x", "tmux.sock");
    const got = R.socketArgs({ A1_OWNER_TMUX_SOCKET: want });
    if (!got.ok || got.args.length !== 2 || got.args[0] !== "-S" || got.args[1] !== want) { console.log("route_ignores_private_socket"); process.exit(0); }
    if (R.socketArgs({}).ok !== false) { console.log("route_without_socket_would_reach_default_tmux"); process.exit(0); }
  ' "$1" 2>&1
}

make_oskar_tree() {
  make_tree
  cp "$FAKE/xprov-owner-home-oskar.cjs" "$TREE/_shared/lib/xprov-owner-home.cjs"
  cp "$XP_OSKAR_DIR/xprov-oskar-pin.fixture.cjs" "$TREE/_shared/lib/xprov-oskar-pin.cjs"
  owner_guard_check --require-state || exit 2
  local why; why="$(xp_oskar_tree_problem "$TREE")"
  [[ -z "$why" ]] || { echo "FAIL  harness: the Oskar tree copy is unsafe: $why" >&2; exit 2; }
}

# xp_mutate_file <file> <anchor> <replacement> — replaces the anchor, which must occur exactly once. Only a file below $A1_FX_ROOT.
xp_mutate_file() {
  [[ -n "${A1_FX_ROOT:-}" ]] || return 2
  A1_FX_ROOT="$A1_FX_ROOT" node -e '
    const fs = require("fs"); const [file, anchor, repl] = process.argv.slice(1);
    const root = fs.realpathSync(process.env.A1_FX_ROOT);
    let real; try { real = fs.realpathSync(file); } catch (_e) { console.error("mutant file missing: " + file); process.exit(3); }
    if (!real.startsWith(root + "/")) { console.error("mutant file is not below the suite root: " + real); process.exit(2); }
    const s = fs.readFileSync(real, "utf8"); const n = anchor === "" ? 0 : s.split(anchor).length - 1;
    if (n !== 1) { console.error("anchor found " + n + " times (want exactly 1)"); process.exit(3); }
    fs.writeFileSync(real, s.replace(anchor, () => repl));
  ' "$1" "$2" "$3"
}

xp_mutant_arm() {
  local name="$1" msg rc; shift
  msg="$(xp_mutate_file "$@" 2>&1)"; rc=$?
  [[ $rc -eq 0 ]] || bad "mutant arm $name: the anchor was not applied (rc $rc: $msg)"
  return $rc
}

# xp_oskar_transcript <template-name> <qid> <from> <out> — a transcript from a template (placeholders @@QID@@, @@OSKAR@@).
xp_oskar_transcript() {
  node -e '
    const fs = require("fs"); const [tpl, qid, from, out] = process.argv.slice(1);
    const s = fs.readFileSync(tpl, "utf8").split("@@QID@@").join(qid).split("@@OSKAR@@").join(from);
    fs.writeFileSync(out, s, { mode: 0o600 });
  ' "$XP_OSKAR_DIR/transcripts/$1" "$2" "$3" "$4"
}

# xp_oskar_vault <vault-root> <repo-dir-name> <hub-fixture|none|unreadable> — a fixture vault below the suite root: the fixture delegation
# record under record/, and the hub project/<repo-dir-name>.md copied from hubs/<hub-fixture>.md (none = no hub file; unreadable = a hub with mode 000).
# Never the real vault. The root must be below $A1_FX_ROOT.
xp_oskar_vault() {
  local root="$1" repo="$2" hub="$3" real
  [[ -n "${A1_FX_ROOT:-}" && -n "$root" ]] || return 2
  # The root is checked BEFORE the first mkdir (review round 1): no `..` component, and the nearest EXISTING ancestor resolves below the suite root.
  local probe="$root" near
  [[ "/$root/" != *"/../"* ]] || { echo "FAIL  harness: the fixture vault root $root holds a .. component" >&2; return 2; }
  while [[ ! -d "$probe" ]]; do probe="$(dirname "$probe")"; [[ "$probe" != "/" && "$probe" != "." ]] || return 2; done
  near="$(cd "$probe" && pwd -P)" || return 2
  [[ "$near" == "$A1_FX_ROOT"/* ]] || { echo "FAIL  harness: the fixture vault $root is not below the suite root" >&2; return 2; }
  mkdir -p "$root/project" "$root/record" || return 2
  real="$(cd "$root" && pwd -P)" || return 2
  [[ "$real" == "$A1_FX_ROOT"/* ]] || { echo "FAIL  harness: the fixture vault $real is not below the suite root" >&2; return 2; }
  cp "$XP_OSKAR_DIR/record/2026-12-09-oskar-entscheidet-codex-pruefung.md" "$real/record/" || return 2
  case "$hub" in
    none) ;;
    unreadable) printf -- '---\ncluster: tooling\n---\n' > "$real/project/$repo.md" && chmod 000 "$real/project/$repo.md" ;;
    *) cp "$XP_OSKAR_DIR/hubs/$hub.md" "$real/project/$repo.md" ;;
  esac
}

# xp_oskar_pin <tree> <oskar-id> — pins the pane of the RUNNING fake orchestrator (A1_OWNER_TMUX_SOCKET, private socket below the suite root) as Oskar:
# the pane pid and its /proc start time, written through the owner store of the tree copy into A1_OWNER_STATE_DIR (below the suite root). Never a real pin.
xp_oskar_pin() {
  [[ -n "${A1_OWNER_TMUX_SOCKET:-}" && -n "${A1_FX_ROOT:-}" && -n "${A1_OWNER_STATE_DIR:-}" ]] || return 2
  case "$A1_OWNER_TMUX_SOCKET" in "$A1_FX_ROOT"/*) ;; *) echo "FAIL  harness: the tmux socket is not below the suite root" >&2; return 2 ;; esac
  A1_FX_ROOT="$A1_FX_ROOT" node -e '
    const path = require("path"); const { execFileSync } = require("child_process");
    const [tree, id] = process.argv.slice(1); const lib = (n) => require(path.join(tree, "_shared", "lib", n));
    const out = execFileSync("tmux", ["-S", process.env.A1_OWNER_TMUX_SOCKET, "-f", "/dev/null", "list-panes", "-s", "-t", "=orchestrator", "-F", "#{pane_pid}"], { env: { PATH: process.env.PATH }, encoding: "utf8" });
    const pid = Number(out.trim().split("\n")[0]); const start = lib("owner-proctree.cjs").readStartTime(pid);
    if (!Number.isInteger(pid) || !Number.isInteger(start)) { console.error("no pane pid or start time"); process.exit(2); }
    const w = lib("owner-store.cjs").writePin({ version: 1, oskar_id: id, pinned: new Date().toISOString(), pane_pid: pid, pane_start: start, lineage: { pane_pid: pid, pane_start: start, matched_pid: pid, cli_pid: process.pid, uid: process.geteuid() } });
    if (!w.ok) { console.error("pin: " + w.reason); process.exit(2); }
  ' "$1" "$2"
}

# xp_oskar_orch_start — the fake orchestrator of the a1-owner suite (lib/fake-orchestrator.sh, sourced, not copied) on a private socket below the suite root.
xp_oskar_orch_start() {
  # shellcheck source=/dev/null
  . "$REPO_ROOT/_test-fixtures/a1-owner/lib/fake-orchestrator.sh" || return 2
  owner_fake_orch_start "$@"
}
