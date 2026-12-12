# 会话来源说明

`scripts/sessions/` 里的适配器读取下面七个来源。每个来源写明：会话存在哪里、什么格式、能读到什么、已知限制。

## 总表

| 来源（--tools 的写法） | 正文等级 | 会话单位 | Token |
|---|---|---|---|
| Claude Code（`claude`） | 完整对话；记录被清理的会话只剩用户输入 | 一个会话文件 | 有 |
| Codex（`codex`） | 完整对话 | 一个会话（可能由多个分页文件组成） | 有 |
| Kiro（`kiro`） | 完整对话（只含每次执行的触发输入与最后一段回复） | 一天内同一工作区的所有执行 | 无 |
| Antigravity（`antigravity`） | 完整对话；只有标题或工件的会话为仅摘要 | 一个会话 | 无 |
| Antigravity 命令行版（`antigravity-cli`） | 同上 | 一个会话 | 无 |
| Cursor（`cursor`） | 完整对话 | 一个 Composer | 有 |
| Trae（`trae`） | 仅时间骨架，没有正文 | 检查点仓库的一个分支 | 无 |

`--tools antigravity` 同时包含桌面版和命令行版；只要命令行版写 `antigravity-cli`。

正文等级的含义：`full` 用户输入和助手回复都有；`prompts_only` 只有用户输入；`summary` 只有标题或工件摘要；`none` 只有时间与轮数。每个来源的等级分布写在 `inventory.json` 的 `content_levels`。

## 验证范围与指定位置

下面所有路径都在 Windows 11 上验证过。macOS 和 Linux 的路径按各应用的通用约定推出，没有在这两个平台上验证，表里标「未在该平台验证」。路径不对时，用 `--path 工具=目录` 或环境变量 `YEAR_FILM_PATH_<工具名>`（工具名大写、连字符换成下划线，例如 `YEAR_FILM_PATH_CLAUDE_CODE`）指定；同一个工具可以重复写 `--path` 指定多个位置。

`--path` 指向的目录含义：

| 工具 | 目录含义 | 例子 |
|---|---|---|
| claude | 配置目录（里面有 `projects/`、`history.jsonl`） | `--path claude=/backup/.claude` |
| codex | Codex 目录（里面有 `sessions/`、`archived_sessions/`） | `--path codex=/backup/.codex` |
| kiro | `Kiro/User` 目录（里面有 `globalStorage/`、`workspaceStorage/`） | `--path kiro=/backup/Kiro/User` |
| antigravity | `~/.gemini/antigravity` 目录 | `--path antigravity=/backup/antigravity` |
| antigravity-cli | `~/.gemini/antigravity-cli` 目录 | `--path antigravity-cli=/backup/antigravity-cli` |
| cursor | `Cursor/User` 目录 | `--path cursor=/backup/Cursor/User` |
| trae | 产品数据目录（`Trae CN` 或 `Trae`，里面有 `ModularData/`、`User/`） | `--path trae=/backup/Trae CN` |

编辑器类应用（Kiro、Cursor、Trae）的用户数据根目录：Windows 是 `%APPDATA%`（`C:\Users\<用户>\AppData\Roaming`），macOS 是 `~/Library/Application Support`，Linux 是 `$XDG_CONFIG_HOME` 或 `~/.config`。

## Claude Code

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | `%USERPROFILE%\.claude\projects\<目录编码>\<会话>.jsonl`；输入历史 `%USERPROFILE%\.claude\history.jsonl` | 已验证 |
| macOS、Linux | `~/.claude/projects/...`、`~/.claude/history.jsonl` | 未在该平台验证 |

环境变量 `CLAUDE_CONFIG_DIR` 可改配置目录，适配器会读取它。

格式：每行一个 JSON。`type` 为 `user`、`assistant`、`ai-title`、`custom-title` 等。用户消息的 `message.content` 是字符串或块列表，工具结果也记成 `user` 行（块类型 `tool_result`），要排除。助手消息的 `message.usage` 带 Token，同一条消息会因流式输出重复记录，按消息 ID 取最大值。子代理的记录在 `<会话>/` 子目录里，不计入主会话。

读到什么：用户键入的文字（排除命令回显、系统提醒、钩子、通知、技能预载、上下文压缩后的续接说明）、助手的文字回复、标题、工作目录（`cwd`）、模型、Token。

已知限制：
- 客户端会定期清理旧会话记录，较早的会话只剩 `history.jsonl` 里的用户输入（等级 `prompts_only`，没有助手回复），也没有 Token。
- 会话中途切换工作目录时，同一个会话 ID 会出现在两个项目目录里，适配器按会话 ID 合并。
- 续接或分叉会话会把旧消息复制进新文件，适配器按消息 `uuid` 去重，只在最早的文件里计一次。
- 粘贴的长文本在记录里只留「[Pasted text #1 +27 lines]」这样的占位，正文取不到。

## Codex

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | `%USERPROFILE%\.codex\sessions\**\*.jsonl`、`archived_sessions\*.jsonl`；线程标题 `session_index.jsonl` | 已验证 |
| macOS、Linux | `~/.codex/...` | 未在该平台验证 |

环境变量 `CODEX_HOME` 可改 Codex 目录，适配器会读取它。

格式：每行一个 JSON，`type` 为 `session_meta`、`turn_context`、`event_msg`、`response_item` 等，`payload.type` 再分类。用户与助手的文字在 `event_msg`（`user_message`、`agent_message`、`item_completed`）里；没有这些事件的旧版本退回 `response_item` 的 `message`。Token 在 `event_msg` 的 `token_count`（`info.last_token_usage`）。较新的版本把旧会话压缩成 `*.jsonl.zst`。

读到什么：用户输入（排除环境上下文、AGENTS.md 注入、技能载入、权限说明等系统消息）、助手文字、标题、工作目录、模型、Token。

已知限制：
- `.jsonl.zst` 需要 Python 3.14 以上（标准库 `compression.zstd`）或 `zstandard` 模块。两者都没有时跳过这些文件，数量写在 `inventory.json` 的 `notes`。
- 一个会话可能分成多个分页文件，并带审查线程和子代理线程；适配器按根会话 ID 合并，只取根线程的对话，子线程只并入 Token 与时间范围。
- Codex 桌面版可以从 Claude Code 导入会话（登记在 `external_agent_session_imports.json`）。原 Claude 会话还在时，导入的副本不重复统计；原会话已不在时保留副本，标记 `time_unreliable`（时间是导入时刻），不放上时间线。

## Kiro

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | `%APPDATA%\Kiro\User\globalStorage\kiro.kiroagent\<工作区哈希>\*.chat` | 已验证 |
| macOS | `~/Library/Application Support/Kiro/User/globalStorage/kiro.kiroagent/...` | 未在该平台验证 |
| Linux | `~/.config/Kiro/User/globalStorage/kiro.kiroagent/...` | 未在该平台验证 |

格式：每个 `.chat` 是一个带缩进的 JSON，字段 `executionId`、`chat`（消息列表，角色 `human`、`bot`、`tool`）、`metadata`（`startTime`、`endTime`、`modelId`，位于文件末尾）。它不是一次完整任务，而是智能体循环里某次模型请求时的对话快照，同一个 `executionId` 下有许多个，越到后面越长。一次执行通常只有一条触发消息：用户键入、钩子，或 spec 任务指令。

读到什么与会话的定义：
- 适配器按 `executionId` 归并快照，每次执行只解析最长的那个快照，取最后一条触发消息和之后的最后一段助手回复。
- 一个「会话」是当天同一工作区的所有执行（会话标识形如 `2026-01-12-<项目>-<哈希前 6 位>`）。原因：单次执行只有一条输入，拆开后几乎没有可摘要的内容。
- 没有用户键入的执行（钩子、spec 任务、上下文压缩后的续跑）在正文里记一行「自动执行」，不计入用户输入条数。
- 工作区哈希是工作区路径的 sha256 前 32 位；真实路径由 `workspace-sessions`（目录名是 base64）和 `workspaceStorage/*/workspace.json` 反推。反推不到时项目名为空。

已知限制：
- Kiro 不记录逐请求 Token，也没有按用户划分的会话边界。
- 快照里工具调用与结果的正文已被清空，只能看到文字。
- macOS 与 Linux 上工作区路径的哈希写法（路径分隔符、盘符大小写）未验证；适配器对多种写法都做了尝试。

## Antigravity（桌面版）与命令行版

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | 桌面版 `%USERPROFILE%\.gemini\antigravity`；命令行版 `%USERPROFILE%\.gemini\antigravity-cli` | 已验证 |
| macOS、Linux | `~/.gemini/antigravity`、`~/.gemini/antigravity-cli` | 未在该平台验证 |

两个版本的目录结构相同：

| 内容 | 位置 | 格式 |
|---|---|---|
| 摘要库 | `conversation_summaries.db` | SQLite（只读打开；被占用或带未合并的 WAL 时，先复制到工作目录的 `tmp/` 再读） |
| 全文索引 | 摘要库里的 `conversations_fts` | `user_body`、`agent_body` 是文字，`*_step_byte_offsets` 是各步骤的字节偏移 |
| 会话元数据 | 摘要库里 `conversation_summaries.raw_summary` | protobuf：标题、创建与最后修改时间、工作区 |
| 逐步记录 | `brain/<会话>/.system_generated/logs/transcript.jsonl` | 每行一个 JSON，`USER_INPUT`（用户请求包在 `<USER_REQUEST>` 里）、`PLANNER_RESPONSE` |
| 工件 | `brain/<会话>/task.md`、`implementation_plan.md`、`walkthrough.md` | Markdown，附 `.metadata.json` |
| 最后查看时间 | `annotations/<会话>.pbtxt` | 文本，只有时间 |
| 会话库 | `conversations/` | 加密或不可解析的二进制，不读取 |

读到什么：有 `transcript.jsonl` 时用它（完整的用户输入与助手回复），没有时用全文索引里的文字（用户输入完整，助手回复只留最后 8 段节选），另附会话标题、摘要预览和工件正文（每个最多 3000 字）。时间依次取：摘要库的创建与修改时间、全文索引时间、工件元数据时间、批注文件时间、文件修改时间。

已知限制：
- 只有 `conversations/` 二进制、其它记录都没有的会话没有时间，会被排除并在 `notes` 里计数。
- 全文索引里的文字没有逐条时间，这类会话的用户输入在 `input_days` 里按会话开始当天计。
- 命令行版的会话标识已在桌面版出现时，不重复输出。
- 不读取 token 用量，`tokens` 为空。

## Cursor

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows | `%APPDATA%\Cursor\User\globalStorage\state.vscdb`；工作区映射 `...\workspaceStorage\*\` | 已验证 |
| macOS | `~/Library/Application Support/Cursor/User/...` | 未在该平台验证 |
| Linux | `~/.config/Cursor/User/...` | 未在该平台验证 |

格式：SQLite 的 `cursorDiskKV` 表，键 `composerData:<id>` 是会话元数据（标题、创建与更新时间），键 `bubbleId:<id>:<消息 id>` 是消息，`type` 为 1 是用户、2 是助手，`text` 是文字，`tokenCount` 有输入与输出 Token。数据库只读打开。

读到什么：用户输入、助手文字、标题、模型、Token（同一个 `usageUuid` 取最大值）；工作目录由 `workspaceStorage` 里各工作区记录的 composer 列表反推。

已知限制：Cursor 在运行时占用数据库，适配器遇到无法直接只读打开的情况会复制到 `tmp/` 再读；复制期间 Cursor 写入的最新内容可能缺失。没有消息的空草稿 Composer 不输出。

## Trae（含国内版 Trae CN）

| 平台 | 位置 | 状态 |
|---|---|---|
| Windows，国内版 | `%APPDATA%\Trae CN\ModularData\ai-agent\` | 已验证 |
| Windows，国际版 | `%APPDATA%\Trae\ModularData\ai-agent\` | 路径按国内版推出，本机没有安装，未验证 |
| macOS、Linux | `~/Library/Application Support/Trae*`、`~/.config/Trae*` | 未在该平台验证 |

聊天正文：`ModularData/ai-agent/database.db` 是加密数据库（文件头不是 `SQLite format 3`，字节熵接近 8），适配器不尝试解密，也不读取任何键名含 auth、credential、token、cookie 的数据。所以 Trae 没有对话正文。

时间骨架：`ModularData/ai-agent/snapshot/<容器>/v2/.git/logs/refs/heads/<分支>` 是检查点仓库的日志。每个分支视为一个会话，每个 `before-chat-turn-<编号>` 提交算一轮用户请求，用提交时间给出每轮输入的日期。工作目录由 `User/workspaceStorage/*/state.vscdb` 里 `ChatStore` 记录的轮次编号对应。

已知限制：正文等级为 `none`，`index.jsonl` 里 `n_user` 是轮数估计，`clean_chars` 为 0，不会进入摘要，只参与逐日统计和「换工具」候选。国际版若没有加密，也还没有适配其表结构。

## 接入一个新的工具

表里没有的工具（WorkBuddy、opencode、别的编辑器插件或命令行助手）按同样的办法接：先找到它把会话存在哪，再写一个适配器把会话读成统一的样子，后面的清洗、摘要、标签、汇总都不用动。

**一、找到会话存在哪。**

- 命令行工具多半在用户主目录下的点目录里（`~/.<工具名>/`），一个会话一个 JSON 或 JSONL 文件。
- 基于 VS Code 的编辑器在用户数据根目录下有 `<产品名>/User/globalStorage/` 和 `workspaceStorage/`，对话常在其中的 `state.vscdb`（SQLite）或扩展自己的子目录里。
- 找不到时，请使用者在那个工具里发一句独特的话，然后在它的数据目录里按最近修改时间和这句话搜；搜到的文件就是会话的落点。数据库用只读方式打开（`yfcommon.open_sqlite_ro`）。
- 看清三件事：一条记录是一个会话还是一轮对话；时间戳在哪、是什么时区；能读到用户输入和助手回复，还是只有其中一样。读不到正文也有用，时间和数量仍能进时间线。

**二、写适配器。** 在 `scripts/sessions/adapters/` 下加一个文件，照最接近的现成适配器改（JSONL 文件看 `claude.py`，SQLite 看 `cursor.py`，只有时间骨架看 `trae.py`）。它提供：

- `NAME`、`LABEL`：工具标识和显示名。
- `probe(ctx)`：只看文件系统，返回找到的位置、体积，或没找到的原因。
- `iter_sessions(ctx, light)`：逐个产出 `yfcommon.Session`。填 `start`、`end`（用 `widen`）、`cwd`（工作目录，用来判断属于哪个项目）、`title`、`tokens`（有就填）、`content`（正文等级），正文用 `user()`、`ai()` 一轮轮加进去。工具调用、思考过程、大段代码不用自己删，清洗在 `textutil.py`。`light=True` 时只取时间和数量，不解析正文。

再到 `yfcommon.py` 的 `TOOLS`、`LABELS`、`ALIASES` 和 `pipeline.py` 的模块表里登记这个名字。

**三、验证。** `python discover.py --tools <名字>` 看盘点的数量和时间范围对不对；`python extract.py --tools <名字>` 后抽几份 `corpus/` 下的文本，对照原对话看有没有漏轮、有没有把工具输出当成正文。清洗规则对这个工具不合适（它的系统提示、状态行有自己的样子）时，在 `textutil.py` 里加规则。

整个过程只读，不改那个工具的任何文件。
