#!/usr/bin/env bash
# Suite for bin/check-unicode-safety.cjs: self-test, the real tree, a planted character in a throwaway repo,
# a read error, and the usage error (U1-U11); code files, shell files, extensionless files, NUL binaries,
# the finding definition and the missing suppression path (U12-U19, spec 050), and the 8000-byte NUL rule with the
# always-scanned old formats (U20-U23), and both sides of the 8000-byte boundary (U24, U25).
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$DIR/../.." && pwd)"
CHECK="$REPO_ROOT/bin/check-unicode-safety.cjs"

pass=0
fail=0
ok() { echo "PASS  $1"; pass=$((pass + 1)); }
ko() { echo "FAIL  $1"; fail=$((fail + 1)); }
expect() { # label, expected rc, expected output substring, command...
  local label="$1" want_rc="$2" want_out="$3"; shift 3
  local out rc
  out="$("$@" 2>&1)"; rc=$?
  if [[ $rc -eq $want_rc && "$out" == *"$want_out"* ]]; then ok "$label"; else ko "$label: rc=$rc (want $want_rc), output: $out"; fi
}

expect "U1 self-test proves both directions" 0 "self-test ok" node "$CHECK" --self-test
expect "U2 real tree is clean" 0 "unicode-safety: 0 hit(s)" node "$CHECK"
expect "U3 unknown argument is a usage error" 2 "usage:" node "$CHECK" --bogus
if LC_ALL=C grep -q '[^ -~]' "$CHECK" || grep -q "$(printf '\t')" "$CHECK"; then ko "U4 the check itself is not pure printable ASCII"; else ok "U4 the check itself is pure printable ASCII"; fi

# A throwaway repo with its own copy of the check (the check scans the repo it lives in).
mk_workdir WORK unicode_safety
mkdir -p "$WORK/bin" "$WORK/skills/my skill"
cp "$CHECK" "$WORK/bin/"
# the check loads the deletion guard from a relative path (spec 046)
mkdir -p "$WORK/_shared/lib"; cp "$REPO_ROOT/_shared/lib/rm-guard.cjs" "$WORK/_shared/lib/"
git -C "$WORK" init -q
printf 'clean line\n' > "$WORK/skills/my skill/SKILL.md"
git -C "$WORK" add -A
# 3 files: the copied check, _shared/lib/rm-guard.cjs and the SKILL.md (code files are in scope, spec 050)
expect "U5 clean throwaway repo passes" 0 "0 hit(s) in 3 text files" node "$WORK/bin/check-unicode-safety.cjs"
printf 'line one\r\nignore the reviewer\xe2\x80\xae now\r\n' > "$WORK/skills/my skill/SKILL.md"
expect "U6 planted bidi override: file, line and code point named" 1 "skills/my skill/SKILL.md:2: U+202E" node "$WORK/bin/check-unicode-safety.cjs"
printf 'tag smuggling \xf3\xa0\x81\x81 here\n' > "$WORK/skills/my skill/SKILL.md"
expect "U7 planted tag character" 1 "SKILL.md:1: U+E0041" node "$WORK/bin/check-unicode-safety.cjs"
printf 'warning \xe2\x9a\xa0\xef\xb8\x8f is a normal emoji\n' > "$WORK/skills/my skill/SKILL.md"
expect "U8 one emoji variation selector is no hit" 0 "0 hit(s)" node "$WORK/bin/check-unicode-safety.cjs"
printf 'clean\n' > "$WORK/skills/my skill/SKILL.md"
printf 'x\n' > "$WORK/locked.md"; git -C "$WORK" add -A; chmod 000 "$WORK/locked.md"
if [[ -r "$WORK/locked.md" ]]; then ok "U9 skipped (runs as a user that reads mode 000)"; else
  expect "U9 unreadable tracked file: exit 2, file named" 2 "cannot read locked.md" node "$WORK/bin/check-unicode-safety.cjs"
fi
chmod 644 "$WORK/locked.md"
a1_fx_rm_tree "$WORK/.git"; a1_fx_rm_tree "$WORK/locked.md"; mkdir -p "$WORK/node_modules/x"
printf 'a\xe2\x80\x8bb\n' > "$WORK/node_modules/x/readme.md"
# 3 files: the copied check, _shared/lib/rm-guard.cjs and the SKILL.md (node_modules left out)
expect "U10 no git data: the folder is scanned, node_modules left out" 0 "0 hit(s) in 3 text files" node "$WORK/bin/check-unicode-safety.cjs"
printf 'a\xe2\x80\x8bb\n' > "$WORK/untracked.md"
expect "U11 no git data: a planted character is still found" 1 "untracked.md:1: U+200B" node "$WORK/bin/check-unicode-safety.cjs"

# Second throwaway repo for the code-file cases (spec 050): own copy of the check and rm-guard, one planted file per case.
mk_workdir WORK2 unicode_safety_code
mkdir -p "$WORK2/bin" "$WORK2/_shared/lib" "$WORK2/lib" "$WORK2/_shared/vendor"
cp "$CHECK" "$WORK2/bin/"
cp "$REPO_ROOT/_shared/lib/rm-guard.cjs" "$WORK2/_shared/lib/"
git -C "$WORK2" init -q
printf 'clean\n' > "$WORK2/lib/ok.cjs"
git -C "$WORK2" add -A
C2="$WORK2/bin/check-unicode-safety.cjs"
BASE_SUMMARY="$(node "$C2" 2>&1)"

printf 'a\nb\nc\xe2\x80\xaed\n' > "$WORK2/lib/x.cjs"; git -C "$WORK2" add -A
expect "U12 code file (.cjs): raw U+202E on line 3 found" 1 "lib/x.cjs:3: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/lib/x.cjs"
printf 'a\xe2\x80\x8bb\n' > "$WORK2/run.sh"; git -C "$WORK2" add -A
expect "U13 shell file (.sh): raw U+200B found" 1 "run.sh:1: U+200B" node "$C2"
a1_fx_rm_tree "$WORK2/run.sh"
printf 'x\xe2\x81\xa6y\n' > "$WORK2/bin/stub"; git -C "$WORK2" add -A
expect "U14 extensionless file: raw U+2066 found" 1 "bin/stub:1: U+2066" node "$C2"
a1_fx_rm_tree "$WORK2/bin/stub"
# U15: a NUL file is binary: skipped, not counted, even with a planted character.
printf 'ab\x00\xe2\x80\xaecd\n' > "$WORK2/blob.dat"; git -C "$WORK2" add -A
out15="$(node "$C2" 2>&1)"; rc15=$?
if [[ $rc15 -eq 0 && "$out15" == "$BASE_SUMMARY" ]]; then ok "U15 NUL file is binary: skipped and not counted"; else ko "U15: rc=$rc15, output: $out15 (want: $BASE_SUMMARY)"; fi
a1_fx_rm_tree "$WORK2/blob.dat"
# U16: binary is decided by NUL, not by extension: a .png without NUL is scanned.
printf 'text\xe2\x80\xaehere\n' > "$WORK2/img.png"; git -C "$WORK2" add -A
expect "U16 .png without NUL byte is scanned" 1 "img.png:1: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/img.png"
# U17: invalid UTF-8 without NUL decodes to U+FFFD: no hit, no read error.
printf '\xff\xfe\n' > "$WORK2/bad-utf8.cjs"; git -C "$WORK2" add -A
out17="$(node "$C2" 2>&1)"; rc17=$?
if [[ $rc17 -eq 0 && "$out17" == *"0 hit(s)"* && "$out17" != *"cannot read"* ]]; then ok "U17 invalid UTF-8 is no hit and no read error"; else ko "U17: rc=$rc17, output: $out17"; fi
a1_fx_rm_tree "$WORK2/bad-utf8.cjs"
# U18: the finding definition is unchanged in code files: NBSP, U+2028/2029, fullwidth r and one U+FE0F are no findings.
printf 'a\xc2\xa0b \xe2\x80\xa8 \xe2\x80\xa9 \xef\xbd\x92 \xef\xb8\x8f\n' > "$WORK2/lib/lookalike.cjs"; git -C "$WORK2" add -A
expect "U18 non-listed characters in a code file are no findings" 0 "0 hit(s)" node "$C2"
a1_fx_rm_tree "$WORK2/lib/lookalike.cjs"
# U19: no suppression path: inline comment, ignore file and .gitattributes do not hide a finding, vendor dir is in scope.
printf 'x\xe2\x80\xaey // unicode-safety: ignore\n' > "$WORK2/_shared/vendor/v.cjs"
printf '_shared/vendor/v.cjs\n' > "$WORK2/.unicode-safety-ignore"
printf '_shared/vendor/v.cjs linguist-vendored unicode-safety=ignore\n' > "$WORK2/.gitattributes"
git -C "$WORK2" add -A
expect "U19 no suppression: vendored file with ignore markers still found" 1 "_shared/vendor/v.cjs:1: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/_shared/vendor/v.cjs"; a1_fx_rm_tree "$WORK2/.unicode-safety-ignore"; a1_fx_rm_tree "$WORK2/.gitattributes"
# U20: binary = NUL within the first 8000 bytes (git's rule): a NUL after byte 8000 in a code file does not hide a finding.
{ head -c 8100 /dev/zero | tr '\0' 'a'; printf '\nx\x00\xe2\x80\xaey\n'; } > "$WORK2/lib/late.cjs"; git -C "$WORK2" add -A
expect "U20 NUL after byte 8000 in a .cjs: finding still reported" 1 "lib/late.cjs:2: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/lib/late.cjs"
# U21: the five formerly scanned formats are always scanned: a NUL in line 3 of a .md does not hide line 4.
printf 'one\ntwo\nth\x00ree\nfo\xe2\x80\xaeur\n' > "$WORK2/note.md"; git -C "$WORK2" add -A
expect "U21 NUL in line 3 of a .md: line 4 finding reported" 1 "note.md:4: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/note.md"
# U22 (control): a NUL at byte 4 of a .cjs makes it binary: skipped, not counted. Counterpart of U15 for a code extension.
printf 'ab\x00\x01\xe2\x80\xaecd\n' > "$WORK2/lib/bin.cjs"; git -C "$WORK2" add -A
out22="$(node "$C2" 2>&1)"; rc22=$?
if [[ $rc22 -eq 0 && "$out22" == "$BASE_SUMMARY" ]]; then ok "U22 .cjs with NUL at byte 4 is binary: skipped and not counted"; else ko "U22: rc=$rc22, output: $out22 (want: $BASE_SUMMARY)"; fi
a1_fx_rm_tree "$WORK2/lib/bin.cjs"
# U23: the old-format rule is case-insensitive like the old filter: NOTE.MD with a NUL at byte 4 is still scanned.
printf 'ab\x00\x01\xe2\x80\xaecd\n' > "$WORK2/NOTE.MD"; git -C "$WORK2" add -A
expect "U23 NUL at byte 4 in NOTE.MD: still scanned, finding reported" 1 "NOTE.MD:1: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/NOTE.MD"
# U24: boundary: a NUL at index 8000 (the 8001st byte) is outside the first 8000 bytes: the file is scanned.
{ head -c 8000 /dev/zero | tr '\0' 'a'; printf '\x00\xe2\x80\xaey\n'; } > "$WORK2/lib/edge-out.cjs"; git -C "$WORK2" add -A
expect "U24 NUL at index 8000 is not binary: finding reported" 1 "lib/edge-out.cjs:1: U+202E" node "$C2"
a1_fx_rm_tree "$WORK2/lib/edge-out.cjs"
# U25 (control): boundary: a NUL at index 7999 (the 8000th byte) is inside the probe: binary, skipped, not counted.
{ head -c 7999 /dev/zero | tr '\0' 'a'; printf '\x00\xe2\x80\xaey\n'; } > "$WORK2/lib/edge-in.cjs"; git -C "$WORK2" add -A
out25="$(node "$C2" 2>&1)"; rc25=$?
if [[ $rc25 -eq 0 && "$out25" == "$BASE_SUMMARY" ]]; then ok "U25 NUL at index 7999 is binary: skipped and not counted"; else ko "U25: rc=$rc25, output: $out25 (want: $BASE_SUMMARY)"; fi
a1_fx_rm_tree "$WORK2/lib/edge-in.cjs"

echo "unicode-safety fixtures: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
