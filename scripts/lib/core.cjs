"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const WORKBENCH_URL = "https://www.eduplus.net/workbench/index/school";
const BOOLEAN_OPTIONS = new Set([
  "headed",
  "confirm",
  "json",
  "run",
  "all",
  "skip-fill-report",
  "accept-rich-diff",
]);

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_NODE_MODULES,
    path.resolve(path.dirname(process.execPath), "..", "node_modules"),
    path.join(process.cwd(), "node_modules"),
    ...String(process.env.NODE_PATH || "")
      .split(path.delimiter)
      .filter(Boolean),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      const resolved = require.resolve("playwright", { paths: [candidate] });
      return require(resolved);
    } catch {
      // Try the next known runtime location.
    }
  }

  try {
    return require("playwright");
  } catch {
    throw new Error(
      "找不到 Playwright。请设置 PLAYWRIGHT_NODE_MODULES，使其指向包含 playwright 的 node_modules 目录。",
    );
  }
}

function parseArgs(argv) {
  const opts = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }

    const equals = token.indexOf("=");
    const rawKey = equals >= 0 ? token.slice(2, equals) : token.slice(2);
    const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (BOOLEAN_OPTIONS.has(rawKey)) {
      if (equals >= 0) {
        const rawValue = token.slice(equals + 1).toLowerCase();
        opts[key] = !["false", "0", "no", "off"].includes(rawValue);
      } else {
        opts[key] = true;
      }
      continue;
    }

    if (equals >= 0) {
      opts[key] = token.slice(equals + 1);
      continue;
    }

    const value = argv[index + 1];
    if (value == null || value.startsWith("--")) {
      throw new Error(`选项 --${rawKey} 缺少值。`);
    }
    opts[key] = value;
    index += 1;
  }

  return { command: positional.shift() || "help", positional, opts };
}

function requireOption(opts, key, description) {
  const value = opts[key];
  if (value == null || value === "") {
    throw new Error(`缺少 --${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}：${description}`);
  }
  return value;
}

function ensureDir(directory) {
  const resolved = path.resolve(directory);
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
}

function writeJson(filePath, value) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return resolved;
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function safeName(value) {
  return (
    String(value || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "untitled"
  );
}

function sessionDirectory(opts) {
  return path.resolve(
    opts.profile || process.env.UPLUS_PROFILE_DIR || ".uplus-session",
  );
}

function wantsHeaded(opts) {
  return Boolean(opts.headed) || process.env.UPLUS_HEADED === "1";
}

async function launchBrowser(profileDirectory, headed) {
  const { chromium } = loadPlaywright();
  const options = {
    headless: !headed,
    locale: "zh-CN",
    timezoneId: "Asia/Hong_Kong",
    viewport: { width: 1440, height: 1000 },
  };
  const channel =
    process.env.UPLUS_BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : "");
  if (channel) options.channel = channel;
  return chromium.launchPersistentContext(
    ensureDir(profileDirectory),
    options,
  );
}

function selectPage(context) {
  return context.pages()[0] || context.newPage();
}

async function readBodyText(page) {
  return page.locator("body").innerText({ timeout: 8_000 }).catch(() => "");
}

async function openWorkbench(page) {
  await page.goto(WORKBENCH_URL, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.waitForTimeout(2_000);
  await page
    .waitForLoadState("networkidle", { timeout: 15_000 })
    .catch(() => {});
}

const LOGIN_PROMPT = /(账号登录|扫码登录|验证码登录|请输入密码|登录后继续)/;

async function looksLoggedIn(page) {
  const url = page.url();
  const passwordFields = await page
    .locator('input[type="password"]:visible')
    .count()
    .catch(() => 0);
  const bodyText = await readBodyText(page);
  return (
    /eduplus\.net\/workbench\//i.test(url) &&
    passwordFields === 0 &&
    !LOGIN_PROMPT.test(bodyText) &&
    /(课程|学习|作业|工作台)/.test(bodyText) &&
    bodyText.trim().length >= 100
  );
}

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal) =>
      String.fromCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&amp;/gi, "&");
}

function cleanText(value) {
  return decodeEntities(
    String(value || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function compact(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

async function collectCourses(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll(".school-course-card")).map(
      (card, index) => {
        const text = (selector) =>
          (card.querySelector(selector)?.textContent || "")
            .replace(/\s+/g, " ")
            .trim();
        return {
          index,
          title: text(".course-title-bottom") || text(".course-title"),
          period: text(".school-teacher"),
          teacher: text(".number-duration"),
          type: text(".corner-mark"),
        };
      },
    ),
  );
}

async function collectAssignments(page) {
  return page.evaluate(() => {
    const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
    const cssGeneratedText = (element) => {
      if (!element) return "";
      return ["::before", "::after"]
        .map((pseudo) =>
          window
            .getComputedStyle(element, pseudo)
            .content.replace(/^["']|["']$/g, ""),
        )
        .filter((content) => content && content !== "none" && content !== "normal")
        .join(" ");
    };
    const inferState = ({ generatedStatus, imageStatus, buttons, score, badge }) => {
      const evidence = `${generatedStatus} ${imageStatus} ${buttons.join(" ")}`;
      if (/撤回作业|已提交/.test(evidence)) return "submitted";
      if (/去批阅|继续批阅/.test(evidence)) return "peer-review-pending";
      if (/继续作业|继续完成|提交作业|做作业|去完成|立即作业|去做作业/.test(evidence)) {
        return "pending";
      }
      if (score) return "graded";
      if (badge) return "submitted-or-graded";
      return "unknown";
    };

    return Array.from(document.querySelectorAll(".homework-list > .list-container")).map(
      (row) => {
        const text = clean(row.innerText);
        const deadline =
          text.match(/提交截止时间[：:]\s*([0-9-]+\s+[0-9:]+)/)?.[1] || null;
        const reviewDeadline =
          text.match(/批阅截止时间[：:]\s*([0-9-]+\s+[0-9:]+)/)?.[1] || null;
        const score = text.match(/得分[：:]\s*([0-9.]+)/)?.[1] || null;
        const total = text.match(/总分[：:]\s*([0-9.]+)/)?.[1] || null;
        const buttons = Array.from(row.querySelectorAll("button"))
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => clean(button.innerText))
          .filter(Boolean);
        const badge = row.querySelector(".right-top");
        const generatedStatus = cssGeneratedText(badge);
        const imageStatus = Array.from(row.querySelectorAll("img"))
          .map((image) => clean(image.alt))
          .filter(Boolean)
          .join(" ");
        const peer = text.match(/互评任务[：:]\s*(\d+)\s*\/\s*(\d+)/);
        const peerDone = peer ? Number.parseInt(peer[1], 10) : null;
        const peerTotal = peer ? Number.parseInt(peer[2], 10) : null;
        const title =
          clean(row.querySelector(".homework-title")?.innerText) || "未命名作业";
        const state = inferState({
          generatedStatus,
          imageStatus,
          buttons,
          score,
          badge: Boolean(badge),
        });
        return {
          title,
          deadline,
          reviewDeadline,
          total,
          score,
          buttons,
          peerDone,
          peerTotal,
          state,
          needsAttention:
            state === "pending" ||
            state === "peer-review-pending" ||
            (peerTotal !== null && peerDone !== null && peerDone < peerTotal),
        };
      },
    );
  });
}

async function capturePage(page, outDirectory, label) {
  const directory = ensureDir(outDirectory);
  const base = `${safeName(label)}-${timestamp()}`;
  const pngPath = path.join(directory, `${base}.png`);
  const htmlPath = path.join(directory, `${base}.html`);
  const textPath = path.join(directory, `${base}.txt`);
  const jsonPath = path.join(directory, `${base}.json`);
  const bodyText = await readBodyText(page);
  const elements = await page.evaluate(() => {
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
    return Array.from(
      document.querySelectorAll("a, button, [role='button'], [role='link']"),
    )
      .filter(visible)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: (element.textContent || "").replace(/\s+/g, " ").trim(),
        href: element.getAttribute("href"),
        ariaLabel: element.getAttribute("aria-label"),
      }))
      .filter((item) => item.text || item.href || item.ariaLabel)
      .slice(0, 600);
  });
  await page.screenshot({ path: pngPath, fullPage: true });
  fs.writeFileSync(htmlPath, await page.content(), "utf8");
  fs.writeFileSync(textPath, bodyText, "utf8");
  const sanitizedUrl = new URL(page.url());
  sanitizedUrl.search = "";
  sanitizedUrl.hash = "";
  writeJson(jsonPath, {
    capturedAt: new Date().toISOString(),
    url: sanitizedUrl.toString(),
    title: await page.title(),
    elements,
  });
  return { pngPath, htmlPath, textPath, jsonPath };
}

function normalizeObjectiveAnswers(document) {
  const list = Array.isArray(document)
    ? document
    : document && Array.isArray(document.answers)
      ? document.answers
      : null;
  if (!list) {
    throw new Error("答案文件必须是数组，或包含 answers 数组。");
  }

  const seen = new Set();
  return list.map((entry, index) => {
    const position = Number(entry.position ?? entry.q ?? index + 1);
    if (!Number.isInteger(position) || position < 1) {
      throw new Error(`答案第 ${index + 1} 项的题号无效。`);
    }
    if (seen.has(position)) {
      throw new Error(`答案中题号 ${position} 重复。`);
    }
    seen.add(position);

    let value = entry.value ?? entry.answer;
    if (value == null) {
      throw new Error(`答案第 ${position} 题缺少 value。`);
    }
    if (Array.isArray(value)) value = value.join("");
    if (typeof value === "boolean") value = value ? "true" : "false";
    value = String(value);
    if (value.trim() === "") {
      throw new Error(`答案第 ${position} 题为空。`);
    }

    return {
      position,
      type: entry.type ?? null,
      value,
      note: entry.note ?? null,
      originalOrderNumber:
        entry.originalOrderNumber ?? entry.orderNumber ?? null,
    };
  });
}

function normalizeRichAnswers(document) {
  if (document && Array.isArray(document.answers)) {
    return normalizeObjectiveAnswers(document).map((entry) => ({
      ...entry,
      value: entry.value,
    }));
  }

  if (document && typeof document === "object") {
    const entries = Object.entries(document)
      .map(([key, value]) => {
        const match = key.match(/(\d+)$/);
        return match
          ? {
              position: Number(match[1]),
              value: Array.isArray(value) ? value.join("\n") : String(value),
            }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.position - b.position);
    if (entries.length) return entries;
  }

  throw new Error("富文本答案必须是 {answers:[...]} 或 {q1:[...], q2:[...]}。");
}

function chineseNumber(number) {
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (number < 10) return digits[number];
  if (number === 10) return "十";
  if (number < 20) return `十${digits[number - 10]}`;
  if (number < 100) {
    const tens = Math.floor(number / 10);
    const ones = number % 10;
    return `${digits[tens]}十${ones ? digits[ones] : ""}`;
  }
  return String(number);
}

function extractPublishedId(assignmentUrl) {
  const match = String(assignmentUrl).match(
    /\/course\/workAnswer\/[^/]+\/([^/?#]+)/i,
  );
  if (!match) {
    throw new Error("无法从 URL 中识别 homeworkPublishId。请确认链接是 U+ 作业作答页。");
  }
  return match[1];
}

function defaultHome(profileDirectory) {
  return path.dirname(path.dirname(path.resolve(profileDirectory)));
}

module.exports = {
  BOOLEAN_OPTIONS,
  LOGIN_PROMPT,
  WORKBENCH_URL,
  capturePage,
  chineseNumber,
  cleanText,
  collectAssignments,
  collectCourses,
  compact,
  decodeEntities,
  defaultHome,
  ensureDir,
  extractPublishedId,
  fs,
  launchBrowser,
  loadPlaywright,
  looksLoggedIn,
  normalizeObjectiveAnswers,
  normalizeRichAnswers,
  openWorkbench,
  os,
  parseArgs,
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
};
