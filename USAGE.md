# U+ 课程作业助手使用说明

`uplus-coursework` 是给 Codex 使用的 U+ 平台课程作业工具。它可以帮助你：

- 在独立浏览器会话中登录 U+，核对当前账号和课程；
- 查看某门课的待做作业、截止时间、提交状态和互评进度；
- 读取客观题或简答题，经过作答、保存、回读后再提交；
- 在同一题库题序变化时重新映射并核对答案；
- 阅读互评提交、编译 C++ 代码、填写评分与评语。

它不会把账号、密码、Cookie、课程答案写进工具本身，也不会替你判断是否已经获得提交或评分授权。

## 一、最简单的用法

在 Codex 对话中直接写 `$uplus-coursework`，再说明账号会话、课程和任务即可。例如：

```text
使用 $uplus-coursework，用 work\sessions\student-a\browser-profile
这个会话登录 U+。我会在弹出的窗口手动登录。登录后先核对账号和待办，
暂时不要保存或提交。
```

核对无误后，再发：

```text
使用 $uplus-coursework，完成“课程名称”里的“作业名称”。
先读取题目并保存、回读；确认答案完整无误后提交，最后检查提交状态。
```

不确定答案或评语时，可以先要求只做准备：

```text
使用 $uplus-coursework 读取这门课的这份作业，整理题目和答案。
先不要写入平台，把答案和不确定之处给我看。
```

也可以分阶段授权：

```text
先把答案保存到草稿并给我回读报告，不要提交。
```

```text
检查通过，现在提交这份作业，完成后告诉我平台最终状态。
```

## 二、第一次登录

每个 U+ 账号使用一个独立会话目录。目录名可以自己取，不要和别人的混用：

```powershell
$skill = "$env:USERPROFILE\.codex\skills\uplus-coursework"
$u = "$skill\scripts\uplus.cjs"
$profile = ".\work\sessions\student-a\browser-profile"

node $u login --profile $profile
```

运行后会打开一个可见的 Microsoft Edge 窗口：

1. 在窗口中手动输入账号、密码或完成验证码。
2. 不需要把密码、验证码或 Cookie 发到聊天里。
3. 检测到已登录的学生工作台后，浏览器会自动关闭并保存会话。

随后核对实际登录的是谁：

```powershell
node $u inspect --profile $profile --out .\work\sessions\student-a\artifacts
```

输出中的 `accountLabel` 是当前会话显示的账号名称。确认是目标账号后再继续。

如果登录窗口已经打开但迟迟没有自动关闭，请确认页面已经进入 U+ 学生工作台；仍无法识别时关闭该窗口后重新运行 `login`。若之前的会话过期，也用同一个 `$profile` 再运行一次 `login`。

## 三、换用另一个人的账号

不要覆盖已有账号的会话，也不要多人共用一个 `browser-profile`。为另一个账号新建不同目录：

```powershell
$otherProfile = ".\work\sessions\student-b\browser-profile"
node $u login --profile $otherProfile
node $u inspect --profile $otherProfile --out .\work\sessions\student-b\artifacts
```

之后每条命令都传对应的 `--profile`。在得到明确授权前，不要把一个人的答案、评分或提交操作用到另一个人的账号。

## 四、查看课程和待办

列出当前账号的学校课程：

```powershell
node $u courses --profile $profile
```

查看指定课程的作业和互评。`--course` 可以写课程名称或列表中的数字索引：

```powershell
node $u assignments `
  --profile $profile `
  --course "课程名称" `
  --out .\work\sessions\student-a\artifacts
```

重点看每项作业的：

- `title`：平台实际标题；
- `deadline`、`reviewDeadline`：提交或批阅截止时间；
- `state`、`buttons`、`score`：当前是否需要做、是否已提交或已评分；
- `peerDone / peerTotal`：互评完成了多少项。

如果口头说的章节和平台标题不一致，以平台实际标题、截止时间和状态为准；无法确定唯一目标时，助手应先询问。

## 五、完成客观题作业

下面以“课程名称”里的“作业名称”为例。将作业目录换成自己的独立路径：

```powershell
$workdir = ".\work\assignments\student-a\coursework-1"

node $u open `
  --profile $profile `
  --course "课程名称" `
  --assignment "作业名称" `
  --workdir $workdir

node $u fetch --profile $profile --workdir $workdir
```

`open` 打开目标作业并保存 `assignment.json` 和页面截图；`fetch` 读取题目、题型、分值和选项信息，生成：

- `questions-readable.json`：适合阅读的题干、当前题序和原始题号；
- `questions.json`：包含选项 HTML、图片和平台原始元数据；
- `assignment.json`：目标作业的 URL 和标识。

由 Codex 或使用者根据真实题目准备 `answers.json`。它是当前账号题序下的答案文件，格式可参考：

```json
{
  "answers": [
    {
      "position": 1,
      "type": "tf",
      "value": "false",
      "note": "判断依据"
    },
    {
      "position": 2,
      "type": "single",
      "value": "C",
      "note": "选择依据"
    }
  ]
}
```

答案准备好后写入草稿：

```powershell
node $u save --profile $profile --workdir $workdir
```

查看 `save-report.json`：

- `mismatches` 应为空。它表示答案没有成功保存，或平台回读值仍与提交值不同。
- `fillFailures` 是平台对填空题的即时校验结果。出现 `false` 时先检查答案格式和内容；如果确认答案正确、平台却因 `<`、`>` 等字符转义异常而判错，应保留正确文本并明确告知使用者，不要改成错误答案。

先运行无副作用的提交前校验：

```powershell
node $u submit --profile $profile --workdir $workdir
```

这一步只检查草稿是否完整、平台回读是否一致，不会点击最终提交。检查通过并已获明确授权后，才加 `--confirm`：

```powershell
node $u submit --profile $profile --workdir $workdir --confirm
```

最终应同时看到：

1. `artifacts/page-submission-report.json` 中 `confirmed: true`；
2. 提交后的截图和接口回执显示成功；
3. 再次运行 `assignments` 时，课程页面显示“撤回作业”“已提交”或对应状态。

如果平台尚未出分，应表述为“已提交，成绩待发布”，不能把没有显示分数说成零分或失败。

## 六、同一题库换了账号或题序

同一门课的同一份作业，在不同账号里可能随机重排题目。若已有源账号的完整题目和答案，可新建目标作业目录并抓取目标题目，然后运行：

```powershell
node $u map-answers `
  --source .\work\assignments\source-account\coursework-1 `
  --workdir .\work\assignments\target-account\coursework-1
```

脚本按原始题号、完整题干、题型和分值核对；发现不一致，或平台标记选项可能乱序时会停止自动映射。完成后：

1. 查看 `mapping-audit.json` 中每个目标题号对应的源题；
2. 再运行目标账号的 `save`；
3. 检查每一题的回读报告后才决定是否提交。

不能只按“第 1 题、第 2 题”的位置复制另一账号的答案。

## 七、简答题或富文本答案

对于需要在编辑器中输入的简答题，把完整答案写入 `answers.json`。Codex 会运行 `fill-rich` 自动填写，并重新访问各题核对：

```powershell
node $u fill-rich --profile $profile --workdir $workdir
```

检查 `fill-report.json` 和 `artifacts/rich-position-*.png`：

- 每个 `persisted` 项的 `nonEmpty` 应为 `true`；
- 尽量要求 `normalizedEqual: true`；
- 检查公式、上下标、符号、换行、代码和最后一段是否完整。

确认并获授权后提交：

```powershell
node $u submit-page --profile $profile --workdir $workdir --confirm
```

若回访文本非空但与预期不完全相同，工具默认拒绝提交。只有检查截图和回访文本后，确认差异只是编辑器对空格或格式的规范化，才可加：

```powershell
node $u submit-page `
  --profile $profile `
  --workdir $workdir `
  --confirm `
  --accept-rich-diff
```

不要用它掩盖被截断、漏字、公式损坏等问题。`--skip-fill-report` 只适用于已经人工检查页面且确实没有报告文件的特殊情况。

## 八、互评

互评会写入另一个学生的分数和评语。只有账号所有者明确要求完成某项互评时才执行。

从该账号课程作业列表的互评入口取得 URL，先采集待批任务：

```powershell
node $u collect-review `
  --profile $profile `
  --review-url "互评首页URL" `
  --out .\work\reviews\student-a\test-2
```

默认采集“未批阅/去批阅”的任务；可用 `--tasks 1,2` 指定任务，或加 `--all` 读取全部可打开任务。每份任务的代码、文本和截图保存在输出目录。

### 编译代码

```powershell
node $u verify-cpp `
  --reviews .\work\reviews\student-a\test-2 `
  --out .\work\reviews\student-a\test-2\verify `
  --questions 76,77,78
```

默认只编译并生成 `results.json`。确认源码可信且需要观察程序输出时，才加 `--run`。运行学生代码可能产生任意本机操作，超时控制不是安全沙箱，不应向不可信程序暴露账号、密钥或私人文件。

### 填写评分和评语

针对每个任务单独写评分计划，例如 `plan-task1.json`：

```json
{
  "title": "任务一",
  "answers": [
    {
      "question": 76,
      "score": "8",
      "comment": "说明得分点、扣分点和评分依据。"
    }
  ]
}
```

**注意：** 平台的分数和评语在逐题输入时会自动保存。`grade-review` 不加 `--confirm` 也不是无副作用的预览。

确认计划内容、账号和任务都正确后运行：

```powershell
node $u grade-review `
  --profile $profile `
  --review-url "互评首页URL" `
  --task-number 1 `
  --plan .\work\reviews\student-a\test-2\plan-task1.json `
  --out .\work\reviews\student-a\test-2\grading\task1 `
  --confirm
```

检查 `task-1-submission.json` 中的 `verified`、回填的分数与评语、响应日志和最终截图，并重新打开互评首页确认任务显示“已批阅”。

## 九、文件与隐私

建议把所有运行数据放在 `work` 目录下，并把工具本身与数据分开：

```text
work/
  sessions/                 浏览器登录会话，敏感，禁止分享
  assignments/              题目、答案、保存与提交报告
  reviews/                  互评文本、截图、编译结果和评分计划
```

注意：

- `browser-profile` 等价于已登录状态，不要上传、提交或发给别人。
- `answers.json`、题目抓取结果、评分计划和评语也是隐私数据。
- 不要把真实会话或平台数据复制进 `uplus-coursework` skill 目录。
- 聊天中只需说明要使用哪个本地 profile，不要把 Cookie、token 或密码发出来。

## 十、常见选项

| 选项 | 用途 |
|---|---|
| `--profile <目录>` | 指定独立账号会话 |
| `--workdir <目录>` | 指定某份作业的工作目录 |
| `--out <目录>` | 指定截图和报告输出目录 |
| `--course <名称或索引>` | 指定课程 |
| `--assignment <标题>` | 指定平台中的作业标题 |
| `--headed` | 非登录命令也显示浏览器，便于观察 |
| `--confirm` | 执行最终提交或批阅完成；只在明确授权后使用 |
| `--tasks 1,2` / `--all` | 指定互评任务或读取全部任务 |
| `--run` | 允许运行已经编译的学生程序 |

查看完整命令列表：

```powershell
node $u help
```

## 十一、出问题时如何判断

- **当前会话未登录**：重新运行 `login`，不要复用其他人的 profile。
- **找不到课程或作业**：先运行 `assignments`，以平台实际标题为准。
- **保存后仍有不一致**：查看 `save-report.json` 的 `mismatches`，不要继续提交。
- **填空题显示失败**：区分答案错误、格式不符和平台转义问题，保留证据。
- **页面结构变化或接口失败**：停止提交，保留日志和截图；U+ 页面更新后可能需要维护脚本。
- **最终状态不明**：不要仅凭“点过按钮”判断成功，应重新运行 `assignments` 或重新打开互评首页确认。

这份工具负责稳定地执行读取、保存、回读和提交流程；答案是否正确、评分是否符合量规，仍需要逐题审查并在提交前确认。
