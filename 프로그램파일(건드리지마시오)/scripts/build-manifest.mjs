#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { getProjectRoot, ensureDirectory, resolveProjectPath, writeJson } from "../src/project-config.mjs";
import { buildDefaultManifestEntries, inferYearMonthFromDir, isImageFilename, isRecognizedReceiptFilename } from "../src/receipt-utils.mjs";

const { values } = parseArgs({
  options: {
    "month-dir": { type: "string" },
    output: { type: "string" },
    year: { type: "string" },
    month: { type: "string" }
  }
});

const projectRoot = getProjectRoot(import.meta.url);
const monthDirArg = values["month-dir"];

if (!monthDirArg) {
  console.error('사용법: node scripts/build-manifest.mjs --month-dir "receipts/26년 3월"');
  process.exit(1);
}

const monthDirPath = resolveProjectPath(projectRoot, monthDirArg);
if (!fs.existsSync(monthDirPath)) {
  console.error(`월 폴더를 찾지 못했습니다: ${monthDirPath}`);
  process.exit(1);
}

const monthDirName = path.basename(monthDirPath);
const inferredYearMonth = inferYearMonthFromDir(monthDirName);
const year = Number(values.year ?? inferredYearMonth?.year);
const month = Number(values.month ?? inferredYearMonth?.month);

if (!Number.isInteger(year) || !Number.isInteger(month)) {
  console.error("연도/월을 폴더명에서 추론하지 못했습니다. --year 와 --month 를 같이 넘겨주세요.");
  process.exit(1);
}

const filenames = fs
  .readdirSync(monthDirPath)
  .filter((filename) => isImageFilename(filename))
  .sort((left, right) => left.localeCompare(right, "ko-KR", { numeric: true }));

const unrecognizedFilenames = filenames.filter((filename) => !isRecognizedReceiptFilename(filename, { year, month }));
if (unrecognizedFilenames.length > 0) {
  console.error("");
  console.error("사진 이름에서 금액이나 적요를 알아볼 수 없는 파일이 있어 입력을 시작하지 않았습니다.");
  console.error("아래 파일 이름에 금액(숫자 하나)과 적요가 들어가도록 고친 뒤 다시 실행해주세요.");
  console.error("예: 4.12(주일) 38,000 홍길동 심방.jpg");
  console.error("");
  for (const filename of unrecognizedFilenames) {
    console.error(`- ${filename}`);
  }
  process.exit(1);
}

const relativeMonthDir = path.relative(projectRoot, monthDirPath);
const entries = buildDefaultManifestEntries(filenames, relativeMonthDir, { year, month });
const invalidAmountEntries = entries.filter((entry) => !Number.isFinite(entry.amount) || entry.amount <= 0);

if (invalidAmountEntries.length > 0) {
  console.error("금액을 읽지 못한 파일이 있어 매니페스트 생성을 중단합니다.");
  for (const entry of invalidAmountEntries) {
    console.error(`- ${entry.filename} | parsed amount=${entry.amount} | note=${entry.note}`);
  }
  process.exit(1);
}

const manifestName = `${year}-${String(month).padStart(2, "0")}`;
const outputPath = resolveProjectPath(
  projectRoot,
  values.output ?? path.join("manifests", `${manifestName}.generated.json`)
);

ensureDirectory(path.dirname(outputPath));

const manifest = {
  name: manifestName,
  year,
  month,
  sourceDir: relativeMonthDir.replaceAll(path.sep, "/"),
  createdAt: new Date().toISOString(),
  entries
};

writeJson(outputPath, manifest);

console.log(`매니페스트 생성 완료: ${outputPath}`);
console.log(`- 항목 수: ${entries.length}`);
console.log(`- 월 폴더: ${monthDirPath}`);
