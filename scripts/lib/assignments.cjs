"use strict";

const core = require("./core.cjs");

const {
  WORKBENCH_URL,
  capturePage,
  cleanText,
  collectAssignments,
  collectCourses,
  compact,
  decodeEntities,
  ensureDir,
  extractPublishedId,
  fs,
  launchBrowser,
  looksLoggedIn,
  normalizeObjectiveAnswers,
  normalizeRichAnswers,
  openWorkbench,
  path,
  readBodyText,
  readJson,
  requireOption,
  safeName,
  selectPage,
  sessionDirectory,
  timestamp,
  wantsHeaded,
  writeJson,
} = core;

function artifactDirectory(opts, profileDirectory) {
  return path.resolve(
    opts.out ||
      process.env.UPLUS_ARTIFACTS_DIR ||
      path.join(path.dirname(profileDirectory), "artifacts"),
  );
}

async function requireSession(page) {
  await openWorkbench(page);
  if (!(await looksLoggedIn(page))) {
    throw new Error("当前会话未登录。请先运行 login，并在打开的浏览器中手动登录。");
  }
}

async function commandLogin(opts) {
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, true);
  let closed = false;
  context.on("close", () => {
    closed = true;
  });
  try {
    const page = selectPage(context);
    await openWorkbench(page);
    console.log("浏览器已打开。请在窗口中手动完成登录。");
    console.log("检测到登录状态后会自动关闭并保存会话。");
    const deadline = Date.now() + 15 * 60_000;
    while (!closed && Date.now() < deadline) {
      if (await looksLoggedIn(page).catch(() => false)) {
        await page.waitForTimeout(1_500);
        await context.close();
        closed = true;
        console.log(`登录会话已保存：${profileDirectory}`);
        return;
      }

      const passwordFields = await page
        .locator('input[type="password"]:visible')
        .count()
        .catch(() => 0);
      const body = await readBodyText(page);
      const authenticatedPage =
        /eduplus\.net/i.test(page.url()) &&
        passwordFields === 0 &&
        !core.LOGIN_PROMPT.test(body) &&
        body.trim().length >= 100;
      if (authenticatedPage) {
        await openWorkbench(page);
        if (await looksLoggedIn(page)) {
          await page.waitForTimeout(1_500);
          await context.close();
          closed = true;
          console.log(`登录会话已保存：${profileDirectory}`);
          return;
        }
      }
      await page.waitForTimeout(1_000).catch(() => {});
    }
  } finally {
    if (!closed) await context.close().catch(() => {});
  }
  throw new Error("15 分钟内未确认登录状态。");
}

async function commandInspect(opts) {
  const profileDirectory = sessionDirectory(opts);
  const outDirectory = artifactDirectory(opts, profileDirectory);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await requireSession(page);
    const body = await readBodyText(page);
    const lines = body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const marker = lines.findIndex((line) => line === "工作台");
    const accountLabel = marker >= 0 ? lines[marker + 1] || null : null;
    const courses = await collectCourses(page);
    const capture = await capturePage(page, outDirectory, "dashboard");
    const report = {
      capturedAt: new Date().toISOString(),
      accountLabel,
      courses,
      capture,
    };
    const reportPath = writeJson(
      path.join(outDirectory, "dashboard.json"),
      report,
    );
    console.log(
      JSON.stringify(
        {
          accountLabel,
          courseCount: courses.length,
          courses,
          reportPath,
          screenshot: capture.pngPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
}

async function commandCourses(opts) {
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await requireSession(page);
    const courses = await collectCourses(page);
    console.log(JSON.stringify(courses, null, 2));
  } finally {
    await context.close();
  }
}

function chooseCourse(courses, selector) {
  const value = String(selector).trim();
  if (/^\d+$/.test(value)) {
    const byIndex = courses[Number.parseInt(value, 10)];
    if (!byIndex) {
      throw new Error(`课程索引 ${value} 不存在，共有 ${courses.length} 门课程。`);
    }
    return byIndex;
  }

  const normalized = value.toLocaleLowerCase("zh-CN");
  let matches = courses.filter(
    (course) => course.title.toLocaleLowerCase("zh-CN") === normalized,
  );
  if (matches.length !== 1) {
    matches = courses.filter((course) =>
      course.title.toLocaleLowerCase("zh-CN").includes(normalized),
    );
  }
  if (matches.length !== 1) {
    throw new Error(
      `课程“${value}”匹配到 ${matches.length} 项，请改用精确课程名或索引。`,
    );
  }
  return matches[0];
}

async function clickVisibleExactText(page, text) {
  const candidates = page.getByText(text, { exact: true });
  const count = await candidates.count();
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.click();
      return;
    }
  }
  throw new Error(`未找到可点击的“${text}”入口。`);
}

async function openCourse(context, selector) {
  const page = selectPage(context);
  await requireSession(page);
  const courses = await collectCourses(page);
  const course = chooseCourse(courses, selector);
  const existingPages = new Set(context.pages());
  await page.locator(".school-course-card").nth(course.index).click();
  await page.waitForTimeout(3_000);
  const openedPage =
    context.pages().find((candidate) => !existingPages.has(candidate)) || page;
  await openedPage
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => {});
  await openedPage.waitForTimeout(1_000);
  return { course, openedPage };
}

async function openAssignmentsTab(openedPage) {
  await clickVisibleExactText(openedPage, "作业");
  await openedPage
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => {});
  await openedPage
    .waitForFunction(
      () => document.querySelectorAll(".homework-list > .list-container").length > 0,
      { timeout: 20_000 },
    )
    .catch(() => {});
  await openedPage.waitForTimeout(1_000);
}

async function commandAssignments(opts) {
  const courseSelector = requireOption(opts, "course", "课程标题或课程索引。");
  const profileDirectory = sessionDirectory(opts);
  const outDirectory = artifactDirectory(opts, profileDirectory);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const { course, openedPage } = await openCourse(context, courseSelector);
    await openAssignmentsTab(openedPage);
    const assignments = await collectAssignments(openedPage);
    const capture = await capturePage(
      openedPage,
      outDirectory,
      `${safeName(course.title)}-assignments`,
    );
    const reportPath = writeJson(path.join(outDirectory, "assignments.json"), {
      capturedAt: new Date().toISOString(),
      course,
      assignments,
      capture,
    });
    console.log(
      JSON.stringify(
        {
          course: course.title,
          assignments,
          reportPath,
          screenshot: capture.pngPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
}

function chooseAssignment(assignments, selector) {
  const value = String(selector).trim().toLocaleLowerCase("zh-CN");
  let matches = assignments.filter(
    (assignment) => assignment.title.toLocaleLowerCase("zh-CN") === value,
  );
  if (matches.length !== 1) {
    matches = assignments.filter((assignment) =>
      assignment.title.toLocaleLowerCase("zh-CN").includes(value),
    );
  }
  if (matches.length !== 1) {
    throw new Error(
      `作业“${selector}”匹配到 ${matches.length} 项，请改用精确标题。`,
    );
  }
  return matches[0];
}

function cleanAssignmentUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.hash = "";
  url.search = "";
  return url.toString();
}

async function commandOpen(opts) {
  const courseSelector = requireOption(opts, "course", "课程标题或课程索引。");
  const assignmentSelector = requireOption(
    opts,
    "assignment",
    "作业标题或标题片段。",
  );
  const workdir = ensureDir(
    requireOption(opts, "workdir", "用于保存 assignment.json 和页面证据的目录。"),
  );
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const { course, openedPage } = await openCourse(context, courseSelector);
    await openAssignmentsTab(openedPage);
    const assignments = await collectAssignments(openedPage);
    const assignment = chooseAssignment(assignments, assignmentSelector);
    const assignmentIndex = assignments.findIndex(
      (item) => item.title === assignment.title,
    );
    const existingPages = new Set(context.pages());
    const matchingRows = openedPage
      .locator(".homework-list > .list-container")
      .nth(assignmentIndex);
    if ((await matchingRows.count()) !== 1) {
      throw new Error(`无法唯一定位作业“${assignment.title}”。`);
    }
    await matchingRows.locator(".homework-title").click();
    await openedPage.waitForTimeout(3_000);
    const destination =
      context.pages().find((candidate) => !existingPages.has(candidate)) ||
      openedPage;
    await destination
      .waitForLoadState("networkidle", { timeout: 20_000 })
      .catch(() => {});
    await destination.waitForTimeout(1_000);
    const assignmentUrl = cleanAssignmentUrl(destination.url());
    const publishId = extractPublishedId(assignmentUrl);
    const capture = await capturePage(
      destination,
      path.join(workdir, "artifacts"),
      "assignment-open",
    );
    const record = {
      capturedAt: new Date().toISOString(),
      course: { title: course.title, teacher: course.teacher, period: course.period },
      assignment: { title: assignment.title, state: assignment.state },
      assignmentUrl,
      publishId,
      capture,
    };
    const assignmentPath = writeJson(
      path.join(workdir, "assignment.json"),
      record,
    );
    console.log(
      JSON.stringify(
        {
          course: course.title,
          assignment: assignment.title,
          assignmentUrl,
          publishId,
          assignmentPath,
          screenshot: capture.pngPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
}

function workdirFrom(opts) {
  return path.resolve(requireOption(opts, "workdir", "作业工作目录。"));
}

function loadAssignmentUrl(opts, workdir) {
  if (opts.url) return cleanAssignmentUrl(opts.url);
  if (opts.assignmentUrl) return cleanAssignmentUrl(opts.assignmentUrl);
  const file = path.join(workdir, "assignment.json");
  if (!fs.existsSync(file)) {
    throw new Error("未提供 --url，且工作目录中没有 assignment.json。");
  }
  return cleanAssignmentUrl(readJson(file).assignmentUrl);
}

async function gotoAssignment(page, assignmentUrl) {
  await page.goto(assignmentUrl, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => {});
  await page.waitForTimeout(2_000);
}

function questionRows(raw) {
  if (!Array.isArray(raw?.list?.data) || !Array.isArray(raw?.details)) {
    throw new Error("questions.json 结构不完整，缺少 list.data 或 details。");
  }
  if (raw.list.data.length !== raw.details.length) {
    throw new Error("questions.json 中题目列表与详情数量不一致。");
  }
  return raw.details.map((detailEnvelope, index) => {
    const detail = detailEnvelope.data || detailEnvelope;
    const item = raw.list.data[index];
    return {
      position: index + 1,
      id: item.id,
      orderNumber: detail.orderNumber,
      qsnType: detail.qsnType ?? item.qsnType,
      everyScore: detail.everyScore ?? item.everyScore,
      label: detail.labels ?? "",
      userAnswer: detail.userAnswer ?? null,
      title: cleanText(detail.titleText || ""),
    };
  });
}

async function commandFetch(opts) {
  const workdir = ensureDir(workdirFrom(opts));
  const assignmentUrl = loadAssignmentUrl(opts, workdir);
  const publishId = extractPublishedId(assignmentUrl);
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoAssignment(page, assignmentUrl);
    const payload = await page.evaluate(async (publishedId) => {
      const base = "/api/course";
      const publishedResponse = await fetch(
        `${base}/homeworks/published/${encodeURIComponent(publishedId)}/student`,
      );
      const published = await publishedResponse.json();
      const homeworkId = published?.data?.homeworkId;
      if (!homeworkId) {
        return {
          error: "published response did not contain homeworkId",
          publishedStatus: publishedResponse.status,
          published,
        };
      }
      const list = await fetch(
        `${base}/homeworkQuestions/student?homeworkId=${encodeURIComponent(homeworkId)}`,
      ).then((response) => response.json());
      if (!Array.isArray(list?.data)) {
        return { error: "question list response was not an array", published, list };
      }
      const details = [];
      for (const item of list.data) {
        const detail = await fetch(
          `${base}/homeworkQuestions/${encodeURIComponent(item.id)}/student/detail`,
        ).then((response) => response.json());
        details.push(detail);
      }
      return { published, list, details };
    }, publishId);
    if (payload.error) {
      throw new Error(`抓取题目失败：${payload.error}`);
    }
    const questionsPath = writeJson(path.join(workdir, "questions.json"), payload);
    const rows = questionRows(payload);
    const readablePath = writeJson(
      path.join(workdir, "questions-readable.json"),
      rows,
    );
    writeJson(path.join(workdir, "assignment.json"), {
      capturedAt: new Date().toISOString(),
      assignmentUrl,
      publishId,
      homeworkId: payload.published.data.homeworkId,
      title: payload.published.data.homeworkDTO?.name || null,
    });
    for (const row of rows) {
      console.log(
        `${String(row.position).padStart(2, "0")} | orig=${row.orderNumber} | type=${row.qsnType} | score=${row.everyScore} | answered=${row.userAnswer ?? ""} | ${row.title}`,
      );
    }
    console.log(
      JSON.stringify({ count: rows.length, questionsPath, readablePath }, null, 2),
    );
  } finally {
    await context.close();
  }
}

async function commandMapAnswers(opts) {
  const sourceDirectory = path.resolve(
    requireOption(opts, "source", "已有答案的源工作目录。"),
  );
  const targetDirectory = workdirFrom(opts);
  const sourceRaw = readJson(path.join(sourceDirectory, "questions.json"));
  const targetRaw = readJson(path.join(targetDirectory, "questions.json"));
  const sourceDocument = readJson(path.join(sourceDirectory, "answers.json"));
  const sourceAnswers = normalizeObjectiveAnswers(sourceDocument);
  const sourceRows = questionRows(sourceRaw);
  const targetRows = questionRows(targetRaw);

  const sourceShuffle = Number(sourceRaw?.published?.data?.optionDisordered || 0);
  const targetShuffle = Number(targetRaw?.published?.data?.optionDisordered || 0);
  if (sourceShuffle !== 0 || targetShuffle !== 0) {
    throw new Error(
      "检测到选项可能乱序。不能自动复用答案，请按新账号页面选项重新作答。",
    );
  }

  const sourceByOriginal = new Map(
    sourceRows.map((row) => [row.orderNumber, row]),
  );
  if (sourceByOriginal.size !== sourceRows.length) {
    throw new Error("源题目 orderNumber 不唯一，无法安全映射。");
  }

  const mapped = [];
  const audit = [];
  for (const answer of sourceAnswers) {
    const sourceRow = sourceRows[answer.position - 1];
    if (!sourceRow) {
      throw new Error(`源答案题号 ${answer.position} 超出题目数量。`);
    }
    if (
      answer.originalOrderNumber != null &&
      Number(answer.originalOrderNumber) !== Number(sourceRow.orderNumber)
    ) {
      throw new Error(
        `源答案第 ${answer.position} 题记录的原始题号与源题目不一致。`,
      );
    }
    const targetRow = targetRows.find(
      (row) => Number(row.orderNumber) === Number(sourceRow.orderNumber),
    );
    if (!targetRow) {
      throw new Error(`目标作业中找不到原始题号 ${sourceRow.orderNumber}。`);
    }
    if (sourceRow.title !== targetRow.title) {
      throw new Error(`原始题号 ${sourceRow.orderNumber} 的题干不一致。`);
    }
    if (Number(sourceRow.qsnType) !== Number(targetRow.qsnType)) {
      throw new Error(`原始题号 ${sourceRow.orderNumber} 的题型不一致。`);
    }
    if (Number(sourceRow.everyScore) !== Number(targetRow.everyScore)) {
      throw new Error(`原始题号 ${sourceRow.orderNumber} 的分值不一致。`);
    }

    mapped.push({
      position: targetRow.position,
      type: answer.type,
      value: answer.value,
      note: answer.note,
      originalOrderNumber: targetRow.orderNumber,
    });
    audit.push({
      targetPosition: targetRow.position,
      sourcePosition: sourceRow.position,
      originalOrderNumber: targetRow.orderNumber,
      type: answer.type,
      value: answer.value,
      title: targetRow.title,
    });
  }
  mapped.sort((a, b) => a.position - b.position);
  audit.sort((a, b) => a.targetPosition - b.targetPosition);
  const answersPath = writeJson(path.join(targetDirectory, "answers.json"), {
    answers: mapped,
  });
  const auditPath = writeJson(
    path.join(targetDirectory, "mapping-audit.json"),
    audit,
  );
  console.log(
    JSON.stringify(
      {
        mapped: mapped.length,
        targetQuestions: targetRows.length,
        answersPath,
        auditPath,
      },
      null,
      2,
    ),
  );
}

async function commandSave(opts) {
  const workdir = workdirFrom(opts);
  const raw = readJson(path.join(workdir, "questions.json"));
  const answers = normalizeObjectiveAnswers(
    readJson(path.join(workdir, "answers.json")),
  );
  const rows = questionRows(raw);
  for (const answer of answers) {
    const row = rows[answer.position - 1];
    if (!row) throw new Error(`答案题号 ${answer.position} 超出题目数量。`);
    if (
      answer.originalOrderNumber != null &&
      Number(answer.originalOrderNumber) !== Number(row.orderNumber)
    ) {
      throw new Error(
        `答案第 ${answer.position} 题记录的原始题号与当前题目不一致。`,
      );
    }
  }
  const assignmentUrl = loadAssignmentUrl(opts, workdir);
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoAssignment(page, assignmentUrl);
    const submissions = answers.map((answer) => ({
      ...answer,
      id: rows[answer.position - 1].id,
    }));
    const rawResults = await page.evaluate(async (items) => {
      const output = [];
      for (const item of items) {
        const putResponse = await fetch("/api/course/hwAnswers/answer", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            homeworkQuestionId: item.id,
            userAnswer: item.value,
          }),
        });
        const putJson = await putResponse.json().catch(() => null);
        await new Promise((resolve) => setTimeout(resolve, 180));
        const detailResponse = await fetch(
          `/api/course/homeworkQuestions/${encodeURIComponent(item.id)}/student/detail`,
        );
        const detailJson = await detailResponse.json().catch(() => null);
        const detail = detailJson?.data || {};
        output.push({
          position: item.position,
          originalOrderNumber: item.originalOrderNumber,
          requested: item.value,
          putStatus: putResponse.status,
          putOk: putJson?.data === true,
          putMessage: putJson?.message || null,
          detailStatus: detailResponse.status,
          actual: detail.userAnswer ?? null,
          isAnswer: detail.isAnswer ?? null,
          fillBlankResult: detail.fillBlankResult ?? null,
          everyScore: detail.everyScore ?? null,
          title: cleanText(detail.titleText || ""),
        });
      }
      return output;
    }, submissions);

    const results = rawResults.map((item) => ({
      ...item,
      actualDecoded: decodeEntities(item.actual),
    }));
    const mismatches = results.filter(
      (item) => !item.putOk || item.actualDecoded !== item.requested,
    );
    const fillFailures = results.filter(
      (item) =>
        Array.isArray(item.fillBlankResult) &&
        item.fillBlankResult.some((value) => value !== true),
    );
    const reportPath = writeJson(path.join(workdir, "save-report.json"), {
      capturedAt: new Date().toISOString(),
      totalQuestions: rows.length,
      submitted: answers.length,
      results,
      mismatches,
      fillFailures,
    });
    for (const item of results) {
      console.log(
        `pos=${String(item.position).padStart(2, "0")} requested=${JSON.stringify(item.requested)} saved=${JSON.stringify(item.actualDecoded)} put=${item.putOk} fill=${JSON.stringify(item.fillBlankResult)}`,
      );
    }
    console.log(
      JSON.stringify(
        {
          saved: results.length,
          totalQuestions: rows.length,
          mismatches: mismatches.length,
          fillFailures: fillFailures.length,
          reportPath,
        },
        null,
        2,
      ),
    );
    if (mismatches.length) process.exitCode = 2;
  } finally {
    await context.close();
  }
}

async function verifySavedState(page, raw, answers) {
  const homeworkId = raw?.published?.data?.homeworkId;
  if (!homeworkId) throw new Error("questions.json 缺少 homeworkId。");
  const rows = questionRows(raw);
  const items = answers.map((answer) => ({
    ...answer,
    id: rows[answer.position - 1].id,
  }));
  const state = await page.evaluate(
    async ({ hwId, submissions }) => {
      const list = await fetch(
        `/api/course/homeworkQuestions/student?homeworkId=${encodeURIComponent(hwId)}`,
      ).then((response) => response.json());
      const checks = [];
      for (const item of submissions) {
        const detail = await fetch(
          `/api/course/homeworkQuestions/${encodeURIComponent(item.id)}/student/detail`,
        ).then((response) => response.json());
        const data = detail?.data || {};
        checks.push({
          position: item.position,
          expected: item.value,
          actual: data.userAnswer ?? null,
          fillBlankResult: data.fillBlankResult ?? null,
        });
      }
      return {
        list,
        checks,
      };
    },
    { hwId: homeworkId, submissions: items },
  );
  const checks = state.checks.map((item) => ({
    ...item,
    actualDecoded: decodeEntities(item.actual),
  }));
  const mismatches = checks.filter(
    (item) => item.actualDecoded !== item.expected,
  );
  const fillFailures = checks.filter(
    (item) =>
      Array.isArray(item.fillBlankResult) &&
      item.fillBlankResult.some((value) => value !== true),
  );
  const answered = Array.isArray(state.list?.data)
    ? state.list.data.filter((item) => item.isAnswer === 1).length
    : null;
  return {
    total: rows.length,
    expected: answers.length,
    answeredOnServer: answered,
    checks,
    mismatches,
    fillFailures,
  };
}

async function visibleDialogConfirm(page) {
  const dialogs = page.locator(
    '.el-message-box:visible,.el-dialog:visible,[role="dialog"]:visible',
  );
  const count = await dialogs.count();
  for (let index = count - 1; index >= 0; index -= 1) {
    const buttons = dialogs.nth(index).locator("button:visible");
    const buttonCount = await buttons.count();
    for (let buttonIndex = buttonCount - 1; buttonIndex >= 0; buttonIndex -= 1) {
      const button = buttons.nth(buttonIndex);
      const text = compact(await button.innerText()).replace(/\s+/g, "");
      if (/^(确定|确认|确认提交|提交|提交作业|是)$/.test(text)) {
        return { dialog: dialogs.nth(index), button, text };
      }
    }
  }
  return null;
}

async function performPageSubmission(page, outDirectory, confirm) {
  const directory = ensureDir(outDirectory);
  const beforeCapture = await capturePage(page, directory, "before-submit");
  if (!confirm) {
    console.log("尚未点击提交。请检查页面与报告，确认无误后加 --confirm 重新执行。");
    return { submitted: false, beforeCapture };
  }

  const events = [];
  page.on("response", async (response) => {
    const request = response.request();
    if (["POST", "PUT"].includes(request.method())) {
      events.push({
        method: request.method(),
        url: response.url().split("?")[0],
        status: response.status(),
        body: await response.text().catch(() => ""),
      });
    }
  });
  const submitButtons = page.getByRole("button", {
    name: "提交作业",
    exact: true,
  });
  let submit = null;
  for (let index = 0; index < (await submitButtons.count()); index += 1) {
    const candidate = submitButtons.nth(index);
    if (await candidate.isVisible().catch(() => false)) {
      submit = candidate;
      break;
    }
  }
  if (!submit) throw new Error("未找到可见的“提交作业”按钮。");
  await submit.click();
  await page.waitForTimeout(1_500);
  const dialogCapture = await capturePage(page, directory, "submit-dialog");
  const confirmTarget = await visibleDialogConfirm(page);
  if (!confirmTarget) throw new Error("未找到可见的提交确认按钮。");
  await confirmTarget.button.click();
  await page
    .waitForLoadState("networkidle", { timeout: 30_000 })
    .catch(() => {});
  await page.waitForTimeout(4_000);
  const finalText = await readBodyText(page);
  const finalUrl = page.url();
  const afterCapture = await capturePage(page, directory, "after-submit");
  const confirmed = /(撤回作业|已提交)/.test(finalText);
  const report = {
    submittedAt: new Date().toISOString(),
    confirmText: confirmTarget.text,
    finalUrl,
    confirmed,
    events,
    beforeCapture,
    dialogCapture,
    afterCapture,
    finalText,
  };
  const reportPath = writeJson(path.join(directory, "page-submission-report.json"), report);
  console.log(
    JSON.stringify(
      {
        submitted: true,
        confirmed,
        finalUrl,
        reportPath,
        screenshot: afterCapture.pngPath,
        events,
      },
      null,
      2,
    ),
  );
  if (!confirmed) process.exitCode = 3;
  return { submitted: true, confirmed, reportPath };
}

async function commandSubmit(opts) {
  const workdir = workdirFrom(opts);
  const raw = readJson(path.join(workdir, "questions.json"));
  const answers = normalizeObjectiveAnswers(
    readJson(path.join(workdir, "answers.json")),
  );
  const rows = questionRows(raw);
  const positions = new Set(answers.map((answer) => answer.position));
  const missing = rows
    .map((row) => row.position)
    .filter((position) => !positions.has(position));
  if (missing.length) {
    throw new Error(`答案不完整，缺少题号：${missing.join(", ")}。`);
  }
  const assignmentUrl = loadAssignmentUrl(opts, workdir);
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoAssignment(page, assignmentUrl);
    const verification = await verifySavedState(page, raw, answers);
    const verificationPath = writeJson(
      path.join(workdir, "pre-submit-verification.json"),
      { capturedAt: new Date().toISOString(), ...verification },
    );
    console.log(
      JSON.stringify(
        {
          total: verification.total,
          expected: verification.expected,
          answeredOnServer: verification.answeredOnServer,
          mismatches: verification.mismatches,
          fillFailures: verification.fillFailures,
          verificationPath,
        },
        null,
        2,
      ),
    );
    if (
      verification.mismatches.length ||
      verification.expected !== verification.total ||
      verification.answeredOnServer !== verification.total
    ) {
      throw new Error("提交前校验未通过：仍有答案未保存、未作答或回读不一致。");
    }
    await performPageSubmission(
      page,
      path.join(workdir, "artifacts"),
      Boolean(opts.confirm),
    );
  } finally {
    await context.close();
  }
}

async function visibleEditor(page) {
  const editor = page
    .locator('.ck-editor__editable[contenteditable="true"]:visible')
    .first();
  await editor.waitFor({ state: "visible", timeout: 30_000 });
  return editor;
}

async function clickVisibleNext(page, text) {
  const candidates = page.getByText(text, { exact: true });
  for (let index = (await candidates.count()) - 1; index >= 0; index -= 1) {
    const candidate = candidates.nth(index);
    if (
      (await candidate.isVisible().catch(() => false)) &&
      !(await candidate.isDisabled?.().catch(() => false))
    ) {
      await candidate.click();
      return true;
    }
  }
  return false;
}

async function commandFillRich(opts) {
  const workdir = ensureDir(workdirFrom(opts));
  const answers = normalizeRichAnswers(readJson(path.join(workdir, "answers.json")));
  answers.sort((a, b) => a.position - b.position);
  for (let index = 0; index < answers.length; index += 1) {
    if (answers[index].position !== index + 1) {
      throw new Error(
        "fill-rich 目前要求答案从第1题开始连续编号，避免误填到其他题目。",
      );
    }
  }
  const settleMs = Number.parseInt(opts.settleMs || "3000", 10);
  const assignmentUrl = loadAssignmentUrl(opts, workdir);
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoAssignment(page, assignmentUrl);
    await page.waitForTimeout(Math.max(0, settleMs - 2000));
    const filled = [];
    for (let index = 0; index < answers.length; index += 1) {
      const answer = answers[index];
      const editor = await visibleEditor(page);
      await editor.click();
      await editor.fill(answer.value);
      await page.waitForTimeout(settleMs);
      const actual = await editor.innerText();
      const capture = await capturePage(
        page,
        path.join(workdir, "artifacts"),
        `rich-position-${answer.position}-filled`,
      );
      filled.push({
        position: answer.position,
        expected: answer.value,
        entered: actual,
        normalizedEqual: compact(actual) === compact(answer.value),
        capture,
      });
      if (index < answers.length - 1) {
        if (!(await clickVisibleNext(page, "下一题"))) {
          throw new Error(`第 ${answer.position} 题后无法点击“下一题”。`);
        }
        await page.waitForTimeout(settleMs);
      }
    }

    for (let index = answers.length - 1; index > 0; index -= 1) {
      if (!(await clickVisibleNext(page, "上一题"))) {
        throw new Error("回访答案时无法点击“上一题”。");
      }
      await page.waitForTimeout(settleMs);
    }
    const persisted = [];
    for (let index = 0; index < answers.length; index += 1) {
      const answer = answers[index];
      const editor = await visibleEditor(page);
      const actual = await editor.innerText();
      const capture = await capturePage(
        page,
        path.join(workdir, "artifacts"),
        `rich-position-${answer.position}-persisted`,
      );
      persisted.push({
        position: answer.position,
        expected: answer.value,
        actual,
        normalizedEqual: compact(actual) === compact(answer.value),
        nonEmpty: compact(actual).length > 0,
        capture,
      });
      if (index < answers.length - 1) {
        if (!(await clickVisibleNext(page, "下一题"))) {
          throw new Error("核对答案时无法点击“下一题”。");
        }
        await page.waitForTimeout(settleMs);
      }
    }
    const report = {
      capturedAt: new Date().toISOString(),
      filled,
      persisted,
      verification: {
        allNonEmpty: persisted.every((item) => item.nonEmpty),
        allExactNormalized: persisted.every((item) => item.normalizedEqual),
      },
    };
    const reportPath = writeJson(path.join(workdir, "fill-report.json"), report);
    console.log(
      JSON.stringify(
        {
          filled: filled.length,
          verification: report.verification,
          persisted: persisted.map((item) => ({
            position: item.position,
            normalizedEqual: item.normalizedEqual,
            nonEmpty: item.nonEmpty,
            actualHead: compact(item.actual).slice(0, 160),
          })),
          reportPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
  }
}

function validateFillReport(report, acceptRichDiff = false) {
  if (!report?.verification?.allNonEmpty) {
    throw new Error("fill-report.json 表明仍有空答案，拒绝提交。");
  }
  if (!report?.verification?.allExactNormalized && !acceptRichDiff) {
    throw new Error(
      "fill-report.json 表明回访文本与预期不完全一致，拒绝提交。请检查截图和 persisted 文本；确认差异只是编辑器格式规范化后，才可显式加 --accept-rich-diff。",
    );
  }
}

async function commandSubmitPage(opts) {
  const workdir = workdirFrom(opts);
  const assignmentUrl = loadAssignmentUrl(opts, workdir);
  const fillReportPath = path.join(workdir, "fill-report.json");
  if (fs.existsSync(fillReportPath)) {
    const report = readJson(fillReportPath);
    validateFillReport(report, Boolean(opts.acceptRichDiff));
  } else if (!opts.skipFillReport) {
    throw new Error(
      "没有 fill-report.json。请先完成并核对作答；仅在你已人工验证页面时使用 --skip-fill-report。",
    );
  }
  const profileDirectory = sessionDirectory(opts);
  const context = await launchBrowser(profileDirectory, wantsHeaded(opts));
  try {
    const page = selectPage(context);
    await gotoAssignment(page, assignmentUrl);
    await performPageSubmission(
      page,
      path.join(workdir, "artifacts"),
      Boolean(opts.confirm),
    );
  } finally {
    await context.close();
  }
}

module.exports = {
  commandAssignments,
  commandCourses,
  commandFetch,
  commandFillRich,
  commandInspect,
  commandLogin,
  commandMapAnswers,
  commandOpen,
  commandSave,
  commandSubmit,
  commandSubmitPage,
  cleanAssignmentUrl,
  clickVisibleExactText,
  collectAssignments,
  collectCourses,
  gotoAssignment,
  questionRows,
  requireSession,
  validateFillReport,
  visibleDialogConfirm,
};
