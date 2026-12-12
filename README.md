# agent-year-film

agent-year-film 是一个 Agent 技能（Skill），用于读取本机 AI 编码工具的会话记录，生成年度回顾短片。

![横版样片节选](docs/images/hero.webp)

[完整样片](https://github.com/marswjf/agent-year-film/releases/latest) ｜ [环境要求](#环境要求) ｜ [快速开始](#快速开始) ｜ [工作流程](#工作流程) ｜ [定制](#定制) ｜ [隐私与数据](#隐私与数据) ｜ [已知限制](#已知限制)

本项目认可并链接 [LINUX DO](https://linux.do) 社区。

## 简介

许多音乐和支付类应用会在年底提供年度回顾，而经常使用 AI 编码工具的人，一年的工作过程分散在各个工具的会话记录中。这些记录大多保存在本机，本项目将其读取并整理为时间线，最终生成一支带配乐的年度回顾短片。

主要功能：

- 读取 Claude Code、Codex、Cursor、Kiro、Antigravity 和 Trae 的本机会话，去除工具调用、命令输出和思考过程。各工具可读取的范围见[采集会话](#1-采集会话)。
- 通过外部 API 或子代理生成会话摘要，按日期汇总成时间线。
- 通过提问与使用者确定受众、主要项目、重点事件、字幕和不公开的内容。
- 分析配乐的节拍，将镜头和动效对齐到拍点。
- 导出横版 1920×1080 和竖版 1080×1920 视频，帧率为 30 fps。

## 成片效果

短片以终端界面开场和结尾，中间部分为星空场景。每颗带名称的彗星代表一个主要项目，沿飞行方向的先后位置表示该项目近期的活跃程度；项目新增功能时，会有一个光点并入对应的彗星。

<table>
  <tr>
    <th width="50%">终端开场</th>
    <th width="50%">时间倒回</th>
  </tr>
  <tr>
    <td><img src="docs/images/h-terminal.webp" alt="终端开场"></td>
    <td><img src="docs/images/h-fleet.webp" alt="时间倒回"></td>
  </tr>
  <tr>
    <th>项目入场与超越</th>
    <th>功能汇聚</th>
  </tr>
  <tr>
    <td><img src="docs/images/h-race.webp" alt="项目入场与超越"></td>
    <td><img src="docs/images/h-burst.webp" alt="功能汇聚"></td>
  </tr>
  <tr>
    <th>年份聚合</th>
    <th>片尾</th>
  </tr>
  <tr>
    <td><img src="docs/images/h-gather.webp" alt="年份聚合"></td>
    <td><img src="docs/images/h-finale.webp" alt="片尾"></td>
  </tr>
</table>

竖版与横版共用文字、镜头时间和配乐，机位与版面分别适配。

<table>
  <tr>
    <th width="25%">封面</th>
    <th width="25%">终端</th>
    <th width="25%">正片</th>
    <th width="25%">片尾</th>
  </tr>
  <tr>
    <td><img src="docs/images/v-cover.jpg" alt="竖版封面"></td>
    <td><img src="docs/images/v-terminal.jpg" alt="竖版终端"></td>
    <td><img src="docs/images/v-race.webp" alt="竖版正片"></td>
    <td><img src="docs/images/v-finale.webp" alt="竖版片尾"></td>
  </tr>
</table>

以上画面均截自同一支样片。含配乐和音效的完整样片见 [Releases](https://github.com/marswjf/agent-year-film/releases/latest)，包含横版和竖版。

## 环境要求

| 依赖 | 版本 | 用途 |
|---|---|---|
| Node.js | 18 或以上 | 预览与导出 |
| Chrome 或 Edge | 近期稳定版 | 绘制画面 |
| ffmpeg | 近期稳定版 | 视频编码与音频处理 |
| Python | 3.10 或以上 | 会话采集、节拍分析、音频合成 |
| PowerShell 和 `gemini-api` 命令行工具 | PowerShell 7 | 可选，仅用于通过脚本调用 Lyria 生成配乐 |

会话采集只使用 Python 标准库。节拍分析、音频合成和定格图拼接需要安装以下 Python 依赖：

```bash
pip install numpy scipy pillow matplotlib
```

完整流程目前仅在 Windows 11 上验证。

## 快速开始

### 安装

将仓库克隆到 Agent 的技能目录。以下命令适用于 Bash；在 PowerShell 中执行时，将路径开头的 `~` 替换为 `$HOME`。

```bash
# Claude Code
git clone https://github.com/marswjf/agent-year-film ~/.claude/skills/agent-year-film

# Codex
git clone https://github.com/marswjf/agent-year-film ~/.agents/skills/agent-year-film
```

其他支持 `SKILL.md` 的 Agent 可将仓库克隆到对应的技能目录。

### 预览示例

仓库包含一套虚构的示例数据，可用于检查运行环境。预览示例不会读取本机会话。以下命令使用 Claude Code 的安装路径，Codex 使用者需替换为对应路径。

```bash
node ~/.claude/skills/agent-year-film/scripts/scaffold.mjs my-year
cd my-year
node tools/setup.mjs    # 安装 Node.js 依赖，检查 ffmpeg、浏览器和 Python 依赖
node tools/serve.mjs    # 启动预览服务
```

在浏览器中打开 `http://127.0.0.1:5180/year.html`，按空格键播放。竖版的地址为 `http://127.0.0.1:5180/year.html?layout=portrait`。

### 制作短片

在已安装本技能的 Agent 中输入：

```text
使用 agent-year-film 制作我的 2026 年度回顾
```

Agent 会新建独立的工程目录，按照下一节的流程依次执行各步骤的命令，并在每个阶段结束时请使用者确认结果。下文列出的命令供手动执行时参考。

## 工作流程

```mermaid
flowchart LR
  A[采集会话] --> B[生成摘要] --> C[采访与分镜] --> D[配乐与节拍对齐] --> E[渲染导出]
```

### 1. 采集会话

采集脚本以只读方式解析会话文件，清洗后保留使用者的输入和助手每轮的最后一段回复。各工具原始记录中可读取的范围如下：

| 工具 | 可读取的内容 | Token 用量 |
|---|---|---|
| Claude Code | 完整对话；已被客户端清理的会话仅保留使用者输入 | 支持 |
| Codex | 完整对话 | 支持 |
| Cursor | 完整对话 | 支持 |
| Kiro | 每次执行的输入和最后一段回复 | 不支持 |
| Antigravity（桌面版和命令行版） | 完整对话；部分旧会话仅有标题和摘要 | 不支持 |
| Trae | 仅有会话时间，正文已加密；只用于活跃度统计 | 不支持 |

WorkBuddy、OpenCode 等工具暂无内置支持，可由 Agent 参照现有的采集脚本编写，方法见 [sources.md](references/sources.md)。会话分布在多台电脑时，可将目录复制到同一台电脑，通过采集脚本的 `--path` 参数合并处理。

Claude Code 会定期清理旧会话，建议尽早执行本步骤以保留记录。

### 2. 生成摘要

本阶段为每个会话生成结构化摘要，并按日期汇总成时间线。摘要有两种生成方式：

| 方式 | 说明 | 适用情况 |
|---|---|---|
| 外部 API（推荐） | 调用 OpenAI 兼容接口批量处理，支持限速，中断后可继续处理 | 已有可用的 API |
| 子代理 | 由当前 Agent 派发子代理处理，消耗较多订阅额度 | 没有可用的 API，且订阅额度充足 |

使用外部 API 时，需设置以下环境变量，或将其写入文件并通过 `--env` 参数指定：

```bash
YEAR_FILM_BASE_URL=https://example.com/v1
YEAR_FILM_API_KEY=your-api-key
YEAR_FILM_MODEL=model-name
```

全量处理前，可先估算请求数量和字数，并抽取少量会话检查摘要质量。主要项目确定后，可使用同一接口从会话中提取功能名称和技术名称，供画面标签和技术栈使用。

### 3. 采访与分镜

Agent 根据时间线向使用者提问，确定受众、主要项目、重点事件和不公开的内容，然后编写分镜和字幕，由使用者最终确认。

短片内容保存在三个文件中。渲染代码不包含具体内容，替换这三个文件即可生成另一支短片。

| 文件 | 内容 |
|---|---|
| `text.json` | 画面中的全部文字，包括字幕、项目名称、功能名称和终端内容 |
| `script.json` | 镜头起止、彗星顺序、机位和动效，时间以配乐的小节和拍为单位 |
| `year.json` | 每日 Token 用量和项目活跃程度，由脚本根据采集结果生成 |

### 4. 配乐与节拍对齐

配乐有以下三种来源：

- 使用 Suno 等工具生成，提示词由 Agent 根据分镜编写。
- 使用 Google AI Studio 的 API 密钥调用 Lyria 批量生成候选曲目，按首计费。
- 使用已有的音频文件。

脚本分析配乐的节拍，将 `script.json` 中的小节和拍换算为实际时间，并合成键盘声和转场音效。更换配乐后需重新分析节拍；如果新配乐的段落结构不同，还需调整各镜头所在的小节。

### 5. 渲染导出

导出时，无头模式的 Chrome 或 Edge 使用 Canvas 2D 逐帧绘制画面，分段并行处理，再由 ffmpeg 编码视频并合成音频。

```bash
node tools/render_all.mjs --parts 3                       # 横版
node tools/render_all.mjs --parts 3 --layout portrait     # 竖版
```

`--parts` 为并行段数，每段占用约 1 至 2 GB 内存。在 16 核笔记本电脑上，导出一支三分钟短片的单个版式需要 6 至 9 分钟。成片默认保存在工程的 `.build/out/` 目录，横版为 `year.mp4`，竖版为 `year_v.mp4`。

调整画面时，可以只导出指定时刻的定格图，无需导出完整视频：

```bash
node tools/render_year.mjs --stills 16,33,50              # 单位为秒，竖版加 --layout portrait
```

## 定制

### 画面

画面由七个图层组成，从后到前依次为：

| 图层 | 内容 |
|---|---|
| 星空 | 星云、远景恒星、星系和星尘 |
| 背景彗星 | 未命名的小彗星，代表其余项目 |
| 项目彗星 | 主要项目及其拖尾 |
| 动效 | 冲击波、光点汇聚和爆发 |
| 项目标签 | 项目名称和功能名称，自动避让其他文字 |
| 信息与字幕 | 日期、近期事件、Token 用量、技术栈和字幕 |
| 终端窗口 | 片头与片尾的终端界面 |

参数说明见 [spec.md](references/spec.md)，画面设计规则见 [visual-language.md](references/visual-language.md)。

### 终端界面

默认终端界面依据 Claude Code 的实际界面绘制，也可以替换为 Codex、Antigravity 或 WorkBuddy 等工具的界面：

- 命令行工具：使用 `scripts/tui/` 中的脚本抓取界面的字符和颜色，再由 Agent 据此修改绘制代码。
- 桌面应用：提供界面截图，由 Agent 据此修改绘制代码。

具体方法见 [terminal-ui.md](references/terminal-ui.md)。

## 目录结构

```text
SKILL.md              技能入口
workflows/            各阶段的操作步骤
references/           数据来源、参数、画面和配乐说明
scripts/scaffold.mjs  新建短片工程
scripts/sessions/     会话采集、清洗与摘要
scripts/music/        配乐生成
scripts/tui/          终端界面抓取
engine/               渲染框架与示例数据
```

## 隐私与数据

- 会话文件以只读方式打开，采集结果仅写入使用者指定的目录。采集过程不联网。
- 使用外部 API 生成摘要和提取名称时，清洗后的对话会发送至使用者配置的 API。发送前，Agent 会说明目标地址和数据量，并征得使用者同意。
- 使用子代理时，对话由当前 Agent 的服务商处理。
- 脚本在发送前会自动遮盖常见格式的密钥和密码，但无法识别所有敏感信息。涉密项目应在发送前排除。
- 使用者可指定不公开的名称，Agent 会在编写分镜时避开，并在导出后再次核对画面中的名称。

## 已知限制

- macOS 和 Linux 的会话路径尚未实测，路径不符时可用 `--path` 指定。
- AI 编码工具更新后可能改变会话格式。如遇解析失败，请提交 Issue 并附上脱敏样例。

## 社区

欢迎在 [LINUX DO](https://linux.do) 社区交流使用经验和改进建议。

## 许可

代码和文档采用 [MIT](LICENSE) 许可证。随附的 Cascadia Mono 字体采用 [SIL OFL 1.1](engine/assets/fonts/OFL.txt) 许可证。样片的画面内容和配乐仅供展示，不适用 MIT 许可证。
