# 互评与提交代码验证

互评是针对具体账号、具体作业和具体待评提交的评分行为。只有用户明确要求为该账号完成互评时，才运行会写入评价的命令。

## 1. 进入任务

从课程作业列表的“去批阅”取得互评首页 URL，查询参数中应保留 `isPiYue=isPiYue`。先采集页面：

```powershell
node "$skill\scripts\uplus.cjs" collect-review `
  --profile <session-dir> `
  --review-url "<review-index-url>" `
  --out <workdir>\reviews
```

- 默认只采集显示“未批阅/去批阅”的任务；`--tasks 1,2` 选指定序号，`--all` 读取全部可打开任务。
- `reviews/task1.json` 保存每题的页面文本、控件状态、URL 和截图；`task1.txt` 便于阅读。
- 逐份阅读学生提交。不要仅凭代码长度、格式或输出猜测质量；按题给常量、类接口、继承关系、多态要求和评分量规判断。

## 2. 需要实际编译运行时

`verify-cpp` 从 `task*.txt` 的“我的答案”提取 C++ 代码：

```powershell
node "$skill\scripts\uplus.cjs" verify-cpp `
  --reviews <workdir>\reviews `
  --out <workdir>\reviews\verify `
  --questions 76,77,78
```

- 默认只编译并写 `results.json`；确认算法和预期输出后，才加 `--run`。`--run` 会启动学生提交的可执行文件，超时并不等于安全沙箱。只在隔离目录或受控环境执行，不把网络口令、私人文件或账号会话暴露给它。
- 如果题目给出的类接口、常量或预期输出与编译运行不一致，以题目要求为准评分，并记录实测输出。
- 编译成功、运行输出正确只证明可观察行为；仍须检查是否绕过题给基类、是否满足封装、继承、多态等明确要求。

## 3. 准备评分计划

为每个互评任务单独写一个 JSON，不在脚本中硬编码分数或评语：

```json
{
  "title": "任务一",
  "answers": [
    {
      "question": 76,
      "score": "8",
      "comment": "依据题目要求说明得分点、扣分点；写明满分或扣分理由。"
    }
  ]
}
```

分数不得超过该题满分；差额要与评语中的扣分理由一致。评语应针对该份提交，不复制无关模板。

## 4. 写入与最终确认

```powershell
node "$skill\scripts\uplus.cjs" grade-review `
  --profile <session-dir> `
  --review-url "<review-index-url>" `
  --task-number 1 `
  --plan <workdir>\plan-task1.json `
  --out <workdir>\grading\task1
```

**重要：** 输入分数后平台会自动保存；不加 `--confirm` 只是不点击“批阅完成”的最终确认，并不是无副作用的预览。只有准备并核对整份评分计划后才运行该命令。

检查 `task-1-prepared.json` 中每题的回填分数、评语、网络响应，以及截图。确认无误且已获授权后，再加 `--confirm`：

```powershell
node "$skill\scripts\uplus.cjs" grade-review `
  --profile <session-dir> `
  --review-url "<review-index-url>" `
  --task-number 1 `
  --plan <workdir>\plan-task1.json `
  --out <workdir>\grading\task1 `
  --confirm
```

最终以 `task-1-submission.json` 的响应、`task-1-after-confirm-*.png` 和重新打开的互评首页为准。首页应显示该任务“已批阅”，课程作业列表中的进度应相应增加。
