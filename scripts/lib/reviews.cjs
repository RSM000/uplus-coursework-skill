"use strict";

const { spawnSync } = require("node:child_process");
const core = require("./core.cjs");

const {
  capturePage,
  chineseNumber,
  compact,
  ensureDir,
  fs,
  launchBrowser,
  path,
  readBodyText,
  readJson,
  requireOption,
  selectPage,
  sessionDirectory,
  wantsHeaded,
  writeJson,
} = core;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function gotoReviewIndex(page, reviewUrl) {
  await page.goto(reviewUrl, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => {});
  await page.waitForTimeout(1_500);
  const body = await readBodyText(page);
  if (!/批阅任务|去批阅|已批阅/.test(body)) {
    throw new Error("页面未显示 U+ 批阅任务。请确认 URL、登录状态和任务类型。");
  }
}

async function reviewSnapshot(page) {
  return page.evaluate(() => {
    const clean = (value) => (value || "").replace(/\r/g, "").trim();
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    return {
      url: location.href,
      text: clean(document.body.innerText),
      controls: Array.from(
        document.querySelectorAll(
          "button,input,textarea,.el-radio,.el-input,.el-textarea",
        ),
      )
        .filter(visible)
        .map((element) => ({
          tag: element.tagName.toLowerCase(),
          text: clean(element.innerText || element.value || element.placeholder),
          cls: String(element.className || "").slice(0, 180),
          type: element.getAttribute("type") || "",
          disabled: Boolean(element.disabled),
          placeholder: element.getAttribute("placeholder") || "",
          value: "value" in element ? element.value : "",
          min: element.getAttribute("min") || "",
          max: element.getAttribute("max") || "",
        })),
      dialogs: Array.from(
        document.querySelectorAll('.el-message-box,.el-dialog,[role="dialog"]'),
      )
        .filter(visible)
        .map((element) => clean(element.innerText)),
    };
  });
}

function visibleTaskTitles(body) {
  const values = [];
  for (const match of String(body).matchAll(/任务[一二三四五六七八九十百\d]+/g)) {
    if (!values.includes(match[0])) values.push(match[0]);
  }
  return values;
}

async function cardTextForTitle(page, title) {
  return page
    .locator("div.cursor-pointer")
    .filter({ hasText: title })
    .first()
    .innerText()
    .catch(() => "");
}

async function collectOneTask(page, reviewUrl, title, taskLabel, outDirectory, maxQuestions) {
  await gotoReviewIndex(page, reviewUrl);
  await page
    .locator("div.cursor-pointer")
    .filter({ hasText: title })
    .first()
    .click();
  await page.waitForFunction(
    () => /批阅完成|撤销批阅|已批阅/.test(document.body.innerText),
    { timeout: 25_000 },
  );
  await page.waitForTimeout(1_000);

  const questions = [];
  let stoppedAtEnd = false;
  for (let position = 0; position < maxQuestions; position += 1) {
    const state = await reviewSnapshot(page);
    const text = state.text;
    const marker = text.indexOf("批阅详情");
    const footer = text.lastIndexOf("上一题");
    const content =
      marker >= 0 && footer > marker ? text.slice(marker, footer).trim() : text;
    const screenshot = path.join(
      outDirectory,
      `${taskLabel}-position${position + 1}.png`,
    );
    await page.screenshot({ path: screenshot, fullPage: true });
    questions.push({
      position: position + 1,
      content,
      controls: state.controls,
      url: state.url,
      screenshot,
    });
    const next = page.getByRole("button", { name: "下一题", exact: true });
    if ((await next.count()) !== 1 || (await next.isDisabled())) {
      stoppedAtEnd = true;
      break;
    }
    await next.click();
    await page.waitForTimeout(900);
  }

  const jsonPath = writeJson(path.join(outDirectory, `${taskLabel}.json`), questions);
  const textPath = path.join(outDirectory, `${taskLabel}.txt`);
  fs.writeFileSync(
    textPath,
    questions
      .map((question) => `===== POSITION ${question.position} =====\n${question.content}`)
      .join("\n\n"),
    "utf8",
  );
  return {
    title,
    count: questions.length,
    reachedEnd: stoppedAtEnd,
    jsonPath,
    textPath,
  };
}

async function commandCollectReview(opts) {
  const reviewUrl = requireOption(opts, "reviewUrl", "U+ 互评任务首页 URL。");
  const outDirectory = ensureDir(
    requireOption(opts, "out", "采集证据和任务文本的输出目录。"),
  );
  const maxQuestions = Number.parseInt(opts.maxQuestions || "100", 10);
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoReviewIndex(page, reviewUrl);
    const body = await readBodyText(page);
    const titles = visibleTaskTitles(body);
    if (!titles.length) throw new Error("未识别到任何批阅任务。");

    let selected = titles;
    if (opts.tasks === "all" || opts.all === true) {
      selected = titles;
    } else if (opts.tasks) {
      selected = String(opts.tasks)
        .split(",")
        .map((item) => Number.parseInt(item.trim(), 10))
        .filter(Number.isInteger)
        .map((number) => `任务${chineseNumber(number)}`);
      const unknown = selected.filter((title) => !titles.includes(title));
      if (unknown.length) throw new Error(`页面不存在：${unknown.join(", ")}`);
    } else {
      selected = [];
      for (const title of titles) {
        const cardText = await cardTextForTitle(page, title);
        if (/未批阅|去批阅/.test(cardText)) selected.push(title);
      }
      if (!selected.length) {
        console.error("没有发现未批阅任务；如需读取全部任务，请加 --all。");
      }
    }

    const reports = [];
    for (const title of selected) {
      const taskNumber = titles.indexOf(title) + 1;
      reports.push(
        await collectOneTask(
          page,
          reviewUrl,
          title,
          `task${taskNumber}`,
          outDirectory,
          maxQuestions,
        ),
      );
    }
    const reportPath = writeJson(path.join(outDirectory, "review-index.json"), {
      capturedAt: new Date().toISOString(),
      reviewUrl,
      available: titles,
      collected: reports,
    });
    console.log(JSON.stringify({ collected: reports, reportPath }, null, 2));
  } finally {
    await context.close();
  }
}

function normalizePlan(document) {
  const plan =
    document && Array.isArray(document.answers)
      ? document
      : document && document.plan && Array.isArray(document.plan.answers)
        ? document.plan
        : null;
  if (!plan) throw new Error("评分计划必须是 {title, answers:[...]}。");
  if (!plan.answers.length) throw new Error("评分计划没有 answers。");
  return {
    title: plan.title || null,
    answers: plan.answers.map((entry, index) => ({
      question: Number(entry.question),
      score: String(entry.score ?? ""),
      comment: String(entry.comment ?? ""),
    })).map((entry, index) => {
      if (!Number.isFinite(entry.question)) {
        throw new Error(`评分计划第 ${index + 1} 项缺少有效 question。`);
      }
      if (entry.score === "") {
        throw new Error(`第 ${entry.question} 题缺少 score。`);
      }
      if (!entry.comment.trim()) {
        throw new Error(`第 ${entry.question} 题缺少 comment。`);
      }
      return entry;
    }),
  };
}

async function commandGradeReview(opts) {
  const reviewUrl = requireOption(opts, "reviewUrl", "U+ 互评任务首页 URL。");
  const planPath = requireOption(opts, "plan", "评分与评语计划 JSON。");
  const taskNumber = Number.parseInt(
    requireOption(opts, "taskNumber", "任务序号，例如 1。"),
    10,
  );
  if (!Number.isInteger(taskNumber) || taskNumber < 1) {
    throw new Error("--task-number 必须是正整数。");
  }
  const plan = normalizePlan(readJson(planPath));
  const title = plan.title || `任务${chineseNumber(taskNumber)}`;
  const outDirectory = ensureDir(
    opts.out || path.resolve("work", `review-task-${taskNumber}`),
  );
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  const writes = [];
  let sequence = 0;
  try {
    const page = selectPage(context);
    page.on("response", async (response) => {
      const request = response.request();
      if (request.method() === "GET" || request.method() === "OPTIONS") return;
      const item = {
        sequence: (sequence += 1),
        method: request.method(),
        url: response.url().split("?")[0],
        status: response.status(),
      };
      if (
        response.url().includes("/hwAnswerReads/student/setScore") ||
        response.url().includes("/hwAnswerReads/student/setComment")
      ) {
        item.postData = request.postData();
        item.response = await response.json().catch(() => null);
      }
      writes.push(item);
    });
    await gotoReviewIndex(page, reviewUrl);
    await page
      .locator("div.cursor-pointer")
      .filter({ hasText: title })
      .first()
      .click();
    await page.waitForFunction(() => document.body.innerText.includes("批阅完成"), {
      timeout: 25_000,
    });
    await page.waitForTimeout(1_000);

    const stages = [];
    for (let index = 0; index < plan.answers.length; index += 1) {
      const answer = plan.answers[index];
      const scoreInput = page.locator("input.el-input__inner:visible").first();
      const scoreSaved = page
        .waitForResponse(
          (response) =>
            response.url().includes("/hwAnswerReads/student/setScore") &&
            response.request().method() === "PUT",
          { timeout: 3_500 },
        )
        .catch(() => null);
      await scoreInput.fill(answer.score);
      const savedScoreResponse = await scoreSaved;
      await page.waitForTimeout(savedScoreResponse ? 3_800 : 1_200);

      const commentInput = page
        .locator("textarea.el-textarea__inner:visible")
        .first();
      let actualComment = "";
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await commentInput.fill(answer.comment);
        await page.waitForTimeout(1_400);
        actualComment = await commentInput.inputValue();
        if (actualComment === answer.comment) break;
      }
      if (actualComment !== answer.comment) {
        throw new Error(
          `第 ${answer.question} 题评语未完整保留：${actualComment.length}/${answer.comment.length}。`,
        );
      }
      await commentInput.press("Tab");
      await page.waitForTimeout(900);
      const state = await reviewSnapshot(page);
      const scoreNow = await scoreInput.inputValue().catch(() => null);
      stages.push({
        question: answer.question,
        requestedScore: answer.score,
        scoreInputAfterSave: scoreNow,
        requestedComment: answer.comment,
        commentInputAfterSave: actualComment,
        controls: state.controls,
      });

      if (index < plan.answers.length - 1) {
        const next = page.getByRole("button", { name: "下一题", exact: true });
        if ((await next.count()) !== 1 || (await next.isDisabled())) {
          throw new Error(`第 ${answer.question} 题后“下一题”不可用。`);
        }
        await next.click();
        await page.waitForTimeout(900);
        const expectedNext = plan.answers[index + 1].question;
        const body = await readBodyText(page);
        if (!new RegExp(`(?:^|\\n)\\s*${escapeRegExp(expectedNext)}\\s*(?:\\n|$)`).test(body)) {
          throw new Error(`未到达计划中的下一题 ${expectedNext}。`);
        }
      }
    }

    const preparedState = await reviewSnapshot(page);
    const preparedCapture = await capturePage(
      page,
      outDirectory,
      `task-${taskNumber}-prepared`,
    );
    const preparedReportPath = writeJson(
      path.join(outDirectory, `task-${taskNumber}-prepared.json`),
      {
        capturedAt: new Date().toISOString(),
        taskNumber,
        title,
        stages,
        writes,
        preparedState,
        preparedCapture,
      },
    );
    const complete = page.getByRole("button", { name: "批阅完成", exact: true });
    const completeDisabled =
      (await complete.count()) !== 1 || (await complete.isDisabled());
    console.log(
      JSON.stringify(
        {
          taskNumber,
          title,
          stages,
          completeDisabled,
          writes,
          preparedReportPath,
          draftScoresAndCommentsSaved: true,
          finalSubmitted: false,
        },
        null,
        2,
      ),
    );

    if (!opts.confirm) {
      return;
    }
    if (completeDisabled) {
      throw new Error("“批阅完成”不可用，尚有题目未满足平台要求。");
    }
    await complete.click();
    await page.waitForTimeout(900);
    const afterComplete = await reviewSnapshot(page);
    await capturePage(page, outDirectory, `task-${taskNumber}-after-complete`);
    const dialog = page
      .locator('.el-message-box:visible,[role="dialog"]:visible')
      .last();
    const confirm = dialog
      .getByRole("button", { name: /确定|确认|提交|是/ })
      .last();
    if ((await confirm.count()) === 0) {
      throw new Error("未找到最终确认按钮。");
    }
    await confirm.click();
    await page
      .waitForLoadState("networkidle", { timeout: 20_000 })
      .catch(() => {});
    await page.waitForTimeout(2_000);
    const afterConfirm = await reviewSnapshot(page);
    const verified = /已批阅|撤销批阅/.test(afterConfirm.text);
    const afterConfirmCapture = await capturePage(
      page,
      outDirectory,
      `task-${taskNumber}-after-confirm`,
    );
    const finalReportPath = writeJson(
      path.join(outDirectory, `task-${taskNumber}-submission.json`),
      {
        submittedAt: new Date().toISOString(),
        taskNumber,
        title,
        verified,
        stages,
        writes,
        afterComplete,
        afterConfirm,
        afterConfirmCapture,
      },
    );
    console.log(
      JSON.stringify(
        {
          confirmClicked: true,
          verified,
          finalSubmitted: verified,
          afterConfirmTextHead: afterConfirm.text.slice(0, 1200),
          afterConfirmCapture,
          finalReportPath,
        },
        null,
        2,
      ),
    );
    if (!verified) process.exitCode = 3;
  } finally {
    await context.close();
  }
}

function discoverReviewTasks(reviewDirectory) {
  return fs
    .readdirSync(reviewDirectory)
    .map((name) => {
      const match = name.match(/^task-?(\d+)\.txt$/i);
      return match
        ? {
            task: Number.parseInt(match[1], 10),
            file: path.join(reviewDirectory, name),
          }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.task - b.task);
}

function extractCppSections(text) {
  const sections = String(text).split(/===== POSITION \d+ =====/).slice(1);
  return sections
    .map((section) => {
      const numberMatch = section.match(
        /(?:^|\n)\s*(\d{1,5})\s*\n\s*(?:简答题|编程题|程序题)/,
      );
      if (!numberMatch) return null;
      const answer = section.match(/我的答案：\s*([\s\S]*?)\s*参考答案：/);
      if (!answer) return null;
      return {
        question: Number.parseInt(numberMatch[1], 10),
        source: answer[1]
          .replace(/\u00a0/g, " ")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&")
          .trim(),
      };
    })
    .filter(Boolean);
}

async function commandVerifyCpp(opts) {
  const reviewDirectory = path.resolve(
    opts.reviews || path.join(requireOption(opts, "workdir", "含 reviews 的工作目录或 --reviews 目录。"), "reviews"),
  );
  const verifyDirectory = ensureDir(
    opts.out || path.join(reviewDirectory, "verify"),
  );
  const compiler = opts.compiler || "g++";
  const standard = opts.std || "c++17";
  const taskNumbers = discoverReviewTasks(reviewDirectory);
  if (!taskNumbers.length) {
    throw new Error(`在 ${reviewDirectory} 中未找到 task*.txt。请先运行 collect-review。`);
  }
  const requestedQuestions = opts.questions
    ? new Set(
        String(opts.questions)
          .split(",")
          .map((item) => Number.parseInt(item.trim(), 10))
          .filter(Number.isInteger),
      )
    : null;
  const results = [];
  for (const { task, file } of taskNumbers) {
    const text = fs.readFileSync(file, "utf8");
    let sections = extractCppSections(text);
    if (requestedQuestions) {
      sections = sections.filter((section) => requestedQuestions.has(section.question));
      const found = new Set(sections.map((section) => section.question));
      for (const requested of requestedQuestions) {
        if (!found.has(requested)) {
          throw new Error(`task${task}.txt 中未提取到第 ${requested} 题代码。`);
        }
      }
    }
    if (!sections.length) {
      console.error(`task${task}: 未发现可提取的编程题代码。`);
      continue;
    }
    for (const section of sections) {
      const stem = `t${task}_q${section.question}`;
      const sourcePath = path.join(verifyDirectory, `${stem}.cpp`);
      const executablePath = path.join(
        verifyDirectory,
        process.platform === "win32" ? `${stem}.exe` : stem,
      );
      fs.writeFileSync(sourcePath, section.source, "utf8");
      const compile = spawnSync(
        compiler,
        [`-std=${standard}`, sourcePath, "-o", executablePath],
        { encoding: "utf8", timeout: 30_000 },
      );
      const result = {
        task,
        question: section.question,
        sourcePath,
        executablePath,
        compiler,
        standard,
        compileExit: compile.status,
        compileError: compile.error
          ? String(compile.error)
          : compile.stderr || "",
        runRequested: Boolean(opts.run),
        runExit: null,
        output: "",
      };
      if (opts.run && compile.status === 0) {
        const run = spawnSync(executablePath, [], {
          encoding: "utf8",
          timeout: 10_000,
        });
        result.runExit = run.status;
        result.runError = run.error ? String(run.error) : run.stderr || "";
        result.output = (run.stdout || "").replace(/\r/g, "").trim();
      }
      results.push(result);
    }
  }
  const reportPath = writeJson(path.join(verifyDirectory, "results.json"), results);
  console.log(JSON.stringify({ results, reportPath }, null, 2));
  if (results.some((result) => result.compileExit !== 0)) process.exitCode = 2;
  if (opts.run && results.some((result) => result.runExit !== 0)) process.exitCode = 3;
}

module.exports = {
  commandCollectReview,
  commandGradeReview,
  commandVerifyCpp,
  discoverReviewTasks,
  extractCppSections,
  gotoReviewIndex,
  normalizePlan,
  reviewSnapshot,
};
