#!/usr/bin/env bash
# Evidence cases E1-E27 and the SC-003 sweep for _shared/lib/pr-findings-evidence.cjs (FR-003). Sourced by run-tests.sh.
#
# Contract under test: checkBlockers({worktree, headSha, baseSha}, entries) returns NEW entry objects, each with
#   verification: "verified" | "unverified"   and   verification_reasons: string[]  ([] when verified).
# Reason order (fixed): file_missing, file_invalid, file_not_at_head, file_too_large (round 1: blob over 4 MiB), line_missing,
# line_out_of_range, evidence_missing, evidence_not_found, evidence_not_near_line, theoretical_blocker. A git failure throws an Error with code "git_failure",
# an argument of the wrong shape (sha not 40 lowercase hex, worktree not a string) code "bad_argument".
# Absent or null file/line count as absent (decision 1); evidence whose lines are all empty after normalisation gives
# evidence_not_found (decision 2). Oracle for line counts: `git show <sha>:<path>`, not the module under test.

EVM=pr-findings-evidence.cjs

# ev_lines <template with @ for the number> <n> <eol>: sets EV_OUT to n generated lines.
ev_lines() {
  local tpl="$1" n="$2" eol="$3" i line
  EV_OUT=""
  for ((i = 1; i <= n; i++)); do line="${tpl//@/$i}"; EV_OUT+="$line$eol"; done
}

# --- repo A: base commit, head commit (delete, rename, symlink, gitlink) ---------------------------------------------
fx_repo "$WORK/ev-a"
ev_lines "  value_@ = compute(@);" 120 $'\n'; fx_put "lib/a.cjs" "$EV_OUT"
ev_lines "del_line_@();" 10 $'\n'; fx_put "lib/del.cjs" "$EV_OUT"
ev_lines "old_line_@();" 10 $'\n'; fx_put "lib/old.cjs" "$EV_OUT"
ev_lines $'\t  step_@();  ' 30 $'\r\n'; fx_put "lib/crlf.cjs" "$EV_OUT"
ev_lines "dup_other_@();" 40 $'\n'
fx_put "lib/dup.cjs" "$(printf '%s' "$EV_OUT" | awk 'NR==5||NR==30{print "dup_marker();"; next} {print}')"$'\n'
fx_put "lib/blank.cjs" $'top\n\n\nbottom\n'
printf 'AAAA\000\377\376\nBBB\000\001\n\377\377\n' > "$WORK/ev-a/bin-data.tmp"
mkdir -p "$WORK/ev-a/bin" && mv "$WORK/ev-a/bin-data.tmp" "$WORK/ev-a/bin/data.bin" && fx_git add -- bin/data.bin
fx_put "package-lock.json" $'{\n  "packages": {\n    "node_modules/lodash": {\n      "version": "4.17.20",\n      "resolved": "x"\n    }\n  }\n}\n'
fx_put "lib/real.cjs" $'real();\n'
fx_put "lib/changed.cjs" $'one();\n'
fx_commit "base"
EV_BASE="$FX_SHA"
fx_rm "lib/del.cjs"
fx_mv "lib/old.cjs" "lib/renamed.cjs"
fx_symlink "lib/link.cjs" "real.cjs"
fx_submodule_entry "vendor/sub" "$EV_BASE"
fx_put "lib/changed.cjs" $'one();\ntwo();\n'
fx_commit "head"
EV_HEAD="$FX_SHA"
EV_WT="$FX_DIR"
EV_N="$(fx_git show "$EV_HEAD:lib/a.cjs" | wc -l | tr -d ' ')"
export EV_WT EV_HEAD EV_BASE EV_N

# --- repo B: the base branch moved on after the fork; the PR deletes a file --------------------------------------------
fx_repo "$WORK/ev-b"
ev_lines "fork_v1_line_@" 20 $'\n'; fx_put "lib/gone.cjs" "$EV_OUT"
fx_commit "fork point"
fx_git checkout -q -b feat
fx_rm "lib/gone.cjs"
fx_put "lib/other.cjs" $'other();\n'
fx_commit "pr head"
EV2_HEAD="$FX_SHA"
fx_git checkout -q main
ev_lines "adv_v2_line_@" 30 $'\n'; fx_put "lib/gone.cjs" "$EV_OUT"
fx_put "lib/adv-only.cjs" $'adv();\n'
fx_commit "base moved on"
EV2_BASE="$FX_SHA"
EV2_WT="$FX_DIR"
export EV2_WT EV2_HEAD EV2_BASE

EVPRE='const wt = process.env.EV_WT, head = process.env.EV_HEAD, base = process.env.EV_BASE;
const ctx2 = { worktree: process.env.EV2_WT, headSha: process.env.EV2_HEAD, baseSha: process.env.EV2_BASE };
const C = (entries, ctx) => m.checkBlockers(ctx || { worktree: wt, headSha: head, baseSha: base }, entries);
const R = (e, ctx) => C([e], ctx)[0].verification_reasons;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const E = (over) => Object.assign({ title: "t", file: "lib/a.cjs", line: 10, evidence: "value_10 = compute(10);" }, over);
const drop = (o, k) => { const c = Object.assign({}, o); delete c[k]; return c; };
const throwsCode = (fn) => { try { fn(); return "none"; } catch (e) { return e.code; } };'

echo "== E0: shape of the fixture repos (oracle: git itself)"
if [[ "$EV_N" == "120" ]] && ! fx_git diff --name-only "$EV_BASE" "$EV_HEAD" | grep -qx "lib/a.cjs"; then
  pass_case "E0 a.cjs has 120 lines and is outside the diff"
else
  fail_case "E0 fixture: EV_N=$EV_N"
fi

echo "== E1-E4: file field"
jscase "E1 no file, file null, a whole-PR BLOCKER without file and line: file_missing only" "$EVM" "$EVPRE"'
  return eq(R(drop(E({}), "file")), ["file_missing"]) && eq(R(E({ file: null })), ["file_missing"])
    && eq(R({ title: "whole PR" }), ["file_missing"]) && eq(R({ title: "w", file: null, line: null }), ["file_missing"])
    && C([{ title: "w" }])[0].verification === "unverified";'
jscase "E2 a path with .. segments is file_invalid" "$EVM" "$EVPRE"'
  return eq(R(E({ file: "../x" })), ["file_invalid"]) && eq(R(E({ file: "lib/../../x" })), ["file_invalid"]) && eq(R(E({ file: "lib/../a.cjs" })), ["file_invalid"]);'
jscase "E3 an absolute path is file_invalid" "$EVM" "$EVPRE"'
  return eq(R(E({ file: "/abs/x" })), ["file_invalid"]) && eq(R(E({ file: "/lib/a.cjs" })), ["file_invalid"]);'
jscase "E4 backslash, NUL, empty and dot-only paths are file_invalid" "$EVM" "$EVPRE"'
  return ["lib\\a.cjs", "lib/a" + String.fromCharCode(0) + ".cjs", "", ".", "./"].every((f) => eq(R(E({ file: f })), ["file_invalid"]));'
jscase "E4b the forms ./lib/a.cjs and lib//a.cjs are normalised and verified" "$EVM" "$EVPRE"'
  return eq(R(E({ file: "./lib/a.cjs" })), []) && eq(R(E({ file: "lib//a.cjs" })), []) && eq(R(E({ file: "lib/./a.cjs" })), []);'

echo "== E5: file at head"
jscase "E5 a file absent at head and base, or only a glob or pathspec lookalike, is file_not_at_head" "$EVM" "$EVPRE"'
  const nah = ["lib/nope.cjs", "lib/*.cjs", ":(top)lib/a.cjs", "-x", "--help", "lib/a.cj"];
  return nah.every((f) => eq(R(E({ file: f })), ["file_not_at_head"]));'

echo "== E6-E8: line and evidence presence"
jscase "E6 no line (absent or null) gives line_missing and the evidence is still looked up" "$EVM" "$EVPRE"'
  return eq(R(drop(E({}), "line")), ["line_missing"]) && eq(R(E({ line: null })), ["line_missing"])
    && eq(R(drop(E({ evidence: "invented();" }), "line")), ["line_missing", "evidence_not_found"]);'
jscase "E7 a line past the end (count+1, 300 of 120) is line_out_of_range; the last line is fine" "$EVM" "$EVPRE"'
  const n = Number(process.env.EV_N);
  return n === 120 && eq(R(E({ line: n + 1 })), ["line_out_of_range"]) && eq(R(E({ line: 300 })), ["line_out_of_range"])
    && eq(R(E({ line: n, evidence: "value_120 = compute(120);" })), [])
    && eq(R(E({ line: n + 1, evidence: "invented();" })), ["line_out_of_range", "evidence_not_found"]);'
jscase "E8 no evidence (absent or null) is evidence_missing" "$EVM" "$EVPRE"'
  return eq(R(drop(E({}), "evidence")), ["evidence_missing"]) && eq(R(E({ evidence: null })), ["evidence_missing"]);'

echo "== E9-E11: evidence match"
jscase "E9 invented evidence, a partial multi-line match and a case change are evidence_not_found" "$EVM" "$EVPRE"'
  return eq(R(E({ evidence: "totally_invented();" })), ["evidence_not_found"])
    && eq(R(E({ evidence: "value_10 = compute(10);\nvalue_99 = compute(11);" })), ["evidence_not_found"])
    && eq(R(E({ evidence: "VALUE_10 = compute(10);" })), ["evidence_not_found"]);'
jscase "E9b evidence whose lines are all empty after normalisation is evidence_not_found, also where the file has blank lines (decision 2)" "$EVM" "$EVPRE"'
  const b = (ev) => R({ title: "t", file: "lib/blank.cjs", line: 2, evidence: ev });
  return eq(b("   "), ["evidence_not_found"]) && eq(b("\n"), ["evidence_not_found"])
    && eq(b("\t \n  \n"), ["evidence_not_found"]) && eq(b(""), ["evidence_not_found"]) && eq(b("top\n\n"), []);'
jscase "E10 a quote starting 4 lines away (either direction) is evidence_not_near_line; the start line counts, not coverage" "$EVM" "$EVPRE"'
  const span = Array.from({ length: 7 }, (_, i) => "value_" + (6 + i) + " = compute(" + (6 + i) + ");").join("\n");
  return eq(R(E({ evidence: "value_14 = compute(14);" })), ["evidence_not_near_line"])
    && eq(R(E({ evidence: "value_6 = compute(6);" })), ["evidence_not_near_line"])
    && eq(R(E({ evidence: span })), ["evidence_not_near_line"]);'
jscase "E11 boundary: quotes starting at line-3 and line+3 are verified (single and multi line)" "$EVM" "$EVPRE"'
  const q = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => "value_" + (a + i) + " = compute(" + (a + i) + ");").join("\n");
  return eq(R(E({ evidence: q(7, 7) })), []) && eq(R(E({ evidence: q(13, 13) })), [])
    && eq(R(E({ evidence: q(7, 9) })), []) && eq(R(E({ evidence: q(13, 15) })), []) && eq(R(E({ line: 1, evidence: q(4, 4) })), []);'

echo "== E12-E13: several reasons, THEORETICAL"
jscase "E12 several reasons on one entry come in the fixed order" "$EVM" "$EVPRE"'
  return eq(R(E({ line: 300, evidence: "invented();", title: "[THEORETICAL] x" })), ["line_out_of_range", "evidence_not_found", "theoretical_blocker"])
    && eq(R({ title: "[THEORETICAL] x", file: "lib/a.cjs" }), ["line_missing", "evidence_missing", "theoretical_blocker"])
    && eq(R({ title: "[THEORETICAL] x" }), ["file_missing", "theoretical_blocker"])
    && eq(R(E({ file: "../x", title: "[THEORETICAL] x" })), ["file_invalid", "theoretical_blocker"])
    && eq(R(E({ file: "lib/nope.cjs", title: "[THEORETICAL] x" })), ["file_not_at_head", "theoretical_blocker"]);'
jscase "E13 a [THEORETICAL] title is theoretical_blocker even with a valid location; other titles are not" "$EVM" "$EVPRE"'
  const r = C([E({ title: "[THEORETICAL] race in x" }), E({ title: "Fix [THEORETICAL] later" }), E({ title: "theoretical but plain" })]);
  return eq(r[0].verification_reasons, ["theoretical_blocker"]) && r[0].verification === "unverified"
    && eq(r[1].verification_reasons, ["theoretical_blocker"]) && eq(r[2].verification_reasons, []);'

echo "== E14-E16: diff, deleted and renamed files"
jscase "E14 a BLOCKER in a file outside the diff is checked like any other and gets no extra reason" "$EVM" "$EVPRE"'
  return eq(R(E({})), []) && C([E({})])[0].verification === "verified";'
jscase "E15 a deleted file is checked against the merge-base blob, not the moved-on base blob" "$EVM" "$EVPRE"'
  const g = (over) => R(Object.assign({ title: "t", file: "lib/gone.cjs", line: 5, evidence: "fork_v1_line_5" }, over), ctx2);
  return eq(g({}), []) && eq(g({ evidence: "adv_v2_line_5" }), ["evidence_not_found"])
    && eq(g({ line: 25 }), ["line_out_of_range"]) && eq(g({ line: 8, evidence: "fork_v1_line_9" }), [])
    && eq(g({ line: 12 }), ["evidence_not_near_line"]);'
jscase "E15b a path absent at head that the PR did not delete (added on the base side after the fork, or never there) is file_not_at_head" "$EVM" "$EVPRE"'
  const g = (f) => R({ title: "t", file: f, line: 1, evidence: "adv();" }, ctx2);
  return eq(g("lib/adv-only.cjs"), ["file_not_at_head"]) && eq(g("lib/never.cjs"), ["file_not_at_head"]);'
jscase "E15c a file the PR deletes outright (repo A) is verified against its base blob" "$EVM" "$EVPRE"'
  return eq(R({ title: "t", file: "lib/del.cjs", line: 3, evidence: "del_line_3();" }), [])
    && eq(R({ title: "t", file: "lib/del.cjs", line: 11, evidence: "del_line_3();" }), ["line_out_of_range"]);'
jscase "E16 a renamed file cited by its old path is file_not_at_head; the new path is verified" "$EVM" "$EVPRE"'
  return eq(R({ title: "t", file: "lib/old.cjs", line: 3, evidence: "old_line_3();" }), ["file_not_at_head"])
    && eq(R({ title: "t", file: "lib/renamed.cjs", line: 3, evidence: "old_line_3();" }), []);'

echo "== E17-E18: evidence that occurs several times"
jscase "E17 verified when any occurrence starts within 3 lines, also when the first occurrence is far away" "$EVM" "$EVPRE"'
  const d = (line) => R({ title: "t", file: "lib/dup.cjs", line, evidence: "dup_marker();" });
  return eq(d(7), []) && eq(d(5), []) && eq(d(28), []) && eq(d(32), []) && eq(d(33), []);'
jscase "E18 not near any occurrence is evidence_not_near_line" "$EVM" "$EVPRE"'
  const d = (line) => R({ title: "t", file: "lib/dup.cjs", line, evidence: "dup_marker();" });
  return eq(d(15), ["evidence_not_near_line"]) && eq(d(9), ["evidence_not_near_line"]) && eq(d(34), ["evidence_not_near_line"]);'

echo "== E19-E22: tree entries, binary, lockfile"
jscase "E19 a symlink in the head tree and a directory are not blobs: file_not_at_head" "$EVM" "$EVPRE"'
  return eq(R({ title: "t", file: "lib/link.cjs", line: 1, evidence: "real();" }), ["file_not_at_head"])
    && eq(R({ title: "t", file: "lib", line: 1, evidence: "real();" }), ["file_not_at_head"]);'
jscase "E20 a submodule entry in the head tree is file_not_at_head" "$EVM" "$EVPRE"'
  return eq(R({ title: "t", file: "vendor/sub", line: 1, evidence: "x" }), ["file_not_at_head"]);'
jscase "E21 a binary blob: lines are raw bytes split on LF (3 lines), a quote does not match, nothing throws" "$EVM" "$EVPRE"'
  const b = (line, ev) => R({ title: "t", file: "bin/data.bin", line, evidence: ev });
  return eq(b(3, "hello"), ["evidence_not_found"]) && eq(b(4, "hello"), ["line_out_of_range", "evidence_not_found"]) && eq(b(1, "AAAA"), ["evidence_not_found"]);'
jscase "E22 a Samuel CVE BLOCKER with the lockfile line as evidence (other indentation) is verified" "$EVM" "$EVPRE"'
  return eq(R({ title: "CVE-2021-23337 lodash", file: "package-lock.json", line: 4, evidence: "\"version\": \"4.17.20\"," }), [])
    && eq(R({ title: "CVE", file: "package-lock.json", line: 4, evidence: "\"version\": \"4.17.21\"," }), ["evidence_not_found"]);'

echo "== E23-E27: result shape, immutability, failures"
jscase "E23 new objects, input untouched, order and count kept, every field kept, verification fields set" "$EVM" "$EVPRE"'
  const input = [E({ detail: "d", class: "c" }), E({ evidence: "invented();" })];
  const snap = JSON.stringify(input);
  const out = C(input);
  return JSON.stringify(input) === snap && out.length === 2 && out[0] !== input[0] && !("verification" in input[0])
    && out[0].verification === "verified" && eq(out[0].verification_reasons, []) && out[0].detail === "d" && out[0].class === "c"
    && out[1].verification === "unverified" && eq(out[1].verification_reasons, ["evidence_not_found"]) && eq(C([]), []);'
jscase "E24 200 entries over one file keep their order and each gets its own verdict" "$EVM" "$EVPRE"'
  const input = Array.from({ length: 200 }, (_, i) => E({ title: "t" + i, line: (i % 120) + 1, evidence: i % 2 ? "invented();" : "value_" + ((i % 120) + 1) + " = compute(" + ((i % 120) + 1) + ");" }));
  const out = C(input);
  return out.length === 200 && out.every((e, i) => e.title === "t" + i && e.verification === (i % 2 ? "unverified" : "verified"));'
jscase "E25 a git failure throws code git_failure: unknown head, unknown base (even for a file at head), not a repo, missing directory" "$EVM" "$EVPRE"'
  const a40 = "a".repeat(40);
  const run = (c) => throwsCode(() => m.checkBlockers(c, [E({})]));
  return run({ worktree: wt, headSha: a40, baseSha: base }) === "git_failure" && run({ worktree: wt, headSha: head, baseSha: a40 }) === "git_failure"
    && run({ worktree: process.env.EV_WT + "/..", headSha: head, baseSha: base }) === "git_failure"
    && run({ worktree: process.env.EV_WT + "/does-not-exist", headSha: head, baseSha: base }) === "git_failure"
    && run({ worktree: wt, headSha: head, baseSha: base }) === "none";'
jscase "E26 arguments of the wrong shape throw code bad_argument and never reach git (option-like sha, short sha, upper case, non-string worktree)" "$EVM" "$EVPRE"'
  const run = (c) => throwsCode(() => m.checkBlockers(c, [E({})]));
  return ["--help", head.slice(0, 12), head.toUpperCase(), head + "\n", ""].every((s) => run({ worktree: wt, headSha: s, baseSha: base }) === "bad_argument")
    && run({ worktree: wt, headSha: head, baseSha: "-x" }) === "bad_argument" && run({ worktree: 5, headSha: head, baseSha: base }) === "bad_argument";'
jscase "E27 a worktree-local redirect in the environment does not change the answer (GIT_DIR, GIT_LITERAL_PATHSPECS dropped)" "$EVM" "$EVPRE"'
  process.env.GIT_DIR = "/nonexistent-git-dir"; process.env.GIT_LITERAL_PATHSPECS = "0";
  const r = R(E({}));
  return eq(r, []);'

echo "== SC-003 sweep"
jscase "SC-003a 10 invented lines or quotes: every one is unverified" "$EVM" "$EVPRE"'
  const bad = [
    E({ line: 121 }), E({ line: 500 }), E({ line: 99999, evidence: "nope();" }),
    E({ evidence: "value_10 = compute(11);" }), E({ evidence: "value_10 = compute(10)" }), E({ evidence: "value_10 == compute(10);" }),
    E({ evidence: "value_10 = compute(10); // x" }), E({ evidence: "value_11 = compute(10);" }), E({ line: 50 }),
    E({ evidence: "value_10 = compute(10);\nvalue_12 = compute(12);" })
  ];
  const out = C(bad);
  return out.length === 10 && out.every((e) => e.verification === "unverified" && e.verification_reasons.length > 0);'
jscase "SC-003b 12 quotes within 3 lines with other indentation, CRLF, trailing spaces, inner runs: every one is verified" "$EVM" "$EVPRE"'
  const pads = ["", "    ", "\t", " ", "", "  \t ", ""];
  const offs = [-3, -2, -1, 0, 1, 2, 3];
  const a = offs.map((o, k) => E({ evidence: pads[k] + "value_" + (10 + o) + "   =  compute(" + (10 + o) + ");  " + (k % 2 ? "\r\n" : "") }));
  const c = (line, ev) => ({ title: "t", file: "lib/crlf.cjs", line, evidence: ev });
  const crlf = [c(10, "step_10();"), c(10, "\tstep_11();\r\n"), c(10, "step_12();   \r\nstep_13();"), c(12, "  step_9();\r\n  step_10();\r\n"), c(10, " \t step_13(); \t ")];
  const out = C(a.concat(crlf));
  return out.length === 12 && out.every((e) => e.verification === "verified" && e.verification_reasons.length === 0);'

echo "== E28-E30 (review round 1): blob size cap, [THEORETICAL] in any case"
# Repo C: one blob of exactly 4 MiB (2097152 lines "x") and one of 4 MiB + 2 bytes. The cap is 4 MiB: larger -> file_too_large.
fx_repo "$WORK/ev-c"
fx_put "small.txt" $'x\n'
fx_commit "c base"
EV3_BASE="$FX_SHA"
yes x | head -c 4194304 > "$FX_DIR/big-ok.txt"
yes x | head -c 4194306 > "$FX_DIR/big-over.txt"
fx_git add -- big-ok.txt big-over.txt
fx_commit "c head"
EV3_HEAD="$FX_SHA"
EV3_WT="$FX_DIR"
export EV3_WT EV3_HEAD EV3_BASE
jscase "E28 a blob of exactly 4 MiB is read; one byte pair more is file_too_large (unverified, no git failure, no further reasons)" "$EVM" "$EVPRE"'
  const c3 = { worktree: process.env.EV3_WT, headSha: process.env.EV3_HEAD, baseSha: process.env.EV3_BASE };
  const e = (file) => ({ title: "t", file, line: 1, evidence: "x" });
  return eq(R(e("big-ok.txt"), c3), []) && eq(R(e("big-over.txt"), c3), ["file_too_large"]) && eq(R(e("small.txt"), c3), []);'
jscase "E29 file_too_large keeps its place in the reason order (after file_not_at_head, before theoretical_blocker) and the verdict is unverified" "$EVM" "$EVPRE"'
  const c3 = { worktree: process.env.EV3_WT, headSha: process.env.EV3_HEAD, baseSha: process.env.EV3_BASE };
  const out = C([{ title: "[THEORETICAL] big", file: "big-over.txt", line: 1, evidence: "x" }], c3);
  return eq(out[0].verification_reasons, ["file_too_large", "theoretical_blocker"]) && out[0].verification === "unverified";'
jscase "E30 the [THEORETICAL] mark is matched in any case; a title without the full mark is not" "$EVM" "$EVPRE"'
  const t = (title) => R(E({ title }));
  return eq(t("[theoretical] x"), ["theoretical_blocker"]) && eq(t("[Theoretical] x"), ["theoretical_blocker"]) && eq(t("x [THEORETICAL]"), ["theoretical_blocker"])
    && eq(t("THEORETICAL x"), []) && eq(t("[THEORY] x"), []);'
jscase "E31 the result carries known fields only: reserved or unknown keys of the input entry are not copied" "$EVM" "$EVPRE"'
  const bad = JSON.parse("{\"title\":\"t\",\"file\":\"lib/a.cjs\",\"line\":10,\"evidence\":\"value_10 = compute(10);\",\"__proto__\":{\"p\":1},\"merged_from\":[1],\"source\":\"x\",\"zzz\":2}");
  const out = C([bad])[0];
  return Object.keys(out).join(",") === "title,file,line,evidence,verification,verification_reasons" && out.verification === "verified";'
