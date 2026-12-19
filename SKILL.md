---
name: uplus-coursework
description: 用于在 U+ 平台完成各科课程作业与练习题：核对账号和任务、抓取题目、准备与保存答案、提交前校验、提交，以及按量规完成互评。不用于实验报告排版或非 U+ 平台。
---

# U+ 课程作业助手

用统一的 `scripts/uplus.cjs` 处理 U+ 学校课程中的客观题、富文本简答题和互评。脚本不保存任何账号、密码、Cookie 或具体课程答案；会话和产物只写入调用时指定的目录。

## 边界

- 由用户在可见浏览器中手动登录。绝不在聊天中索要密码、验证码或 Cookie。
- 每个账号使用独立的 `--profile` 目录。先运行 `inspect` 核对当前账号；不要凭旧会话猜测身份。
- 只有用户明确要求修改或提交某个账号下的指定作业时，才执行 `fill-rich`、`save`、`grade-review` 或任何 `--confirm`。`save`、富文本填写和逐题评分会立即写入平台草稿或评分，并不因为最终提交需要 `--confirm` 就没有副作用。
- 用户说的章节标题与平台不一致时，以平台实际标题、截止时间和作答状态核对；不能确定唯一目标任务时先询问。
- 答案必须依据实际题干、选项、附件、分值和要求独立推导。跨账号复用只适用于确认是同一题库、同一题目内容且选项顺序未变化的情况；不能仅凭题号照抄。

## 启动与核对

脚本位于本 skill 的 `scripts/uplus.cjs`。在 Windows 上可使用 Codex 自带 Node；若自动定位不到 Playwright，可把 `PLAYWRIGHT_NODE_MODULES` 指到包含 `playwright` 的 `node_modules`。

```powershell
$skill = 'C:\path\to\uplus-coursework'
node "$skill\scripts\uplus.cjs" login --profile .\work\session-a\browser-profile
node "$skill\scripts\uplus.cjs" inspect --profile .\work\session-a\browser-profile --out .\work\session-a\artifacts
node "$skill\scripts\uplus.cjs" assignments --profile .\work\session-a\browser-profile --course "课程标题或索引" --out .\work\session-a\artifacts
```

`login` 会打开可见浏览器等待手动登录，检测成功后保存会话。其余命令默认无头运行；加 `--headed` 可观察浏览器。`inspect` 输出 `accountLabel`、课程表、截图和 `dashboard.json`，先核对账号再继续。

## 客观题作业

1. 用 `assignments` 找到唯一目标，并确认状态为待做而非已提交。用 `open` 打开指定作业：

   ```powershell
   node "$skill\scripts\uplus.cjs" open --profile <session-dir> --course <课程> --assignment <作业标题> --workdir <作业目录>
   node "$skill\scripts\uplus.cjs" fetch --profile <session-dir> --workdir <作业目录>
   ```

2. 阅读 `questions-readable.json`；需要选项 HTML、图片地址或元数据时查 `questions.json`。按实际页面作答并生成 `answers.json`。格式与报告说明见 [references/data-formats.md](references/data-formats.md)。

3. 写入草稿并逐题回读：

   ```powershell
   node "$skill\scripts\uplus.cjs" save --profile <session-dir> --workdir <作业目录>
   ```

   `save-report.json` 中 `mismatches` 必须为空。`fillFailures` 表示平台逐空校验返回了失败：先复核答案和输入规范；若答案语义正确但平台对 `<`、`>` 等字符转义异常，保留原答案并向用户说明，不要为追求布尔值提交错误文本。

4. 先做无副作用提交前校验；用户已明确授权提交该具体作业后，才加 `--confirm`：

   ```powershell
   node "$skill\scripts\uplus.cjs" submit --profile <session-dir> --workdir <作业目录>
   node "$skill\scripts\uplus.cjs" submit --profile <session-dir> --workdir <作业目录> --confirm
   ```

   成功后检查 `artifacts/page-submission-report.json` 的 `confirmed: true`，并重新运行 `assignments` 确认课程页显示“撤回作业”“已提交”或对应成功状态。尚未出分时如实说明“已提交、成绩待发布”。

5. 同一题库在不同账号中题序随机重排时，可让 `map-answers` 按稳定原始题号、题干、题型和分值匹配：

   ```powershell
   node "$skill\scripts\uplus.cjs" map-answers --source <已有答案的作业目录> --workdir <新账号作业目录>
   ```

   它会在平台标记选项可能乱序时阻止自动复用。生成后仍须阅读 `mapping-audit.json`，检查差异并执行 `save` 回读，不能跳过验证。

## 富文本简答题

把答案写成 `answers.json`，先运行 `fill-rich`；脚本逐题填写 CKEditor，回访核对后生成 `fill-report.json` 和截图。检查每个 `persisted` 项及页面内容，确认无截断、漏字或公式失真。用户明确授权提交后，再运行 `submit-page --confirm`。空答案或回访文本与预期不完全一致时脚本会拒绝提交；只有检查证据后确认差异仅为编辑器格式规范化，才可显式加 `--accept-rich-diff`。没有 `fill-report.json` 时，只有已人工检查页面才可加 `--skip-fill-report`。

## 互评与代码验证

互评前先读 [references/peer-review.md](references/peer-review.md)。核心原则是逐份阅读提交、依据量规给分并写具体评语；`grade-review` 写入分数时就会自动保存，不能把它当作无副作用的预览。运行 `--confirm` 前必须确认该账号、任务和评分方案均正确。

## 失败处理

- 登录失效、页面结构变化、接口失败或回读值不一致时停止提交，保留日志和截图。
- 不把“点击过按钮”当作成功；以服务器回执、提交后回读和课程页状态三重证据为准。
- U+ 的页面选择器和内部接口可能更新。先运行只读命令或 `--headed` 观察；失败时修改脚本副本并做隔离测试，不要把真实会话或平台数据写入 skill 目录。
