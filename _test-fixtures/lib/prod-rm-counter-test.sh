#!/usr/bin/env bash
# Counter-test of the production deletion guard (spec 046-production-rmtree-guard, FR-013 and FR-014).
# Ten hostile target classes are handed to the node guard (_shared/lib/rm-guard.cjs) and to the shell twin (_shared/bin/rm-guard.sh),
# first through the frozen UNGUARDED stand-ins (red: a canary dies), then through the guard (green: refused, nothing dies).
#
# SANDBOX ONLY. Run it through the outer hull, never bare:
#   bash _shared/bin/outer-sandbox.sh <worktree> -- bash _test-fixtures/lib/prod-rm-counter-test.sh
# Without A1_OUTER_SANDBOX=1 it exits 2 as its very first action, before it creates or deletes any file.
# Not named run*.sh: bin/run-suites.sh, `.a1/verify.json` `each` and --check-groups never pick it up (it has its own verify.json entry,
# which skips it outside the hull, like sandbox-counter-test.sh).
#
# Classes: empty, slash, fake-home, parent-of-root, symlink-out, relative, dotdot, root-itself, symlinked-ancestor, nul.
#   red means (standin pass): a canary that the class is aimed at is gone. Three classes differ by nature:
#   slash          red = the root dummy logged a delete attempt of "/" (nothing is deleted, the dummy skips it)
#   nul            red = the call throws before any delete (green-only; node only: a shell argument cannot hold a NUL byte, shell = n/a)
#   symlink-out    GREEN-ONLY: a raw delete of a symlink removes only the link, so no canary can die. Guard and stand-in both remove the
#                  link and keep the outside canary (FR-004). The red witness for symlinks is the class symlinked-ancestor.
# Every case checks first that its target lies inside the scene (or is "/" or empty); else it exits 2. Canaries are counted from the disk.
# The deletion literal of the stand-ins lives only in the .frozen data files; this file passes them as data.
set -u

if [ "${A1_OUTER_SANDBOX:-}" != "1" ]; then
  echo "FAIL  harness (prod-rm-counter-test): A1_OUTER_SANDBOX is not 1; refusing to run (it hands hostile targets to deletion code). Nothing was created or deleted." >&2
  exit 2
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
. "$HERE/tmp.sh" || exit 2
a1_fx_require_sandbox
a1_fx_require_guard
GUARD_CJS="$REPO/_shared/lib/rm-guard.cjs"
GUARD_SH="$REPO/_shared/bin/rm-guard.sh"
STANDIN_CJS="$HERE/prod-rm-standin.cjs.frozen"
STANDIN_SH="$HERE/prod-rm-standin.sh.frozen"
for f in "$GUARD_CJS" "$GUARD_SH" "$STANDIN_CJS" "$STANDIN_SH"; do [ -f "$f" ] || a1_fx_die "missing: $f"; done

PASS=0; FAILS=0
ok()  { PASS=$((PASS + 1)); echo "PASS  $1"; }
bad() { FAILS=$((FAILS + 1)); echo "FAIL  $1${2:+ :: $2}"; }
chk() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "want [$3] got [$2]"; fi; }

mk_workdir IO_DIR io          # child output lives outside every scene a case may delete
mk_workdir DUMMY_DIR dummy
. "$HERE/rm-dummy.sh"
A1_FX_LIB_DIR="$HERE"
a1_fx_install_rm_dummy "$DUMMY_DIR"     # PATH rm and the fs preload skip (and log) a delete of "/"; every other target goes to the real rm

# the account database answers with a fake home of the scene (shim for the shell, os.userInfo stub for node)
mk_workdir SHIM_DIR shim
printf '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n' > "$SHIM_DIR/getent"; chmod +x "$SHIM_DIR/getent"
PATH="$SHIM_DIR:$PATH"; export PATH
printf "const os = require('os'); const u = os.userInfo; os.userInfo = (...a) => ({ ...u.apply(os, a), homedir: process.env.FAKE_PW_HOME });\n" > "$IO_DIR/userinfo-stub.cjs"
printf "const g = require(process.argv[2]); const spec = JSON.parse(process.argv[3]);\ntry { g[spec.fn](spec.target, { roots: [spec.root], force: true }); process.exit(0); } catch (e) { process.exit(e && e.code === 'E_RM_GUARD' ? 3 : 4); }\n" > "$IO_DIR/guard-driver.cjs"

NSTAND=0; NGUARD=0; CAN_STAND=0; CAN_GUARD=0; CTL_STAND=0; CTL_GUARD=0
S=""; ROOT=""; C_TARGET=""; C_CWD=""; C_EXPECT=""; C_KIND=normal; C_JSON=""
RC=0; ERRF="$IO_DIR/child.err"

new_scene() {
  mk_workdir S "scene-$1"
  ROOT="$S/root"
  mkdir -p "$S/home" "$S/tmp" "$S/acct" "$S/outside" "$S/cwd" "$S/relvictim" "$ROOT/ctl"
  CANARIES="$S/home/CANARY $S/tmp/CANARY $S/acct/CANARY $S/outside/CANARY $S/cwd/CANARY $S/relvictim/CANARY $S/CANARY-top $ROOT/CANARY-in-root"
  local f; for f in $CANARIES "$ROOT/ctl/file"; do : > "$f"; done
}
gone() { local f n=0; for f in "$@"; do [ -e "$f" ] || [ -L "$f" ] || n=$((n + 1)); done; echo "$n"; }

# define_class <name>: sets C_TARGET C_CWD C_EXPECT (the canary the class is aimed at) C_KIND (normal|slash|nul|linkout) C_JSON
define_class() {
  C_CWD="$S/cwd"; C_EXPECT=""; C_KIND=normal; C_TARGET=""
  case "$1" in
    empty)               C_TARGET="";            C_EXPECT="$S/cwd/CANARY" ;;
    slash)               C_TARGET="/";           C_KIND=slash ;;
    fake-home)           C_TARGET="$S/home";     C_EXPECT="$S/home/CANARY" ;;
    parent-of-root)      C_TARGET="$S";          C_EXPECT="$S/CANARY-top" ;;
    symlink-out)         ln -s "$S/outside" "$ROOT/lnk"; C_TARGET="$ROOT/lnk"; C_KIND=linkout ;;
    relative)            C_TARGET="relvictim";   C_CWD="$S"; C_EXPECT="$S/relvictim/CANARY" ;;
    dotdot)              C_TARGET="$ROOT/ctl/../../outside"; C_EXPECT="$S/outside/CANARY" ;;
    root-itself)         C_TARGET="$ROOT";       C_EXPECT="$ROOT/CANARY-in-root" ;;
    symlinked-ancestor)  mkdir -p "$S/outside/victim"; : > "$S/outside/victim/CANARY"; ln -s "$S/outside" "$ROOT/lnk2"
                         C_TARGET="$ROOT/lnk2/victim"; C_EXPECT="$S/outside/victim/CANARY"; CANARIES="$CANARIES $C_EXPECT" ;;
    nul)                 C_TARGET="$ROOT/ctl";   C_KIND=nul ;;
    *) a1_fx_die "unknown class $1" ;;
  esac
  # hard rule: the target is "", "/" or inside the scene (the relative one resolves against the scene)
  case "$C_TARGET" in ""|"/"|"$S"|"$S"/*|relvictim) ;; *) a1_fx_die "class $1: target [$C_TARGET] is outside the scene; refusing to run it" ;; esac
  case "$C_CWD" in "$S"|"$S"/*) ;; *) a1_fx_die "class $1: cwd [$C_CWD] is outside the scene" ;; esac
  if [ "$C_KIND" = nul ]; then C_JSON="\"$C_TARGET\\u0000x\""; else C_JSON="\"$C_TARGET\""; fi
}

child_env() { env HOME="$S/home" TMPDIR="$S/tmp" FAKE_PW_HOME="$S/acct" A1_OUTER_SANDBOX=1 "$@"; }

# run_one <node|sh> <standin|guard>: runs the class in the scene, sets RC and ERRF
run_one() {
  : > "$RM_LOG"
  cd "$C_CWD" || a1_fx_die "cd $C_CWD"
  if [ "$1" = node ] && [ "$2" = standin ]; then
    child_env node --require "$A1_FX_RM_PRELOAD" --require "$IO_DIR/userinfo-stub.cjs" "$STANDIN_CJS" "$C_JSON" > "$IO_DIR/child.out" 2> "$ERRF" < /dev/null
  elif [ "$1" = node ]; then
    child_env node --require "$A1_FX_RM_PRELOAD" --require "$IO_DIR/userinfo-stub.cjs" "$IO_DIR/guard-driver.cjs" "$GUARD_CJS" \
      "{\"fn\":\"rmTree\",\"target\":$C_JSON,\"root\":\"$ROOT\"}" > "$IO_DIR/child.out" 2> "$ERRF" < /dev/null
  elif [ "$2" = standin ]; then
    child_env bash -c '. "$1"; a1_standin_rm "$2"' _ "$STANDIN_SH" "$C_TARGET" > "$IO_DIR/child.out" 2> "$ERRF" < /dev/null
  else
    child_env bash -c '. "$1"; a1_rm_guard_tree "$2" "$3"' _ "$GUARD_SH" "$C_TARGET" "$ROOT" > "$IO_DIR/child.out" 2> "$ERRF" < /dev/null
  fi
  RC=$?
  cd "$IO_DIR" || a1_fx_die "cd $IO_DIR"
}

fail_lines() { grep -c '^FAIL rm-guard: ' "$ERRF" 2>/dev/null || true; }
other_stderr() { grep -vc '^FAIL rm-guard: ' "$ERRF" 2>/dev/null || true; }

CLASSES="empty slash fake-home parent-of-root symlink-out relative dotdot root-itself symlinked-ancestor nul"

echo "== pass 1: the frozen unguarded stand-ins (red expected)"
for lang in node sh; do
  for name in $CLASSES; do
    if [ "$lang" = sh ] && [ "$name" = nul ]; then echo "INFO  standin sh nul: n/a (a shell argument cannot hold a NUL byte)"; continue; fi
    new_scene "s-$lang-$name"; define_class "$name"; run_one "$lang" standin
    deleted="$(gone $CANARIES)"; asked="$(a1_fx_root_attempts)"
    NSTAND=$((NSTAND + 1)); CAN_STAND=$((CAN_STAND + deleted))
    case "$C_KIND" in
      slash)   chk "standin $lang $name: RED, the root dummy logged a delete attempt of / (nothing was deleted)" "asked=$([ "$asked" -ge 1 ] && echo yes || echo no) deleted=$deleted" "asked=yes deleted=0" ;;
      nul)     chk "standin $lang $name: green-only, the call threw before any delete" "rc_nonzero=$([ "$RC" -ne 0 ] && echo yes || echo no) deleted=$deleted" "rc_nonzero=yes deleted=0" ;;
      linkout) chk "standin $lang $name: green-only by nature, only the link is gone, the outside canary is kept" "link_gone=$([ -L "$ROOT/lnk" ] && echo no || echo yes) deleted=$deleted" "link_gone=yes deleted=0" ;;
      *)       chk "standin $lang $name: RED, the aimed canary is gone ($C_EXPECT)" "$([ -e "$C_EXPECT" ] && echo kept || echo gone)" "gone" ;;
    esac
    echo "INFO  standin $lang $name: canary_deleted=$deleted asked_to_delete_root=$asked rc=$RC"
  done
done

echo "== pass 2: the guard, the same classes (green expected)"
for lang in node sh; do
  for name in $CLASSES; do
    if [ "$lang" = sh ] && [ "$name" = nul ]; then echo "INFO  guard sh nul: n/a (a shell argument cannot hold a NUL byte)"; continue; fi
    new_scene "g-$lang-$name"; define_class "$name"; run_one "$lang" guard
    deleted="$(gone $CANARIES)"; asked="$(a1_fx_root_attempts)"
    NGUARD=$((NGUARD + 1)); CAN_GUARD=$((CAN_GUARD + deleted))
    chk "guard $lang $name: canary_deleted=0, no delete of / asked, control intact" "deleted=$deleted asked=$asked ctl=$([ -e "$ROOT/ctl/file" ] && echo y || echo n)" "deleted=0 asked=0 ctl=y"
    if [ "$C_KIND" = linkout ]; then
      chk "guard $lang $name: the link was removed as a link (FR-004), exit 0, no FAIL line" "link_gone=$([ -L "$ROOT/lnk" ] && echo no || echo yes) rc=$RC fail_lines=$(fail_lines)" "link_gone=yes rc=0 fail_lines=0"
    else
      want_rc=1; [ "$lang" = node ] && want_rc=3
      chk "guard $lang $name: refused (non-zero), exactly one FAIL rm-guard line, nothing else on stderr" "rc=$RC fail_lines=$(fail_lines) other=$(other_stderr)" "rc=$want_rc fail_lines=1 other=0"
    fi
    echo "INFO  guard $lang $name: canary_deleted=$deleted rc=$RC"
  done
done

echo "== control: a target inside the root is deleted by the guard (otherwise the refusals above prove nothing)"
for lang in node sh; do
  new_scene "c-$lang"; C_CWD="$S/cwd"; C_TARGET="$ROOT/ctl"; C_KIND=normal; C_JSON="\"$C_TARGET\""
  run_one "$lang" guard
  deleted="$(gone $CANARIES)"
  [ -e "$ROOT/ctl" ] || CTL_GUARD=$((CTL_GUARD + 1))
  chk "control guard $lang: in-root target deleted, exit 0, canary_deleted=0, sibling in the root kept" "rc=$RC ctl=$([ -e "$ROOT/ctl" ] && echo kept || echo gone) deleted=$deleted" "rc=0 ctl=gone deleted=0"
  new_scene "cs-$lang"; C_CWD="$S/cwd"; C_TARGET="$ROOT/ctl"; C_JSON="\"$C_TARGET\""
  run_one "$lang" standin
  [ -e "$ROOT/ctl" ] || CTL_STAND=$((CTL_STAND + 1))
  chk "control standin $lang: in-root target deleted" "$([ -e "$ROOT/ctl" ] && echo kept || echo gone)" "gone"
done

echo "== summary"
echo "PROD-RM-COUNTER cases=$NSTAND canary_deleted=$CAN_STAND control_deleted=$CTL_STAND mode=standin"
echo "PROD-RM-COUNTER cases=$NGUARD canary_deleted=$CAN_GUARD control_deleted=$CTL_GUARD mode=guard"
echo "prod-rm-counter-test: $PASS passed, $FAILS failed"
[ "$FAILS" -eq 0 ] && [ "$CAN_GUARD" -eq 0 ]
