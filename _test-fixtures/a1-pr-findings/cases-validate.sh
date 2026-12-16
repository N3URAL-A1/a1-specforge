#!/usr/bin/env bash
# Validation cases V1-V14 (+ boundary cases) for _shared/lib/pr-findings-validate.cjs (FR-002). Sourced by run-tests.sh.
#
# Reason shape: {source, array, index, field, reason}. Order of reasons in one block: summary, then the arrays
# blocker, major, minor; inside an array by index; inside an entry by field order title, file, line, detail,
# evidence, class. Reasons: json_invalid, block_not_object, summary_not_string, array_missing, array_not_array,
# entry_not_object, title_invalid, file_not_string, line_not_positive_int, detail_not_string, evidence_not_string,
# evidence_lines_out_of_range, class_not_string, class_length_out_of_range, too_many_entries (round 1: more than 200 entries in an array).

VAL=pr-findings-validate.cjs
# JS prelude shared by the cases: ok-block builder and a one-reason probe.
VPRE='const B = (over) => Object.assign({ summary: "s", blocker: [], major: [], minor: [] }, over);
const V = (o, src) => m.validateBlock(src || "reinhard", o);
const only = (r, want) => r.ok === false && r.reasons.length === 1 && JSON.stringify(r.reasons[0]) === JSON.stringify(want);'

echo "== V1-V2: valid blocks"
jscase "V1 legacy block (no evidence/class, no summary) is valid and returned as an equal copy (allowlist, round 1)" "$VAL" "$VPRE"'
  const o = { blocker: [{ file: "a.cjs", line: 4, title: "t", detail: "d" }], major: [], minor: [{ title: "m" }] };
  const r = V(o); return r.ok === true && r.reasons.length === 0 && JSON.stringify(r.block) === JSON.stringify(o) && r.block !== o && r.block.blocker[0] !== o.blocker[0];'
jscase "V2 block with evidence and class is valid; text form goes through validateBlockText" "$VAL" "$VPRE"'
  const o = B({ blocker: [{ file: "a.cjs", line: 4, title: "t", evidence: "x = 1;\ny = 2;", class: "error handling" }] });
  const t = m.validateBlockText("samuel", JSON.stringify(o));
  return V(o).ok === true && t.ok === true && t.block.blocker[0].class === "error handling" && t.reasons.length === 0;'

echo "== V3-V7: one broken field gives one named reason"
jscase "V3 line 0 in blocker[1] gives the AC reason exactly" "$VAL" "$VPRE"'
  const r = V(B({ blocker: [{ title: "a", line: 3 }, { title: "b", line: 0 }] }));
  return only(r, { source: "reinhard", array: "blocker", index: 1, field: "line", reason: "line_not_positive_int" }) && r.block === null;'
jscase "V4 line must be a positive safe integer when present and not null (negative, float, string, unsafe); null counts as absent" "$VAL" "$VPRE"'
  const bad = [-1, 1.5, "7", Number.MAX_SAFE_INTEGER + 2, true];
  const good = [1, 41, Number.MAX_SAFE_INTEGER, null];
  return bad.every((l) => only(V(B({ major: [{ title: "t", line: l }] })), { source: "reinhard", array: "major", index: 0, field: "line", reason: "line_not_positive_int" }))
    && good.every((l) => V(B({ major: [{ title: "t", line: l }] })).ok === true);'
jscase "V5 title must be a non-empty string (missing, empty, number, null)" "$VAL" "$VPRE"'
  const w = (e) => only(V(B({ minor: [e] }), "samuel"), { source: "samuel", array: "minor", index: 0, field: "title", reason: "title_invalid" });
  return w({}) && w({ title: "" }) && w({ title: 5 }) && w({ title: null }) && V(B({ minor: [{ title: " x " }] })).ok === true;'
jscase "V6 file must be a string when present and not null; null counts as absent" "$VAL" "$VPRE"'
  const w = (f) => only(V(B({ blocker: [{ title: "t", file: f }] })), { source: "reinhard", array: "blocker", index: 0, field: "file", reason: "file_not_string" });
  return w(1) && w(false) && w(["a"]) && V(B({ blocker: [{ title: "t", file: null }] })).ok === true
    && V(B({ blocker: [{ title: "t", file: "" }] })).ok === true;'
jscase "V7 detail, evidence and class must be strings when present" "$VAL" "$VPRE"'
  const w = (field, reason, val) => only(V(B({ major: [{ title: "t", [field]: val }] })), { source: "reinhard", array: "major", index: 0, field, reason });
  return w("detail", "detail_not_string", 3) && w("evidence", "evidence_not_string", ["x"]) && w("class", "class_not_string", 9)
    && w("detail", "detail_not_string", null);'

echo "== V8-V11: structure and parsing"
jscase "V8 a missing array names the array" "$VAL" "$VPRE"'
  const o = B({}); delete o.major;
  return only(V(o), { source: "reinhard", array: "major", index: null, field: null, reason: "array_missing" });'
jscase "V9 an array that is not an array (object, string, null)" "$VAL" "$VPRE"'
  const w = (val) => only(V(B({ minor: val })), { source: "reinhard", array: "minor", index: null, field: null, reason: "array_not_array" });
  return w({}) && w("x") && w(null);'
jscase "V10 a non-object entry (string, null, array, number)" "$VAL" "$VPRE"'
  const w = (e) => only(V(B({ blocker: [e] })), { source: "reinhard", array: "blocker", index: 0, field: null, reason: "entry_not_object" });
  return w("x") && w(null) && w([1]) && w(3);'
jscase "V11 text that is not JSON gives json_invalid; a non-object top level gives block_not_object; summary must be a string" "$VAL" "$VPRE"'
  const j = m.validateBlockText("samuel", "not json {");
  const e = m.validateBlockText("reinhard", "");
  const a = m.validateBlockText("reinhard", "[]");
  const n = V(null);
  const s = V(B({ summary: 4 }));
  const jr = { source: "samuel", array: null, index: null, field: null, reason: "json_invalid" };
  return j.ok === false && JSON.stringify(j.reasons) === JSON.stringify([jr]) && j.block === null
    && e.ok === false && e.reasons[0].reason === "json_invalid"
    && a.ok === false && a.reasons[0].reason === "block_not_object" && n.ok === false && n.reasons[0].reason === "block_not_object"
    && only(s, { source: "reinhard", array: null, index: null, field: "summary", reason: "summary_not_string" });'

echo "== V12-V13: length limits"
jscase "V12 evidence: 1 and 20 lines valid, 21 lines and empty invalid, one trailing newline not counted" "$VAL" "$VPRE"'
  const lines = (n) => Array.from({ length: n }, (_, i) => "l" + i).join("\n");
  const ev = (t) => V(B({ blocker: [{ title: "t", evidence: t }] }));
  const bad = { source: "reinhard", array: "blocker", index: 0, field: "evidence", reason: "evidence_lines_out_of_range" };
  return ev(lines(1)).ok && ev(lines(20)).ok && ev(lines(20) + "\n").ok && ev(lines(20).replace(/\n/g, "\r\n")).ok
    && only(ev(lines(21)), bad) && only(ev(""), bad) && only(ev("\n"), bad) && only(ev(lines(20) + "\n\n"), bad);'
jscase "V13 class: 1 and 80 characters valid, empty and 81 invalid" "$VAL" "$VPRE"'
  const cl = (c) => V(B({ major: [{ title: "t", class: c }] }));
  const bad = { source: "reinhard", array: "major", index: 0, field: "class", reason: "class_length_out_of_range" };
  return cl("x").ok && cl("y".repeat(80)).ok && only(cl("y".repeat(81)), bad) && only(cl(""), bad);'

echo "== V14: every reason is listed, none stops the run"
jscase "V14 several reasons in one block: all listed, in the documented order, with the source" "$VAL" "$VPRE"'
  const o = { summary: 1, blocker: [{ title: "", line: 0 }, "x"], major: {}, minor: [{ title: "m", evidence: "", class: "" }] };
  const r = V(o, "samuel");
  const got = r.reasons.map((x) => [x.source, x.array, x.index, x.field, x.reason].map(String).join("|"));
  const want = [
    "samuel|null|null|summary|summary_not_string",
    "samuel|blocker|0|title|title_invalid",
    "samuel|blocker|0|line|line_not_positive_int",
    "samuel|blocker|1|null|entry_not_object",
    "samuel|major|null|null|array_not_array",
    "samuel|minor|0|evidence|evidence_lines_out_of_range",
    "samuel|minor|0|class|class_length_out_of_range"
  ];
  return r.ok === false && JSON.stringify(got) === JSON.stringify(want);'

echo "== V15: validation does not mutate its input"
jscase "V15 the input object is unchanged; a valid block comes back as an equal copy" "$VAL" "$VPRE"'
  const o = B({ blocker: [{ title: "t", line: 2, evidence: "a\r\nb\r\n" }] });
  const before = JSON.stringify(o);
  const r = V(o); const bad = V(B({ blocker: [{ title: "" }] }));
  return r.ok && r.block !== o && JSON.stringify(r.block) === before && JSON.stringify(o) === before && bad.block === null;'

echo "== V16: a whole-PR finding (file and line null or absent) is valid"
jscase "V16 file null and line null are absent values, other wrong types stay invalid, the block is returned untouched" "$VAL" "$VPRE"'
  const o = B({ blocker: [{ title: "t", file: null, line: null, detail: "whole PR" }] });
  const r = V(o);
  const bad = V(B({ blocker: [{ title: "t", file: null, line: "3" }] }));
  return r.ok === true && JSON.stringify(r.block) === JSON.stringify(o) && o.blocker[0].file === null && r.block.blocker[0].file === null
    && only(bad, { source: "reinhard", array: "blocker", index: 0, field: "line", reason: "line_not_positive_int" });'

echo "== V17-V19 (review round 1): allowlist copy, deep input, entry cap"
jscase "V17 only the known fields survive; reserved and unknown keys (__proto__, constructor, merged_from, verification, verification_reasons, source, severity, restored) are dropped from entries and the block" "$VAL" "$VPRE"'
  const text = "{\"summary\":\"s\",\"zzz\":1,\"blocker\":[{\"title\":\"t\",\"file\":\"a.cjs\",\"line\":3,\"detail\":\"d\",\"evidence\":\"e\",\"class\":\"c\",\"__proto__\":{\"p\":1},\"constructor\":\"x\",\"merged_from\":[1],\"verification\":\"verified\",\"verification_reasons\":[],\"source\":\"samuel\",\"severity\":\"minor\",\"restored\":true,\"zzz\":{\"k\":1}}],\"major\":[{\"title\":\"m\",\"severity\":\"blocker\"}],\"minor\":[]}";
  const r = m.validateBlockText("reinhard", text);
  const keys = (o) => Object.keys(o).join(",");
  return r.ok === true && keys(r.block) === "summary,blocker,major,minor"
    && keys(r.block.blocker[0]) === "title,file,line,detail,evidence,class" && keys(r.block.major[0]) === "title"
    && Object.getPrototypeOf(r.block.blocker[0]) === Object.prototype && r.block.blocker[0].p === undefined;'
jscase "V18 a 200000-deep unknown field is dropped: the block validates and survives JSON.stringify (no RangeError)" "$VAL" "$VPRE"'
  const n = 200000;
  const text = "{\"summary\":\"s\",\"blocker\":[{\"title\":\"t\",\"zzz\":" + "[".repeat(n) + "]".repeat(n) + "}],\"major\":[],\"minor\":[]}";
  const r = m.validateBlockText("reinhard", text);
  return r.ok === true && JSON.stringify(r.block).length < 200;'
jscase "V19 more than 200 entries in one array is one too_many_entries reason (no per-entry reasons); 200 are fine; the cap is per array" "$VAL" "$VPRE"'
  const many = (n, bad) => Array.from({ length: n }, () => (bad ? { title: "" } : { title: "t" }));
  const r = V(B({ minor: many(201, true) }));
  const want = { source: "reinhard", array: "minor", index: null, field: null, reason: "too_many_entries" };
  return only(r, want) && V(B({ minor: many(200) })).ok === true && V(B({ blocker: many(200), major: many(200), minor: many(200) })).ok === true
    && only(V(B({ blocker: many(201) }), "samuel"), Object.assign({}, want, { source: "samuel", array: "blocker" }));'
