# nano-agent

把**个人微信**或**飞书**的私聊消息桥接到本机 Agent（Pi、Claude Code、Codex），并在同一个聊天里回复。

[![npm](https://img.shields.io/npm/v/wechat-botagent)](https://www.npmjs.com/package/wechat-botagent)
[![node](https://img.shields.io/node/v/wechat-botagent)](https://www.npmjs.com/package/wechat-botagent)

> npm 包与可执行命令仍叫 `wechat-botagent`，0.3.0 起新增飞书支持。

## 目录

- [它做什么](#它做什么)
- [特性](#特性)
- [工作原理](#工作原理)
- [环境要求](#环境要求)
- [快速开始（微信）](#快速开始微信)
- [飞书 Bot](#飞书-bot)
- [选择后端](#选择后端)
- [会话与项目](#会话与项目)
- [命令参考](#命令参考)
- [配置参考](#配置参考)
- [数据与安全](#数据与安全)
- [已知限制](#已知限制)
- [常见问题](#常见问题)
- [仓库结构](#仓库结构)
- [开发与测试](#开发与测试)

## 它做什么

- 你在微信或飞书给机器人发一句话，本机执行一次 Agent，把结果发回同一个聊天。
- 一次只服务**一个已授权对象**：微信是扫码账号，飞书是绑定的 owner。其他发送者和所有群聊都会被忽略。
- 只处理纯文本私聊；不支持群聊、图片、文件、卡片，也不提供后台常驻服务或消息补发。
- 微信走 iLink 扫码授权；飞书走开放平台长连接，本机不需要公网地址或内网穿透。
- 这是个人微信接入，不是企业微信（WeCom）、公众号或群机器人 Webhook；飞书用的是自建应用的机器人能力，不是群自定义机器人 Webhook。

本项目的 CLI、扫码授权、会话续接和命令交互参考 `seatalk-botagent`；微信接入基于[腾讯 OpenClaw 微信插件](https://github.com/Tencent/openclaw-weixin)（`@tencent-weixin/openclaw-weixin` 2.4.10）公开实现中的 iLink 接口，不依赖 OpenClaw 运行时。

## 特性

| 能力 | 说明 |
| --- | --- |
| 双平台 | 微信 iLink 扫码登录；飞书自建应用长连接事件订阅 |
| 多后端 | Pi（默认）、Claude Code、Codex；每个后端各自保留会话历史 |
| 会话管理 | `/new` 开新会话、`/thread` 切换、`/thread rename` 重命名，跨重启保留 |
| 项目工作区 | 登记目录后按名称切换；列表中只显示项目名，不暴露本机绝对路径 |
| 最小权限 | 默认关闭 Agent 工具；Claude Code 以无工具模式运行，Codex 以只读沙箱、禁止审批运行 |
| 本地优先 | 凭据与会话只存在 `~/.wechat-botagent`（目录 0700、文件 0600），原子写入 + 单实例锁 |

## 工作原理

```
微信 / 飞书 ──事件──▶ channels/{wechat,feishu}.js ──Message──▶ bot/bot.js
                                                                   │ 文本
                                                                   ▼
                                                        agents/{pi,native}.js
                                                                   │ 回复文本
    ▲────────────── channels.reply ◀────────────────────────────────┘
```

- `channels/*` 负责平台鉴权、消息归一化（`id` / `senderID` / `text` / `raw`）、去重 ID 和发送。
- `bot/*` 只做 owner 校验、命令与 Thread 管理，不认识任何平台。
- `agents/*` 只负责把一段文本交给本机 CLI 并取回文本，不碰存储。
- `store/*` 是唯一读写磁盘的模块，负责配置、状态与私有文件。

## 环境要求

- macOS 或 Linux
- Node.js 22.13+
- 一个已登录或已配置可用模型的本地 Agent CLI（默认 Pi）

## 快速开始（微信）

不必克隆仓库，直接用 npx：

```sh
npx -y wechat-botagent@latest
```

首次运行会显示终端二维码和微信返回的扫码链接（如有）。用手机微信扫码，或按链接页面的提示授权；需要验证码时，在终端输入手机显示的数字。授权成功后自动开始收消息，以后运行同一条命令会直接启动，无需重新扫码。按 `Ctrl-C` 停止。

在机器人私聊里先发 `/status` 验证连接和后端，再发一句普通问句验证回复。

### 从源码运行

```sh
git clone git@github.com:brandonxiang/nano-agent.git
cd nano-agent
pnpm install --frozen-lockfile
pnpm start
```

从 Go 版迁移时先停止旧进程。原有配置、授权、轮询游标和 Pi 会话可以直接沿用，无需重新扫码；不要让两个版本同时读取同一个 Bot。Go 版源码见 Git 提交 `dfdd30e`。

### 单独授权或修改配置

```sh
npx -y wechat-botagent@latest init --model provider/model
```

`init` 还支持 `--workspace "$HOME/work/project"` 和 `--pi /path/to/pi`，只写入配置、不启动 Bot。未指定模型时使用 Pi 自身的默认配置；默认工作目录是 `~/.wechat-botagent/workspace`。

### 仅显示扫码链接

```sh
npx -y wechat-botagent@latest --qr-link
```

这与腾讯的 `npx -y @tencent-weixin/openclaw-weixin-cli@latest install` 使用同一套 iLink 扫码入口，但后者安装的是 **OpenClaw** 通道插件；本项目直接向微信请求链接，不需要安装 OpenClaw。链接是临时登录凭据，请勿转发。若微信本次没有提供网页链接，去掉 `--qr-link` 使用终端二维码即可。

## 飞书 Bot

飞书不使用二维码，改用自建应用的 App ID 和 App Secret，并通过长连接接收事件，因此本机不需要公网地址或内网穿透。

**1. 创建应用并启用机器人**

在[飞书开放平台](https://open.feishu.cn/app)创建**企业自建应用**，在「添加应用能力」中启用**机器人**。

**2. 开通消息权限**

在「权限管理」开通应用身份（`tenant_access_token`）的三个权限：

| 权限 | 用途 |
| --- | --- |
| `im:message` | 获取与发送单聊、群组消息 |
| `im:message.p2p_msg:readonly` | 读取用户发给机器人的单聊消息 |
| `im:message:send_as_bot` | 以应用身份发消息 |

**3. 配置事件订阅**

在「事件与回调 → 事件配置」把订阅方式设为**使用长连接接收事件**，并添加事件**接收消息**（`im.message.receive_v1`）。

**4. 发布版本**

在「版本管理与发布」创建版本并发布。如果应用需要管理员审核，等审核通过后再启动 Bot。

**5. 写入凭据**

```sh
npx -y wechat-botagent@latest init --channel feishu --app-id cli_xxxxxxxxxxxx --app-secret <APP_SECRET>
```

App Secret 也可以用环境变量 `FEISHU_APP_SECRET` 传入，不会回显到日志。`init` 会调用开放平台接口验证凭据、打印机器人名称，然后把 `channel`、`feishu_app_id`、`feishu_app_secret` 写入 `~/.wechat-botagent/config.json`。验证通过后运行 `npx -y wechat-botagent@latest`（或 `run`）启动；源码版把 `npx -y wechat-botagent@latest` 换成 `node src/cli.js`。

**6. 绑定 owner**

首次启动时还没有绑定用户，程序会提示「请用你的飞书账号私聊机器人」。用**你自己的**飞书账号发第一条消息，该发送者的 `open_id` 会被写入配置并成为 owner，这条消息也会正常处理；之后只响应这个用户的私聊。已经知道自己的 `open_id` 时，可以在 `init` 上加 `--owner ou_xxxxxxxxxxxx` 提前绑定。

飞书配置示例（合并到现有配置，不要覆盖其他字段）：

```json
{
  "channel": "feishu",
  "feishu_app_id": "cli_xxxxxxxxxxxx",
  "feishu_app_secret": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
}
```

切回微信只需删除 `channel` 或设为 `"wechat"`。两个平台的会话、Thread 和去重记录分别保存在各自的账号目录，互不影响。`channel` 为 `feishu` 时，`check-config` 会联网验证应用凭据，其余检查与微信相同。

飞书侧的约束：只处理 `p2p` 私聊的纯文本消息，忽略群聊、图片、文件和卡片；回复以纯文本发送，沿用同一套分段规则。长连接断开时 SDK 会自动重连，重连期间的消息可能丢失，需要重新发送。未绑定 owner 前，任何能给这个应用发私聊的人都可能被绑定，请只在自己的应用上、并在首次启动后立即完成绑定。

## 选择后端

只需安装并登录所选 CLI，不必同时安装三个。首次授权时可以在本机指定后端：

```sh
npx -y wechat-botagent@latest init --receiver claude --model sonnet
npx -y wechat-botagent@latest init --receiver codex
```

已有授权时，停止 Bot、编辑 `~/.wechat-botagent/config.json` 中的 `receiver` 后重启即可，不需要重新授权，也不能从聊天里远程切换。

| `receiver` | 模型字段 | CLI 路径字段 |
| --- | --- | --- |
| `pi`（默认） | `model`，格式 `provider/model` | `pi_command` |
| `claude` | `claude_model` | `claude_command` |
| `codex` | `codex_model` | `codex_command` |

模型未设置时使用对应 CLI 的默认模型。三个后端各自保留 Thread 和会话历史，切回时可以继续；轮询游标和去重记录由同一个账号共用。文本和会话内容会发送给所选 CLI 使用的模型服务商；Claude Code 与 Codex 还会把会话记录写进各自 CLI 的本机数据目录，Bot 只保存会话绑定。

Claude Code 以关闭内置工具、技能和 MCP 的非交互模式运行；Codex 以只读沙箱、禁止审批的模式运行，关闭 shell、网络搜索、插件和 hooks，并且不加载用户配置。`read_tools` 只对 Pi 生效。请只使用可信的本机 CLI 和工作区：CLI 可能仍受系统或组织策略影响。正式使用前可以先跑 `check-config` 确认本地配置。

## 会话与项目

### Thread

`/new` 会保留旧会话并创建一个新 Thread。发送 `/thread` 查看本账号的 Thread 编号、工作区和当前选中项，发送 `/thread <编号>` 继续已有会话。编号和选中项在重启后保留——这是在同一个私聊里切换上下文，不会新建聊天。

`/thread rename 登录问题排查` 可给当前 Thread 改名。名称可含空格，但必须单行、最多 60 个字符，重启后保留。升级时，原先选中的会话自动成为 Thread 1；升级前已被 `/new` 替换的会话不会自动加入列表。

### 项目工作区

在本机配置中登记项目，保留原有授权和设置：

```json
{
  "project_roots": ["~/github"],
  "projects": [{ "path": "~/work/another-project", "alias": "other" }]
}
```

- `project_roots` 扫描第一层子目录（含指向目录的符号链接），跳过不存在的根目录；`projects` 单独登记现有目录，可用 `alias` 覆盖默认目录名。相对路径以配置文件所在目录为基准，同一实际目录只列一次，同名项目会加数字后缀。
- 别名不能包含空白、控制字符或路径分隔符，也不能是纯数字、`.`、`..` 或 `--default`。
- 在聊天里发送 `/project-list`，按名称查看项目及编号（不显示绝对路径）；发送 `/new other` 或 `/new 2` 在对应项目开启新会话。新增或修改项目无需重启，列表变化后编号可能变化，建议用项目名或先重新查看列表。
- 工作区随会话保存，重启后继续使用。`/new` 在当前工作区新开会话，`/new --default` 回到默认工作区。如果当前项目已被移除或配置有误，该会话不会继续调用后端，可切换到其他项目或返回默认工作区。
- 登记项目不改变工具权限。

## 命令参考

### 终端命令

| 命令 | 说明 |
| --- | --- |
| `wechat-botagent` / `start [--qr-link]` | 首次授权后自动启动；已有配置直接启动 |
| `init [...]` | 单独授权微信，或写入飞书应用凭据；不启动 Bot |
| `run` | 只启动已授权的 Bot |
| `check-config` | 只检查本地配置（飞书会联网验证凭据） |
| `help` | 显示帮助 |

`init` 支持的参数：`--channel wechat|feishu`、`--workspace PATH`、`--receiver pi|claude|codex`、`--model MODEL`、`--pi PATH` / `--claude PATH` / `--codex PATH`、`--app-id` / `--app-secret` / `--owner`（仅飞书）、`--qr-link`（仅微信）。

### 聊天命令

| 命令 | 说明 |
| --- | --- |
| `/help` | 查看命令 |
| `/status` | 查看连接状态、后端、模型和当前 Thread |
| `/new [项目名、编号或 --default]` | 新开会话 |
| `/thread` | 查看 Thread 列表 |
| `/thread <编号>` | 切换到指定 Thread |
| `/thread rename <名称>` | 重命名当前 Thread |
| `/project-list` | 查看已登记项目 |

其他文本一律交给当前后端处理。

## 配置参考

`~/.wechat-botagent/config.json`，所有字段都由 `init` 或手动编辑写入：

| 字段 | 适用 | 说明 |
| --- | --- | --- |
| `channel` | 全部 | `wechat`（默认）或 `feishu` |
| `account` | 微信 | 扫码后写入的登录凭据，不要手改 |
| `feishu_app_id` / `feishu_app_secret` | 飞书 | 开放平台应用凭证 |
| `feishu_owner_id` | 飞书 | 允许私聊的 `open_id`；缺省时由首条消息自动绑定 |
| `receiver` | 全部 | `pi`（默认）、`claude` 或 `codex` |
| `model` | Pi | `provider/model`，缺省使用 Pi 默认模型 |
| `claude_model` / `codex_model` | Claude / Codex | 缺省使用对应 CLI 默认模型 |
| `pi_command` / `claude_command` / `codex_command` | 全部 | CLI 绝对路径或在 `PATH` 中的命令名 |
| `workspace` | 全部 | 默认工作目录，必须是绝对路径 |
| `read_tools` | Pi | `true` 时只开放 `read,grep,find,ls` |
| `project_roots` | 可选 | 扫描一级子目录的根目录数组 |
| `projects` | 可选 | `[{ "path": "...", "alias": "..." }]` 单独登记的项目 |

## 数据与安全

- 微信只处理**扫码账号**发来的消息，飞书只处理**已绑定 owner** 的私聊，其他发送者与群聊一律忽略。不要共享二维码、配置或会话文件。
- `~/.wechat-botagent/accounts/` 保存轮询游标（仅微信）、最近消息 ID 摘要和会话状态；飞书按 App ID 与 owner 的 `open_id` 分目录。本机会话可能包含消息和回复。
- 默认不开放 Pi 工具，并关闭扩展、MCP、技能、模板和项目上下文文件。要允许文件读取，可在本地配置设置 `"read_tools": true` 后重启，只启用 `read,grep,find,ls`，不开放 shell 或写入。**工作目录不是沙箱**：启用读取后，Pi 仍可访问当前系统用户有权访问的其他文件，请自行评估风险。
- 同一配置目录只应运行一个实例（有运行锁保护）。微信令牌过期时停止服务后重新 `init`；如果微信报告已绑定但不签发新凭据，需要在微信端先处理旧绑定。飞书应用凭据被重置或应用被停用时，同样停止服务后重新 `init --channel feishu`。

## 已知限制

消息串行处理，长任务会阻塞同一账号的新消息和命令；单次后端调用最长 5 分钟。回复过长会分段，发送失败时记录错误但不自动重发。程序会尽力去重，但在回复与状态落盘之间异常退出时仍可能重复。飞书没有可回放的游标，Bot 不在线期间的消息不会被补发。

## 常见问题

**`/status` 正常，但普通消息返回「Pi 模型授权刷新失败」**

这是 Pi 的模型授权问题，不需要重新扫码。在本机重新登录 Pi 当前使用的模型服务商，例如使用 OpenAI Codex 时执行 `pi auth login openai-codex`。

**飞书里发消息没有回复**

先确认终端打印了「飞书长连接已建立」；再检查事件订阅方式是**长连接**、已添加 `im.message.receive_v1`、三个消息权限已开通，并且应用版本已发布。Bot 只响应私聊，群里 @机器人 不会回复。如果 `/status` 显示的 owner 不对，删除配置中的 `feishu_owner_id` 后重启并重新绑定。

**想换模型或换后端**

`init --model ...` 或直接改配置里的 `receiver` / `*_model` 后重启，无需重新授权。

## 仓库结构

按「入口 → 核心 → 平台适配 → 存储」分层，上层可以依赖下层，反向不行：

| 路径 | 职责 |
| --- | --- |
| `src/cli.js` | 入口：参数解析、单实例锁、`init` / `run` / `check-config` 编排 |
| `src/bot/` | 会话核心：`bot.js` 命令分发与 Thread，`projects.js` 项目工作区登记 |
| `src/channels/` | 聊天平台：`transport.js` 定义统一消息契约，`wechat.js` / `feishu.js` 各自实现收发，`qr.js` 渲染终端二维码 |
| `src/agents/` | 本机后端：`pi.js`、`native.js`（Claude Code / Codex），共用的系统提示词在 `prompt.js` |
| `src/store/` | 持久化：`files.js` 私有目录与锁，`config.js` 配置校验，`state.js` 会话与 Thread 状态 |
| `src/lib/` | 无业务含义的小工具（`validation.js`） |

关键边界：

- **`channels` 只产出归一化消息**：`{ id, senderID, text, raw }` 并实现 `poll` / `reply`；平台鉴权、群聊与非文本过滤、去重 ID 都留在各自通道里。
- **`bot` 不认识任何平台**：只做 owner 校验、命令与 Thread 管理，把普通文本交给 `agents` 的 `run(session, text, signal, workspace)`。
- **`agents` 只负责跑本机 CLI**：不碰配置存储，也不知道消息从哪来。
- **`store` 是唯一读写磁盘的地方**：文件 0600、目录 0700，读取时拒绝跟随符号链接。

新增一个聊天平台，只需在 `channels/` 加一个实现 `Transport` 的文件，并在 `store/config.js` 的 `channelName` / `channelLabels` 登记，`bot` 与 `agents` 无需改动。

## 开发与测试

源码是 JavaScript，用 TypeScript 的 `checkJs` + JSDoc 做严格类型检查，不生成构建产物：

```sh
pnpm typecheck   # tsc --project tsconfig.json
pnpm test        # node --test
pnpm check       # 两者依次执行
```

测试使用模拟服务，不连接真实微信、飞书或模型；实际扫码、区域路由、长连接和收发仍需用真实账号验收。测试目录与源码一一对应（`test/bot/`、`test/channels/`、`test/agents/`、`test/store/`），`test/cli.test.js` 是 `cli.js` 的端到端入口测试。新增模块时请遵守上面的分层，并在对应的 `test/` 子目录补测试。
