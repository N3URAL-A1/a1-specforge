# Hook runtime (fail-open) and counter log

`_shared/lib/hook-runtime.cjs` is the shared runtime for Claude Code hooks that must never get in the way of a
session. A hook built on it reads the hook payload from stdin, hands it to a handler, prints at most one advisory
line and always exits 0. The first user is the opt-in context-pressure Stop hook (spec 056). The runtime requires
only the node built-ins `fs` and `path`: no network, no child process.

## Runtime API

```js
const { runHook } = require('../_shared/lib/hook-runtime.cjs');
runHook({ id: 'context-pressure', handle: async (payload) => ({ systemMessage: 'one short line' }) });
```

`runHook({ id, handle, budgetMs = 1000, maxInputBytes = 2 * 1024 * 1024 })`

- `id`: the registered hook id (lower case letters, digits and `-`). It names the hook in the log and in the disable list.
- `handle(payload)`: sync or async. `payload` is the parsed hook JSON, a plain object whose `hook_event_name` is a string.
- `budgetMs`: the time budget of the whole run. `maxInputBytes`: the stdin cap in bytes.
- Handler result: `{ systemMessage?: string, measure?: { bucket, tokens, window, window_source }, skipped?: true }`.
  `skipped: true` ends the run as `skipped_event`. A `systemMessage` that is a string of at most 300 characters without any
  control character (line breaks included) is printed. `measure` only feeds the log. Every other key is ignored and never written.

Exports for tests and docs: `runHook`, `LOG_KEYS`, `OUTCOMES`, `ERROR_CLASSES`, `EVENTS`, `errorClassOf(err)`, `writeLogLine(fields, env)`.

## Fail-open contract

- The process exits 0 on every path: bad or oversized input, a throwing or rejecting handler, a handler that never
  settles, a synchronous overrun, a closed or broken stdout, SIGTERM, SIGPIPE, SIGHUP, SIGINT, a failing log. SIGKILL cannot be handled.
- Stdout is empty or exactly one line `{"systemMessage":"<text>"}` plus LF. The runtime has no code path that writes
  `decision`, `continue`, `stopReason`, `hookSpecificOutput` or any other key.
- Stdin is read asynchronously under the byte cap. More than the cap: the handler is not called (`input_too_large`).
  Empty input, invalid JSON, a non-object or a missing or non-string `hook_event_name`: the handler is not called (`bad_input`).
- A watchdog ends the run when the budget is spent, also when stdin never closes (`timeout`). After the handler returns,
  the runtime compares the elapsed time with the budget: a synchronous overrun prints nothing (`timeout`).
  The watchdog is an event-loop timer: it cannot preempt synchronous code. A synchronous filesystem stall (the transcript
  read, the log write on a hung mount) is bounded only by the outer `timeout` of Claude Code (5 seconds in the snippet
  below), not by the 1 second budget. On an outer timeout the shell is stopped; the node child can keep running until
  its own watchdog ends it.
- A handler error ends the run with outcome `error` and one error class of the table below, never the message. A thrown
  value that throws again when it is inspected (a getter or a Proxy trap) counts as `other`. The final exit 0 also runs
  when the output or log step throws.
- Stderr stays empty for every failure after `runHook` has started. A failing stdout write (EPIPE, EBADF) is swallowed
  and the run still logs one line. Startup failures before `runHook` (a missing module, a syntax error, an unknown node
  flag) print their message, with source line and absolute path, to stderr. The `|| exit 0` of the snippet hides only the
  exit code, not stderr.
- A `systemMessage` with a zero-width or direction character (U+200B-U+200F, U+2028-U+202E, U+2066-U+2069, U+FEFF) or an
  unpaired surrogate is refused like a control character: nothing is printed, outcome `error`, class `range`.

## Log schema

At most one JSON line per run is appended to the hook log. Every value is typed or an enum; a value that fails its check is
written as `null`, and no other key is ever written. The log holds counters only: no prompt, transcript text, path, cwd,
session id, tool input or error message.

| Key | Value |
|---|---|
| `v` | schema version, the integer 1 |
| `ts` | time of the run, ISO 8601 UTC |
| `hook` | the registered hook id |
| `event` | one of SessionStart, SessionEnd, UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest, Notification, Stop, SubagentStart, SubagentStop, PreCompact, else `other` (also for every run that ends before the payload is parsed) |
| `outcome` | `advised`, `silent`, `skipped_event`, `disabled`, `bad_input`, `input_too_large`, `timeout`, `error` |
| `bucket` | `ok`, `warn`, `high`, `unknown` or null |
| `tokens` | non-negative integer or null |
| `window` | positive integer or null |
| `window_source` | `payload`, `inferred` or null |
| `duration_ms` | non-negative integer, run time in milliseconds |
| `error_class` | one of `ENOENT`, `EACCES`, `EISDIR`, `ELOOP`, `EMFILE`, `json` (SyntaxError), `range` (RangeError or an invalid message), `other`, or null |

Log file:

- Default `~/.a1-hooks/hook-log.jsonl`, only when `$HOME` is set and absolute. There is no fallback to the account home.
- The directory is created with mode 0700, the file with 0600, and the file is opened with O_APPEND and without following a
  symlink. One write per line, each line below 4 KiB.
- An existing directory or file that is a symlink, has wider modes, or belongs to another user is not written to and not
  changed. A log file with more than one hard link is refused as well (an append would change the other name too). A
  symlink in a parent component of the log directory is not detected.
- At 1 MiB the file is renamed to `hook-log.jsonl.1` (an older `.1` is replaced) before the next append: one rotation, no deletion.
  Concurrent runs may lose a line in a rotation race; none blocks.
- Every log failure (no permission, full disk, read-only HOME, a directory in place of the file) is swallowed. It never changes the
  exit code or stdout.

## Registered hook ids

| Id | Entry | Event |
|---|---|---|
| `context-pressure` | `hooks/context-pressure-hook.cjs` (opt-in, not registered in `hooks/hooks.json`) | Stop |

## Environment variables

| Variable | Effect |
|---|---|
| `A1_HOOKS_DISABLED` | Comma list of hook ids. Each item is trimmed and compared exactly and case-sensitively with the id. A listed hook ends at once with outcome `disabled`, before stdin is read. |
| `A1_HOOK_LOG` | The exact value `off` writes no log. |
| `A1_HOOK_LOG_DIR` | Absolute directory for the log instead of `~/.a1-hooks` (used by tests). A relative or empty value is ignored. |

## Opt-in activation

The hook is never registered by the plugin. To switch it on, add this entry to the `hooks.Stop` list of your own
`~/.claude/settings.json`. Replace the placeholder with the absolute path of your a1-specforge clone (not the versioned plugin cache).
The `|| exit 0` and the 5 second timeout keep a broken install from ever blocking a stop.
`--disable-sigusr1` needs Node 22.14 or newer.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node --disable-sigusr1 /ABSOLUTE/PATH/TO/a1-specforge/hooks/context-pressure-hook.cjs || exit 0",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

Signals, measured on Node 24:

- `--disable-sigusr1`: without it, a SIGUSR1 sent to the hook process starts the Node inspector on `127.0.0.1:9229`.
  With it, no inspector starts and SIGUSR1 is ignored (measured: the process kept running to its end). The flag exists
  from Node 22.14. An older Node refuses to start with the flag (bad option, exit 9): the hook then never runs,
  `|| exit 0` hides the exit code, and Node's error text still reaches stderr. On such a Node, remove the flag.
- SIGQUIT is not handled by the runtime and ends the process by signal. The shell of the command absorbs it: `|| exit 0`
  turns the signal status into exit 0. SIGKILL cannot be handled at all.
- A signal sent to the shell instead of the node process is not covered by this runtime.

## Deactivation

Remove the entry from your `~/.claude/settings.json`, or keep it and set `A1_HOOKS_DISABLED=context-pressure` in the environment
of Claude Code. Set `A1_HOOK_LOG=off` to keep the hook but stop the log.
