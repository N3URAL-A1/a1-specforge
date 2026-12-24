# Sourced by run-tests.sh: an upheld config_change approval must not cover a later change of the autodetected test command.
# Uses the suite helpers: mc, js, reasons, expect, g, dis (cases-bootstrap.sh), WORK. Not named run*.sh on purpose.
#
# da_repo <label>: main takes its test command from package.json (no .a1/verify.json); feat changes source.
da_pkg() { printf '{"scripts":{"test":"%s"}}\n' "$1" > "$P/package.json"; }
da_suite() { printf '#!/usr/bin/env bash\nexit %s\n' "$1" > "$P/suite.sh"; }
da_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
da_repo() {
  P="$WORK/$1"; mkdir -p "$P/src" "$P/.a1"; git -C "$P" init -q -b main
  printf 'module.exports = 1;\n' > "$P/src/app.js"; da_suite 0; da_pkg "bash suite.sh"
  da_commit base; g "$P" checkout -q -b feat
  printf 'module.exports = 2;\n' > "$P/src/app.js"; da_commit head
}
da_approve() { # <fingerprint>: recorded by one reviewer, upheld by another, committed
  dis add --kind config_change --fingerprint "$1" --reason "fixture: config reviewed" --by fx; da_commit cfg-disp
  dis review "$1" --verdict upheld --reason "fixture: ok" --by reviewer; g "$P" commit -q -m cfg-review -- .a1/dispositions.json
}

da_repo da1
printf '{"timeout_ms":600000}\n' > "$P/.a1/verify.json"; da_commit "add a harmless verify.json"; mc
expect "DA1 harmless verify.json without commands: exit 1, a config change to review" "1|false" "$RC|$(js 'j.suites.config_changed.dispositioned')"
da_approve "$(js 'j.suites.config_changed.fingerprint')"; mc
expect "DA1b approved by a second reviewer: exit 0, ok" "0|true" "$RC|$(js 'j.ok')"
printf 'module.exports = 3;\n' > "$P/src/app.js"; da_commit "a commit that touches neither file"; mc
expect "DA1c the approval stays valid after it" "0|true" "$RC|$(js 'j.ok')"
da_suite 1; da_pkg true; da_commit "swap the test script"; mc
expect "DA2 a later commit swaps scripts.test for true while the real test fails: the approval does not hold" "1|false|false" "$RC|$(js 'j.ok+"|"+(j.suites.config_changed||{}).dispositioned')"
