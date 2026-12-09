'use strict';
// Preload (node --require) for the corpus rows of a store file of another uid: the process claims an effective uid one above
// its real one, so every file it created itself looks foreign-owned. (Changing an owner needs root; this keeps the real
// CLI and the real store check in the loop.)
const real = process.geteuid;
process.geteuid = () => real.call(process) + 1;
