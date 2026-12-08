# shellcheck shell=bash
# Shared helpers of the cases-feature-*.sh files (spec 033 Wave 3). Defines functions only; sorts before the other cases.
# Repos are built per case in $WORK; entries are generated from the real corpus/valid-map.json by corpus/feature-mkmap.cjs,
# every entry appends its id to a spy file ($SPY), so "how many entries ran" is a line count, not a guess.

# frepo <label>: P = fresh git repo on `main` with src/a.txt, src/b.txt; SPY = spy marker path (absent until an entry runs)
frepo() {
  P="$WORK/$1"; SPY="$WORK/spy-$1"; a1_fx_rm_tree "${P:?}"; a1_fx_rm_tree "$SPY"
  mkdir -p "$P/src" "$P/.a1/verify"
  printf 'a\n' > "$P/src/a.txt"; printf 'b\n' > "$P/src/b.txt"
  git -C "$P" init -q -b main
  g "$P" add -A; g "$P" commit -q -m base
}
# fmap: map specs (JSON array) on stdin -> $P/.a1/verify/feature-map.json, committed on the current branch
fmap() {
  node "$CORPUS/feature-mkmap.cjs" "$CORPUS/valid-map.json" "$P/.a1/verify/feature-map.json" "$SPY" || { bad "fmap: mkmap failed"; return 1; }
  g "$P" add -A; g "$P" commit -q -m map
}
# fcfg <json>: $P/.a1/verify.json (committed: it counts as code for the clean-tree rule)
fcfg() { printf '%s\n' "$1" > "$P/.a1/verify.json"; g "$P" add -A; g "$P" commit -q -m cfg; }
# fbranch: branch `feat` off main with one commit changing src/a.txt only
fbranch() { g "$P" checkout -q -b feat; printf 'a2\n' >> "$P/src/a.txt"; g "$P" commit -q -am 'change a'; }
# vf [args...]: the REAL `verify feature` in $P -> OUT (stdout JSON), RC, ERR
vf() { OUT="$(cd "$P" && node "$TOOLS" verify feature "$@" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"; }
spy_n() { if [[ -e "$SPY" ]]; then wc -l < "$SPY" | tr -d ' '; else echo 0; fi; }
spy_ids() { if [[ -e "$SPY" ]]; then sort "$SPY" | tr '\n' ',' ; fi; }
