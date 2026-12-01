#!/usr/bin/env node

import path from "node:path";

import { getProjectRoot, ensureDirectory, resolveVisibleReceiptsDir } from "../src/project-config.mjs";

const projectRoot = getProjectRoot(import.meta.url);
const receiptsDir = resolveVisibleReceiptsDir(projectRoot);
const requiredDirs = [
  receiptsDir,
  path.join(projectRoot, "manifests"),
  path.join(projectRoot, "state"),
  path.join(projectRoot, "logs"),
  path.join(projectRoot, "chrome-profile")
];

for (const dirPath of requiredDirs) {
  ensureDirectory(dirPath);
}

console.log("배포형 프로젝트 초기화 완료");
console.log(`- 프로젝트 경로: ${projectRoot}`);
console.log(`- 영수증 폴더 경로: ${receiptsDir}`);
console.log("- 다음 단계:");
console.log("  1. 바깥쪽 영수증/<월 폴더> 에 영수증 사진 넣기");
console.log("  2. npm run run");
