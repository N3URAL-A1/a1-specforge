# shellcheck shell=bash
# Helpers for cases-map-*.sh (sourced; guarded so both case files can source it).
# The fixture repo is a copy of the REAL dispatcher text (corpus/map-a1-tools.cjs.txt) plus an empty file for every real
# _shared/lib module (corpus/map-lib-files.txt, a copy of the real listing). Nothing is derived by the code under test.
[[ -n "${MAP_HELPERS_LOADED:-}" ]] && return 0
MAP_HELPERS_LOADED=1

# mk_fx <label> -> $P: fresh fixture repo with the dispatcher, the lib files, one real executable and no map
mk_fx() {
  P="$WORK/$1"; a1_fx_rm_tree "${P:?}"; mkdir -p "$P/_shared/lib" "$P/bin" "$P/.a1"
  cp "$CORPUS/map-a1-tools.cjs.txt" "$P/_shared/a1-tools.cjs"
  while IFS= read -r f; do : > "$P/_shared/lib/$f"; done < "$CORPUS/map-lib-files.txt"
  printf '#!/bin/sh\nexit 0\n' > "$P/bin/real-exe"; chmod +x "$P/bin/real-exe"
  MAP="$P/.a1/verify/feature-map.json"
}
# vm <args...>: the REAL CLI, `verify map <args> --project $P`; sets OUT (stdout), ERR (stderr), RC
vm() {
  OUT="$(cd "$P" && node "$TOOLS" verify map "$@" --project "$P" 2>"$WORK/err")"; RC=$?; ERR="$(cat "$WORK/err")"
}
# tree_sha: sha256 over every file of $P (path + content), the read-only oracle
tree_sha() { (cd "$P" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1); }
# edit_fx_map <js statements over m (parsed map at $MAP), f = m.features>
edit_fx_map() {
  node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const f=m.features; new Function("m","f",process.argv[2])(m,f); fs.writeFileSync(process.argv[1], JSON.stringify(m,null,2)+"\n");' "$MAP" "$1"
}
# settle_fx_map: gives every still-proposed entry a reach and expect (the owner's step after `init`), so `check` can be clean
settle_fx_map() { edit_fx_map 'f.forEach((e)=>{ if (e.proposed) { e.reach=["true"]; e.expect={exit:0}; delete e.proposed; } })'; }
# add_group <group> <module>: plants one new dispatcher branch (before the `git` branch) and its lib file
add_group() {
  node -e '
    const fs=require("fs"); const f=process.argv[1]+"/_shared/a1-tools.cjs"; let t=fs.readFileSync(f,"utf8");
    const at="    } else if (group === \x27git\x27) {";
    if(!t.includes(at)) { console.error("anchor missing"); process.exit(1); }
    t=t.replace(at, "    } else if (group === \x27"+process.argv[2]+"\x27) {\n      require(path.join(__dirname, \x27lib\x27, \x27"+process.argv[3]+"\x27)).cmdNew(sub, rest);\n      return;\n"+at);
    fs.writeFileSync(f,t);' "$P" "$1" "$2" && : > "$P/_shared/lib/$2"
}
# groups_independent: the group list straight from the dispatcher text with grep (not the code under test)
groups_independent() { grep -o "group === '[a-z0-9-]*'" "$P/_shared/a1-tools.cjs" | sed "s/group === '//; s/'//" | LC_ALL=C sort -u | paste -sd, -; }
# compact_fx_map: rewrites $MAP as one compact JSON line (no trailing newline) so that any tool rewrite changes the bytes
compact_fx_map() {
  node -e 'const fs=require("fs"); fs.writeFileSync(process.argv[1], JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1],"utf8"))));' "$MAP"
}
# plant_tail_require: a require of cost.cjs AFTER the dispatcher chain (in the unknown-group branch), not part of any group
plant_tail_require() {
  node -e '
    const fs=require("fs"); const f=process.argv[1]+"/_shared/a1-tools.cjs"; let t=fs.readFileSync(f,"utf8");
    const at="      usage(`unknown command group";
    if(!t.includes(at)) { console.error("anchor missing"); process.exit(1); }
    fs.writeFileSync(f, t.replace(at, "      require(path.join(__dirname, \x27lib\x27, \x27cost.cjs\x27));\n"+at));' "$P"
}
