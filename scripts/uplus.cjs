#!/usr/bin/env node
"use strict";

const core = require("./lib/core.cjs");
const assignments = require("./lib/assignments.cjs");
const reviews = require("./lib/reviews.cjs");

const HELP = `U+ 课程作业助手（uplus-coursework）

用法：
  node uplus.cjs <command> [options]

账号与会话：
  login                         打开可见浏览器，由用户手动登录并保存独立会话
  inspect                       核对当前账号、课程列表并保存工作台快照
  courses                       列出当前账号的学校课程
  assignments --course <值>     列出指定课程的作业/互评任务及状态
  open --course <值> --assignment <标题> --workdir <目录>
                                打开目标作业并写入 assignment.json

客观题作业：
  fetch --workdir <目录> [--url <作答页URL>]
                                抓取题目、题型、分值、选项相关原始数据
  map-answers --source <目录> --workdir <目录>
                                将同一题库的源答案映射到题序重排后的账号
  save --workdir <目录>         批量保存答案到草稿并逐题回读
  submit --workdir <目录> [--confirm]
                                提交前校验；只有 --confirm 才最终确认提交

富文本简答题：
  fill-rich --workdir <目录> [--settle-ms 3000]
                                填写 CKEditor 简答题并回访核对
  submit-page --workdir <目录> [--confirm] [--accept-rich-diff]
                                页面级提交；默认只检查，不点击最终确认

互评：
  collect-review --review-url <URL> --out <目录> [--tasks 1,2|all]
                                采集待批任务的代码、控件和截图
  grade-review --review-url <URL> --task-number <n> --plan <JSON> --out <目录> [--confirm]
                                填写评分评语；逐题评分会自动保存，只有 --confirm 才最终完成
  verify-cpp --reviews <目录> [--out <目录>] [--questions 76,77] [--run]
                                提取互评中的 C++ 代码并编译；--run 才执行程序

通用选项：
  --profile <目录>              独立浏览器会话目录；默认 .uplus-session
  --out <目录>                  证据输出目录（具体命令可能使用 --workdir）
  --headed                      非 login 命令显示浏览器窗口

环境变量：
  UPLUS_PROFILE_DIR             默认会话目录
  UPLUS_ARTIFACTS_DIR           基础读取命令的默认输出目录
  UPLUS_BROWSER_CHANNEL         msedge、chrome 或 chromium；Windows 默认 msedge
  UPLUS_HEADED=1                显示浏览器窗口
  PLAYWRIGHT_NODE_MODULES       包含 playwright 的 node_modules 目录

运行任何会修改学习平台的任务前，先确认当前账号和目标作业。详见 SKILL.md。`;

const handlers = {
  "map-answers": assignments.commandMapAnswers,
  "submit-page": assignments.commandSubmitPage,
  "fill-rich": assignments.commandFillRich,
  "verify-cpp": reviews.commandVerifyCpp,
  "collect-review": reviews.commandCollectReview,
  "grade-review": reviews.commandGradeReview,
  login: assignments.commandLogin,
  inspect: assignments.commandInspect,
  courses: assignments.commandCourses,
  assignments: assignments.commandAssignments,
  open: assignments.commandOpen,
  fetch: assignments.commandFetch,
  save: assignments.commandSave,
  submit: assignments.commandSubmit,
};

async function main(argv = process.argv.slice(2)) {
  const { command, opts } = core.parseArgs(argv);
  if (command === "help" || opts.help) {
    console.log(HELP);
    return;
  }
  const handler = handlers[command];
  if (!handler) {
    throw new Error(`未知命令：${command}\n\n${HELP}`);
  }
  await handler(opts);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = { HELP, handlers, main };
