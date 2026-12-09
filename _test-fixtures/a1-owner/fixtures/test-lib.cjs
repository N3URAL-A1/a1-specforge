'use strict';
// Tiny runner for the a1-owner node tests: t(name, fn) prints PASS/FAIL, done() sets the exit code.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
// Scratch roots live below the guarded suite root A1_FX_ROOT (spec 040 FR-021), never below a fixed path.
if (!process.env.A1_FX_ROOT) { console.error('FAIL  harness (a1-owner): A1_FX_ROOT is not set'); process.exit(2); }
process.env.TMPDIR = process.env.A1_FX_ROOT;
const { mkWork } = require(path.join(process.env.A1_REPO_ROOT, '_test-fixtures/lib/safe-tmp.cjs'));

let pass = 0;
let fail = 0;

function t(name, fn) {
  try { fn(); pass += 1; console.log(`PASS  ${name}`); } catch (e) { fail += 1; console.log(`FAIL  ${name}: ${e && e.message ? e.message : e}`); }
}

function done() {
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

/** A fresh state dir path below the sandbox (not created) with A1_OWNER_STATE_DIR pointing at it. */
function scene(label) {
  const work = mkWork(label);
  const dir = path.join(work, 'state');
  process.env.A1_OWNER_STATE_DIR = dir;
  return { work, dir };
}

const lib = (name) => require(path.join(process.env.A1_TREE, '_shared/lib', name));
const modeOf = (p) => fs.statSync(p).mode & 0o777;

/** The modules a fresh node process loads for `entry` (real require graph, via a Module._load hook). */
function requireGraph(entry) {
  const { execFileSync } = require('child_process');
  const hook = "const M=require('module');const o=M._load;const seen=new Set();M._load=function(r,p,i){seen.add(r);return o.apply(this,arguments)};process.on('exit',()=>console.log(JSON.stringify([...seen])));require(process.argv[1]);";
  const out = execFileSync(process.execPath, ['-e', hook, entry], { env: { ...process.env }, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop());
}

module.exports = { assert, t, done, scene, lib, modeOf, requireGraph, fs, path, mkWork };
