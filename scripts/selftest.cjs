#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const core = require("./lib/core.cjs");
const assignments = require("./lib/assignments.cjs");
const reviews = require("./lib/reviews.cjs");

assert.equal(core.cleanText("<p>A&nbsp;&lt;b&gt; &amp; C</p>"), "A <b> & C");
assert.deepEqual(
  core
    .normalizeObjectiveAnswers({
      answers: [
        { q: 2, value: true },
        { position: 1, value: "C" },
      ],
    })
    .map((item) => [item.position, item.value]),
  [
    [2, "true"],
    [1, "C"],
  ],
);
assert.deepEqual(
  core
    .normalizeRichAnswers({ q1: ["甲", "乙"], q2: ["丙"] })
    .map((item) => [item.position, item.value]),
  [
    [1, "甲\n乙"],
    [2, "丙"],
  ],
);
assert.equal(core.chineseNumber(2), "二");
assert.equal(core.chineseNumber(12), "十二");
assert.equal(
  core.extractPublishedId(
    "https://www.eduplus.net/course/workAnswer/course/publish/true?x=1",
  ),
  "publish",
);
assert.deepEqual(
  reviews.normalizePlan({
    title: "任务一",
    answers: [{ question: 76, score: 8, comment: "理由" }],
  }),
  {
    title: "任务一",
    answers: [{ question: 76, score: "8", comment: "理由" }],
  },
);
assert.deepEqual(core.parseArgs(["save", "--workdir", "x", "--confirm", "--headed"]), {
  command: "save",
  positional: [],
  opts: { workdir: "x", confirm: true, headed: true },
});
assert.deepEqual(core.parseArgs(["save", "--headed=false", "--skip-fill-report"]), {
  command: "save",
  positional: [],
  opts: { headed: false, skipFillReport: true },
});
assert.throws(
  () =>
    assignments.validateFillReport({
      verification: { allNonEmpty: true, allExactNormalized: false },
    }),
  /不完全一致/,
);
assert.doesNotThrow(() =>
  assignments.validateFillReport(
    { verification: { allNonEmpty: true, allExactNormalized: false } },
    true,
  ),
);
assert.doesNotThrow(() =>
  assignments.validateFillReport({
    verification: { allNonEmpty: true, allExactNormalized: true },
  }),
);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "uplus-skill-test-"));
try {
  fs.writeFileSync(path.join(temporary, "task-1.txt"), "", "utf8");
  fs.writeFileSync(path.join(temporary, "task2.txt"), "", "utf8");
  assert.deepEqual(
    reviews.discoverReviewTasks(temporary).map((item) => [
      item.task,
      path.basename(item.file),
    ]),
    [
      [1, "task-1.txt"],
      [2, "task2.txt"],
    ],
  );
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log("uplus-coursework offline self-test: OK");
