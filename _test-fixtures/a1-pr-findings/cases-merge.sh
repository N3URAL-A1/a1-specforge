#!/usr/bin/env bash
# Merge cases M1-M23, SC-001 and the SC-004 no-loss sweep for _shared/lib/pr-findings-merge.cjs (FR-008, FR-009).
# Sourced by run-tests.sh.
#
# Contract under test: mergeBlocks(reinhard, samuelOrNull) -> {blocker, major, minor, merged_count}. Entries may carry the
# Wave 2 annotation (verification, verification_reasons); the merge is pure and never mutates its input.
#   - Reinhard is the outer loop (blocker, major, minor, then index); each takes the FIRST unmerged Samuel entry of the same
#     order that matches. Merging happens only between the two sources, never inside one.
#   - Match: both carry a file that normalises (normalizePath) to the same path, and (equal line, or both a non-blank
#     evidence equal after normalisation), unless both carry a non-blank class and the classes differ after trim+lower-case.
#     Entries without a file, or with an invalid path, never merge.
#   - A merged finding sits once in the array of the stricter severity (Reinhard's on a tie); top fields come from that entry;
#     source "reinhard+samuel"; merged_from = [reinhard original, samuel original], each with source and severity
#     ("blocker"|"major"|"minor") plus every original field. A merged BLOCKER is verified when a BLOCKER contributor is
#     verified, else unverified with the union of the BLOCKER contributors' reasons; MAJOR/MINOR results carry no verification.
# Every recorded merge run of this file (inputs and result) is replayed through assert_no_loss at the end (SC-004).

MGM=pr-findings-merge.cjs
MG_REC="$WORK/merge-rec"
mkdir -p "$MG_REC"
export MG_REC

# JS prelude: M runs mergeBlocks and records input and result for the SC-004 replay; K flattens a result.
MPRE='const fs = require("fs");
let seq = 0;
const blk = (b, mj, mn) => ({ summary: "s", blocker: b || [], major: mj || [], minor: mn || [] });
const M = (r, s) => {
  const out = m.mergeBlocks(r, s === undefined ? null : s);
  const dir = process.env.MG_REC;
  if (dir) {
    const id = process.pid + "-" + (seq++);
    fs.writeFileSync(dir + "/" + id + ".r.json", JSON.stringify(r));
    if (s) fs.writeFileSync(dir + "/" + id + ".s.json", JSON.stringify(s));
    fs.writeFileSync(dir + "/" + id + ".out.json", JSON.stringify(out));
  }
  return out;
};
const all = (o) => [].concat(o.blocker, o.major, o.minor);
const titles = (a) => a.map((e) => e.title);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const R = (over) => Object.assign({ title: "R", file: "lib/a.cjs", line: 42 }, over);
const S = (over) => Object.assign({ title: "S", file: "lib/a.cjs", line: 42 }, over);'

echo "== M1-M9: match rules"
jscase "M1 same file and same line merge into one entry (merged_count 1)" "$MGM" "$MPRE"'
  const o = M(blk([R()]), blk([], [S()]));
  return all(o).length === 1 && o.merged_count === 1 && o.blocker.length === 1
    && M(blk([R()]), blk([S({ file: "lib/b.cjs" })])).merged_count === 0
    && all(M(blk([R()]), blk([S({ line: 43 })]))).length === 2;'
jscase "M2 lines 41/43 with the same quote merge; lines apart without a quote, or with different quotes, do not" "$MGM" "$MPRE"'
  const q = "return x;";
  const yes = M(blk([R({ line: 41, evidence: q })]), blk([S({ line: 43, evidence: q })]));
  const noQuote = M(blk([R({ line: 41 })]), blk([S({ line: 43 })]));
  const other = M(blk([R({ line: 41, evidence: q })]), blk([S({ line: 43, evidence: "return y;" })]));
  const oneSide = M(blk([R({ line: 41, evidence: q })]), blk([S({ line: 43 })]));
  return yes.merged_count === 1 && all(yes).length === 1 && noQuote.merged_count === 0 && other.merged_count === 0 && oneSide.merged_count === 0;'
jscase "M3 the quote is compared after normalisation (indentation, CRLF, whitespace runs, multi line)" "$MGM" "$MPRE"'
  const a = M(blk([R({ line: 10, evidence: "    if (a  &&   b) {\r\n\t  go();\r\n" })]), blk([S({ line: 50, evidence: "if (a && b) {\ngo();" })]));
  const b = M(blk([R({ line: 10, evidence: "if (a && b) {\ngo();" })]), blk([S({ line: 50, evidence: "if (a && b) {\ngo(); " })]));
  const c = M(blk([R({ line: 10, evidence: "if (a && b) {\ngo();" })]), blk([S({ line: 50, evidence: "if (a && b) {" })]));
  return a.merged_count === 1 && b.merged_count === 1 && c.merged_count === 0;'
jscase "M4 same line but different classes stay two entries (also with equal quote); the AC case" "$MGM" "$MPRE"'
  const a = M(blk([R({ class: "error handling" })]), blk([S({ class: "injection" })]));
  const b = M(blk([R({ class: "a", line: 1, evidence: "q();" })]), blk([S({ class: "b", line: 9, evidence: "q();" })]));
  return a.merged_count === 0 && all(a).length === 2 && a.blocker.length === 2 && b.merged_count === 0 && all(b).length === 2;'
jscase "M5 same line with a class on one side only, or a blank class, still merges" "$MGM" "$MPRE"'
  const a = M(blk([R({ class: "error handling" })]), blk([S()]));
  const b = M(blk([R()]), blk([S({ class: "injection" })]));
  const c = M(blk([R({ class: "error handling" })]), blk([S({ class: "   " })]));
  const d = M(blk([R({ class: "" })]), blk([S({ class: "injection" })]));
  return [a, b, c, d].every((o) => o.merged_count === 1 && all(o).length === 1);'
jscase "M6 classes equal after trim and lower-case merge" "$MGM" "$MPRE"'
  const o = M(blk([R({ class: "Error Handling " })]), blk([S({ class: "  error handling" })]));
  const p = M(blk([R({ class: "Error Handling" })]), blk([S({ class: "error  handling" })]));
  return o.merged_count === 1 && p.merged_count === 0;'
jscase "M7 entries without a file never merge (absent, null, empty), not even with equal line or quote" "$MGM" "$MPRE"'
  const nf = (e) => Object.assign({ title: e, line: 42, evidence: "q();" });
  const a = M(blk([nf("R")]), blk([nf("S")]));
  const b = M(blk([R({ file: null })]), blk([S({ file: null })]));
  const c = M(blk([R({ file: "" })]), blk([S({ file: "" })]));
  const d = M(blk([R({ file: null })]), blk([S()]));
  return [a, b, c, d].every((o) => o.merged_count === 0 && all(o).length === 2);'
jscase "M7b entries without a line and without a quote never merge on null equals null" "$MGM" "$MPRE"'
  const a = M(blk([{ title: "R", file: "lib/a.cjs" }]), blk([{ title: "S", file: "lib/a.cjs" }]));
  const b = M(blk([R({ line: null })]), blk([S({ line: null })]));
  const c = M(blk([R({ line: null, evidence: "  " })]), blk([S({ line: null, evidence: "\n" })]));
  const d = M(blk([R({ line: 3, evidence: "   " })]), blk([S({ line: 9, evidence: "\t" })]));
  const e = M(blk([R({ line: 3, evidence: " \n " })]), blk([S({ line: 9, evidence: "\t\n" })]));
  return [a, b, c, d, e].every((o) => o.merged_count === 0 && all(o).length === 2);'
jscase "M8 invalid paths (.., absolute, backslash, NUL) never merge, even when written identically on both sides" "$MGM" "$MPRE"'
  const bad = ["../x.cjs", "lib/../a.cjs", "/abs/x.cjs", "lib\\a.cjs", "lib/a" + String.fromCharCode(0) + ".cjs"];
  return bad.every((p) => {
    const o = M(blk([R({ file: p })]), blk([S({ file: p })]));
    return o.merged_count === 0 && all(o).length === 2;
  });'
jscase "M9 path forms ./lib/a.cjs and lib//a.cjs normalise and merge" "$MGM" "$MPRE"'
  const a = M(blk([R({ file: "./lib/a.cjs" })]), blk([S({ file: "lib//a.cjs" })]));
  const b = M(blk([R({ file: "lib/a.cjs", line: 41 })]), blk([S({ file: "./lib/a.cjs", line: 43 })]));
  const c = M(blk([R({ file: "lib/a.cjs", line: 41, evidence: "x;" })]), blk([S({ file: "./lib//a.cjs", line: 43, evidence: "x;" })]));
  return a.merged_count === 1 && b.merged_count === 0 && c.merged_count === 1;'

echo "== M10-M12: sources, first match, once"
jscase "M10 never two entries of the same source: equal entries inside one block stay two (with and without Samuel)" "$MGM" "$MPRE"'
  const rr = blk([R({ title: "R1" }), R({ title: "R2" })]);
  const alone = M(rr, null);
  const withS = M(rr, blk([S({ file: "lib/other.cjs" })]));
  const ss = M(blk([R({ file: "lib/x.cjs" })]), blk([S({ title: "S1" }), S({ title: "S2" })]));
  return alone.merged_count === 0 && all(alone).length === 2 && withS.merged_count === 0 && all(withS).length === 3
    && ss.merged_count === 0 && all(ss).length === 3;'
jscase "M11 first match in array order (blocker, major, minor; then index) wins" "$MGM" "$MPRE"'
  const inMajor = M(blk([R()]), blk([], [S({ title: "S1" }), S({ title: "S2" })]));
  const acrossArrays = M(blk([R()]), blk([S({ title: "SB" })], [S({ title: "SM" })]));
  const reverse = M(blk([R()]), blk([], [S({ title: "SM" })], [S({ title: "SN" })]));
  const first = (o, left) => o.blocker[0].merged_from[1].title === left && all(o).length === 2;
  return first(inMajor, "S1") && first(acrossArrays, "SB") && first(reverse, "SM");'
jscase "M12 each entry merges at most once (two Reinhard entries, one Samuel entry; and the mirror)" "$MGM" "$MPRE"'
  const a = M(blk([R({ title: "R1" }), R({ title: "R2" })]), blk([S()]));
  const b = M(blk([R()]), blk([S({ title: "S1" }), S({ title: "S2" })]));
  return a.merged_count === 1 && all(a).length === 2 && a.blocker[0].merged_from[0].title === "R1"
    && eq(titles(a.blocker), ["R1", "R2"]) && b.merged_count === 1 && all(b).length === 2;'

echo "== M13-M18: placement and fields"
jscase "M13 the stricter severity wins: Samuel BLOCKER over Reinhard MINOR, top fields from Samuel" "$MGM" "$MPRE"'
  const o = M(blk([], [], [R({ title: "Rm", detail: "rd", evidence: "x;", class: "c" })]),
    blk([S({ title: "Sb", file: "./lib/a.cjs", detail: "sd", evidence: " x; ", class: "C" })]));
  const e = o.blocker[0];
  return all(o).length === 1 && o.minor.length === 0 && o.major.length === 0 && e.title === "Sb" && e.detail === "sd"
    && e.file === "./lib/a.cjs" && e.evidence === " x; " && e.class === "C" && e.source === "reinhard+samuel" && o.merged_count === 1;'
jscase "M13b severity order BLOCKER > MAJOR > MINOR in all six pairings" "$MGM" "$MPRE"'
  const lvl = ["blocker", "major", "minor"];
  const mk = (sev, t) => (sev === 0 ? blk([R({ title: t })]) : sev === 1 ? blk([], [R({ title: t })]) : blk([], [], [R({ title: t })]));
  const ms = (sev, t) => { const b = mk(sev, t); return Object.assign({}, b, { blocker: b.blocker.map((e) => S({ title: t })), major: b.major.map((e) => S({ title: t })), minor: b.minor.map((e) => S({ title: t })) }); };
  let ok = true;
  for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) {
    const o = M(mk(r, "R"), ms(s, "S"));
    const want = lvl[Math.min(r, s)];
    ok = ok && o.merged_count === 1 && o[want].length === 1 && all(o).length === 1 && o[want][0].title === (s < r ? "S" : "R");
  }
  return ok;'
jscase "M14 equal severity: top fields from Reinhard (title, detail, line, file spelling)" "$MGM" "$MPRE"'
  const o = M(blk([], [R({ title: "Rm", detail: "rd", line: 41, evidence: "x;", file: "lib/a.cjs" })]),
    blk([], [S({ title: "Sm", detail: "sd", line: 43, evidence: "x;", file: "./lib/a.cjs" })]));
  const e = o.major[0];
  return o.merged_count === 1 && all(o).length === 1 && e.title === "Rm" && e.detail === "rd" && e.line === 41 && e.file === "lib/a.cjs";'
jscase "M15 merged_from keeps both originals (Reinhard first) with source, severity and every field incl. verification" "$MGM" "$MPRE"'
  const r = R({ title: "Rb", detail: "rd", evidence: "x;", class: "c", verification: "unverified", verification_reasons: ["line_missing"] });
  const s = S({ title: "Sm", detail: "sd", line: 42, verification: undefined });
  const o = M(blk([r]), blk([], [s]));
  const mf = o.blocker[0].merged_from;
  const want0 = Object.assign({}, r, { source: "reinhard", severity: "blocker" });
  const want1 = Object.assign({}, s, { source: "samuel", severity: "major" });
  return mf.length === 2 && eq(mf[0], want0) && eq(mf[1], JSON.parse(JSON.stringify(want1)))
    && o.blocker[0].merged_from[0] !== r && !("merged_from" in mf[0]) && !("merged_from" in mf[1]) && o.merged_count === 1;'
jscase "M16 a merged BLOCKER is verified when one BLOCKER contributor is verified (no reasons left); a MAJOR contributor does not count" "$MGM" "$MPRE"'
  const uv = (r) => ({ verification: "unverified", verification_reasons: r });
  const v = { verification: "verified", verification_reasons: [] };
  const a = M(blk([R(uv(["line_missing"]))]), blk([S(v)]));
  const b = M(blk([R(v)]), blk([S(uv(["evidence_not_found"]))]));
  const c = M(blk([R(uv(["line_missing"]))]), blk([], [S(v)]));
  const ea = a.blocker[0], eb = b.blocker[0], ec = c.blocker[0];
  return ea.verification === "verified" && !("verification_reasons" in ea) && eb.verification === "verified" && !("verification_reasons" in eb)
    && ec.verification === "unverified" && eq(ec.verification_reasons, ["line_missing"]);'
jscase "M17 both BLOCKER contributors unverified: unverified, union of reasons without duplicates, in order" "$MGM" "$MPRE"'
  const a = M(blk([R({ verification: "unverified", verification_reasons: ["line_missing", "evidence_missing"] })]),
    blk([S({ verification: "unverified", verification_reasons: ["evidence_missing", "file_not_at_head"] })]));
  const e = a.blocker[0];
  return e.verification === "unverified" && eq(e.verification_reasons, ["line_missing", "evidence_missing", "file_not_at_head"])
    && eq(e.merged_from[0].verification_reasons, ["line_missing", "evidence_missing"]);'
jscase "M18 MAJOR/MINOR results carry no verification field, merged or not (stray ones are not copied up)" "$MGM" "$MPRE"'
  const stray = { verification: "verified", verification_reasons: [] };
  const o = M(blk([], [R(stray), R({ title: "R2", file: "lib/z.cjs" })], [R({ title: "R3", file: "lib/y.cjs", ["verification"]: "unverified" })]),
    blk([], [S(stray)], [S({ title: "S4", file: "lib/w.cjs" })]));
  const top = all(o);
  return o.major.length === 2 && o.minor.length === 2 && o.merged_count === 1
    && top.every((e) => !("verification" in e) && !("verification_reasons" in e));'
jscase "M18b a BLOCKER without annotation stays without annotation; unmerged BLOCKER keeps its own verification fields" "$MGM" "$MPRE"'
  const a = M(blk([R()]), blk([S()]));
  const b = M(blk([R({ file: "lib/q.cjs", verification: "unverified", verification_reasons: ["file_not_at_head"] })]), blk([S()]));
  return !("verification" in a.blocker[0]) && b.blocker[0].verification === "unverified" && eq(b.blocker[0].verification_reasons, ["file_not_at_head"]);'

echo "== M19-M23: source tags, absent Samuel, purity, edge inputs"
jscase "M19 every unmerged entry is tagged with its source; Samuel null returns Reinhard tagged, merged_count 0" "$MGM" "$MPRE"'
  const a = M(blk([R({ title: "R1" })], [R({ title: "R2", file: "lib/b.cjs" })], [R({ title: "R3", file: "lib/c.cjs" })]), null);
  const b = M(blk([R({ title: "R1" })]), blk([S({ title: "S1", file: "lib/z.cjs" })], [S({ title: "S2", file: "lib/y.cjs" })]));
  return a.merged_count === 0 && all(a).length === 3 && all(a).every((e) => e.source === "reinhard")
    && eq(Object.keys(a).sort(), ["blocker", "major", "merged_count", "minor"])
    && eq(b.blocker.map((e) => e.source), ["reinhard", "samuel"]) && b.major[0].source === "samuel";'
jscase "M19b output order: Reinhard entries first (blocker, major, minor order), then unmerged Samuel entries" "$MGM" "$MPRE"'
  const o = M(blk([R({ title: "R1" }), R({ title: "R2", file: "b.cjs" })], [R({ title: "R3", file: "c.cjs" })]),
    blk([S({ title: "S1", file: "z.cjs" }), S({ title: "S2", file: "b.cjs" })]));
  return eq(titles(o.blocker), ["R1", "R2", "S1"]) && o.merged_count === 1 && o.blocker[1].merged_from[1].title === "S2" && eq(titles(o.major), ["R3"]);'
jscase "M20 pure: frozen inputs are not mutated and the result shares no entry or array with them" "$MGM" "$MPRE"'
  const deep = (o) => { Object.freeze(o); Object.values(o).forEach((v) => { if (v && typeof v === "object") deep(v); }); return o; };
  const r = deep(blk([R({ verification: "unverified", verification_reasons: ["line_missing"] })], [], [R({ title: "Rn", file: "n.cjs" })]));
  const s = deep(blk([], [S({ verification: undefined })], [S({ title: "Sn", file: "n.cjs", line: 1 })]));
  const before = JSON.stringify([r, s]);
  const o = M(r, s);
  const objs = (root, acc) => { if (root && typeof root === "object") { acc.add(root); Object.values(root).forEach((v) => objs(v, acc)); } return acc; };
  const inIds = objs([r, s], new Set());
  const shared = [...objs(o, new Set())].filter((x) => inIds.has(x));
  return JSON.stringify([r, s]) === before && shared.length === 0;'

jscase "M21 missing arrays and extra top-level fields in a block are tolerated (the result has the three arrays)" "$MGM" "$MPRE"'
  const o = M({ summary: "x", blocker: [R()] }, { major: [S()] });
  return o.merged_count === 1 && o.major.length === 0 && o.minor.length === 0 && o.blocker.length === 1;'
jscase "M22 two different issues on one line stay two entries when their classes differ; same issue one line apart with a quote merges" "$MGM" "$MPRE"'
  const diff = M(blk([R({ class: "sql" })]), blk([S({ class: "xss" })]));
  const apart = M(blk([R({ line: 7, evidence: "db.run(q);" })]), blk([S({ line: 8, evidence: "db.run(q);" })]));
  return diff.merged_count === 0 && all(diff).length === 2 && apart.merged_count === 1 && all(apart).length === 1;'
jscase "M23 a Samuel entry whose only match is merged already does not merge again, a later Reinhard entry stays alone" "$MGM" "$MPRE"'
  const o = M(blk([R({ title: "R1", line: 5 }), R({ title: "R2", line: 6, evidence: "q();" }), R({ title: "R3", line: 9, evidence: "q();" })]),
    blk([S({ title: "S1", line: 5, evidence: "q();" })]));
  return o.merged_count === 1 && all(o).length === 3 && o.blocker[0].title === "R1" && o.blocker[0].merged_from[1].title === "S1";'

echo "== M24 (review round 1): the merge copies known fields only"
jscase "M24 unknown and reserved keys of an input entry (extra, severity, merged_from, __proto__) reach neither a single entry nor merged_from; restored is a known field and is kept" "$MGM" "$MPRE"'
  const dirty = (o) => Object.assign(JSON.parse("{\"__proto__\":{\"p\":1}}"), { extra: { k: [1] }, severity: "minor", merged_from: [7], constructor: "c" }, o);
  const single = M(blk([dirty(R({ title: "Only R", file: "r.cjs", restored: true }))], [dirty(R({ title: "Maj", file: "m.cjs" }))]), blk([dirty(S({ title: "Only S", file: "s.cjs" }))]));
  const merged = M(blk([dirty(R())]), blk([], [dirty(S({ title: "Sm" }))]));
  const keys = (e) => Object.keys(e).join(",");
  const mf = merged.blocker[0].merged_from;
  return keys(single.blocker[0]) === "title,file,line,restored,source" && single.blocker[0].restored === true
    && keys(single.major[0]) === "title,file,line,source" && keys(single.blocker[1]) === "title,file,line,source"
    && keys(merged.blocker[0]) === "title,file,line,source,merged_from" && keys(mf[0]) === "title,file,line,source,severity" && keys(mf[1]) === "title,file,line,source,severity"
    && Object.getPrototypeOf(single.blocker[0]) === Object.prototype;'

echo "== SC-001: Reinhard BLOCKER and Samuel MAJOR at the same file:line"
jscase "SC-001 exactly 1 entry in blocker, source reinhard+samuel, both titles in merged_from, merged_count 1, inputs untouched" "$MGM" "$MPRE"'
  const r = blk([{ file: "lib/a.cjs", line: 42, title: "Reinhard title", detail: "rd" }]);
  const s = blk([], [{ file: "lib/a.cjs", line: 42, title: "Samuel title", detail: "sd" }]);
  const o = M(r, s);
  const e = o.blocker[0];
  return o.blocker.length === 1 && o.major.length === 0 && o.minor.length === 0 && e.source === "reinhard+samuel" && e.title === "Reinhard title"
    && eq(titles(e.merged_from), ["Reinhard title", "Samuel title"]) && eq(e.merged_from.map((x) => x.severity), ["blocker", "major"])
    && o.merged_count === 1 && r.blocker.length === 1 && s.major.length === 1 && s.blocker.length === 0;'

echo "== SC-004: seeded sweep, 200 generated block pairs (no BLOCKER lost or downgraded, nothing invented, nothing merged twice)"
jscase "SC-004a 200 generated pairs: every group with a BLOCKER contributor is in blocker, entries are conserved, merges are cross-source only" "$MGM" "$MPRE"'
  let seed = 54033;
  const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const files = ["lib/a.cjs", "./lib/a.cjs", "lib//a.cjs", "lib/b.cjs", "../x.cjs", "/abs.cjs", null, undefined, ""];
  const lines = [1, 2, 3, 4, null, undefined];
  const classes = [undefined, undefined, "x", "y", " X ", ""];
  const evs = [undefined, undefined, "q1();", " q1(); ", "q2();", "   "];
  let bad = [];
  for (let i = 0; i < 200; i++) {
    const mkSide = (src) => {
      const side = blk();
      const n = Math.floor(rnd() * 5);
      for (let j = 0; j < n; j++) {
        const e = { title: src + i + "-" + j, file: pick(files), line: pick(lines), class: pick(classes), evidence: pick(evs) };
        Object.keys(e).forEach((k) => { if (e[k] === undefined) delete e[k]; });
        if (e.file === undefined || e.file === null) { if (rnd() < 0.5) delete e.file; }
        const sev = pick(["blocker", "blocker", "major", "minor"]);
        if (sev === "blocker") { e.verification = pick(["verified", "unverified"]); e.verification_reasons = e.verification === "verified" ? [] : ["line_missing"]; }
        side[sev].push(e);
      }
      return side;
    };
    const r = mkSide("R");
    const s = rnd() < 0.15 ? null : mkSide("S");
    const o = M(r, s);
    const nIn = all(r).length + (s ? all(s).length : 0);
    const nOut = all(o).length + o.merged_count;
    const topBlockerContrib = (e) => (e.merged_from ? e.merged_from : [e]).some((c) => (c.severity || "blocker") === "blocker");
    const major = o.major.concat(o.minor).some((e) => e.merged_from && e.merged_from.some((c) => c.severity === "blocker"));
    const inBlockerArr = o.blocker.every((e) => (e.merged_from ? e.merged_from.some((c) => c.severity === "blocker") : true));
    const sameSource = all(o).some((e) => e.merged_from && (e.merged_from.length !== 2 || e.merged_from[0].source !== "reinhard" || e.merged_from[1].source !== "samuel"));
    if (nIn !== nOut || major || !inBlockerArr || sameSource || (!s && o.merged_count !== 0)) bad.push(i);
  }
  return bad.length === 0 ? true : "bad pairs: " + bad.join(",");'

echo "== SC-004b: every merge run recorded above is replayed through assert_no_loss (inputs vs written result)"
mg_runs=0
mg_lost=""
for mg_out in "$MG_REC"/*.out.json; do
  [[ -f "$mg_out" ]] || continue
  mg_base="${mg_out%.out.json}"
  mg_files=("$mg_base.r.json")
  [[ -f "$mg_base.s.json" ]] && mg_files+=("$mg_base.s.json")
  mg_runs=$((mg_runs + 1))
  assert_no_loss "$mg_out" "${mg_files[@]}" 2>/dev/null || mg_lost="$mg_lost $(basename "$mg_base")"
done
if [[ "$mg_runs" -ge 200 && -z "$mg_lost" ]]; then
  pass_case "SC-004b no BLOCKER lost or downgraded in $mg_runs recorded merge runs"
else
  fail_case "SC-004b recorded runs=$mg_runs (need >= 200), lost in:${mg_lost:- none}"
fi
