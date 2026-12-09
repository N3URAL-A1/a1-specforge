#!/usr/bin/env bash
# Fixture suite: a1-xprov, shard d — the parts listed in XP_SHARD_D of run-tests.sh (spec 041, the Oskar consent route; same harness, same checks).
# run-tests.sh runs the other parts; together they are the whole suite. See the "Shards" comment there.
. "$(cd "$(dirname "$0")/../lib" && pwd)/tmp.sh" || exit 2   # guard (lint entry rule); the shard itself runs in its own guarded root
bash "$(dirname "$0")/run-tests.sh" --shard d; exit $?
