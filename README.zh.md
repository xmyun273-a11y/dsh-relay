# dsh-relay

把任意本地进程的消息投递进 DeepSeek Harness 会话——**一秒内生效，不需要 bot token，也不需要服务器。**

[English](README.md)

---

## 它补的是哪个缺口

DSH 的会话只会在三种情况下开启新一轮：用户消息、系统事件、工具返回。而后台进程——构建、监听器、另一个编码 agent——产出的是 **stdout**，那是日志，不是事件。没有人叫醒会话，事情就不会发生。

常见做法是走聊天软件（飞书 / Telegram / Discord）。那能用，但需要一个账号、一个 bot token，常常还要一条隧道。

这个插件走最短的路：**一个文件夹**。任何能写文件的东西，都能叫醒一个会话。

```
你的进程                  dsh-relay                      DSH 会话
    │                         │                              │
    ├─ 写 task.json ─────────▶ fs.watch（毫秒级）              │
    │                         ├─ 读取 + 校验                   │
    │                         ├─ sessionController.prompt ───▶ 新一轮开始
    │                         └─ 改名为 .done                  │
```

不联网、不要账号、不加运行时。

## 安装

```sh
dsh plugin --profile <你的profile> add github:<owner>/dsh-relay
```

或在 Plugins 页面点 **Add plugin**，粘贴仓库地址。装完重启 DSH。

## 配置

插件包本身是空配置，**不指定目标就不会投递任何东西**。在你的 profile 的 `cordis.patch.yml` 里加：

```yaml
- id: dsh-relay
  name: dsh-relay
  config:
    queueDir: 'D:\relay-queue'          # 默认 ~/.dsh-relay/queue
    targetTitle: '我的工作会话'           # 匹配标题包含该字符串的会话
    # targetSessionId: 'session-...'    # 或者钉死一个会话
    prefix: '[relay]'
```

`targetTitle` 和 `targetSessionId` 必须给一个。

## 使用

往队列目录写一个 JSON：

```json
{ "id": "build-42", "text": "构建完成了，请看一下 diff。" }
```

PowerShell：

```powershell
$job = @{ id = "build-42"; text = "构建完成了" } | ConvertTo-Json -Compress
Set-Content -Path 'D:\relay-queue\build-42.json' -Value $job -Encoding UTF8
```

Bash：

```bash
printf '{"id":"build-42","text":"构建完成了"}' > /tmp/relay-queue/build-42.json
```

约一秒内，目标会话开始新一轮推理。

### 文件去向

| 之后 | 含义 |
|---|---|
| `task.json.done` | 已投递 |
| `task.json.error` | 解析失败 / 找不到会话 / 投递失败 |

**不会自动重试**。失败的文件留成 `.error`，避免死循环。

## 投递原理

`fs.watch` 监听队列目录，400 毫秒去抖，然后调用界面按回车时走的同一个入口：

```js
const message = { sessionId, requestId, content: [{ type: 'text', text }] }
await ctx.sessionController.prompt(message, signal)
```

日志写在 `<queueDir>/../logs/relay.log`，**故意放在被监听目录之外**。

## 限制

- **一次投放 = 一条用户消息 = 一次模型推理。** 它是"转交任务"的工具，不是日志管道。`npm install | relay` 这种用法既贵也不对路。
- **按标题匹配，改名就失效。** 需要稳定就钉 `targetSessionId`。
- **依赖 Host 内部接口**（`sessionController.prompt`、`session.list`），这不是 DSH 公开 API。DSH 升级可能把它弄坏；插件有版本，但不承诺追每个 release。
- **实验性，不承诺支持。** 全部代码只有一个文件，约 200 行，可以直接读。

## 状态

在 Windows 上针对 DeepSeek Harness `0.2.2-rc.5` 编写并实测。

## 许可

MIT
