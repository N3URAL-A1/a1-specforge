#!/usr/bin/env bash
# Cases for the help text of the hull (spec 043 Wave 6, FR-021): help-verify.cjs and help-merge-check.cjs name the hull, the outer_sandbox keys,
# the hull exit codes, the offline default, A1_OUTER_NETWORK, A1_OUTER_GH, the first-words limit, the residuals, the runner reasons and the
# FR-019 bootstrap rule. The cases load the REAL exported help strings; a phrase is one fixed string that must occur in BOTH texts.
# Sourced by run-tests.sh (uses ok, bad, check, mk_workdir, REPO_ROOT).
#
# Mutant arms (a copy of the help files with one phrase removed from the shared hull text; HLP1 must go red for the named file):
#   the bootstrap sentence removed (help-verify)      the first-words limit removed (help-merge-check reads the same text)

HLP_LIB="$REPO_ROOT/_shared/lib"
# each phrase must occur in both help texts; the label names what it documents
HLP_PHRASES=(
  'outer sandbox hull|the outer sandbox hull'
  'outer_sandbox keys|outer_sandbox {required, tmp_prefixes, network}'
  'exit 95|exit 95'
  'exit 96|exit 96'
  'exit 97|exit 97'
  'exit 99|exit 99'
  'offline default|offline by default'
  'A1_OUTER_NETWORK|A1_OUTER_NETWORK'
  'A1_OUTER_GH|A1_OUTER_GH'
  'first-words limit|only the first words'
  'bootstrap sentence|Run a bootstrap check only inside the outer sandbox'
  'required reason|outer_sandbox_required'
  'unavailable reason|outer_sandbox_unavailable'
  'bootstrap reason|outer_sandbox_bootstrap '
  'bootstrap hull reason|outer_sandbox_bootstrap_hull'
  'integrity reason|outer_sandbox_integrity'
  'hull line rule|only when the hull printed its'
  'socket residual|a socket created after the start'
  'known-good flag|--known-good-hull'
  'residual: no disk quota|no disk quota'
  'residual: network on|network "on" the payload has the full network'
  'residual: gitlink|only fingerprinted'
)

# hlp_text <lib dir> <file> <export>: the exported help string, "" when it cannot be loaded
hlp_text() { node -e 'process.stdout.write(String(require(process.argv[1])[process.argv[2]]))' "$1/$2" "$3" 2>/dev/null; }

# hlp_check <lib dir>: one PASS or FAIL line per phrase and help text
hlp_check() {
  local dir=$1 pair file exp text row label phrase
  for pair in "help-verify.cjs VERIFY_HELP" "help-merge-check.cjs MERGE_CHECK_HELP"; do
    file=${pair% *}; exp=${pair#* }; text="$(hlp_text "$dir" "$file" "$exp")"
    check "HLP0 $file loads and is not empty" "$([[ ${#text} -gt 200 ]]; echo $?)"
    for row in "${HLP_PHRASES[@]}"; do
      label=${row%%|*}; phrase=${row#*|}
      check "HLP1 $file names: $label" "$(grep -qF -- "$phrase" <<<"$text"; echo $?)" "missing phrase: $phrase"
    done
  done
}
hlp_check "$HLP_LIB"

hlp_mutant() { # hlp_mutant <name> <file with the anchor> <anchor text> <replacement> <help file that must go red>
  local name=$1 file=$2 anchor=$3 repl=$4 red=$5 mdir out
  mk_workdir mdir "hlp-mutant"
  cp "$HLP_LIB/$file" "$mdir/$file" || exit 2
  cp "$HLP_LIB/help-verify.cjs" "$HLP_LIB/help-merge-check.cjs" "$mdir/" 2>/dev/null
  out="$(node -e '
    const fs = require("fs"); const [f, a, r] = process.argv.slice(1);
    const s = fs.readFileSync(f, "utf8"); const n = s.split(a).length - 1;
    if (n < 1) { console.error("anchor not found: " + a); process.exit(3); }
    fs.writeFileSync(f, s.split(a).join(r));' "$mdir/$file" "$anchor" "$repl" 2>&1)" || { bad "HLP mutant $name: the anchor was not applied" "$out"; return 0; }
  out="$(hlp_check "$mdir" 2>&1)"
  case "$out" in *"FAIL  HLP1 $red names"*) ok "HLP mutant $name: HLP1 goes red" ;; *) bad "HLP mutant $name: HLP1 did not go red" ;; esac
}
hlp_mutant "bootstrap sentence removed (help-verify)" help-verify.cjs 'Run a bootstrap check only inside the outer sandbox' 'Run a check somewhere' help-verify.cjs
hlp_mutant "first-words limit removed from the shared hull text (merge-check help goes red too)" help-verify.cjs 'only the first words' 'all words' help-merge-check.cjs
