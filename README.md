# dsh-relay

Deliver messages from any local process into a DeepSeek Harness session — **in under a second, with no bot token and no server.**

[中文说明](README.zh.md)

---

## The gap this fills

A DSH session only starts a new turn when something arrives as a user message, a system event, or a tool result. A background process — a build, a watcher, another coding agent — produces **stdout**, which is a log, not an event. Nothing wakes the session, so nothing happens.

The usual fix is to bridge through a chat app (Feishu / Telegram / Discord). That works, but it needs an account, a bot token, and often a tunnel.

This plugin takes the shortest path: **a folder**. Any process that can write a file can wake a session.

```
your process              dsh-relay                    DSH session
    │                         │                            │
    ├─ write task.json ──────▶ fs.watch (ms)               │
    │                         ├─ read + validate           │
    │                         ├─ sessionController.prompt ─▶ new turn starts
    │                         └─ rename to .done           │
```

No network, no accounts, no extra runtime.

## Install

```sh
dsh plugin --profile <your-profile> add github:<owner>/dsh-relay
```

Or from the Plugins page: **Add plugin** → paste the repository URL.

Restart DSH after installing.

## Configure

The bundle ships with an empty config, so nothing is delivered until you choose a target. Add this to your profile's `cordis.patch.yml`:

```yaml
- id: dsh-relay
  name: dsh-relay
  config:
    queueDir: 'D:\relay-queue'          # default: ~/.dsh-relay/queue
    targetTitle: 'my worker'            # match any session whose title contains this
    # targetSessionId: 'session-...'    # or pin one exact session
    prefix: '[relay]'
```

Exactly one of `targetTitle` or `targetSessionId` is required.

## Use

Write a JSON file into the queue directory:

```json
{ "id": "build-42", "text": "The build finished. Please review the diff." }
```

PowerShell:

```powershell
$job = @{ id = "build-42"; text = "The build finished." } | ConvertTo-Json -Compress
Set-Content -Path 'D:\relay-queue\build-42.json' -Value $job -Encoding UTF8
```

Bash:

```bash
printf '{"id":"build-42","text":"The build finished."}' > /tmp/relay-queue/build-42.json
```

The session starts a new turn within about a second.

### Files

| After | Meaning |
|---|---|
| `task.json.done` | delivered |
| `task.json.error` | could not parse, could not resolve the session, or delivery failed |

Nothing is retried automatically. Failed files stay as `.error` so a loop cannot spin.

## How delivery works

`fs.watch` on the queue directory, a 400 ms debounce, then the same entry point the Web UI uses when you press Enter:

```js
const message = { sessionId, requestId, content: [{ type: 'text', text }] }
await ctx.sessionController.prompt(message, signal)
```

The plugin writes its own log to `<queueDir>/../logs/relay.log`, deliberately outside the watched directory.

## Limitations

- **One drop = one user message = one model turn.** Relay tasks, not log streams. A `npm install | relay` pipe would be expensive and is the wrong shape.
- **Title matching breaks on rename.** Pin `targetSessionId` if the session title changes.
- **This uses a Host-internal interface** (`sessionController.prompt`, `session.list`). It is not a public DSH API. A DSH upgrade can break it; the plugin is versioned but not guaranteed to track every release.
- **Experimental.** No support commitment. Read the source — it is one file, about 200 lines.

## Status

Written and tested against DeepSeek Harness `0.2.2-rc.5` on Windows.

## License

MIT
