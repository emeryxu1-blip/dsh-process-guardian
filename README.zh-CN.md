# DSH Process Guardian

[English](README.md)

这是一个用于 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的 Cordis 插件，用于拦截常见的、由模型误判产生的 DSH 主进程终止操作。

## 根因

触发本插件开发的事故并不是 DSH 自动“恢复旧状态”。当时有两个互相独立的根任务在同一个工作区执行相反目标，并持续覆盖同一批文件。一个模型发现文件被另一任务改回后，误判 DSH 服务在恢复旧文件，定位到 `dsh web` 的 PID，并执行了：

```bash
kill <dsh-host-pid>
```

Bash 工具本身是该 DSH 进程的子进程，因此这条命令会终止宿主、打断所有任务，并使工具结果无法正常持久化。命令和界面中的描述均由模型生成，不是 DSH 内置的清理逻辑。

## 保护方式

插件启动时记录 DSH 宿主 PID、父 PID、进程组、命令行和进程名。桌面版会额外保护拥有 Host 生命周期的 Electron 父进程，并通过可选的 WebServer 服务读取系统实际分配的端口；CLI Web 仍识别 `--port`，缺省时使用 `3080`。在 `bash`、`pwsh` 或 `terminal_send` 命令执行前，通过不可被后续监听器覆盖的 `tools.guard()` 拦截以下风险：

- 直接 `kill` DSH PID；
- `kill $PPID` 或以负 PGID 终止 DSH 进程组；
- 能匹配 DSH 的 `pkill`、`killall`；
- `pgrep`/`lsof` 配合 `xargs kill`；
- 带有明确 DSH PID 的 Node、Python、PowerShell 或 `taskkill` 调用。

`kill -0 <dsh-host-pid>` 这类只探测进程是否存在的操作仍然允许；终止无关的本地开发服务器 PID 也仍然允许。

## 安装

**0.2.1** 取消了旧版清单中的 DSH 0.3 版本上限。新版 DSH 可能跳过已安装的 0.2.0，请在使用的每个 profile 中更新一次。DSH 0.1.x 用户请继续使用插件 v0.1.1。

清单接受 DSH 0.2.2-rc.3 及以上版本。已使用 0.2.2-rc.3 和 0.4.0-rc.2 的工具执行管线做模拟测试。后续版本仍需提供不可被覆盖的 `tools.guard()` 接口。如果注册失败，插件无法提供保护。升级 DSH 后请在插件页面确认运行状态。

### 桌面版

先启动一次[官方桌面版](https://www.deepseek.com/harness/)，让应用初始化其专用 profile，再完全退出（关闭窗口仅会隐藏应用）。然后通过桌面版自带命令安装；macOS 示例：

```bash
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add github:emeryxu1-blip/dsh-process-guardian#v0.2.1
```

从“应用程序”重新打开 **DeepSeek Harness**，插件会随应用启动，无需终端启动 DSH。之后可在应用的插件页面管理。若已通过 **Manage dsh Command…** 注册桌面版命令，也可在应用完全退出时执行 `dsh plugin --profile desktop add github:emeryxu1-blip/dsh-process-guardian#v0.2.1`。npm 安装的 DSH 命令不能管理桌面版 profile。

检查或卸载时，使用同一自带命令执行 `plugin --profile desktop list` 或 `plugin --profile desktop remove dsh-process-guardian`，然后重新打开应用。

### CLI Web

```bash
dsh plugin --profile web add github:emeryxu1-blip/dsh-process-guardian#v0.2.1
dsh --profile web --dump-config
```

安装后重启 Web，使保护在新任务开始前生效。卸载命令为 `dsh plugin --profile web remove dsh-process-guardian`。桌面版与 Web 的插件激活配置互相独立。

## 配置

| 配置项 | 默认值 | 作用 |
|---|---:|---|
| `protectProcessGroup` | `true` | 防止通过负 PGID 向已发现的 DSH 进程组发送信号。 |
| `protectTerminalSend` | `true` | 检查提交到持久终端的命令。 |
| `additionalProtectedPids` | `[]` | 在本次 DSH 生命周期内额外保护的固定 PID。 |
| `additionalProtectedPorts` | `[]` | 在动态 `lsof`/`xargs kill` 中额外保护的端口。 |
| `additionalProcessNames` | `[]` | 额外保护的进程名或选择器。 |

插件会自动识别 Host PID 和桌面父进程 PID。每次检查受保护的命令时，它都会读取 WebServer 的当前端口，支持稍后完成监听或切换端口。即使没有 WebServer 或系统提示词扩展，PID 检查仍然生效。如果受保护工具的参数格式无法识别，插件会拒绝该调用。

## 边界

本插件解决“DSH 误杀自身”的直接路径，但不会自动仲裁多个根任务对同一工作区的所有权。不要让目标冲突的任务同时修改同一个 checkout；应使用不同 worktree，或先停止其中一个任务。

这是一层静态命令保护，不是操作系统级安全沙箱。隐藏在不透明脚本、package script、编码载荷、原生程序或多次终端输入中的信号仍可能绕过检查。恶意代码隔离应使用独立系统用户、容器、虚拟机或 syscall 策略。详见 [SECURITY.md](SECURITY.md)。

## 开发

```bash
pnpm install
pnpm test
```

测试涵盖 Cordis 服务加载与卸载、桌面父进程、动态端口和 0.2.2-rc.3 原生工具执行管线。即使前置策略显式允许，被拒绝的 Bash 测试工具也不会执行。

`test/pipeline.test.mjs` 也在桌面版 0.4.0-rc.2 的[工具执行管线](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.2/packages/core/tools/src/pipeline.ts)中通过测试。该测试使用虚构 PID 和模拟监听器，只检查是否允许派发，不调用真实 Shell 或打开会话。

## License

MIT
