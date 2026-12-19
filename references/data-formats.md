# 工作目录与数据格式

`uplus.cjs` 把每个账号会话、每份作业和每次提交的证据分开保存。不要把浏览器 profile、平台原始页面或答案文件复制进 skill 目录。

## 目录

```text
work/
  session-a/
    browser-profile/             Playwright 持久化登录会话
    artifacts/                   inspect、assignments 的截图和报告
  assignment-1/
    assignment.json              open/fetch 写入的作业 URL 与 ID
    questions.json               题目列表、详情、发布信息的原始响应
    questions-readable.json      适合模型阅读和逐题定位的摘要
    answers.json                 当前账号题序下的待保存答案
    mapping-audit.json           跨账号题序映射的审计记录
    save-report.json             每题 PUT 结果与回读详情
    pre-submit-verification.json 提交前服务器状态核对
    artifacts/
      before-submit-*.png
      submit-dialog-*.png
      page-submission-report.json
      after-submit-*.png
```

`assignment.json` 保存去除查询参数后的作答页 URL、`publishId` 和 `homeworkId`。URL 不应包含验证码、登录票据或其他账号凭据；会话只保存在 `browser-profile`。

## `questions-readable.json`

每项包含：

```json
{
  "position": 1,
  "id": "question-id",
  "orderNumber": 27,
  "qsnType": 3,
  "everyScore": 1,
  "label": "章节标签",
  "userAnswer": null,
  "title": "去除 HTML 后的题干"
}
```

- `position` 是当前账号实际显示顺序，从 1 开始。
- `orderNumber` 是同一作业中较稳定的原始题号，可用于题序重排后的匹配。
- `qsnType`、`everyScore` 必须与原始响应一起核对。图片、选项 HTML 在 `questions.json` 的 `details` 中。

## `answers.json`

推荐格式：

```json
{
  "answers": [
    {
      "position": 1,
      "type": "tf",
      "value": "false",
      "note": "简短解析或证据",
      "originalOrderNumber": 27
    },
    {
      "position": 2,
      "type": "fill",
      "value": "答案文本",
      "note": "依据"
    }
  ]
}
```

- `position` 必填，也可兼容旧字段 `q`。
- `value` 必填。判断题使用 `true`/`false`；单选题使用平台选项字母；多空填空题沿用平台保存草稿时的分隔格式，并在 `save-report.json` 中确认逐空结果。
- `originalOrderNumber` 可选；存在时 `save` 会拒绝与当前账号题目不一致的映射。
- `type`、`note` 用于审计，不发送给平台。

`map-answers` 写出的答案按目标账号新题序排列并带有 `originalOrderNumber`。不要在题序不同的账号中直接复制只有 `position` 的旧文件。

## 回读与判分

`save` 对每题执行保存后立即请求详情：

- `mismatches`：保存失败，或服务器回读值与提交值在 HTML 实体解码后仍不同。必须修正，不能提交。
- `fillFailures`：平台对填空题给出 `fillBlankResult` 且至少一空为 `false`。先区分答案错误与平台比较问题。部分平台会正常保存并显示 `<`、`>`，但自动比较仍失败；这类情况要有证据地向用户披露。
- 判断题、选择题可能只回读答案，不提供单题即时正误；最终正确性仍由答题质量负责。

## 富文本答案

`fill-rich` 接受两种形式：

```json
{
  "answers": [
    {"position": 1, "value": "第一行\n第二行"}
  ]
}
```

或旧式：

```json
{
  "q1": ["第一行", "第二行"],
  "q2": ["答案"]
}
```

当前脚本要求从第 1 题起连续编号，并在每份答案后保存截图。`fill-report.json` 的 `persisted` 来自重新访问题目时的编辑器文本；重点检查 `nonEmpty`、`normalizedEqual`、截图以及公式字符是否完整。

## 返回值与退出码

- `0`：命令完成；仍需阅读 JSON 报告中的警告和确认标志。
- `1`：前置条件、页面、登录或安全校验失败。
- `2`：答案回读不一致，或 C++ 编译失败。
- `3`：提交后未看到成功状态，或 C++ 已执行但退出码非零。

退出码不能代替证据。最终提交以 `confirmed: true`、服务器响应和重新读取的课程页状态为准。
