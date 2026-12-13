# wechat-botagent

把**个人微信**或**飞书** Bot 的私聊文本转给本机 Pi、Claude Code 或 Codex，并在同一聊天中回复。项目参考 `seatalk-botagent` 的本地 CLI、扫码授权、会话续接和命令交互；微信接入使用 [腾讯 OpenClaw 微信插件](https://github.com/Tencent/openclaw-weixin)（`@tencent-weixin/openclaw-weixin` 2.4.10）公开实现中的 iLink 接口，飞书接入使用开放平台长连接（WebSocket）事件订阅，都不依赖 OpenClaw 运行时。

微信是个人微信接入，不是企业微信（WeCom）、公众号或群机器人 Webhook。飞书是自建应用的机器人能力，不是群自定义机器人 Webhook。当前每个聊天平台只支持一个已授权对象（微信扫码账号或飞书用户）的私聊文本；不支持群聊、媒体、卡片或后台服务管理。两个平台可以共用同一份配置目录，但同一时间只运行一个实例。

## 快速开始

默认接入微信；飞书见下一节。需要 macOS 或 Linux、Node.js 22.13+，以及一个已登录或配置可用模型的本地 Agent CLI（默认用 Pi；也可[选择 Claude Code 或 Codex](#选择后端)）。npm 包发布后，不必克隆项目或安装 pnpm，直接运行：

```sh
npx -y wechat-botagent@latest
```

首次运行会显示二维码和微信返回的扫码链接（如有）。用手机微信扫码或按链接页面的提示授权；如需验证码，在终端输入手机显示的数字。授权成功后程序自动开始收消息。以后运行同一条命令会直接启动，无需重新扫码。按 `Ctrl-C` 停止。

在微信 Bot 私聊里发送 `/status` 验证连接和后端，再发一条普通问句验证回复。`/help` 查看命令，`/new` 新建会话，`/thread` 查看会话列表，`/thread 1` 切回编号 1 的会话。

### 从源码运行

```sh
cd ~/github/wechat-botagent
pnpm install --frozen-lockfile
pnpm start
```

从 Go 版迁移时，先停止旧进程。原有配置、授权、轮询游标和 Pi 会话可直接沿用，无需重新扫码；不要让两个版本同时读取同一个 Bot。Go 版源码仍可在 Git 提交 `dfdd30e` 查看。

如需单独授权或更改模型，可用 `npx -y wechat-botagent@latest init --model provider/model`（源码版：`pnpm start init --model provider/model`）。`init` 也支持 `--workspace "$HOME/work/project"` 和 `--pi /path/to/pi`。未指定模型时使用 Pi 自身的默认配置；默认工作目录是 `~/.wechat-botagent/workspace`。

### 仅显示扫码链接

```sh
npx -y wechat-botagent@latest --qr-link
```

这与腾讯的 `npx -y @tencent-weixin/openclaw-weixin-cli@latest install` 使用同一套微信 iLink 扫码入口，但该命令安装的是 **OpenClaw** 通道插件。本项目直接向微信请求链接，不需要安装 OpenClaw。链接是临时登录凭据，请勿转发；若微信本次未提供网页链接，可去掉 `--qr-link`，使用终端二维码。

## 飞书 Bot

飞书不需要二维码，改用开放平台自建应用的 App ID 和 App Secret，并通过长连接接收事件，因此本机不需要公网地址或内网穿透。

1. 在[飞书开放平台](https://open.feishu.cn/app)创建**企业自建应用**，在「添加应用能力」中启用**机器人**。
2. 在「权限管理」开通以应用身份收发私聊消息的权限：`im:message`（获取与发送单聊、群组消息）、`im:message.p2p_msg:readonly`（读取用户发给机器人的单聊消息）、`im:message:send_as_bot`（以应用身份发消息）。
3. 在「事件与回调 → 事件配置」把订阅方式设为**使用长连接接收事件**，并添加事件**接收消息**（`im.message.receive_v1`）。
4. 在「版本管理与发布」创建版本并发布；如果应用需要管理员审核，等审核通过后再启动 Bot。
5. 在本机写入应用凭据（App Secret 可用 `--app-secret` 或环境变量 `FEISHU_APP_SECRET` 传入，不会回显到日志）：

```sh
npx -y wechat-botagent@latest init --channel feishu --app-id cli_xxxxxxxxxxxx --app-secret <APP_SECRET>
```

`init` 会调用开放平台接口验证凭据并打印机器人名称，然后把 `channel`、`feishu_app_id`、`feishu_app_secret` 写入 `~/.wechat-botagent/config.json`。验证通过后运行 `npx -y wechat-botagent@latest`（或 `run`）启动；源码版把 `npx -y wechat-botagent@latest` 换成 `node src/cli.js`。

首次启动时还没有绑定用户，程序会提示「请用你的飞书账号私聊机器人」。用**你自己的**飞书账号给机器人发第一条消息，该发送者的 `open_id` 会被写入配置并成为 owner，随后这条消息也会正常处理；之后只响应这个用户的私聊。已经知道自己的 `open_id` 时，也可以在 `init` 上加 `--owner ou_xxxxxxxxxxxx` 提前绑定。

飞书配置示例（在原有字段上合并，不要覆盖其他配置）：

```json
{
  "channel": "feishu",
  "feishu_app_id": "cli_xxxxxxxxxxxx",
  "feishu_app_secret": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
}
```

切回微信只需删除 `channel` 字段或设为 `"wechat"`；两个平台的会话、Thread 和去重记录分别保存在各自的账号目录，互不影响。`channel` 为 `feishu` 时，`check-config` 会联网验证应用凭据，其余检查与微信相同。

飞书侧的本机约束：只处理 `p2p` 私聊的纯文本消息，忽略群聊、图片、文件和卡片；回复以纯文本发送并沿用同一套分段规则。长连接断开时 SDK 会自动重连，重连期间的私聊消息可能丢失，需要等机器人恢复在线后重新发送。未绑定 owner 前，任何能给这个应用发私聊的人都可能被绑定为 owner，请只在自己可控的应用上、并在首次启动后立即完成绑定。

## 选择后端

只需安装并登录所选 CLI，不必同时安装三个。首次扫码时可以在本机指定后端，例如 `pnpm start init --receiver claude --model sonnet` 或 `pnpm start init --receiver codex`（npm 版将 `pnpm start` 换成 `npx -y wechat-botagent@latest`）。`--pi`、`--claude`、`--codex` 可以指定对应 CLI 的路径。

已有微信授权时，停止 Bot，编辑 `~/.wechat-botagent/config.json` 中的 `receiver`，然后重启。不需要重新扫码，也不能从微信远程切换。配置示例（只添加所需字段，不要覆盖账号配置）：

```json
{
  "receiver": "claude",
  "claude_model": "sonnet"
}
```

| `receiver` | 可选模型字段 | 可选 CLI 路径字段 |
| --- | --- | --- |
| `pi`（默认） | `model`，格式为 `provider/model` | `pi_command` |
| `claude` | `claude_model` | `claude_command` |
| `codex` | `codex_model` | `codex_command` |

模型未设置时使用对应 CLI 的默认模型。三个后端各自保留 Thread 和会话历史，换回时可继续；轮询游标和去重记录由同一个微信账号共用。文本和会话内容会发送给所选 CLI 使用的模型服务商。Claude Code 与 Codex 的会话记录还会保存在各自 CLI 的本机数据目录，Bot 只保存会话绑定。

Claude Code 以关闭内置工具、技能和 MCP 的非交互模式运行；Codex 以只读沙箱、禁止审批的模式运行，关闭 shell、网络搜索、插件和 hooks，并不加载用户配置。`read_tools` 只对 Pi 生效。请只使用可信的本机 CLI 和工作区；CLI 可能仍受系统或组织策略影响。真实使用前可先运行 `pnpm start check-config` 确认本地配置。

## 可选：登记项目

在本机 `~/.wechat-botagent/config.json` 中加入以下字段，保留原有微信授权和设置：

```json
{
  "project_roots": ["~/github"],
  "projects": [{"path": "~/work/another-project", "alias": "other"}]
}
```

- `project_roots` 扫描第一层子目录（含指向目录的符号链接），跳过不存在的根目录。`projects` 登记单独的现有目录，可以用 `alias` 覆盖默认目录名。相对路径以配置文件所在目录为基准；同一实际目录只列一次，同名项目会加数字后缀。别名不能包含空白、控制字符或路径分隔符，也不能用纯数字、`.`、`..` 或 `--default`。
- 在微信私聊发送 `/project-list`，按名称查看项目及编号（不显示本机绝对路径）。发送 `/new other` 或 `/new 2`，在对应项目开启新会话。新增或修改项目无需重启；列表变化后编号可能变化，建议用项目名或先重新查看列表。
- 工作区随会话保存，重启后继续使用。`/new` 在当前工作区新开会话；`/new --default` 回到默认工作区并新开会话。如果当前项目已移除或项目配置有误，项目会话不会继续调用当前后端，可切换到其他有效项目或返回默认工作区。登记项目不会改变工具权限。

## 在私聊中切换会话

`/new` 会保留旧会话并创建一个新 Thread。发送 `/thread` 可查看本账号的 Thread 编号、工作区和当前选中项；发送 `/thread <编号>` 可继续当前后端的已有会话，不创建新会话。编号和选中项在重启后保留。这是在同一个微信私聊里切换会话上下文，不会新建微信聊天。

发送 `/thread rename 登录问题排查` 可给当前 Thread 改名。名称可含空格，但必须为单行，最多 60 个字符。名称会显示在 `/thread` 列表中，重启后保留；编号和会话记录不变，仍按编号切换。

升级时，原先选中的会话自动作为 Thread 1；升级前已被 `/new` 替换的会话不会自动加入列表。项目从配置移除后，其 Thread 仍会列出，但重新登记该项目之前不会在该工作区调用后端。

## 本机数据和权限

- `~/.wechat-botagent/config.json` 保存聊天平台凭据和设置：微信的扫码令牌，或飞书的 App ID/App Secret 与已绑定用户的 `open_id`。微信只处理**扫码账号**发来的用户消息，飞书只处理**已绑定 owner** 的私聊，其他发送者和群聊一律忽略。不要共享二维码、配置或会话文件。
- 每个平台/账号组合的轮询游标（仅微信）、最近消息 ID 摘要和会话状态保存在 `~/.wechat-botagent/accounts/`。飞书按 App ID 和 owner 的 `open_id` 分目录，本机会话可能包含消息和回复。
- 默认不开放 Pi 工具，并关闭扩展、MCP、技能、模板和项目上下文文件。要允许文件读取，可在本地配置中设置 `"read_tools": true` 后重启；只启用 `read,grep,find,ls`，不开放 shell 或写入。**工作目录不是沙箱**：启用读取后，Pi 仍可能访问当前系统用户有权访问的其他文件，不要在不接受此风险的环境中启用。
- 同一配置目录只应运行一个实例。微信令牌过期时停止服务再运行 `init`；如微信报告已绑定但不签发新凭据，需要在微信端先处理旧绑定。飞书应用凭据被重置或应用被停用时，同样停止服务后重新运行 `init --channel feishu`。

## 当前限制

消息串行处理，长任务会阻塞同一账号的新消息和命令；单次后端调用最长 5 分钟。回复过长会分段，发送失败时记录错误但不自动重发。程序会尽力去重，但在回复与状态落盘之间异常退出时仍可能重复。飞书没有可回放的游标，Bot 不在线期间的消息不会被补发。

## 常见问题

如果微信 `/status` 正常，但普通消息触发「Pi 模型授权刷新失败」，请在本机重新登录 Pi 当前使用的模型服务商。例如使用 OpenAI Codex 时：`pi auth login openai-codex`。这是 Pi 的模型授权问题，不需要重新扫码绑定微信。

如果飞书里发消息没有回复：先看终端是否打印「飞书长连接已建立」；再确认事件订阅方式是**长连接**、已添加 `im.message.receive_v1`、上面列出的三个消息权限已开通，并且应用版本已发布。只响应私聊：群里 @机器人 不会回复。若 `/status` 回复的 owner 不对，删除配置中的 `feishu_owner_id` 后重启并重新绑定。

## 仓库结构

按「入口 → 核心 → 平台适配 → 存储」分层，上层可以依赖下层，反向不行：

| 路径 | 职责 |
| --- | --- |
| `src/cli.js` | 入口：参数解析、单实例锁、`init` / `run` / `check-config` 编排 |
| `src/bot/` | 会话核心：`bot.js` 命令分发与 Thread，`projects.js` 项目工作区登记 |
| `src/channels/` | 聊天平台：`transport.js` 定义统一消息契约，`wechat.js` / `feishu.js` 各自实现收发，`qr.js` 渲染终端二维码 |
| `src/agents/` | 本机后端：`pi.js`、`native.js`（Claude Code / Codex），共用的系统提示词在 `prompt.js` |
| `src/store/` | 持久化：`files.js` 私有目录/锁/JSON 读写，`config.js` 配置校验，`state.js` 会话与 Thread 状态 |
| `src/lib/` | 无业务含义的小工具（`validation.js`） |

关键边界：

- **`channels` 只产出归一化消息**：`{ id, senderID, text, raw }`，并实现 `poll` / `reply`。平台鉴权、群聊/非文本过滤、去重 ID 都留在各自通道里。
- **`bot` 不认识任何平台**：只做 owner 校验、命令与 Thread 管理，把普通文本交给 `agents` 的 `run(session, text, signal, workspace)`。
- **`agents` 只负责跑本机 CLI**：不碰配置存储，也不知道消息从哪来。
- **`store` 是唯一读写磁盘的地方**：所有文件都是 0600、目录 0700，读文件拒绝跟随符号链接。

新增一个聊天平台，只需要在 `channels/` 加一个实现 `Transport` 的文件，并在 `store/config.js` 的 `channelName` / `channelLabels` 里登记，`bot` 与 `agents` 无需改动。

测试目录与源码一一对应：`test/bot/`、`test/channels/`、`test/agents/`、`test/store/`，`test/cli.test.js` 是 `cli.js` 的端到端入口测试。

## 开发检查

源码仍是 JavaScript。`pnpm typecheck` 使用 TypeScript 的 `checkJs` 和 JSDoc 严格检查 `src/`，不生成构建文件。`pnpm check` 先做类型检查，再运行 Node.js 测试。测试使用模拟服务，不连接真实微信、飞书或模型；实际扫码、区域路由、长连接和收发仍需用真实账号验收。新增模块时请遵守上面的分层，并在对应的 `test/` 子目录补测试。
