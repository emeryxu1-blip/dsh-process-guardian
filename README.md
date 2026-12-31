# DSH Process Guardian

[中文说明](README.zh-CN.md)

A Cordis plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) that guards against accidental, model-authored termination of the DSH host process running the task.

## Why this exists

The incident that motivated this plugin was not an automatic DSH “stale state restore.” Two independent root tasks were editing the same workspace toward opposing goals. One model saw the other task's writes, misdiagnosed DSH itself as the writer, found the `dsh web` PID, and issued the equivalent of:

```bash
kill <dsh-host-pid>
```

Because the Bash tool is a child of that DSH process, the signal stopped the host, interrupted every hosted task, and prevented the tool result from being recorded normally.

The command and its UI description were model-authored Bash arguments. DSH's Bash source explicitly places deployment policy at `tools/pre-execute`, while DSH's current tool runtime provides a monotonic `tools.guard()` stage whose denials cannot be force-allowed by a later listener. This plugin installs that guard and adds a matching instruction when the prompt service supports it.

Relevant upstream contracts:

- [`ToolGuard` is monotonic](https://github.com/deepseek-ai/deepseek-harness/blob/b150a551b8d465e31e418e1b2eaf5e79bbb7d28e/packages/core/tools/src/index.ts#L704-L711)
- [`ToolRuntime.guard()` registration](https://github.com/deepseek-ai/deepseek-harness/blob/b150a551b8d465e31e418e1b2eaf5e79bbb7d28e/packages/core/tools/src/index.ts#L1101-L1115)
- [Bash policy belongs before execution](https://github.com/deepseek-ai/deepseek-harness/blob/b150a551b8d465e31e418e1b2eaf5e79bbb7d28e/packages/shell/tool-bash/src/index.ts#L1-L7)
- [The DSH file sandbox does not express process/syscall restrictions](https://github.com/deepseek-ai/deepseek-harness/blob/b150a551b8d465e31e418e1b2eaf5e79bbb7d28e/packages/sandbox/sandbox/README.md)

## What it blocks

The plugin captures the host PID, parent PID, process group, command line, and executable names at startup. On Desktop it also protects the Electron parent, whose exit shuts down the Host, and reads the actual OS-assigned port from the optional WebServer service. CLI Web profiles retain `--port` detection and the default `3080` fallback. Before a `bash`, `pwsh`, or submitted `terminal_send` command runs, it denies recognizable attempts such as:

```bash
kill <dsh-host-pid>
kill $PPID
kill -- -<dsh-process-group>
pkill -f 'dsh web'
killall node
pgrep -f dsh | xargs kill
lsof -ti :<dsh-web-port> | xargs kill
node -e 'process.kill(<dsh-host-pid>)'
```

Signal-zero probes such as `kill -0 <dsh-host-pid>` remain allowed, as do signals to unrelated application-server PIDs. For example, `kill <next-dev-pid>` and `pkill -P <dsh-host-pid> next` can still stop a DSH-owned development child without killing DSH itself.

Denied calls return an actionable model-visible error: inspect concurrent root tasks in the workspace or ask the user, and do not retry with another termination primitive.

## Install

Version **0.2.1** removes the DSH 0.3 ceiling that caused newer hosts to skip an installed copy of 0.2.0. Install the new version once in each profile you use. DSH 0.1.x users should retain plugin v0.1.1.

The manifest accepts DSH 0.2.2-rc.3 and later. Synthetic tests exercised the guard on 0.2.2-rc.3 and 0.4.0-rc.2. Future hosts still need the monotonic `tools.guard()` API. If registration fails, the plugin cannot provide protection. Check its status in **Plugins** after a host upgrade.

### Desktop

Launch [the official Desktop app](https://www.deepseek.com/harness/) once to initialize its managed profile, then fully quit it (closing the window only hides it). Use Desktop's bundled command to install the plugin; on macOS:

```bash
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add github:emeryxu1-blip/dsh-process-guardian#v0.2.1
```

Reopen **DeepSeek Harness** from Applications. The plugin now starts with the app; no terminal launch is needed. The app's Plugins page manages the installed plugin. If you register Desktop's command through **Manage dsh Command…**, the equivalent command is `dsh plugin --profile desktop add github:emeryxu1-blip/dsh-process-guardian#v0.2.1` while Desktop is quit. An npm-installed DSH command cannot manage Desktop's profile.

To inspect or remove the Desktop installation, use the same bundled command with `plugin --profile desktop list` or `plugin --profile desktop remove dsh-process-guardian`, then reopen Desktop.

### CLI Web

```bash
dsh plugin --profile web add github:emeryxu1-blip/dsh-process-guardian#v0.2.1
dsh --profile web --dump-config
```

Restart Web once after installation so the guard is active before new tasks. Remove it with `dsh plugin --profile web remove dsh-process-guardian`. Desktop and Web plugin activation are separate.

## Configuration

| Option | Default | Purpose |
|---|---:|---|
| `protectProcessGroup` | `true` | Protect the discovered DSH process group from negative-PGID signals. |
| `protectTerminalSend` | `true` | Inspect commands submitted through a persistent terminal. |
| `additionalProtectedPids` | `[]` | Extra fixed PIDs to protect for the lifetime of this DSH process. |
| `additionalProtectedPorts` | `[]` | Extra ports to protect in dynamic `lsof`/`xargs kill` selectors. |
| `additionalProcessNames` | `[]` | Extra executable or selector names treated as protected. |

The Host PID and Desktop parent PID are discovered automatically. When a WebServer is present, the guard checks its current port before each protected command, including after a late bind or port change. The PID checks continue without a WebServer or prompt section. A protected tool with an unrecognized argument format is denied until it can be inspected.

## Scope and limits

This plugin fixes the direct self-termination path. It does not serialize unrelated root tasks or decide which task owns a shared workspace. Avoid running opposing goals against the same checkout; use separate worktrees or stop one task first.

Static command inspection is not syscall isolation. Opaque scripts, package scripts, encoded commands, native binaries, or commands assembled across multiple terminal writes can hide a signal from the classifier. See [SECURITY.md](SECURITY.md) and use an OS/container boundary for hostile code.

## Development

```bash
pnpm install
pnpm test
```

The test suite includes the original direct-PID failure shape, process-group variants, name selectors, dynamic pipelines, embedded language APIs, signal-zero probes, unrelated development-server kills, terminal submissions, configuration validation, Cordis service availability and disposal, Desktop parent and dynamic-port protection, and the real 0.2.2-rc.3 native execution pipeline. An explicit pre-execute allow policy cannot override the guard. The denied Bash fixture body never runs.

The shared fixture in `test/pipeline.test.mjs` also runs with the Desktop 0.4.0-rc.2 libraries. It uses the public [tool execution pipeline](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.2/packages/core/tools/src/pipeline.ts) with synthetic process IDs and a mock listener. It stops at the dispatch decision without running a shell or opening a session.

## License

MIT
