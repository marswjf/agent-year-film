# agent-year-film

**把你和 AI Agent 一起干活的这一年，做成一支三分钟的年度回顾短片。**

![横版预览](docs/images/hero.webp)

![License](https://img.shields.io/badge/license-MIT-blue)
![Skill](https://img.shields.io/badge/type-Agent%20Skill-d97757)
![Layout](https://img.shields.io/badge/%E7%89%88%E5%BC%8F-16%3A9%20%2B%209%3A16-5FE3B5)

[看完整样片](https://github.com/marswjf/agent-year-film/releases/latest) · [五分钟看到示例](#五分钟看到示例) · [它是怎么做出来的](#从对话到成片) · [你的数据去了哪里](#你的数据去了哪里) · [改成你自己的](#改成你自己的)

---

## 为什么做这个

每到年底，听歌软件、外卖软件、支付软件都会给你一份年度回顾。

可这一年我花时间最多的地方是终端。我和 Claude Code、Codex 这些 Agent 聊了一千八百多个会话，做了一百六十多个项目，没有哪个软件替我总结过。

这些对话其实都还在你的硬盘上。所以我做了这个 Skill：它读取本机的 Agent 会话，整理出这一年做过的事，再像采访一样和你聊，最后渲染成一支有配乐、有剧情的短片。

**爱用 AI 的这帮人，也该有一份自己的年度回顾。** 不用翻一年的聊天记录，也不用学剪辑软件，和你的 Agent 聊几个晚上就行。

## 成片长什么样

你在终端里敲下一句话，镜头钻进窗口，里面是一片星空。**你的每个主要项目都是一颗彗星**：谁最近投入多，谁就冲在最前面；每做成一个功能，就有一粒光追上来并入它。时间先倒回年初，再一路飞到年底。

片尾，满天的彗星聚成「2026」，一粒粒落回终端，变成 `ls` 列出来的项目名。然后你敲下那条一年里敲过无数次的 `/compact`，把这一年交接给明年，屏幕像老电视一样收成一个点。

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/h-terminal.webp" alt="终端开场"><br><b>终端开场</b>：终端按真实的 Claude Code 逐格重画，不是录屏。镜头钻进去，就是星空</td>
    <td width="50%" valign="top"><img src="docs/images/h-fleet.webp" alt="时间倒流"><br><b>时间倒流</b>：先放出全年，然后日期往回滚、Tokens 往回掉，回到第一天</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/h-race.webp" alt="你追我赶"><br><b>你追我赶</b>：谁最近投入多，谁就冲到前面</td>
    <td width="50%" valign="top"><img src="docs/images/h-burst.webp" alt="汇聚爆发"><br><b>汇聚爆发</b>：大事来了：前面攒下的功能化成光点，汇进最亮的那一颗</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/h-gather.webp" alt="聚成年份"><br><b>聚成年份</b>：满天的彗星聚成「2026」，再一粒粒落回终端</td>
    <td width="50%" valign="top"><img src="docs/images/h-finale.webp" alt="交接关机"><br><b>交接关机</b>：敲下回车，给明年留一句话，然后关机</td>
  </tr>
</table>

横版发视频网站，竖版发朋友圈和短视频。两个版式共用一套文字、时间表和音乐，各有各的构图：

<p align="center">
  <img src="docs/images/v-cover.jpg" width="24%" alt="竖版封面">
  <img src="docs/images/v-terminal.jpg" width="24%" alt="竖版终端">
  <img src="docs/images/v-race.webp" width="24%" alt="竖版正片">
  <img src="docs/images/v-finale.webp" width="24%" alt="竖版片尾">
</p>

完整样片（横版、竖版，带声音）在 [Releases](https://github.com/marswjf/agent-year-film/releases/latest)。这是我自己的一年。

## 五分钟看到示例

**1. 装进你的 Agent**

```bash
# Claude Code
git clone https://github.com/marswjf/agent-year-film ~/.claude/skills/agent-year-film

# Codex
git clone https://github.com/marswjf/agent-year-film ~/.agents/skills/agent-year-film
```

其他支持 `SKILL.md` 的工具，克隆到它自己的技能目录即可。

**2. 先看一眼示例**（虚构的一年，不读你的任何数据）

```bash
node ~/.claude/skills/agent-year-film/scripts/scaffold.mjs my-year   # Codex 换成 ~/.agents/skills/…
cd my-year
node tools/setup.mjs     # 装依赖，检查 ffmpeg、浏览器、Python
node tools/serve.mjs     # 打开 http://127.0.0.1:5180/year.html，空格播放；竖版加 ?layout=portrait
```

**3. 对你的 Agent 说**

> 用 agent-year-film 回顾一下我的 2026 年

接下来它会带着你往下走。自己的片子要花几个晚上，大部分时间是在和 Agent 讨论「这一年到底该讲哪几件事」，这也是最有意思的部分。

**需要准备**：Node 18+、ffmpeg、Chrome 或 Edge、Python 3.10+。采集和清洗只用 Python 标准库；分析音乐和合成声音另需 `pip install numpy scipy pillow matplotlib`。导出时每段约占 1 到 2 GB 内存，内存小就少分几段。

## 你的数据去了哪里

- 会话文件**只读**，清洗后的内容只写进你指定的工作目录。盘点和清洗**不联网**。
- 摘要和标签提取会把清洗后的对话发给**你自己填的接口**。发送前 Agent 要先说明发给哪个域名、一共多少字，你同意了才发。
- 选子代理模式时，对话由你当前使用的 Agent 处理，走的是它的服务。
- 发送前会自动遮盖密钥、口令样式的字符串。它不能保证覆盖所有敏感内容，涉密的项目请先排除。
- 公司项目不想露出？开工前会先和你定一份「不出现清单」，成片后再逐项核对彗星名、技术栈和片尾滚过的项目名。

## 从对话到成片

```mermaid
flowchart LR
  A["本机会话<br/>Claude Code · Codex · Kiro …"] --> B["清洗<br/>去掉工具调用和思考过程"]
  B --> C["摘要<br/>外接 API 或子代理"]
  C --> D["采访<br/>Agent 问，你来讲"]
  D --> E["分镜<br/>一镜一句字幕"]
  E --> F["配乐<br/>Suno 或 Gemini API"]
  F --> G["卡点<br/>每一镜对齐小节"]
  G --> H["渲染<br/>横版 + 竖版"]
```

### 1. 读会话，只留人话

会话文件里绝大部分是工具调用、命令输出和思考过程。脚本把它们全部去掉，只保留**你说的话**和 **Agent 每轮最后的回复**。以我最近五天为例：50 个会话，清洗后只剩十七万多字。

| 工具 | 能读到什么 | Token 统计 |
|---|---|:---:|
| Claude Code | 完整对话。旧会话会被客户端定期清理，清理后只剩你的输入 | 有 |
| Codex | 完整对话 | 有 |
| Cursor | 完整对话 | 有 |
| Kiro | 每次执行的输入和最后回复 | 无 |
| Antigravity（桌面版、命令行版） | 完整对话；缺日志的旧会话只剩标题和摘要 | 无 |
| Trae | 聊天库加密，只有时间，没有正文 | 无 |
| WorkBuddy、OpenCode 和其他 | 让你的 Agent 照着现有的适配器写一个，步骤在 [`references/sources.md`](references/sources.md) | |

换过电脑，或者公司和家里各有一台？把另一台的会话目录拷过来，用 `--path` 指过去，可以合并成一年。

> Claude Code 会定期清理旧会话。哪怕暂时不做片子，也建议先把采集这一步跑了，把这一年存下来。

### 2. 摘要，两种模式

| 模式 | 适合谁 | 怎么跑 |
|---|---|---|
| **外接 API**（推荐） | 手里有 OpenAI 兼容接口的人，免费额度、自建网关都行 | 填 `YEAR_FILM_BASE_URL`、`YEAR_FILM_API_KEY`、`YEAR_FILM_MODEL`，脚本批量跑，限速和断点续跑都处理好了 |
| **子代理** | 订阅额度充足，不想配接口的人 | 脚本生成任务书，由你的 Agent 派子代理逐份处理。很耗额度 |

全量之前，Agent 会先估算要发多少字、多少次请求，再抽 20 个会话试跑，质量满意了才继续。摘要是粗活，用便宜的快速模型就够，不必上旗舰。

### 3. 采访，由你来讲

有了时间线，Agent 会像采访一样问你：这片子给谁看？哪几条是主线？最得意的是哪几件事？有没有哪一天突然出了大事？哪些名字不能出现？

**每一句字幕都由你定**，Agent 只起草、提醒、核对日期。

### 4. 分镜和参数

项目不多也没关系，四五条主线就能撑起一支片子。

聊完之后，你的一年会被抽象成三份文件。代码里不写任何人的内容，换掉这三份文件，就是另一个人的片子。

| 文件 | 管什么 |
|---|---|
| `text.json` | 画面上的每一个字：字幕、项目名、功能标签、终端里的对话 |
| `script.json` | 什么时候出现、谁追上谁、镜头在哪。时刻一律写成「第几小节第几拍」 |
| `year.json` | 每天的用量和每个项目的活跃度，由采集结果自动生成 |

### 5. 配乐和卡点

- **Suno 等网页工具**：Agent 按你的分镜写提示词，你去生成、挑选。
- **Google Lyria**：用你自己的 AI Studio（Gemini API）密钥，一次抽几首候选来比，脚本在 [`scripts/music`](scripts/music)。按首计费，价格以 Google 为准。

选定之后，脚本分析出每一拍的位置，画面跟着拍子走：项目入场、冲击波、片尾大字都落在拍点上。换一首曲子，重新分析拍点，所有镜头会对齐新的节拍；高潮的位置不一样时，再让 Agent 挪一挪小节。键盘声和各种音效也是按时刻表合成的。

### 6. 渲染

浏览器用 Canvas 2D 逐帧绘制，无头 Chrome 分段并行导出，ffmpeg 编码。三分钟的片子，一个版式在 16 核笔记本上约 6 分钟。

调画面时不用每次都导出整片：先出几十张定格图拼成一张联系表，你用大白话说哪里不对，攒成一批再导出。

## 改成你自己的

这个仓库给的是一个能跑的成品框架和一套做法，细节留给你和你的 Agent 去调。我自己那支片子来回改了几十轮。

**主力不是 Claude Code？** 终端界面可以换。仓库自带抓取脚本，可以启动真实的命令行工具，把每一格的字符和颜色采下来，让 Agent 照着重画成 Codex、Antigravity 命令行版或其他终端工具。桌面软件没法这样抓，截一张图给 Agent 照着画。做法在 [`references/terminal-ui.md`](references/terminal-ui.md)。

**想换画面？** 画面从后到前叠了七层：

| 层 | 内容 |
|---|---|
| 星空 | 星云、远星、星系，随速度拉长的星尘 |
| 舰队 | 上百颗无名的小彗星，是你这一年其余的项目 |
| 彗星 | 主线项目，带光粒拖尾，按投入排位 |
| 动效 | 冲击波、汇入、散开、爆发 |
| 标签 | 项目名和功能，自动避让，越落后越小越淡 |
| 信息 | 日期、最近事件、累计 Tokens、技术栈、字幕 |
| 终端 | 开场和片尾的窗口，逐格重绘的 Claude Code 界面 |

动手前先看 [`references/visual-language.md`](references/visual-language.md)。里面写了每个元素的含义、二十条画面规则，以及一张「试过、不要再用」的清单，都是被否掉的版本换来的。

**想查字段？** 所有参数都在 [`references/spec.md`](references/spec.md)。

<details>
<summary>目录结构</summary>

```
SKILL.md              Agent 的入口：流程、约束、该读哪份文件
workflows/            四个阶段：采集与摘要 → 时间线与聚合 → 参数与画面 → 配乐与导出
references/           会话来源、标签与文案、参数字段、画面规则、终端界面、配乐
scripts/sessions/     采集、清洗、摘要、标签提取（Python，只用标准库）
scripts/music/        用 Gemini API 批量生成候选配乐
scripts/tui/          抓取真实终端界面
engine/               短片框架和一套虚构的示例
```

</details>

## 目前的限制

- 在 Windows 11 上完整做过一支片子。macOS 和 Linux 的会话路径按惯例推出，还没有实测；路径不对时可以用 `--path` 指定。
- 各家工具会改会话格式，读不出来时欢迎提 Issue，最好附上脱敏后的几行样例。
- 用命令行批量生成配乐需要 PowerShell 7；用 Suno 或自己准备曲子不受影响。

## 许可

代码和文档用 [MIT](LICENSE) 许可。随仓库分发的 Cascadia Mono 字体用 [SIL OFL 1.1](engine/assets/fonts/OFL.txt) 许可。样片的画面内容和配乐仅供展示。

Claude Code、Codex 等名称归各自的所有者，本项目与它们没有从属关系。
