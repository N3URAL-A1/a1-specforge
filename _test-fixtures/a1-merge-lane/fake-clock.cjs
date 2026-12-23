'use strict';
// Preloaded into a child CLI process with NODE_OPTIONS=--require <this file> (suite a1-merge-lane, Wave 6):
// every `new Date()` and `Date.now()` answers A1_FAKE_NOW (an ISO timestamp), so two runs of the real product CLI on two "days"
// are reproducible byte for byte. Not a check file (the runner globs *-checks.cjs only).

const RealDate = Date;
const fixed = new RealDate(process.env.A1_FAKE_NOW || '').getTime();

if (Number.isNaN(fixed)) {
  process.stderr.write('fake-clock: A1_FAKE_NOW is not a valid timestamp\n');
  process.exit(97);
}

class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(fixed);
    else super(...args);
  }

  static now() { return fixed; }
}

global.Date = FakeDate;
