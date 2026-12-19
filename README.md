# U+ Coursework

一个面向 [U+ 平台](https://www.eduplus.net) 学校课程的通用 Agent Skill，用于读取各科作业、准备和保存答案、提交前校验、提交，以及按量规完成互评。

项目不包含任何真实账号、Cookie、Token、课程答案或学校专属 ID。登录会话、题目、答案和提交证据都保存在使用者自己指定的目录中。

## 功能

- 在可见浏览器中由使用者手动登录，并保存独立会话
- 核对当前账号、课程、待做作业、截止时间及互评进度
- 抓取客观题的题干、题型、分值、选项和元数据
- 批量保存答案到草稿，并逐题回读服务器状态
- 在同一题库题序随机重排时，按原始题号、题干、题型和分值审计映射
- 默认执行无副作用的提交前检查，仅在显式传入 `--confirm` 时最终提交
- 填写 CKEditor 简答题，回访文本并保留截图
- 采集互评提交、提取并编译 C++ 代码、填写评分和评语
- 在每个阶段生成本地 JSON 报告和截图，便于复核失败原因

详细使用方法见 [USAGE.md](USAGE.md)，Agent 操作规范见 [SKILL.md](SKILL.md)。

## 支持的 Agent

本项目按 Codex Skill 的 `SKILL.md` 结构组织，核心代码是标准 Node.js CLI，不依赖 Codex 专属 API。

- **Codex**：克隆到 `~/.codex/skills/uplus-coursework` 后，通过 `$uplus-coursework` 使用。
- **其他能读取文件并执行终端命令的 Agent**：把 `SKILL.md` 和 `USAGE.md` 作为指令，让 Agent 调用 `scripts/uplus.cjs`。
- **不自动发现 Skill 的 Agent**：需要把说明转换为该 Agent 的规则或工具定义；底层脚本可继续使用。
- `agents/openai.yaml` 仅提供 Codex 界面元数据，其他 Agent 可以忽略。

## 环境要求

- Node.js 18 或更高版本，推荐 Node.js 20+
- [Playwright](https://playwright.dev/) `1.62.1` 或兼容版本
- Microsoft Edge、Google Chrome，或 Playwright 自带的 Chromium
- 可访问 U+ 平台的网络

当前版本主要在 **Windows + Codex + Microsoft Edge + Playwright** 上验证。脚本使用 Node.js 标准路径 API，并包含 Linux/macOS 的非 Edge 启动逻辑，但这两个平台尚未经过完整实机测试。

## 安装为 Codex Skill

```powershell
git clone <你的仓库地址> "$env:USERPROFILE\.codex\skills\uplus-coursework"
Set-Location "$env:USERPROFILE\.codex\skills\uplus-coursework"
npm install
node .\scripts\selftest.cjs
```

如果电脑已经安装 Microsoft Edge，Windows 上的脚本默认直接使用 Edge。Linux、macOS 或没有兼容浏览器的环境还需要：

```bash
npx playwright install chromium
```

也可以在 Codex 中直接安装后使用：

```text
使用 $uplus-coursework 登录 U+，先核对账号和待办，不要提交。
```

## 直接运行 CLI

```powershell
$skill = "C:\path\to\uplus-coursework"
$u = "$skill\scripts\uplus.cjs"
$profile = ".\work\sessions\student-a\browser-profile"

node $u login --profile $profile
node $u inspect --profile $profile --out .\work\sessions\student-a\artifacts
node $u courses --profile $profile
```

`login` 会打开可见浏览器，由使用者手动输入账号、密码或验证码。密码、验证码、Cookie 和 token 不应发送到聊天或写入仓库。

常用命令：

| 命令 | 用途 |
|---|---|
| `login` / `inspect` | 保存独立登录会话；核对账号与课程 |
| `courses` / `assignments` | 查看课程、作业、截止时间和状态 |
| `open` / `fetch` | 打开目标作业并读取题目 |
| `map-answers` | 对题序重排的同一题库进行安全映射 |
| `save` | 写入客观题答案并逐题回读 |
| `submit [--confirm]` | 提交前校验；只有 `--confirm` 才最终提交 |
| `fill-rich` / `submit-page` | 富文本填写、回访和提交 |
| `collect-review` / `grade-review` | 采集互评任务；填写评分与评语 |
| `verify-cpp` | 编译互评中的 C++ 代码；`--run` 才运行 |

运行完整帮助：

```powershell
node $u help
```

## 仓库目录

```text
uplus-coursework/
├── .gitattributes
├── .gitignore
├── LICENSE
├── README.md
├── SKILL.md
├── USAGE.md
├── package.json
├── agents/
│   └── openai.yaml
├── references/
│   ├── data-formats.md
│   └── peer-review.md
└── scripts/
    ├── selftest.cjs
    ├── uplus.cjs
    └── lib/
        ├── assignments.cjs
        ├── core.cjs
        └── reviews.cjs
```

运行时请使用独立目录，不要把下列内容放进仓库：

```text
work/
├── sessions/          浏览器会话，等同于已登录凭据
├── assignments/       题目、答案、保存与提交回执
└── reviews/           互评文本、代码、评分计划和截图
```

## 安全边界

- 每个账号使用不同的 `--profile` 目录。
- `save`、`fill-rich` 和逐题评分都会立即写入平台；`--confirm` 只控制最终提交或“批阅完成”，不加它并不总是无副作用。
- 只有使用者明确要求并授权时，才可提交作业、填写评分或点击最终确认。
- `verify-cpp --run` 会运行其他学生提交的可执行文件。超时控制不是安全沙箱，不要在含有私人凭据的环境中运行不可信代码。
- U+ 的页面选择器和内部接口可能更新。出现结构变化、回读不一致或提交状态不明时，应停止操作并根据截图和日志维护脚本。
- 使用者应只操作自己有权使用的账号，并遵守学校、教师和平台的学术诚信及互评规定。

## 验证

```powershell
node .\scripts\selftest.cjs
node .\scripts\uplus.cjs help
```

离线自测覆盖参数解析、答案规范化、HTML 解码、富文本报告保护、互评计划规范、题号映射基础规则和 C++ 任务文件发现。真实 U+ 页面流程仍需在使用者自己的环境中授权验证。

## 许可证

[MIT License](LICENSE)
