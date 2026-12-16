#!/usr/bin/env bash
# Normalisation cases N1-N16 for _shared/lib/pr-findings-norm.cjs (shared contract of the evidence check and the merge).
# Sourced by run-tests.sh.

NORM=pr-findings-norm.cjs

echo "== N1-N8: normalizePath"
jscase "N1 plain path unchanged" "$NORM" 'const r = m.normalizePath("lib/a.cjs"); return r.ok === true && r.path === "lib/a.cjs";'
jscase "N2 ./ prefix and // collapse" "$NORM" 'const a = m.normalizePath("./lib/a.cjs"), b = m.normalizePath("lib//a.cjs"), c = m.normalizePath("./lib/./a.cjs"); return a.ok && b.ok && c.ok && a.path === "lib/a.cjs" && b.path === "lib/a.cjs" && c.path === "lib/a.cjs";'
jscase "N3 .. segment refused (also in the middle)" "$NORM" 'return m.normalizePath("../x").ok === false && m.normalizePath("lib/../x").ok === false && m.normalizePath("a/b/..").ok === false;'
jscase "N4 absolute path refused" "$NORM" 'return m.normalizePath("/abs/x").ok === false;'
jscase "N5 backslash refused" "$NORM" 'return m.normalizePath("lib\\a.cjs").ok === false;'
jscase "N6 NUL refused" "$NORM" 'return m.normalizePath("lib/a\0.cjs").ok === false;'
jscase "N7 empty, dot-only and non-string refused" "$NORM" 'return [m.normalizePath(""), m.normalizePath("."), m.normalizePath("./"), m.normalizePath("//"), m.normalizePath(null), m.normalizePath(42), m.normalizePath(undefined)].every((r) => r.ok === false);'
jscase "N8 a name that merely contains dots is fine" "$NORM" 'const r = m.normalizePath("lib/..hidden/a..b.cjs"); return r.ok === true && r.path === "lib/..hidden/a..b.cjs";'

echo "== N9-N11: normalizeLine (trims BOTH ends, collapses inner runs)"
jscase "N9 leading and trailing whitespace trimmed" "$NORM" 'return m.normalizeLine("    const a = 1;   ") === "const a = 1;";'
jscase "N10 inner runs, tabs and no-break spaces collapse to one space" "$NORM" 'const nb = String.fromCharCode(160); return m.normalizeLine("a \t  b" + nb + nb + "c") === "a b c";'
jscase "N11 CR at the end is whitespace" "$NORM" 'return m.normalizeLine("x = 1;\r") === "x = 1;" && m.normalizeLine("") === "" && m.normalizeLine("   ") === "";'

echo "== N12-N15: evidenceLines and blobLines"
jscase "N12 evidence: CRLF to LF, one trailing newline dropped, lines normalised" "$NORM" 'const a = m.evidenceLines("  foo(1);\r\n\tbar(2);  \r\n"); return JSON.stringify(a) === JSON.stringify(["foo(1);", "bar(2);"]);'
jscase "N13 evidence: only ONE trailing newline is dropped; empty text has no lines" "$NORM" 'return m.evidenceLines("a\n\n").length === 2 && m.evidenceLines("").length === 0 && m.evidenceLines("\n").length === 0 && m.evidenceLines(null).length === 0;'
jscase "N14 blob: LF split, CR stripped, trailing newline gives no phantom line" "$NORM" 'const b = Buffer.from("  a;\r\nb;\r\n"); return JSON.stringify(m.blobLines(b)) === JSON.stringify(["a;", "b;"]) && m.blobLines(Buffer.from("x")).length === 1 && m.blobLines(Buffer.alloc(0)).length === 0 && m.blobLines(Buffer.from("x\n\n")).length === 2;'
jscase "N15 blob lines and evidence lines agree after indentation and CRLF differences" "$NORM" 'const blob = m.blobLines(Buffer.from("function f() {\r\n    if (x) {\r\n        return 1;\r\n    }\r\n}\r\n")); const ev = m.evidenceLines("if (x) {\n  return 1;\n}"); return JSON.stringify(blob.slice(1, 4)) === JSON.stringify(ev);'

echo "== N16: normalizeClass"
jscase "N16 class: trim plus lower-case; non-string gives empty" "$NORM" 'return m.normalizeClass("  Error Handling ") === "error handling" && m.normalizeClass(undefined) === "" && m.normalizeClass(7) === "";'
