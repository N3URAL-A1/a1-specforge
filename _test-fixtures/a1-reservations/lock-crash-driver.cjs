'use strict';

// lock-crash-driver.cjs <locks.cjs> <dir> <parallel> <total workers> <iterations> <crash every nth worker> <deadline ms>
// Keeps <parallel> lock-crash-worker.cjs processes running until <total workers> have run. Every <nth> worker is a
// crashing holder (it exits while it holds the lock, at an iteration that depends on its number). Prints one JSON
// line: { completed, collisions, failed, counter, wedged, left, errors }. `wedged` is true when the deadline passed with
// workers still running; they are then stopped by pid (only this driver's own children).

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const [locksPath, dir, parallelRaw, totalRaw, iterationsRaw, crashEveryRaw, deadlineRaw] = process.argv.slice(2);
const parallel = Number(parallelRaw);
const total = Number(totalRaw);
const iterations = Number(iterationsRaw);
const crashEvery = Number(crashEveryRaw);
const SPIN_MS = 1;
const worker = path.join(__dirname, 'lock-crash-worker.cjs');

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'counter'), '0');

const ERROR_CHARS = 300;
const state = { started: 0, completed: 0, collisions: 0, failed: 0, wedged: false, finished: false, errors: [] };
const running = new Set();

function finish() {
  if (state.finished) return;
  state.finished = true;
  clearTimeout(timer);
  const left = fs.readdirSync(dir).filter((n) => n.includes('.steal.') || n.includes('.new.') || n === 'in-critical-section');
  const counter = Number(fs.readFileSync(path.join(dir, 'counter'), 'utf8'));
  console.log(JSON.stringify({ completed: state.completed, collisions: state.collisions, failed: state.failed, counter, wedged: state.wedged, left, errors: state.errors }));
}

function onExit(child, out, err, code) {
  running.delete(child);
  let last = null;
  try { last = JSON.parse(out.trim().split('\n').pop()); } catch (_e) { last = null; }
  if (code !== 0 || last === null) {
    state.failed += 1;
    state.errors.push(`exit ${code}: ${err.trim().slice(0, ERROR_CHARS)}`);
  }
  if (last !== null) { state.completed += last.done; state.collisions += last.collisions; }
  if (state.wedged) { if (running.size === 0) finish(); return; }
  fill();
  if (state.started >= total && running.size === 0) finish();
}

function fill() {
  while (running.size < parallel && state.started < total) {
    state.started += 1;
    const n = state.started;
    const crashAt = crashEvery > 0 && n % crashEvery === 0 ? n % iterations : -1;
    const child = spawn(process.execPath, [worker, locksPath, dir, String(iterations), String(crashAt), String(SPIN_MS)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { err += String(d); });
    // 'close', not 'exit': the worker's last line must have arrived before it is read
    child.on('close', (code) => onExit(child, out, err, code));
    running.add(child);
  }
}

const timer = setTimeout(() => {
  state.wedged = true;
  if (running.size === 0) { finish(); return; }
  for (const child of running) child.kill('SIGKILL');
}, Number(deadlineRaw));

fill();
